import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import type { ContextualAssistantPort, PersistencePort, SupplierId } from '@carbonclear/shared';
import { simulateQuoteExpiryInDb } from '../orchestrator/expiry.js';
import {
  buildSourcingRequest,
  loadSourcingFixture,
  resetToSeededRecoveryState,
  SEEDED_REQUEST_ID,
  upsertSourcingRequest,
} from '../db/seed.js';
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
  /** Local scenario hook (mock workflow); live peers receive the override over HTTP instead. */
  applyLocalScenario?: (patch: { peerBMaxT: number | null }) => void;
  resetLocalScenario?: () => void;
  fetchImpl?: typeof fetch;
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

const ScenarioSchema = z
  .object({
    budgetCents: z.number().int().positive().max(1_000_000_000).optional(),
    peerBMaxT: z.number().int().min(50).max(200).multipleOf(50).nullable().optional(),
  })
  .refine((v) => v.budgetCents !== undefined || v.peerBMaxT !== undefined, 'Provide budgetCents and/or peerBMaxT');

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

  app.get('/api/state', (req: Request, res: Response) => {
    const q = ThreadQuerySchema.safeParse(req.query);
    if (!q.success) return sendValidationError(res, q.error.issues);
    try {
      res.json(deps.repository.buildUiStateSnapshot(q.data.threadId));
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
      res.json({ request: deps.repository.getActiveRequest(SEEDED_REQUEST_ID), peerOverride });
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
      const peerReset = await postToPeer('B', '/dev/reset', {});
      res.json({ ok: true, peerReset });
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
      const state = deps.repository.buildUiStateSnapshot(body.data.threadId);
      const answer = await deps.assistant.ask({ request: body.data, state });
      // The assistant is strictly read-only whatever the implementation claims.
      res.json({ ...answer, readOnly: true });
    } catch {
      res.status(503).json({ available: false, reason: 'ASSISTANT_UNAVAILABLE' });
    }
  });
}
