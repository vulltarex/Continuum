import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Express, Request, Response } from 'express';
import { EventType, type BaseEvent, type Interrupt } from '@ag-ui/core';
import { RunAgentInputSchema } from '@ag-ui/core/schemas';
import { EventEncoder } from '@ag-ui/encoder';
import { z } from 'zod';
import type {
  AgentTimelineItem,
  CarbonClearUiState,
  DemoRole,
  PendingInterruptDto,
  PersistencePort,
  RecoveryWorkflowPort,
  RecoveryWorkflowState,
  SupplierId,
  WorkflowEventSink,
  WorkflowMode,
  WorkflowRunInput,
  WorkflowRunResult,
} from '@carbonclear/shared';
import { executeHitlApprovalTransaction, TIMELINE_AUDIT_EVENT_TYPE } from '../db/repository.js';

/**
 * AG-UI 1.0 SSE endpoint: POST /ag-ui/run (@ag-ui/core + @ag-ui/encoder, verified against @ag-ui/client HttpAgent).
 * Streams RUN_STARTED → STEP_* / TOOL_CALL_* / CUSTOM(timeline) → STATE_SNAPSHOT → RUN_FINISHED(interrupt|success) | RUN_ERROR.
 * `resume[]` answers a pending `hitl_plan_approval` (transactional local PO commit) or `needs_clarification`
 * (re-enters the shared workflow). Owned by Claude 1 Pro (Full-Stack Engineer).
 */

export const TIMELINE_CUSTOM_EVENT = 'carbonclear.timeline';

export interface AgUiRouteDeps {
  db: DatabaseSync;
  repository: PersistencePort;
  workflow: RecoveryWorkflowPort;
  peerUrls: Record<SupplierId, string>;
  now?: () => Date;
}

const DemoRoleSchema = z.enum(['Achizitor', 'Aprobator financiar']);

const ForwardedPropsSchema = z
  .object({
    workflowMode: z.enum(['RECOVERY', 'SOURCING']).optional(),
    requestId: z.string().min(1).max(120).optional(),
    actorRole: DemoRoleSchema.optional(),
    actorId: z.string().min(1).max(120).optional(),
    rawNotice: z.string().min(1).max(4000).optional(),
    favoriteSupplierIds: z.array(z.enum(['B', 'C', 'D'])).max(3).optional(),
    trustedOnly: z.boolean().optional(),
    scenarioId: z.enum(['v4_frozen', 'demo_recovery_compliance', 'demo_restricted_origin']).optional(),
  })
  .passthrough();

const HitlResumeSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  idempotencyKey: z.string().min(1).max(200),
  actorId: z.string().min(1).max(120),
  actorRole: DemoRoleSchema,
  expectedRevision: z.number().int().positive(),
  expectedPlanHash: z.string().min(1),
  reason: z.string().max(1000).optional(),
  decisionSetId: z.string().min(1).max(200).optional(),
  selectedCandidateId: z.string().min(1).max(200).optional(),
  expectedComplianceSnapshotHash: z.string().min(1).max(200).optional(),
});

/** Decision-set binding fields forwarded verbatim into the HITL transaction (only when present). */
function candidateBinding(payload: z.infer<typeof HitlResumeSchema>) {
  return {
    ...(payload.decisionSetId ? { decisionSetId: payload.decisionSetId } : {}),
    ...(payload.selectedCandidateId ? { selectedCandidateId: payload.selectedCandidateId } : {}),
    ...(payload.expectedComplianceSnapshotHash ? { expectedComplianceSnapshotHash: payload.expectedComplianceSnapshotHash } : {}),
  };
}

const ClarificationResumeSchema = z.object({
  clarificationText: z.string().min(1).max(4000),
  confirmedReleasedQtyT: z.number().int().positive(),
  releaseReference: z.string().min(1).max(200),
});

