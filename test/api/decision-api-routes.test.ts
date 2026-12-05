import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpAgent, type BaseEvent } from '@ag-ui/client';
import type { CarbonClearUiState, DecisionCandidateDto } from '@carbonclear/shared';
import { openDatabase } from '../../apps/api/src/db/connection.js';
import { createRepository } from '../../apps/api/src/db/repository.js';
import { seedRecoveryBaseline } from '../../apps/api/src/db/seed.js';
import { createApiApp } from '../../apps/api/src/index.js';
import { createMockRecoveryWorkflow, type MockRecoveryWorkflow } from '../../apps/api/src/routes/mock-ports.js';
import { actorIdForRole, applyAgUiEvent, approvalCandidate, buildIdempotencyKey, newId, type RunViewState } from '../../apps/web/src/state/useCarbonClearRun.js';

/**
 * #49 Continuum decision transport: candidate selection, preferences (zero A2A/LLM), favorite confirmation
 * with in-flight lock, simulated regulatory replay, all-peer scenario/reset and candidate-bound AG-UI approval.
 * Owned by Claude 1 Pro (Lane B — Decision Integrity & Application).
 */

const NOTICE = 'PO #1042: mill stopped, 500 t unshipped. Signed release REL-UA-1042-SIGNED attached.';

interface Harness {
  base: string;
  db: ReturnType<typeof openDatabase>;
  workflow: MockRecoveryWorkflow;
  calls: { fetch: string[]; confirm: number; replay: number };
  close: () => Promise<void>;
}
const servers: Harness[] = [];
afterEach(async () => {
  while (servers.length) await servers.pop()!.close();
});

