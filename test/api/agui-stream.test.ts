import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpAgent, type BaseEvent } from '@ag-ui/client';
import type { CarbonClearUiState, ContextualAssistantPort } from '@carbonclear/shared';
import { openDatabase } from '../../apps/api/src/db/connection.js';
import { createRepository } from '../../apps/api/src/db/repository.js';
import { seedRecoveryBaseline } from '../../apps/api/src/db/seed.js';
import { createApiApp } from '../../apps/api/src/index.js';
import { createMockContextualAssistant, createMockRecoveryWorkflow } from '../../apps/api/src/routes/mock-ports.js';
import {
  actorIdForRole,
  applyAgUiEvent,
  buildIdempotencyKey,
  newId,
  parseClarification,
  type RunViewState,
} from '../../apps/web/src/state/useCarbonClearRun.js';

/**
 * #14 AG-UI 1.0 integration: real @ag-ui/client HttpAgent ↔ Express SSE ↔ SQLite, against the mock workflow.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */

const NOMINAL_NOTICE =
  'Alertă furnizor #1042 (Ucraina): linia de laminare aferentă PO #1042 (500 t) s-a oprit complet. Confirmarea semnată de eliberare integrală (REL-UA-1042-SIGNED) este atașată.';
const AMBIGUOUS_NOTICE = 'Zvon neconfirmat: fabrica pentru PO #1042 ar putea avea întârzieri. Nu avem confirmare scrisă.';

interface Harness {
  base: string;
  db: ReturnType<typeof openDatabase>;
  close: () => Promise<void>;
}

const servers: Harness[] = [];

afterEach(async () => {
  while (servers.length > 0) await servers.pop()!.close();
});