const WORKFLOW_STATES = new Set<RecoveryWorkflowState>([
  'DETECTED', 'DIAGNOSING', 'DISCOVERY', 'OPTIMIZING', 'BARGAINING', 'REVALIDATING', 'AWAITING_APPROVAL',
  'COMMITTED_LOCAL', 'NEEDS_CLARIFICATION', 'NO_FEASIBLE_PLAN', 'TIMED_OUT', 'REJECTED',
]);

/** Splits "CODE: human message" domain errors into a structured RUN_ERROR code for actionable UI banners. */
export function toRunError(err: unknown): { code: string; message: string } {
  const message = err instanceof Error ? err.message : String(err);
  const match = message.match(/^([A-Z][A-Z0-9_]+):\s*(.*)$/s);
  return match ? { code: match[1]!, message: match[2]! } : { code: 'INTERNAL_ERROR', message };
}

export function toAgUiInterrupt(pending: PendingInterruptDto): Interrupt {
  return {
    id: pending.id,
    reason: pending.reason,
    message: pending.message,
    ...(pending.expiresAt ? { expiresAt: pending.expiresAt } : {}),
    metadata: { carbonclear: pending },
  };
}

function lastUserMessageText(messages: unknown[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i] as { role?: string; content?: unknown };
    if (m?.role === 'user' && typeof m.content === 'string' && m.content.trim()) return m.content;
  }
  return undefined;
}