async function start(opts: { slowConfirmMs?: number } = {}): Promise<Harness> {
  const db = openDatabase(':memory:');
  seedRecoveryBaseline(db);
  const repository = createRepository(db);
  const workflow = createMockRecoveryWorkflow({ persistence: repository });
  const calls = { fetch: [] as string[], confirm: 0, replay: 0 };
  const instrumented = {
    ...workflow,
    confirmCandidate: async (input: Parameters<MockRecoveryWorkflow['confirmCandidate']>[0]) => {
      calls.confirm += 1;
      if (opts.slowConfirmMs) await new Promise((r) => setTimeout(r, opts.slowConfirmMs));
      return workflow.confirmCandidate(input);
    },
    replayRegulatoryUpdate: async (input: Parameters<MockRecoveryWorkflow['replayRegulatoryUpdate']>[0]) => {
      calls.replay += 1;
      return workflow.replayRegulatoryUpdate(input);
    },
  };
  const app = createApiApp({
    db,
    repository,
    workflow: instrumented,
    workflowProvider: 'mock',
    llmMode: 'REPLAY',
    assistant: null,
    peerUrls: { B: 'http://peer-b', C: 'http://peer-c', D: 'http://peer-d' },
    applyLocalScenario: (p) => workflow.setScenario(p),
    resetLocalScenario: () => workflow.resetScenario(),
    fetchImpl: async (url) => {
      calls.fetch.push(String(url));
      return new Response('{}', { status: 200 });
    },
  });
  const server: Server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const h: Harness = {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    db,
    workflow,
    calls,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
  servers.push(h);
  return h;
}

async function post(h: Harness, path: string, body: unknown) {
  const r = await fetch(`${h.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as Record<string, any> };
}
async function getState(h: Harness, threadId: string): Promise<CarbonClearUiState> {
  return (await (await fetch(`${h.base}/api/state?threadId=${threadId}`)).json()) as CarbonClearUiState;
}
async function runAgent(h: Harness, threadId: string, params: Parameters<HttpAgent['runAgent']>[0]) {
  const agent = new HttpAgent({ url: `${h.base}/ag-ui/run`, threadId, headers: { Accept: 'text/event-stream' } });
  let view: RunViewState = { state: null, pendingInterrupt: null, runError: null };
  await agent.runAgent({ runId: newId('run'), ...params }, { onEvent: ({ event }: { event: BaseEvent }) => { view = applyAgUiEvent(view, event); } }).catch(() => undefined);
  return view;
}
async function recover(h: Harness, threadId: string, scenarioId?: 'v4_frozen' | 'demo_recovery_compliance' | 'demo_restricted_origin') {
  if (scenarioId) await post(h, '/api/dev/scenario', { scenarioId });
  return runAgent(h, threadId, { forwardedProps: { rawNotice: NOTICE, actorRole: 'Achizitor' } });
}
const byKey = (s: CarbonClearUiState, planKey: string) => s.decisionSet!.candidates.find((c) => c.planKey === planKey)!;
const localOrders = (h: Harness) =>
  h.db.prepare(`SELECT route_id FROM orders WHERE status = 'CREATED_LOCAL' ORDER BY route_id`).all() as Array<{ route_id: string }>;
const a2aRows = (h: Harness) => (h.db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE event_type LIKE 'A2A_%'`).get() as { n: number }).n;

function resumeFor(state: CarbonClearUiState, candidate: DecisionCandidateDto, overrides: Record<string, unknown> = {}) {
  const actorId = actorIdForRole('Aprobator financiar');
  return {
    resume: [{
      interruptId: state.pendingInterrupt!.id,
      status: 'resolved' as const,
      payload: {
        decision: 'APPROVED', actorId, actorRole: 'Aprobator financiar', expectedRevision: state.revision, expectedPlanHash: candidate.planHash,
        idempotencyKey: buildIdempotencyKey(state.planId!, state.revision, 'APPROVED', actorId, candidate.candidateId),
        decisionSetId: state.decisionSet!.decisionSetId, selectedCandidateId: candidate.candidateId,
        expectedComplianceSnapshotHash: state.decisionSet!.complianceSnapshotHash, ...overrides,
      },
    }],
  };
}

describe('#49 candidate selection & candidate-bound AG-UI approval', () => {
  it('persists the selected candidate server-side and GET /api/state returns the same selection', async () => {
    const h = await start();
    const run = await recover(h, 'thread-sel', 'demo_recovery_compliance');
    const alt = byKey(run.state!, 'B1+D1');
    const res = await post(h, '/api/runs/thread-sel/select-candidate', { decisionSetId: run.state!.decisionSet!.decisionSetId, candidateId: alt.candidateId, expectedRevision: run.state!.revision });
    expect(res.status).toBe(200);
    expect(res.body.state.selectedCandidateId).toBe(alt.candidateId);
    const reloaded = await getState(h, 'thread-sel');
    expect(reloaded.selectedCandidateId).toBe(alt.candidateId);
    expect(reloaded.pendingInterrupt).toMatchObject({ selectedCandidateId: alt.candidateId, planHash: alt.planHash });
    expect(approvalCandidate(reloaded)?.candidateId).toBe(alt.candidateId);
  });

  it('AG-UI resume commits ONLY the selected candidate and rejects stale bindings with structured RUN_ERROR codes', async () => {
    const h = await start();
    const run = await recover(h, 'thread-hitl', 'demo_recovery_compliance');
    const state = run.state!;
    const alt = byKey(state, 'B1+D1');
    await post(h, '/api/runs/thread-hitl/select-candidate', { decisionSetId: state.decisionSet!.decisionSetId, candidateId: alt.candidateId, expectedRevision: state.revision });

    expect((await runAgent(h, 'thread-hitl', resumeFor(state, alt, { expectedRevision: state.revision + 1, idempotencyKey: 'k1' }))).runError?.code).toBe('PLAN_REVISION_STALE');
    expect((await runAgent(h, 'thread-hitl', resumeFor(state, alt, { expectedPlanHash: byKey(state, 'B1+C2').planHash, idempotencyKey: 'k2' }))).runError?.code).toBe('PLAN_REVISION_STALE');
    expect((await runAgent(h, 'thread-hitl', resumeFor(state, alt, { expectedComplianceSnapshotHash: 'stale', idempotencyKey: 'k3' }))).runError?.code).toBe('COMPLIANCE_STALE');
    expect(localOrders(h)).toHaveLength(0);

    const ok = await runAgent(h, 'thread-hitl', resumeFor(state, alt));
    expect(ok.runError).toBeNull();
    expect(localOrders(h).map((o) => o.route_id)).toEqual(['B1', 'D1']);
    expect((await getState(h, 'thread-hitl')).decisionSet).toMatchObject({ status: 'COMMITTED', committedCandidateId: alt.candidateId });
  });
});

describe('#49 preferences, confirmation lock & simulated regulatory replay', () => {
  it('favorite toggles persist and re-rank deterministically with zero A2A, zero LLM and zero workflow calls', async () => {
    const h = await start();
    await recover(h, 'thread-pref', 'v4_frozen');
    const before = { a2a: a2aRows(h), fetch: h.calls.fetch.length };
    const sequence: Array<Array<'B' | 'C' | 'D'>> = [['C'], ['C', 'D'], ['D'], [], ['C']];
    let last: Record<string, any> = {};
    for (const favoriteSupplierIds of sequence) last = (await post(h, '/api/preferences', { threadId: 'thread-pref', favoriteSupplierIds })).body;
    expect(last.preferences).toEqual({ favoriteSupplierIds: ['C'], trustedOnly: false });
    const state = last.state as CarbonClearUiState;
    expect(state.preferences?.favoriteSupplierIds).toEqual(['C']);
    expect(byKey(state, 'B1+C2').usesFavoriteSupplier).toBe(true);
    expect(byKey(state, 'B1+D1').usesFavoriteSupplier).toBe(false);
    expect({ a2a: a2aRows(h), fetch: h.calls.fetch.length, confirm: h.calls.confirm, replay: h.calls.replay }).toEqual({ ...before, confirm: 0, replay: 0 });
    expect((await (await fetch(`${h.base}/api/suppliers?threadId=thread-pref`)).json())).toMatchObject({ preferences: { favoriteSupplierIds: ['C'] }, syntheticHistory: true });
  });

  it('confirms an eligible indicative alternative, blocks duplicate concurrent clicks (409) and stale revisions', async () => {
    const h = await start({ slowConfirmMs: 80 });
    const run = await recover(h, 'thread-confirm', 'v4_frozen');
    const target = byKey(run.state!, 'C2+D1_300_200');
    expect(target.executable).toBe(false);

    const body = { candidateId: target.candidateId, expectedRevision: run.state!.revision };
    const [a, b] = await Promise.all([post(h, '/api/runs/thread-confirm/confirm-candidate', body), post(h, '/api/runs/thread-confirm/confirm-candidate', body)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((r) => r.status === 409)!.body.error).toBe('CONFIRMATION_IN_FLIGHT');
    const confirmed = [a, b].find((r) => r.status === 200)!.body;
    expect(confirmed.status).toBe('UPDATED');
    const updated = byKey(confirmed.state, 'C2+D1_300_200');
    expect(updated.executable).toBe(true);
    expect(confirmed.state.selectedCandidateId).toBe(updated.candidateId);

    const stale = await post(h, '/api/runs/thread-confirm/confirm-candidate', { ...body, expectedRevision: 99 });
    expect(stale).toMatchObject({ status: 409, body: { error: 'PLAN_REVISION_STALE' } });
  });

  it('simulated regulatory replay bumps the revision, invalidates the old approval and persists alerts for F5', async () => {
    const h = await start();
    const run = await recover(h, 'thread-replay', 'demo_recovery_compliance');
    const oldState = run.state!;
    const replay = await post(h, '/api/dev/regulatory-replay', { threadId: 'thread-replay' });
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ simulated: true, status: 'UPDATED', state: { revision: oldState.revision + 1 } });
    const reloaded = await getState(h, 'thread-replay');
    expect(reloaded.revision).toBe(oldState.revision + 1);
    expect(reloaded.regulatoryAlerts?.some((a) => a.simulated)).toBe(true);
    expect(byKey(reloaded, 'B1+D1').executable).toBe(false);

    const oldApproval = await runAgent(h, 'thread-replay', resumeFor(oldState, byKey(oldState, 'B1+C2')));
    expect(oldApproval.runError?.code).toMatch(/INTERRUPT_NOT_PENDING|PLAN_REVISION_STALE|PLAN_INTERRUPT_MISMATCH/);
    expect(localOrders(h)).toHaveLength(0);
  });

  it('restricted-origin scenario shows the blocked D plan as inspectable but never approvable', async () => {
    const h = await start();
    const run = await recover(h, 'thread-ru', 'demo_restricted_origin');
    const blocked = byKey(run.state!, 'B1+D1');
    expect(blocked).toMatchObject({ executable: false, complianceStatus: 'BLOCKED' });
    expect(run.state!.regulatoryAlerts?.[0]).toMatchObject({ resolutionStatus: 'BLOCKED', simulated: false });
    const confirm = await post(h, '/api/runs/thread-ru/confirm-candidate', { candidateId: blocked.candidateId, expectedRevision: run.state!.revision });
    expect(confirm).toMatchObject({ status: 409, body: { error: 'COMPLIANCE_BLOCKED' } });
  });
});

