import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { checkEurLexRssUpdates, type EurLexSummarizeInput } from '@carbonclear/optimizer';
import type { ContextualAssistantPort, DemoScenarioId, PersistencePort, RecoveryWorkflowPort, SupplierId } from '@carbonclear/shared';
import { simulateQuoteExpiryInDb } from '../orchestrator/expiry.js';
import {
  buildSourcingRequest,
  catalogMetadata,
  loadSourcingFixture,
  loadSupplierProfiles,
  resetToSeededRecoveryState,
  SEEDED_REQUEST_ID,
  upsertSourcingRequest,
} from '../db/seed.js';
import { applyBuyerPreferencesToThread, readBuyerPreferences } from '../db/repository.js';
import { toRunError } from './agui.js';

/**
 * Supporting REST & Q&A endpoints: /api/health, /api/state, /api/catalog, /api/requests,
 * /api/dev/{scenario,expire-offers,reset} and the read-only /api/assistant/ask.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */

export interface ApiRouteDeps {
  db: DatabaseSync;
  repository: PersistencePort;
  peerUrls: Record<SupplierId, string>;
  workflowProvider: 'live' | 'mock';
  llmMode: 'LIVE' | 'REPLAY';
  assistant: ContextualAssistantPort | null;
  /** Workflow actions behind the Continuum decision endpoints (mock now; live after #48/#51). */
  workflow?: Pick<RecoveryWorkflowPort, 'confirmCandidate' | 'replayRegulatoryUpdate'>;
  /** Local scenario hook (mock workflow); live peers receive the override over HTTP instead. */
  applyLocalScenario?: (patch: { peerBMaxT?: number | null; scenarioId?: DemoScenarioId }) => void;
  resetLocalScenario?: () => void;
  fetchImpl?: typeof fetch;
  eurLexFeedUrl?: string;
  summarizeEurLex?: (input: EurLexSummarizeInput) => Promise<{ text: string; mode: 'LIVE' | 'REPLAY' }>;
  now?: () => Date;
}

const ThreadQuerySchema = z.object({ threadId: z.string().min(1).max(200) });

const RequestCreateSchema = z.object({
  workflowMode: z.enum(['SOURCING', 'RECOVERY']),
  presetId: z.string().min(1).max(80).optional(),
  request: z
    .object({
      id: z.string().min(1).max(120).optional(),
      cnCode: z.string().regex(/^\d{8}$/, 'cnCode must be an 8-digit CN code').optional(),
      materialSpec: z.string().min(1).max(200).optional(),
      requiredQtyT: z.number().int().positive().max(100_000).optional(),
      initialStockT: z.number().int().min(0).max(100_000).optional(),
      dailyConsumptionT: z.number().int().min(0).max(100_000).optional(),
      horizonDays: z.number().int().min(1).max(60).optional(),
      budgetCents: z.number().int().positive().optional(),
      downtimeCostCentsPerDay: z.number().int().min(0).optional(),
      maxSuppliers: z.number().int().min(1).max(5).optional(),
      lotStepT: z.number().int().positive().optional(),
      deliveryDeadlineDay: z.number().int().min(0).max(60).optional(),
      destinationRegion: z.string().min(1).max(80).optional(),
      quoteTtlSeconds: z.number().int().min(60).max(3600).optional(),
      achizitorApprovalLimitCents: z.number().int().min(0).optional(),
    })
    .strict()
    .optional(),
});

const ScenarioIdSchema = z.enum(['v4_frozen', 'demo_recovery_compliance', 'demo_restricted_origin']);

const ScenarioSchema = z
  .object({
    budgetCents: z.number().int().positive().max(1_000_000_000).optional(),
    peerBMaxT: z.number().int().min(50).max(200).multipleOf(50).nullable().optional(),
    scenarioId: ScenarioIdSchema.optional(),
  })
  .refine((v) => v.budgetCents !== undefined || v.peerBMaxT !== undefined || v.scenarioId !== undefined, 'Provide budgetCents, peerBMaxT and/or scenarioId');