export function registerAgUiRoutes(app: Express, deps: AgUiRouteDeps): void {
  app.post('/ag-ui/run', async (req: Request, res: Response) => {
    const parsed = RunAgentInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_RUN_AGENT_INPUT', details: parsed.error.issues.slice(0, 5) });
      return;
    }
    const input = parsed.data;
    const props = ForwardedPropsSchema.safeParse(input.forwardedProps ?? {});
    if (!props.success) {
      res.status(400).json({ error: 'INVALID_FORWARDED_PROPS', details: props.error.issues.slice(0, 5) });
      return;
    }
    const forwarded = props.data;
    const { threadId, runId } = input;

    // Lock SSE (never protobuf) and defeat proxy buffering so Vite streams chunks live.
    const encoder = new EventEncoder({ accept: 'text/event-stream' });
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    let clientGone = false;
    res.on('close', () => {
      clientGone = true;
    });
    const send = (event: BaseEvent) => {
      if (clientGone || res.writableEnded) return;
      res.write(encoder.encodeSSE(event));
    };
    const snapshot = (state: CarbonClearUiState) => send({ type: EventType.STATE_SNAPSHOT, snapshot: state } as BaseEvent);
    const finishSuccess = () => send({ type: EventType.RUN_FINISHED, threadId, runId, outcome: { type: 'success' } } as BaseEvent);
    const finishInterrupt = (pending: PendingInterruptDto) =>
      send({ type: EventType.RUN_FINISHED, threadId, runId, outcome: { type: 'interrupt', interrupts: [toAgUiInterrupt(pending)] } } as BaseEvent);
    const runError = (err: unknown) => {
      const { code, message } = toRunError(err);
      send({ type: EventType.RUN_ERROR, message, code } as BaseEvent);
    };

    send({ type: EventType.RUN_STARTED, threadId, runId } as BaseEvent);

    try {
      if (input.resume && input.resume.length > 0) {
        await handleResume();
      } else {
        await handleNewRun();
      }
    } catch (err) {
      try {
        snapshot(deps.repository.buildUiStateSnapshot(threadId));
      } catch {
        // snapshot is best-effort on the error path
      }
      runError(err);
    } finally {
      if (!res.writableEnded) res.end();
    }

    async function handleNewRun(): Promise<void> {
      const mode: WorkflowMode = forwarded.workflowMode ?? 'RECOVERY';
      const actorRole: DemoRole = forwarded.actorRole ?? 'Achizitor';
      const rawNotice = forwarded.rawNotice ?? lastUserMessageText(input.messages as unknown[]);
      if (mode === 'RECOVERY' && !rawNotice) {
        throw new Error('NOTICE_REQUIRED: a recovery run needs the incident notice text');
      }
      if (mode === 'SOURCING' && !forwarded.requestId) {
        throw new Error('REQUEST_ID_REQUIRED: a sourcing run needs the persisted requestId from POST /api/requests');
      }
      const result = await runWorkflow({
        mode,
        threadId,
        runId,
        ...(forwarded.requestId ? { requestId: forwarded.requestId } : {}),
        ...(rawNotice ? { rawNotice } : {}),
        actorRole,
        ...(forwarded.scenarioId ? { scenarioId: forwarded.scenarioId } : {}),
        ...(forwarded.favoriteSupplierIds ? { preferences: { favoriteSupplierIds: forwarded.favoriteSupplierIds, trustedOnly: forwarded.trustedOnly ?? false } } : {}),
        peerUrls: deps.peerUrls,
        sink: createSink(),
      });
      if (result.interrupt) finishInterrupt(result.interrupt);
      else finishSuccess();
    }

    async function handleResume(): Promise<void> {
      const entry = input.resume![0]!;
      const current = deps.repository.buildUiStateSnapshot(threadId);
      const pending = current.pendingInterrupt;
      if (!pending || pending.id !== entry.interruptId) {
        // Network retry after a successful commit: the same idempotency key replays the original result.
        const retry = entry.status === 'resolved' ? HitlResumeSchema.safeParse(entry.payload) : null;
        const previous = retry?.success
          ? (deps.db.prepare('SELECT plan_id FROM approvals WHERE idempotency_key = ?').get(retry.data.idempotencyKey) as
              | { plan_id: string }
              | undefined)
          : undefined;
        if (retry?.success && previous) {
          const replay = executeHitlApprovalTransaction(deps.db, {
            planId: previous.plan_id,
            interruptId: entry.interruptId,
            expectedRevision: retry.data.expectedRevision,
            expectedPlanHash: retry.data.expectedPlanHash,
            decision: retry.data.decision,
            actorId: retry.data.actorId,
            actorRole: retry.data.actorRole,
            idempotencyKey: retry.data.idempotencyKey,
            ...candidateBinding(retry.data),
          });
          send({ type: EventType.CUSTOM, name: 'carbonclear.hitl_replay', value: replay } as BaseEvent);
          snapshot(current);
          finishSuccess();
          return;
        }
        throw new Error(`INTERRUPT_NOT_PENDING: interrupt "${entry.interruptId}" is not pending on thread "${threadId}"`);
      }

      if (entry.status === 'cancelled') {
        // Abandoning the dialog never decides anything: the interrupt stays pending.
        snapshot(current);
        finishInterrupt(pending);
        return;
      }

      if (pending.reason === 'hitl_plan_approval') {
        const payload = HitlResumeSchema.parse(entry.payload);
        const toolCallId = `tc-${randomUUID()}`;
        send({ type: EventType.STEP_STARTED, stepName: 'AWAITING_APPROVAL' } as BaseEvent);
        send({ type: EventType.TOOL_CALL_START, toolCallId, toolCallName: 'hitl_commit_local_purchase_orders' } as BaseEvent);
        send({
          type: EventType.TOOL_CALL_ARGS,
          toolCallId,
          delta: JSON.stringify({ planId: pending.planId, revision: payload.expectedRevision, decision: payload.decision, actorRole: payload.actorRole, selectedCandidateId: payload.selectedCandidateId ?? null }),
        } as BaseEvent);
        send({ type: EventType.TOOL_CALL_END, toolCallId } as BaseEvent);

        const result = executeHitlApprovalTransaction(deps.db, {
          planId: pending.planId!,
          interruptId: pending.id,
          expectedRevision: payload.expectedRevision,
          expectedPlanHash: payload.expectedPlanHash,
          decision: payload.decision,
          actorId: payload.actorId,
          actorRole: payload.actorRole,
          idempotencyKey: payload.idempotencyKey,
          ...(payload.reason ? { reason: payload.reason } : {}),
          ...candidateBinding(payload),
          ...(deps.now ? { nowMs: deps.now().getTime() } : {}),
        });

        send({
          type: EventType.TOOL_CALL_RESULT,
          messageId: `msg-${toolCallId}`,
          toolCallId,
          role: 'tool',
          content: JSON.stringify(result),
        } as BaseEvent);
        send({ type: EventType.STEP_FINISHED, stepName: 'AWAITING_APPROVAL' } as BaseEvent);
        snapshot(deps.repository.buildUiStateSnapshot(threadId));
        finishSuccess();
        return;
      }

      // needs_clarification → re-enter the shared workflow with the human-confirmed release evidence
      const clarification = ClarificationResumeSchema.parse(entry.payload);
      const result = await runWorkflow({
        mode: 'RECOVERY',
        threadId,
        runId,
        rawNotice: current.diagnosis?.summary ?? 'Clarified incident notice',
        actorRole: forwarded.actorRole ?? 'Achizitor',
        clarification,
        peerUrls: deps.peerUrls,
        sink: createSink(),
      });
      if (result.interrupt) finishInterrupt(result.interrupt);
      else finishSuccess();
    }

    function runWorkflow(runInput: WorkflowRunInput): Promise<WorkflowRunResult> {
      if (deps.workflow.runWorkflow) return deps.workflow.runWorkflow(runInput);
      if (runInput.mode !== 'RECOVERY') {
        throw new Error('WORKFLOW_MODE_UNSUPPORTED: the configured workflow only supports RECOVERY');
      }
      return deps.workflow.runRecovery({
        threadId: runInput.threadId,
        runId: runInput.runId,
        rawNotice: runInput.rawNotice ?? '',
        actorRole: runInput.actorRole,
        ...(runInput.clarification ? { clarification: runInput.clarification } : {}),
        peerUrls: runInput.peerUrls,
        sink: runInput.sink,
      });
    }

    function createSink(): WorkflowEventSink {
      return {
        onStepStarted(step, detail) {
          send({ type: EventType.STEP_STARTED, stepName: step, ...(detail ? { metadata: { detail } } : {}) } as BaseEvent);
        },
        onStepFinished(step, detail) {
          send({ type: EventType.STEP_FINISHED, stepName: step, ...(detail ? { metadata: { detail } } : {}) } as BaseEvent);
        },
        onToolCall(event) {
          // One AG-UI tool call per sink call; a call carrying `result` is reported as a completed call.
          const toolCallId = `tc-${randomUUID()}`;
          send({ type: EventType.TOOL_CALL_START, toolCallId, toolCallName: event.toolName } as BaseEvent);
          send({ type: EventType.TOOL_CALL_ARGS, toolCallId, delta: JSON.stringify(event.args ?? {}) } as BaseEvent);
          send({ type: EventType.TOOL_CALL_END, toolCallId } as BaseEvent);
          if (event.result) {
            send({ type: EventType.TOOL_CALL_RESULT, messageId: `msg-${toolCallId}`, toolCallId, role: 'tool', content: JSON.stringify(event.result) } as BaseEvent);
          }
        },
        onTimelineEntry(entry: AgentTimelineItem) {
          // Persist first so a browser reload (GET /api/state) shows the exact same timeline.
          deps.repository.appendAuditLog({
            runId,
            planId: null,
            actorType: entry.actor.startsWith('peer') ? 'peer' : 'agent',
            actorId: entry.actor,
            eventType: TIMELINE_AUDIT_EVENT_TYPE,
            summary: entry.title,
            redactedPayload: entry as unknown as Record<string, unknown>,
          });
          if (WORKFLOW_STATES.has(entry.step)) {
            send({ type: EventType.CUSTOM, name: TIMELINE_CUSTOM_EVENT, value: entry } as BaseEvent);
          }
        },
        onStateSnapshot(state) {
          snapshot(state);
        },
      };
    }
  });
}