describe('#49 demo scenario & reset reach all three peers', () => {
  it('forwards scenario overrides and resets to B, C and D', async () => {
    const h = await start();
    const scenario = await post(h, '/api/dev/scenario', { scenarioId: 'demo_restricted_origin' });
    expect(scenario.body.scenarioOverride).toEqual({ B: 'forwarded', C: 'forwarded', D: 'forwarded' });
    expect(h.calls.fetch.filter((u) => u.endsWith('/dev/override')).sort()).toEqual(['http://peer-b/dev/override', 'http://peer-c/dev/override', 'http://peer-d/dev/override']);
    const reset = await post(h, '/api/dev/reset', {});
    expect(reset.body).toMatchObject({ peerReset: 'forwarded', peerResets: { B: 'forwarded', C: 'forwarded', D: 'forwarded' } });
    expect(h.calls.fetch.filter((u) => u.endsWith('/dev/reset'))).toHaveLength(3);
  });

  it('candidate-scoped idempotency keys differ per candidate but stay stable for an identical retry', () => {
    expect(buildIdempotencyKey('p', 1, 'APPROVED', 'a', 'c1')).toBe(buildIdempotencyKey('p', 1, 'APPROVED', 'a', 'c1'));
    expect(buildIdempotencyKey('p', 1, 'APPROVED', 'a', 'c1')).not.toBe(buildIdempotencyKey('p', 1, 'APPROVED', 'a', 'c2'));
    expect(buildIdempotencyKey('p', 1, 'APPROVED', 'a')).toBe('hitl:p:r1:APPROVED:a');
  });
});