const SupplierIdSchema = z.enum(['B', 'C', 'D']);
const SelectCandidateSchema = z.object({
  decisionSetId: z.string().min(1).max(200),
  candidateId: z.string().min(1).max(200),
  expectedRevision: z.number().int().positive(),
  actorId: z.string().min(1).max(120).optional(),
});
const PreferencesSchema = z.object({
  threadId: z.string().min(1).max(200).optional(),
  favoriteSupplierIds: z.array(SupplierIdSchema).max(3),
  trustedOnly: z.boolean().optional(),
});
const ConfirmCandidateSchema = z.object({
  candidateId: z.string().min(1).max(200),
  expectedRevision: z.number().int().positive(),
  actorId: z.string().min(1).max(120).optional(),
  actorRole: z.enum(['Achizitor', 'Aprobator financiar']).optional(),
});
const RegulatoryReplaySchema = z.object({ threadId: z.string().min(1).max(200), updateId: z.string().min(1).max(128).optional() });
const EurLexCheckSchema = z.object({ threadId: z.string().min(1).max(200).optional() });
const ThreadParamSchema = z.object({ threadId: z.string().min(1).max(200) });

const AssistantAskSchema = z.object({
  threadId: z.string().min(1).max(200),
  question: z.string().trim().min(1).max(1000),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) }).passthrough())
    .max(20)
    .optional(),
  focusedOfferId: z.string().max(200).nullable().optional(),
  focusedPlanKey: z.string().max(200).nullable().optional(),
});

const HTTP_STATUS_BY_CODE: Record<string, number> = {
  CATALOG_MATERIAL_UNSUPPORTED: 422,
  LOT_STEP_VIOLATION: 422,
  INVALID_SOURCING_REQUEST: 400,
  INVALID_SOURCING_REQUEST_ID: 400,
  REQUEST_MODE_CONFLICT: 409,
  SOURCING_PRESET_NOT_FOUND: 404,
  REQUEST_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  PLAN_NOT_FOUND: 404,
  CANDIDATE_NOT_IN_DECISION_SET: 404,
  REGULATORY_UPDATE_NOT_FOUND: 404,
  DECISION_SET_MISSING: 409,
  DECISION_SET_CLOSED: 409,
  DECISION_SET_MISMATCH: 409,
  PLAN_REVISION_STALE: 409,
  PLAN_STATE_INVALID: 409,
  CANDIDATE_NOT_EXECUTABLE: 409,
  COMPLIANCE_BLOCKED: 409,
  COMPLIANCE_STALE: 409,
  CONFIRMATION_IN_FLIGHT: 409,
  INVALID_PREFERENCES: 400,
  WORKFLOW_ACTION_UNSUPPORTED: 501,
};

function sendDomainError(res: Response, err: unknown): void {
  const { code, message } = toRunError(err);
  res.status(HTTP_STATUS_BY_CODE[code] ?? 500).json({ error: code, message });
}

function sendValidationError(res: Response, issues: z.ZodIssue[]): void {
  res.status(400).json({ error: 'VALIDATION_ERROR', details: issues.slice(0, 10) });
}