async function startServer(opts: { assistant?: ContextualAssistantPort | null } = {}): Promise<Harness> {
  const db = openDatabase(':memory:');
  seedRecoveryBaseline(db);
  const repository = createRepository(db);
  const workflow = createMockRecoveryWorkflow({ persistence: repository });
  const app = createApiApp({
    db,
    repository,
    workflow,
    workflowProvider: 'mock',
    llmMode: 'REPLAY',
    assistant: opts.assistant === undefined ? createMockContextualAssistant() : opts.assistant,
    peerUrls: { B: 'http://127.0.0.1:9', C: 'http://127.0.0.1:9', D: 'http://127.0.0.1:9' },
    applyLocalScenario: (p) => workflow.setScenario(p),
    resetLocalScenario: () => workflow.resetScenario(),
    fetchImpl: async () => {
      throw new Error('peers offline in tests');
    },
  });
  const server: Server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const harness: Harness = {
    base: `http://127.0.0.1:${port}`,
    db,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
  servers.push(harness);
  return harness;
}

async function runAgent(h: Harness, threadId: string, params: Parameters<HttpAgent['runAgent']>[0]) {
  const agent = new HttpAgent({ url: `${h.base}/ag-ui/run`, threadId, headers: { Accept: 'text/event-stream' } });
  const events: BaseEvent[] = [];
  let view: RunViewState = { state: null, pendingInterrupt: null, runError: null };
  let error: unknown = null;
  try {
    await agent.runAgent({ runId: newId('run'), ...params }, {
      onEvent: ({ event }) => {
        events.push(event);
        view = applyAgUiEvent(view, event);
      },
    });
  } catch (err) {
    error = err;
  }
  return { events, view, error, types: events.map((e) => e.type) };
}

async function getState(h: Harness, threadId: string): Promise<CarbonClearUiState> {
  const r = await fetch(`${h.base}/api/state?threadId=${encodeURIComponent(threadId)}`);
  expect(r.status).toBe(200);
  return (await r.json()) as CarbonClearUiState;
}

async function post(h: Harness, path: string, body: unknown) {
  const r = await fetch(`${h.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as Record<string, any> };
}

function localOrderCount(h: Harness): number {
  return (h.db.prepare(`SELECT COUNT(*) AS n FROM orders WHERE status = 'CREATED_LOCAL'`).get() as { n: number }).n;
}

function approvalResume(view: RunViewState, role: 'Achizitor' | 'Aprobator financiar', decision: 'APPROVED' | 'REJECTED' = 'APPROVED') {
  const pending = view.pendingInterrupt!;
  const actorId = actorIdForRole(role);
  return {
    resume: [
      {
        interruptId: pending.id,
        status: 'resolved' as const,
        payload: {
          decision,
          idempotencyKey: buildIdempotencyKey(pending.planId!, pending.revision!, decision, actorId),
          actorId,
          actorRole: role,
          expectedRevision: pending.revision!,
          expectedPlanHash: pending.planHash!,
        },
      },
    ],
    forwardedProps: { actorRole: role, actorId },
  };
}

const recoveryParams = (notice = NOMINAL_NOTICE) => ({
  forwardedProps: { workflowMode: 'RECOVERY', rawNotice: notice, actorRole: 'Achizitor', actorId: 'demo-achizitor' },
});

describe('#14 AG-UI 1.0 SSE round-trip with the real @ag-ui/client HttpAgent (Claude 1 Pro)', () => {
  it('streams RUN_STARTED → STEP_* → TOOL_CALL_* → STATE_SNAPSHOT → RUN_FINISHED(interrupt) for PO #1042', async () => {
    const h = await startServer();
    const run = await runAgent(h, 'thread-a', recoveryParams());

    expect(run.error).toBeNull();
    expect(run.types[0]).toBe('RUN_STARTED');
    expect(run.types.at(-1)).toBe('RUN_FINISHED');
    for (const t of ['STEP_STARTED', 'STEP_FINISHED', 'TOOL_CALL_START', 'TOOL_CALL_ARGS', 'TOOL_CALL_END', 'TOOL_CALL_RESULT', 'STATE_SNAPSHOT', 'CUSTOM']) {
      expect(run.types).toContain(t);
    }
    const steps = run.events.filter((e) => e.type === 'STEP_STARTED').map((e) => (e as unknown as { stepName: string }).stepName);
    expect(steps).toEqual(['DIAGNOSING', 'DISCOVERY', 'OPTIMIZING', 'BARGAINING', 'OPTIMIZING', 'REVALIDATING', 'AWAITING_APPROVAL']);

    expect(run.view.pendingInterrupt).toMatchObject({ reason: 'hitl_plan_approval', requiredRole: 'Aprobator financiar', landedCostCents: 37700000 });
    expect(run.view.state?.winningPlan?.planKey).toBe('B1+C2');
    expect(run.view.state?.netEconomicBenefitVsACents).toBe(28800000);
    expect(run.view.state?.negotiatedSavingsCents).toBe(800000);
    expect(run.view.state?.a2aTranscript.every((t) => t.leakCheckPassed)).toBe(true);
    expect(JSON.stringify(run.view.state?.a2aTranscript.filter((t) => t.direction === 'OUTBOUND').map((t) => t.redactedPayload))).not.toMatch(/budget|38000000|downtime/i);
  });

  it('survives a reload: GET /api/state restores the interrupt, Achizitor gets ROLE_LIMIT_EXCEEDED, Aprobator financiar commits 2 POs', async () => {
    const h = await startServer();
    const first = await runAgent(h, 'thread-b', recoveryParams());

    // Simulated F5: a brand-new client only knows the threadId.
    const reloaded = await getState(h, 'thread-b');
    expect(reloaded.pendingInterrupt).toEqual(first.view.pendingInterrupt);
    expect(reloaded.timeline.map((t) => t.id)).toEqual(first.view.state!.timeline.map((t) => t.id));
    const view: RunViewState = { state: reloaded, pendingInterrupt: reloaded.pendingInterrupt, runError: null };

    const buyer = await runAgent(h, 'thread-b', approvalResume(view, 'Achizitor'));
    expect(buyer.view.runError?.code).toBe('ROLE_LIMIT_EXCEEDED');
    expect(localOrderCount(h)).toBe(0);

    const cfo = await runAgent(h, 'thread-b', approvalResume(view, 'Aprobator financiar'));
    expect(cfo.error).toBeNull();
    expect(cfo.types.at(-1)).toBe('RUN_FINISHED');
    expect(cfo.view.pendingInterrupt).toBeNull();
    expect(cfo.view.state?.createdLocalOrders.map((o) => o.orderCode)).toEqual(['PO-1042-R1-1', 'PO-1042-R1-2']);

    const afterReload = await getState(h, 'thread-b');
    expect(afterReload.workflowState).toBe('COMMITTED_LOCAL');
    expect(afterReload.pendingInterrupt).toBeNull();
    expect(afterReload.createdLocalOrders).toHaveLength(2);
    expect(afterReload.initialOrder?.status).toBe('RECOVERY_AUTHORIZED_LOCAL');
    expect(afterReload.timeline.at(-1)).toMatchObject({ step: 'COMMITTED_LOCAL', status: 'done' });

    // Network retry of the very same approval after the commit replays safely (no duplicate POs).
    const retry = await runAgent(h, 'thread-b', approvalResume(view, 'Aprobator financiar'));
    expect(retry.view.runError).toBeNull();
    expect(localOrderCount(h)).toBe(2);
  });

  it('cancelling the approval dialog decides nothing: the interrupt stays pending', async () => {
    const h = await startServer();
    const first = await runAgent(h, 'thread-c', recoveryParams());
    const cancel = await runAgent(h, 'thread-c', { resume: [{ interruptId: first.view.pendingInterrupt!.id, status: 'cancelled' }] });
    expect(cancel.view.pendingInterrupt?.id).toBe(first.view.pendingInterrupt!.id);
    expect((await getState(h, 'thread-c')).workflowState).toBe('AWAITING_APPROVAL');
    expect(localOrderCount(h)).toBe(0);
  });

  it('asks for clarification on an ambiguous notice and resumes the workflow with human-confirmed release evidence', async () => {
    const h = await startServer();
    const first = await runAgent(h, 'thread-d', recoveryParams(AMBIGUOUS_NOTICE));
    expect(first.view.pendingInterrupt).toMatchObject({ reason: 'needs_clarification' });
    expect(first.view.state?.workflowState).toBe('NEEDS_CLARIFICATION');
    expect(first.view.state?.offers).toHaveLength(0); // no supplier was contacted

    const payload = parseClarification('Confirmăm în scris: 500 t eliberate, referința REL-UA-1042-SIGNED.', 0);
    expect(payload).toMatchObject({ confirmedReleasedQtyT: 500, releaseReference: 'REL-UA-1042-SIGNED' });
    const resumed = await runAgent(h, 'thread-d', { resume: [{ interruptId: first.view.pendingInterrupt!.id, status: 'resolved', payload }] });
    expect(resumed.view.pendingInterrupt).toMatchObject({ reason: 'hitl_plan_approval', landedCostCents: 37700000 });
  });

  it('POST /api/dev/expire-offers invalidates the pending approval through the single-clock path (QUOTE_EXPIRED)', async () => {
    const h = await startServer();
    const first = await runAgent(h, 'thread-e', recoveryParams());
    const expired = await post(h, '/api/dev/expire-offers', { threadId: 'thread-e' });
    expect(expired.status).toBe(200);
    expect(expired.body.updatedOffers).toBeGreaterThan(0);

    const cfo = await runAgent(h, 'thread-e', approvalResume(first.view, 'Aprobator financiar'));
    expect(cfo.view.runError?.code).toBe('QUOTE_EXPIRED');
    expect(localOrderCount(h)).toBe(0);
  });

  it('rejects malformed runs: invalid body → 400, recovery without a notice → RUN_ERROR NOTICE_REQUIRED', async () => {
    const h = await startServer();
    const bad = await post(h, '/ag-ui/run', { hello: 'world' });
    expect(bad.status).toBe(400);
    const noNotice = await runAgent(h, 'thread-f', { forwardedProps: { workflowMode: 'RECOVERY' } });
    expect(noNotice.view.runError?.code).toBe('NOTICE_REQUIRED');
  });
});

describe('#14 REST, catalog, sourcing, Q&A scenarios & assistant (Claude 1 Pro)', () => {
  it('GET /api/health reports SQLite, peer reachability (non-blocking), workflow provider and assistant availability', async () => {
    const h = await startServer();
    const r = await fetch(`${h.base}/api/health`);
    const body = (await r.json()) as Record<string, any>;
    expect(body).toMatchObject({ ok: true, sqlite: 'ok', workflowProvider: 'mock', llmMode: 'REPLAY', assistantAvailable: true });
    expect(body.peers.B.reachable).toBe(false);
  });

  it('validates CN codes against /api/catalog and never fabricates offers for unsupported materials', async () => {
    const h = await startServer();
    const catalog = (await (await fetch(`${h.base}/api/catalog`)).json()) as { materials: Array<{ cnCode: string; supported: boolean }> };
    expect(catalog.materials.find((m) => m.cnCode === '72083800')?.supported).toBe(true);
    expect(catalog.materials.find((m) => m.cnCode === '76061220')?.supported).toBe(false);

    const rejected = await post(h, '/api/requests', { workflowMode: 'SOURCING', request: { cnCode: '76061220', requiredQtyT: 200 } });
    expect(rejected.status).toBe(422);
    expect(rejected.body.error).toBe('CATALOG_MATERIAL_UNSUPPORTED');
    expect((h.db.prepare(`SELECT COUNT(*) AS n FROM requests WHERE workflow_mode = 'SOURCING'`).get() as { n: number }).n).toBe(0);
    expect((h.db.prepare('SELECT COUNT(*) AS n FROM offers').get() as { n: number }).n).toBe(0);

    const invalid = await post(h, '/api/requests', { workflowMode: 'SOURCING', request: { cnCode: 'steel' } });
    expect(invalid.status).toBe(400);
  });

  it('runs initial SOURCING on its own thread end-to-end without a fabricated benchmark, then commits POs with no parent', async () => {
    const h = await startServer();
    const created = await post(h, '/api/requests', { workflowMode: 'SOURCING', request: { requiredQtyT: 500, destinationRegion: 'EU-DE-Munich' } });
    expect(created.status).toBe(201);
    const { request, threadId } = created.body as { request: { id: string }; threadId: string };
    expect(request.id).toMatch(/^req-sourcing-/);

    const run = await runAgent(h, threadId, { forwardedProps: { workflowMode: 'SOURCING', requestId: request.id, actorRole: 'Achizitor' } });
    expect(run.view.state).toMatchObject({ workflowMode: 'SOURCING', benchmarkA: null, netEconomicBenefitVsACents: null, initialOrder: null });
    expect(run.view.pendingInterrupt?.reason).toBe('hitl_plan_approval');

    const cfo = await runAgent(h, threadId, approvalResume(run.view, 'Aprobator financiar'));
    expect(cfo.view.state?.createdLocalOrders.every((o) => o.parentOrderId === null)).toBe(true);
    const po = h.db.prepare(`SELECT status FROM orders WHERE id = 'ord-po-1042'`).get() as { status: string };
    expect(po.status).toBe('CONFIRMED'); // seeded recovery order untouched by sourcing
  });

  it('Q&A switches: €370k budget selects B1+C1; Peer B max 150 t yields zero continuity plans and the C1+D1 fallback', async () => {
    const h = await startServer();
    const budget = await post(h, '/api/dev/scenario', { budgetCents: 37000000 });
    expect(budget.status).toBe(200);
    const low = await runAgent(h, 'thread-q1', recoveryParams());
    expect(low.view.state?.winningPlan).toMatchObject({ planKey: 'B1+C1', landedCostCents: 36950000, downtimeDays: 2 });

    await post(h, '/api/dev/reset', {});
    const cap = await post(h, '/api/dev/scenario', { peerBMaxT: 150 });
    expect(cap.body.peerOverride).toBe('unreachable');
    const capped = await runAgent(h, 'thread-q2', recoveryParams());
    expect(capped.view.state?.evaluatedPlans.filter((p) => !p.isBenchmark && p.continuity)).toHaveLength(0);
    expect(capped.view.state?.winningPlan).toMatchObject({ planKey: 'C1+D1_300_200', landedCostCents: 35150000, downtimeDays: 3 });
  });

  it('POST /api/dev/reset restores the pristine seeded PO-1042 state', async () => {
    const h = await startServer();
    const first = await runAgent(h, 'thread-r', recoveryParams());
    await runAgent(h, 'thread-r', approvalResume(first.view, 'Aprobator financiar'));
    expect(localOrderCount(h)).toBe(2);

    const reset = await post(h, '/api/dev/reset', {});
    expect(reset.body).toMatchObject({ ok: true });
    expect(localOrderCount(h)).toBe(0);
    const fresh = await getState(h, 'thread-new');
    expect(fresh).toMatchObject({ workflowState: 'DETECTED', pendingInterrupt: null });
    expect(fresh.initialOrder?.status).toBe('CONFIRMED');
  });

  it('POST /api/assistant/ask answers read-only with citations, and degrades to 503 when unconfigured', async () => {
    const h = await startServer();
    await runAgent(h, 'thread-s', recoveryParams());
    const ok = await post(h, '/api/assistant/ask', { threadId: 'thread-s', question: 'Why did B+C2 beat B+D1?' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ readOnly: true, mode: 'REPLAY' });
    expect(ok.body.answer).toMatch(/B1\+C2/);
    expect(ok.body.citations.length).toBeGreaterThan(0);

    const off = await startServer({ assistant: null });
    const unavailable = await post(off, '/api/assistant/ask', { threadId: 'thread-s', question: 'What is happening right now?' });
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toEqual({ available: false, reason: 'ASSISTANT_UNAVAILABLE' });
    const health = (await (await fetch(`${off.base}/api/health`)).json()) as { assistantAvailable: boolean };
    expect(health.assistantAvailable).toBe(false);
  });
});