export function registerApiRoutes(app: Express, deps: ApiRouteDeps): void {
  const fetchImpl = deps.fetchImpl ?? fetch;

  async function postToPeer(peerId: SupplierId, path: string, body: unknown): Promise<'forwarded' | 'unreachable'> {
    try {
      const r = await fetchImpl(`${deps.peerUrls[peerId]}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(1500),
      });
      return r.ok ? 'forwarded' : 'unreachable';
    } catch {
      return 'unreachable';
    }
  }

  app.get('/api/health', async (_req: Request, res: Response) => {
    let sqlite: 'ok' | 'error' = 'ok';
    try {
      deps.db.prepare('SELECT 1').get();
    } catch {
      sqlite = 'error';
    }
    const entries = await Promise.all(
      (Object.entries(deps.peerUrls) as Array<[SupplierId, string]>).map(async ([peerId, url]) => {
        try {
          const r = await fetchImpl(`${url}/.well-known/agent-card.json`, { signal: AbortSignal.timeout(800) });
          return [peerId, { url, reachable: r.ok }] as const;
        } catch {
          return [peerId, { url, reachable: false }] as const;
        }
      }),
    );
    res.json({
      ok: sqlite === 'ok',
      sqlite,
      peers: Object.fromEntries(entries),
      workflowProvider: deps.workflowProvider,
      llmMode: deps.llmMode,
      assistantAvailable: deps.assistant !== null,
    });
  });

  const withActiveLlmMode = <T extends { runId: string | null; llmMode: 'LIVE' | 'REPLAY' }>(snapshot: T): T =>
    snapshot.runId === null ? { ...snapshot, llmMode: deps.llmMode } : snapshot;

  app.get('/api/state', (req: Request, res: Response) => {
    const q = ThreadQuerySchema.safeParse(req.query);
    if (!q.success) return sendValidationError(res, q.error.issues);
    try {
      res.json(withActiveLlmMode(deps.repository.buildUiStateSnapshot(q.data.threadId)));
    } catch (err) {
      sendDomainError(res, err);
    }
  });

  app.get('/api/catalog', (_req: Request, res: Response) => {
    const fixture = loadSourcingFixture();
    res.json({
      materials: fixture.materialCatalog,
      presets: fixture.sourcingPresets,
      defaultSourcingRequest: fixture.defaultSourcingRequest,
    });
  });

  app.post('/api/requests', (req: Request, res: Response) => {
    const body = RequestCreateSchema.safeParse(req.body);
    if (!body.success) return sendValidationError(res, body.error.issues);
    try {
      if (body.data.workflowMode === 'RECOVERY') {
        // The disrupted-order request is pre-seeded and never overwritten from the browser.
        res.json({ request: deps.repository.getActiveRequest(SEEDED_REQUEST_ID), threadId: null, workflowMode: 'RECOVERY' });
        return;
      }
      const overrides = { ...(body.data.request ?? {}) };
      const id = overrides.id ?? `req-sourcing-${randomUUID().slice(0, 8)}`;
      const request = buildSourcingRequest({ ...overrides, id }, body.data.presetId);
      upsertSourcingRequest(deps.db, request, (deps.now?.() ?? new Date()).toISOString());
      res.status(201).json({ request, threadId: `thread-${id}`, workflowMode: 'SOURCING' });
    } catch (err) {
      sendDomainError(res, err);
    }
  });

  app.post('/api/dev/scenario', async (req: Request, res: Response) => {
    const body = ScenarioSchema.safeParse(req.body);
    if (!body.success) return sendValidationError(res, body.error.issues);
    try {
      if (body.data.budgetCents !== undefined) {
        deps.db
          .prepare('UPDATE requests SET budget_cents = ?, updated_at = ? WHERE id = ?')
          .run(body.data.budgetCents, (deps.now?.() ?? new Date()).toISOString(), SEEDED_REQUEST_ID);
        deps.repository.appendAuditLog({
          runId: 'dev',
          actorType: 'user',
          actorId: 'demo-operator',
          eventType: 'DEV_SCENARIO_BUDGET',
          summary: `Q&A scenario: PO-1042 budget set to €${(body.data.budgetCents / 100).toLocaleString('en-US')}`,
          redactedPayload: { budgetCents: body.data.budgetCents },
        });
      }
      let peerOverride: 'forwarded' | 'unreachable' | 'skipped' = 'skipped';
      if (body.data.peerBMaxT !== undefined) {
        deps.applyLocalScenario?.({ peerBMaxT: body.data.peerBMaxT });
        peerOverride =
          body.data.peerBMaxT === null
            ? await postToPeer('B', '/dev/reset', {})
            : await postToPeer('B', '/dev/override', { lotMaxT: body.data.peerBMaxT });
      }
      let scenarioOverride: Record<SupplierId, 'forwarded' | 'unreachable'> | 'skipped' = 'skipped';
      if (body.data.scenarioId !== undefined) {
        const scenarioId = body.data.scenarioId;
        deps.applyLocalScenario?.({ scenarioId });
        const results = await Promise.all((['B', 'C', 'D'] as const).map(async (id) => [id, await postToPeer(id, '/dev/override', { scenarioId })] as const));
        scenarioOverride = Object.fromEntries(results) as Record<SupplierId, 'forwarded' | 'unreachable'>;
        deps.repository.appendAuditLog({
          runId: 'dev', actorType: 'user', actorId: 'demo-operator', eventType: 'DEV_SCENARIO_SELECTED',
          summary: `Demo scenario set to ${scenarioId} (applies to the next run)`, redactedPayload: { scenarioId },
        });
      }
      res.json({ request: deps.repository.getActiveRequest(SEEDED_REQUEST_ID), peerOverride, scenarioOverride });
    } catch (err) {
      sendDomainError(res, err);
    }
  });

  app.post('/api/dev/expire-offers', (req: Request, res: Response) => {
    const body = ThreadQuerySchema.safeParse(req.body);
    if (!body.success) return sendValidationError(res, body.error.issues);
    try {
      const before = deps.repository.buildUiStateSnapshot(body.data.threadId);
      if (!before.runId) {
        res.status(409).json({ error: 'NO_ACTIVE_RUN', message: 'This thread has no run with offers to expire' });
        return;
      }
      const result = simulateQuoteExpiryInDb(deps.db, before.runId, (deps.now?.() ?? new Date()).getTime());
      deps.repository.appendAuditLog({
        runId: before.runId,
        planId: before.planId,
        actorType: 'user',
        actorId: 'demo-operator',
        eventType: 'DEV_SIMULATE_QUOTE_EXPIRY',
        summary: `Simulated quote expiry: ${result.updatedOffers} offer(s) now expired at ${result.expiredAtIso}`,
        redactedPayload: result,
      });
      res.json({ ...result, state: deps.repository.buildUiStateSnapshot(body.data.threadId) });
    } catch (err) {
      sendDomainError(res, err);
    }
  });

  app.post('/api/dev/reset', async (_req: Request, res: Response) => {
    try {
      resetToSeededRecoveryState(deps.db, (deps.now?.() ?? new Date()).toISOString());
      deps.resetLocalScenario?.();
      const results = await Promise.all((['B', 'C', 'D'] as const).map(async (id) => [id, await postToPeer(id, '/dev/reset', {})] as const));
      // `peerReset` keeps its original string contract (#12); per-peer detail lives in `peerResets`.
      const allForwarded = results.every(([, r]) => r === 'forwarded');
      res.json({ ok: true, peerReset: allForwarded ? 'forwarded' : 'unreachable', peerResets: Object.fromEntries(results) });
    } catch (err) {
      sendDomainError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // Continuum decision endpoints (#49): selection, preferences, confirmation, simulated replay
  // ---------------------------------------------------------------------------

  app.get('/api/suppliers', (req: Request, res: Response) => {
    const threadId = typeof req.query.threadId === 'string' ? req.query.threadId : undefined;
    try {
      const requestId = threadId ? deps.repository.buildUiStateSnapshot(threadId).request.id : SEEDED_REQUEST_ID;
      res.json({ profiles: loadSupplierProfiles(), preferences: readBuyerPreferences(deps.db, requestId), syntheticHistory: true });
    } catch (err) {
      sendDomainError(res, err);
    }
  });

  app.post('/api/runs/:threadId/select-candidate', (req: Request, res: Response) => {
    const params = ThreadParamSchema.safeParse(req.params);
    const body = SelectCandidateSchema.safeParse(req.body);
    if (!params.success) return sendValidationError(res, params.error.issues);
    if (!body.success) return sendValidationError(res, body.error.issues);
    if (!deps.repository.selectDecisionCandidate) {
      res.status(501).json({ error: 'WORKFLOW_ACTION_UNSUPPORTED', message: 'Candidate selection is not available' });
      return;
    }
    try {
      const state = deps.repository.selectDecisionCandidate({
        threadId: params.data.threadId,
        decisionSetId: body.data.decisionSetId,
        candidateId: body.data.candidateId,
        expectedRevision: body.data.expectedRevision,
        actorId: body.data.actorId ?? 'buyer',
      });
      res.json({ state });
    } catch (err) {
      sendDomainError(res, err);
    }
  });

  // Deterministic re-rank only: zero LLM calls and zero A2A traffic, ever.
  app.post('/api/preferences', (req: Request, res: Response) => {
    const body = PreferencesSchema.safeParse(req.body);
    if (!body.success) return sendValidationError(res, body.error.issues);
    try {
      const preferences = applyBuyerPreferencesToThread(deps.db, {
        ...(body.data.threadId ? { threadId: body.data.threadId } : {}),
        preferences: { favoriteSupplierIds: body.data.favoriteSupplierIds, trustedOnly: body.data.trustedOnly ?? false },
        nowIso: (deps.now?.() ?? new Date()).toISOString(),
      });
      res.json({ preferences, state: body.data.threadId ? deps.repository.buildUiStateSnapshot(body.data.threadId) : null });
    } catch (err) {
      sendDomainError(res, err);
    }
  });

  const confirmationsInFlight = new Set<string>();
  app.post('/api/runs/:threadId/confirm-candidate', async (req: Request, res: Response) => {
    const params = ThreadParamSchema.safeParse(req.params);
    const body = ConfirmCandidateSchema.safeParse(req.body);
    if (!params.success) return sendValidationError(res, params.error.issues);
    if (!body.success) return sendValidationError(res, body.error.issues);
    if (!deps.workflow?.confirmCandidate) {
      res.status(501).json({ error: 'WORKFLOW_ACTION_UNSUPPORTED', message: 'The configured workflow cannot confirm alternatives yet' });
      return;
    }
    const threadId = params.data.threadId;
    if (confirmationsInFlight.has(threadId)) {
      res.status(409).json({ error: 'CONFIRMATION_IN_FLIGHT', message: 'A confirmation for this run is already in progress' });
      return;
    }
    confirmationsInFlight.add(threadId);
    try {
      const result = await deps.workflow.confirmCandidate({
        threadId,
        candidateId: body.data.candidateId,
        expectedRevision: body.data.expectedRevision,
        actorId: body.data.actorId ?? 'buyer',
        actorRole: body.data.actorRole ?? 'Achizitor',
        peerUrls: deps.peerUrls,
      });
      res.json({ state: result.state, status: result.status, summary: result.summary });
    } catch (err) {
      sendDomainError(res, err);
    } finally {
      confirmationsInFlight.delete(threadId);
    }
  });

  app.post('/api/dev/regulatory-replay', async (req: Request, res: Response) => {
    const body = RegulatoryReplaySchema.safeParse(req.body);
    if (!body.success) return sendValidationError(res, body.error.issues);
    if (!deps.workflow?.replayRegulatoryUpdate) {
      res.status(501).json({ error: 'WORKFLOW_ACTION_UNSUPPORTED', message: 'The configured workflow cannot replay regulatory updates yet' });
      return;
    }
    try {
      const result = await deps.workflow.replayRegulatoryUpdate({
        threadId: body.data.threadId,
        ...(body.data.updateId ? { updateId: body.data.updateId } : {}),
        actorId: 'demo-operator',
        peerUrls: deps.peerUrls,
      });
      res.json({ state: result.state, status: result.status, summary: result.summary, simulated: true });
    } catch (err) {
      sendDomainError(res, err);
    }
  });

  // Manual on-demand EUR-Lex OJ-L RSS check (#52): bounded timeout, read-only, automatic local-catalog fallback.
  app.post('/api/compliance/check-eurlex-updates', async (req: Request, res: Response) => {
    const body = EurLexCheckSchema.safeParse(req.body ?? {});
    if (!body.success) return sendValidationError(res, body.error.issues);
    try {
      const result = await checkEurLexRssUpdates({
        fetchImpl,
        ...(deps.eurLexFeedUrl ? { feedUrl: deps.eurLexFeedUrl } : {}),
        ...(deps.now ? { now: deps.now } : {}),
        catalogMetadata: catalogMetadata(),
        ...(deps.summarizeEurLex ? { summarize: deps.summarizeEurLex } : {}),
      });
      const snapshot = body.data.threadId
        ? (() => {
            try {
              return deps.repository.buildUiStateSnapshot(body.data.threadId);
            } catch {
              return null;
            }
          })()
        : null;
      deps.repository.appendAuditLog({
        runId: snapshot?.runId ?? 'compliance',
        planId: snapshot?.planId ?? null,
        actorType: 'user',
        actorId: 'demo-operator',
        eventType: 'EURLEX_RSS_CHECK',
        summary: result.summary,
        redactedPayload: {
          sourceMode: result.sourceMode,
          checkedAt: result.checkedAt,
          feedUrl: result.feedUrl,
          totalItemsScanned: result.totalItemsScanned,
          deduplicatedCount: result.deduplicatedCount,
          relevantCount: result.relevantCount,
          autoRulesCreated: result.autoRulesCreated,
          ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
        },
      });
      res.json(result);
    } catch (err) {
      sendDomainError(res, err);
    }
  });

  app.post('/api/assistant/ask', async (req: Request, res: Response) => {
    if (!deps.assistant) {
      res.status(503).json({ available: false, reason: 'ASSISTANT_UNAVAILABLE' });
      return;
    }
    const body = AssistantAskSchema.safeParse(req.body);
    if (!body.success) return sendValidationError(res, body.error.issues);
    try {
      const state = withActiveLlmMode(deps.repository.buildUiStateSnapshot(body.data.threadId));
      const answer = await deps.assistant.ask({ request: body.data, state });
      // The assistant is strictly read-only whatever the implementation claims.
      res.json({ ...answer, readOnly: true });
    } catch {
      res.status(503).json({ available: false, reason: 'ASSISTANT_UNAVAILABLE' });
    }
  });
}
