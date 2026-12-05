/**
 * #19 stage 1: service-level end-to-end acceptance for the PO #1042 RECOVERY flow (claude-2).
 *
 * Real chain, no mocks: isolated A2A peers B/C/D on ephemeral ports -> PolicyGateway ->
 * createAgentRuntime(REPLAY LLM) -> createRecoveryWorkflow -> deterministicOptimizer ->
 * SQLite repository -> executeHitlApprovalTransaction. Every expected figure is read from
 * fixtures/expected_results.json, never typed in by hand.
 *
 * Stage 2 (bottom describe): the same flows through the production API wiring (createDefaultDeps),
 * the real AG-UI SSE stream (HttpAgent), GET /api/state reloads and an API restart on the same DB file.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertPlanLineMatchesConfirmedOffer,
  computeOfferTermsFingerprint,
  type CarbonClearUiState,
  type DemoRole,
  type PendingInterruptDto,
  type RecoveryWorkflowState,
  type SupplierId,
  type WorkflowEventSink,
} from '@carbonclear/shared';
import { createAgentRuntime, createReplayLlmClient } from '@carbonclear/agents';
import { deterministicOptimizer } from '@carbonclear/optimizer';
import { PolicyGateway } from '../../apps/api/src/gateway/policy-gateway.js';
import { createRecoveryWorkflow } from '../../apps/api/src/orchestrator/recovery-workflow.js';
import { openDatabase } from '../../apps/api/src/db/connection.js';
import { createRepository, executeHitlApprovalTransaction } from '../../apps/api/src/db/repository.js';
import { seedRecoveryBaseline, SEEDED_ORDER_ID, SEEDED_REQUEST_ID } from '../../apps/api/src/db/seed.js';
import { simulateQuoteExpiryInDb } from '../../apps/api/src/orchestrator/expiry.js';
import { startPeerServer, type RunningPeerServer } from '../../apps/peers/src/server.js';
import { BENCHMARK_A, EXPECTED } from '../optimizer/fixture-offers.js';
import {
  approvalResume,
  dbCounts,
  getState,
  postJson,
  resetStack,
  runSse,
  startE2eStack,
  type E2eStack,
} from './support/api-harness.js';

type Db = ReturnType<typeof openDatabase>;

const NOMINAL_NOTICE =
  'Alertă furnizor #1042 (Ucraina): Linia de laminare la cald aferentă PO #1042 (500 t, CN 72083800) s-a oprit complet. Confirmarea semnată de eliberare integrală fără penalități (REL-UA-1042-SIGNED) este atașată.';
const AMBIGUOUS_NOTICE =
  'Zvon neconfirmat din piață: fabrica parteneră pentru PO #1042 ar putea avea întârzieri săptămâna viitoare. Nu avem încă confirmare scrisă.';

const CFO = { actorId: 'cfo-ana-popescu', actorRole: 'Aprobator financiar' as DemoRole };
const BUYER = { actorId: 'buyer-ion-marin', actorRole: 'Achizitor' as DemoRole };

const POST = EXPECTED.postBargainB820;
const EDGE = EXPECTED.edgeCases;

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function recordingSink() {
  const started: RecoveryWorkflowState[] = [];
  const toolCalls: string[] = [];
  const snapshots: CarbonClearUiState[] = [];
  const sink: WorkflowEventSink = {
    onStepStarted: (step) => void started.push(step),
    onStepFinished: () => {},
    onToolCall: (e) => void toolCalls.push(e.toolName),
    onTimelineEntry: () => {},
    onStateSnapshot: (s) => void snapshots.push(s),
  };
  return { sink, started, toolCalls, snapshots };
}

function seededDb(path = ':memory:'): Db {
  const db = openDatabase(path);
  seedRecoveryBaseline(db);
  return db;
}

function buildStack(db: Db) {
  const repo = createRepository(db);
  const gateway = new PolicyGateway();
  const agents = createAgentRuntime(createReplayLlmClient());
  const workflow = createRecoveryWorkflow({
    persistence: repo,
    optimizer: deterministicOptimizer,
    gateway,
    agents,
    benchmarkA: BENCHMARK_A,
  });
  return { repo, gateway, agents, workflow };
}

function ledger(db: Db) {
  const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  return {
    localOrders: n(`SELECT COUNT(*) AS n FROM orders WHERE status = 'CREATED_LOCAL'`),
    approvals: n('SELECT COUNT(*) AS n FROM approvals'),
    originalStatus: (db.prepare('SELECT status FROM orders WHERE id = ?').get(SEEDED_ORDER_ID) as { status: string })
      .status,
  };
}

function localOrders(db: Db) {
  return db
    .prepare(
      `SELECT supplier_id, route_id, qty_t, total_landed_cents, parent_order_id, recovery_plan_id
       FROM orders WHERE status = 'CREATED_LOCAL' ORDER BY supplier_id, route_id`,
    )
    .all() as Array<{
    supplier_id: string;
    route_id: string;
    qty_t: number;
    total_landed_cents: number;
    parent_order_id: string | null;
    recovery_plan_id: string;
  }>;
}

function approve(db: Db, interrupt: PendingInterruptDto, actor: { actorId: string; actorRole: DemoRole }, key: string) {
  return executeHitlApprovalTransaction(db, {
    planId: interrupt.planId!,
    interruptId: interrupt.id,
    expectedRevision: interrupt.revision!,
    expectedPlanHash: interrupt.planHash!,
    decision: 'APPROVED',
    ...actor,
    idempotencyKey: key,
  });
}

/** Every winning line is bound to its confirmed offer by the strict 10-term check. */
function expectWinningPlanBound(state: CarbonClearUiState) {
  const plan = state.winningPlan!;
  const bound = state.offers.filter((o) => plan.lines.some((l) => l.offerId === o.id));
  expect(bound).toHaveLength(plan.lines.length);
  for (const line of plan.lines) {
    const offer = bound.find((o) => o.id === line.offerId)!;
    expect(assertPlanLineMatchesConfirmedOffer(offer, line).confirmedQtyT).toBe(line.qtyT);
  }
  return bound;
}

const routeQty = (state: CarbonClearUiState) =>
  Object.fromEntries(state.winningPlan!.lines.map((l) => [l.routeId, l.qtyT]));

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('CarbonClear V4 End-to-End Acceptance Flow: PO #1042 recovery (service level)', () => {
  let peers: Record<SupplierId, RunningPeerServer>;
  let peerUrls: Record<SupplierId, string>;
  let tmpRoot: string;

  beforeAll(async () => {
    const [B, C, D] = await Promise.all([
      startPeerServer('B', { port: 0 }),
      startPeerServer('C', { port: 0 }),
      startPeerServer('D', { port: 0 }),
    ]);
    peers = { B, C, D };
    peerUrls = { B: B.baseUrl, C: C.baseUrl, D: D.baseUrl };
    tmpRoot = mkdtempSync(join(tmpdir(), 'carbonclear-e2e-'));
  });

  afterAll(async () => {
    await Promise.all(Object.values(peers ?? {}).map((p) => p.close()));
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await Promise.all(Object.values(peers).map((p) => fetch(`${p.baseUrl}/dev/reset`, { method: 'POST' })));
  });

  it('executes full PO #1042 recovery -> A2A discovery/bargaining -> B1+C2 €377k -> HITL -> 2 local POs', async () => {
    const db = seededDb();
    const { workflow, gateway } = buildStack(db);
    const ev = recordingSink();

    const result = await workflow.runRecovery({
      threadId: 'thread-po-1042',
      runId: 'run-e2e-nominal',
      rawNotice: NOMINAL_NOTICE,
      actorRole: 'Aprobator financiar',
      peerUrls,
      sink: ev.sink,
    });

    expect(ev.started).toEqual(['DIAGNOSING', 'DISCOVERY', 'OPTIMIZING', 'BARGAINING', 'REVALIDATING', 'AWAITING_APPROVAL']);

    // Pre-bargain: no affordable continuity plan; B is bargained down to €820/t (non-hardcoded, via A2A).
    const transcript = gateway.getRedactedAuditTranscript('run-e2e-nominal');
    expect(transcript.some((e) => e.direction === 'OUTBOUND' && e.messageType === 'quote.counteroffer')).toBe(true);

    const state = result.state;
    expect(state.llmMode).toBe('REPLAY');
    expect(state.workflowMode).toBe('RECOVERY');
    expect(state.workflowState).toBe('AWAITING_APPROVAL');
    expect(state.initialOrder?.status).toBe('AT_RISK');

    const plan = state.winningPlan!;
    const exp = POST.plans['B1+C2'];
    expect(plan.planKey).toBe(POST.winnerPlanKey);
    expect(plan).toMatchObject({
      landedCostCents: exp.landedCostCents,
      exCbamCents: exp.exCbamCents,
      cbamCents: exp.cbamCents,
      downtimeDays: exp.downtimeDays,
      economicCostCents: exp.economicCostCents,
      netBenefitVsBenchmarkCents: POST.netEconomicBenefitVsACents,
      confirmed: true,
      continuity: true,
      withinBudget: true,
    });
    expect(plan.minPreArrivalBufferT).toBe(50);
    expect(routeQty(state)).toEqual({ B1: 200, C2: 300 });
    expect(state.negotiatedSavingsCents).toBe(POST.negotiatedSavingsCents);
    expect(state.netEconomicBenefitVsACents).toBe(POST.netEconomicBenefitVsACents);
    // Benchmark A economics are proven through the net benefit: A econ − B1+C2 econ = +€288k.
    expect(plan.economicCostCents + POST.netEconomicBenefitVsACents).toBe(EXPECTED.benchmarkA.economicCostCents);

    const bound = expectWinningPlanBound(state);
    expect(bound.find((o) => o.routeId === 'B1')!.deliveredPriceCentsPerT).toBe(82000);
    // Shared C lot: C1 is never confirmed alongside C2.
    expect(state.offers.find((o) => o.routeId === 'C1')!.status).not.toBe('CONFIRMED');

    const interrupt = result.interrupt!;
    expect(interrupt).toMatchObject({
      reason: 'hitl_plan_approval',
      requiredRole: 'Aprobator financiar',
      landedCostCents: exp.landedCostCents,
      planHash: state.planHash,
    });

    // RBAC on the server: Achizitor is blocked above the €200k limit, nothing is written.
    const before = ledger(db);
    expect(() => approve(db, interrupt, BUYER, 'key-buyer')).toThrow(/ROLE_LIMIT_EXCEEDED/);
    expect(ledger(db)).toEqual(before);

    const commit = approve(db, interrupt, CFO, 'key-cfo-nominal');
    expect(commit).toMatchObject({ alreadyCommitted: false, decision: 'APPROVED' });
    expect(commit.createdOrderIds).toHaveLength(2);

    const orders = localOrders(db);
    expect(orders.map((o) => [o.supplier_id, o.route_id, o.qty_t])).toEqual([
      ['B', 'B1', 200],
      ['C', 'C2', 300],
    ]);
    expect(orders.reduce((s, o) => s + o.total_landed_cents, 0)).toBe(exp.landedCostCents);
    expect(orders.every((o) => o.parent_order_id === SEEDED_ORDER_ID)).toBe(true);
    expect(ledger(db).originalStatus).toBe('RECOVERY_AUTHORIZED_LOCAL');

    // Idempotent replay of the same approval creates nothing.
    const replay = approve(db, interrupt, CFO, 'key-cfo-nominal');
    expect(replay).toEqual({ ...commit, alreadyCommitted: true });
    expect(localOrders(db)).toHaveLength(2);
  });

  it('handles Q&A Budget €370,000 fallback to B1+C1 (€369,500, 2d downtime) with a distinct C1 confirmation', async () => {
    const db = seededDb();
    db.prepare('UPDATE requests SET budget_cents = ? WHERE id = ?').run(EDGE.budget370k.budgetCents, SEEDED_REQUEST_ID);
    const { workflow, gateway } = buildStack(db);

    const result = await workflow.runRecovery({
      threadId: 'thread-370k',
      runId: 'run-e2e-370k',
      rawNotice: NOMINAL_NOTICE,
      actorRole: 'Aprobator financiar',
      peerUrls,
      sink: recordingSink().sink,
    });

    const state = result.state;
    expect(state.request.budgetCents).toBe(EDGE.budget370k.budgetCents);
    expect(state.winningPlan).toMatchObject({
      planKey: EDGE.budget370k.winnerPlanKey,
      landedCostCents: EDGE.budget370k.landedCostCents,
      downtimeDays: EDGE.budget370k.downtimeDays,
      economicCostCents: EDGE.budget370k.economicCostCents,
      netBenefitVsBenchmarkCents: EDGE.budget370k.netBenefitVsACents,
      confirmed: true,
      withinBudget: true,
      continuity: false,
    });
    expect(state.winningPlan!.downtimeDayIndices).toEqual(POST.plans['B1+C1'].downtimeDayIndices);
    expect(routeQty(state)).toEqual({ B1: 200, C1: 300 });
    expectWinningPlanBound(state);

    // Route-specific confirmation: C1 confirmed for the full lot, C2 never confirmed.
    const c1 = state.offers.find((o) => o.routeId === 'C1')!;
    const c2 = state.offers.find((o) => o.routeId === 'C2')!;
    expect(c1).toMatchObject({ status: 'CONFIRMED', confirmedQtyT: 300 });
    expect(c2.status).not.toBe('CONFIRMED');
    const confirms = gateway
      .getRedactedAuditTranscript('run-e2e-370k')
      .filter((e) => e.direction === 'OUTBOUND' && e.messageType === 'quote.confirm');
    expect(confirms.map((e) => e.redactedPayload.routeId as string).sort()).toEqual(['B1', 'C1']);

    const commit = approve(db, result.interrupt!, CFO, 'key-cfo-370k');
    expect(commit.createdOrderIds).toHaveLength(2);
    expect(localOrders(db).reduce((s, o) => s + o.total_landed_cents, 0)).toBe(EDGE.budget370k.landedCostCents);
  });

  it('handles Q&A B max = 150 t zero continuity fallback to C1+D1 (€351,500, 3d downtime)', async () => {
    const override = await fetch(`${peers.B.baseUrl}/dev/override`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lotMaxT: 150 }),
    });
    expect(override.ok).toBe(true);

    const db = seededDb();
    const { workflow, gateway } = buildStack(db);
    const result = await workflow.runRecovery({
      threadId: 'thread-b150',
      runId: 'run-e2e-b150',
      rawNotice: NOMINAL_NOTICE,
      actorRole: 'Aprobator financiar',
      peerUrls,
      sink: recordingSink().sink,
    });

    const state = result.state;
    const exp = EDGE.peerBMax150t;
    expect(state.evaluatedPlans.filter((p) => !p.isBenchmark && p.continuity)).toHaveLength(exp.continuityPlanCount);
    // Confirmed 300 t + 200 t lines collapse the single-split key C1+D1_300_200 to C1+D1 (see #19, gemini).
    expect([exp.bestFallbackPlanKey, 'C1+D1']).toContain(state.winningPlan!.planKey);
    expect(state.winningPlan).toMatchObject({
      landedCostCents: exp.bestFallbackLandedCostCents,
      downtimeDays: exp.bestFallbackDowntimeDays,
      economicCostCents: exp.bestFallbackEconomicCostCents,
      confirmed: true,
      continuity: false,
    });
    expect(routeQty(state)).toEqual({ C1: 300, D1: 200 });
    expectWinningPlanBound(state);
    expect(state.offers.filter((o) => o.supplierId === 'B').every((o) => o.status !== 'CONFIRMED')).toBe(true);

    const confirms = gateway
      .getRedactedAuditTranscript('run-e2e-b150')
      .filter((e) => e.direction === 'OUTBOUND' && e.messageType === 'quote.confirm');
    expect(confirms.map((e) => e.redactedPayload.routeId as string).sort()).toEqual(['C1', 'D1']);
  });

  it('halts an ambiguous notice in NEEDS_CLARIFICATION with 0 A2A calls, then resumes on clarification', async () => {
    const db = seededDb();
    const { workflow, gateway } = buildStack(db);
    const discoverSpy = vi.spyOn(gateway, 'discoverAll');

    const halted = await workflow.runRecovery({
      threadId: 'thread-clarify',
      runId: 'run-e2e-clarify-1',
      rawNotice: AMBIGUOUS_NOTICE,
      actorRole: 'Achizitor',
      peerUrls,
      sink: recordingSink().sink,
    });

    expect(halted.interrupt?.reason).toBe('needs_clarification');
    expect(halted.state.workflowState).toBe('NEEDS_CLARIFICATION');
    expect(discoverSpy).not.toHaveBeenCalled();
    expect(gateway.getRedactedAuditTranscript('run-e2e-clarify-1')).toHaveLength(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM offers').get()).toEqual({ n: 0 });
    expect(ledger(db)).toEqual({ localOrders: 0, approvals: 0, originalStatus: 'CONFIRMED' });

    const resumed = await workflow.runRecovery({
      threadId: 'thread-clarify',
      runId: 'run-e2e-clarify-2',
      rawNotice: AMBIGUOUS_NOTICE,
      actorRole: 'Aprobator financiar',
      clarification: {
        clarificationText: 'Directorul fabricii confirmă oprirea completă a laminorului.',
        confirmedReleasedQtyT: 500,
        releaseReference: 'REL-UA-1042-CONFIRMED',
      },
      peerUrls,
      sink: recordingSink().sink,
    });

    expect(discoverSpy).toHaveBeenCalledTimes(1);
    expect(resumed.interrupt?.reason).toBe('hitl_plan_approval');
    expect(resumed.state.workflowState).toBe('AWAITING_APPROVAL');
    expect(resumed.state.winningPlan?.planKey).toBe(POST.winnerPlanKey);
    expect(resumed.state.winningPlan?.landedCostCents).toBe(POST.plans['B1+C2'].landedCostCents);
  });

  it('Simulate Quote Expiry blocks the pending HITL approval; a fresh re-discovery succeeds', async () => {
    const db = seededDb();
    const { workflow } = buildStack(db);
    const first = await workflow.runRecovery({
      threadId: 'thread-expiry',
      runId: 'run-e2e-expiry-1',
      rawNotice: NOMINAL_NOTICE,
      actorRole: 'Aprobator financiar',
      peerUrls,
      sink: recordingSink().sink,
    });
    expect(first.interrupt?.reason).toBe('hitl_plan_approval');

    const expired = simulateQuoteExpiryInDb(db, 'run-e2e-expiry-1');
    expect(expired.updatedOffers).toBeGreaterThan(0);
    const before = ledger(db);
    expect(() => approve(db, first.interrupt!, CFO, 'key-expired')).toThrow(/QUOTE_EXPIRED/);
    expect(ledger(db)).toEqual(before);

    // Fresh run on the same thread re-discovers, re-confirms and commits.
    const fresh = await buildStack(db).workflow.runRecovery({
      threadId: 'thread-expiry',
      runId: 'run-e2e-expiry-2',
      rawNotice: NOMINAL_NOTICE,
      actorRole: 'Aprobator financiar',
      peerUrls,
      sink: recordingSink().sink,
    });
    expect(fresh.state.winningPlan?.planKey).toBe(POST.winnerPlanKey);
    expect(fresh.state.planId).not.toBe(first.state.planId);
    const commit = approve(db, fresh.interrupt!, CFO, 'key-fresh');
    expect(commit.createdOrderIds).toHaveLength(2);
    expect(localOrders(db).every((o) => o.recovery_plan_id === fresh.state.planId)).toBe(true);
  });

  // Regression for the defect reported on #12 (benchmark persisted outside allPlans), fixed in PR #34.
  it('RECOVERY UI snapshot exposes Benchmark A (€665k econ, 4d downtime)', async () => {
    const db = seededDb();
    const result = await buildStack(db).workflow.runRecovery({
      threadId: 'thread-bench',
      runId: 'run-e2e-bench',
      rawNotice: NOMINAL_NOTICE,
      actorRole: 'Aprobator financiar',
      peerUrls,
      sink: recordingSink().sink,
    });
    expect(result.state.benchmarkA).toMatchObject({
      isBenchmark: true,
      landedCostCents: EXPECTED.benchmarkA.landedCostCents,
      downtimeDays: EXPECTED.benchmarkA.downtimeDays,
      economicCostCents: EXPECTED.benchmarkA.economicCostCents,
    });
  });

  it('reload from a fresh DB handle (F5 equivalent) rebuilds the same state with zero duplicate orders', async () => {
    const dbPath = join(tmpRoot, 'reload.sqlite');
    const db = seededDb(dbPath);
    const result = await buildStack(db).workflow.runRecovery({
      threadId: 'thread-reload',
      runId: 'run-e2e-reload',
      rawNotice: NOMINAL_NOTICE,
      actorRole: 'Aprobator financiar',
      peerUrls,
      sink: recordingSink().sink,
    });
    const live = result.state;
    db.close();

    // "F5" before approval: a brand-new connection sees the pending HITL interrupt unchanged.
    const db2 = openDatabase(dbPath);
    const reloaded = createRepository(db2).buildUiStateSnapshot('thread-reload');
    expect(reloaded).toMatchObject({
      llmMode: 'REPLAY',
      workflowState: 'AWAITING_APPROVAL',
      planId: live.planId,
      revision: live.revision,
      planHash: live.planHash,
      negotiatedSavingsCents: live.negotiatedSavingsCents,
      netEconomicBenefitVsACents: live.netEconomicBenefitVsACents,
    });
    expect(reloaded.winningPlan).toEqual(live.winningPlan);
    expect(reloaded.offerEvaluations).toEqual(live.offerEvaluations);
    expect(reloaded.a2aTranscript.length).toBeGreaterThan(0);
    expect(reloaded.a2aTranscript).toEqual(live.a2aTranscript);
    expect(reloaded.pendingInterrupt).toMatchObject({
      id: result.interrupt!.id,
      planId: live.planId,
      revision: live.revision,
      planHash: live.planHash,
    });
    expect(computeOfferTermsFingerprint(expectWinningPlanBound(reloaded))).toBe(
      computeOfferTermsFingerprint(expectWinningPlanBound(live)),
    );

    // Approve from the rehydrated interrupt, then "F5" again and retry the same click.
    const commit = approve(db2, reloaded.pendingInterrupt!, CFO, 'key-reload');
    db2.close();

    const db3 = openDatabase(dbPath);
    const after = createRepository(db3).buildUiStateSnapshot('thread-reload');
    expect(after.createdLocalOrders.map((o) => o.id).sort()).toEqual([...commit.createdOrderIds].sort());
    expect(after.pendingInterrupt).toBeNull();
    const retry = approve(db3, reloaded.pendingInterrupt!, CFO, 'key-reload');
    expect(retry.alreadyCommitted).toBe(true);
    expect(localOrders(db3)).toHaveLength(2);
    db3.close();
  });
});

// ---------------------------------------------------------------------------
// Stage 2: HTTP + AG-UI SSE + real reload through the production API wiring
// ---------------------------------------------------------------------------

describe('CarbonClear V4 End-to-End Acceptance Flow: PO #1042 recovery over HTTP/AG-UI SSE', () => {
  let stack: E2eStack;
  const api = () => stack.api.baseUrl;
  const recoveryProps = (actorRole: DemoRole = 'Aprobator financiar') => ({
    forwardedProps: { workflowMode: 'RECOVERY', actorRole, rawNotice: NOMINAL_NOTICE },
  });

  beforeAll(async () => {
    stack = await startE2eStack();
  });

  afterAll(async () => {
    await stack?.close();
  });

  beforeEach(async () => {
    await resetStack(stack);
  });

  it('streams the AG-UI lifecycle in order and ends with RUN_FINISHED(interrupt) for the CFO', async () => {
    const run = await runSse(api(), 'thread-http-nominal', 'run-http-nominal', recoveryProps());

    expect(run.runError).toBeNull();
    expect(run.types[0]).toBe('RUN_STARTED');
    expect(run.types.at(-1)).toBe('RUN_FINISHED');
    const steps = run.events.filter((e) => e.type === 'STEP_STARTED').map((e) => (e as any).stepName);
    expect(steps).toEqual(['DIAGNOSING', 'DISCOVERY', 'OPTIMIZING', 'BARGAINING', 'REVALIDATING', 'AWAITING_APPROVAL']);
    expect(run.types.lastIndexOf('STATE_SNAPSHOT')).toBeLessThan(run.types.lastIndexOf('RUN_FINISHED'));
    const toolNames = run.events.filter((e) => e.type === 'TOOL_CALL_START').map((e) => (e as any).toolCallName);
    expect(toolNames).toContain('a2a_discover_all');
    expect(run.custom.some((c) => c.name === 'carbonclear.timeline')).toBe(true);

    expect(stack.api.deps.workflowProvider).toBe('live');
    expect(run.snapshot?.llmMode).toBe('REPLAY');
    expect(run.snapshot?.winningPlan?.planKey).toBe(POST.winnerPlanKey);
    expect(run.snapshot?.winningPlan?.landedCostCents).toBe(POST.plans['B1+C2'].landedCostCents);
    expect(run.snapshot?.negotiatedSavingsCents).toBe(POST.negotiatedSavingsCents);
    expect(run.snapshot?.netEconomicBenefitVsACents).toBe(POST.netEconomicBenefitVsACents);
    expect(run.snapshot?.benchmarkA?.economicCostCents).toBe(EXPECTED.benchmarkA.economicCostCents);
    expect(run.interrupt).toMatchObject({ reason: 'hitl_plan_approval', requiredRole: 'Aprobator financiar' });
  });

  it('ambiguous notice: SSE interrupt needs_clarification with 0 A2A calls, then resume[] with the clarification', async () => {
    const thread = 'thread-http-clarify';
    const halted = await runSse(api(), thread, 'run-http-clarify-1', {
      forwardedProps: { workflowMode: 'RECOVERY', actorRole: 'Achizitor', rawNotice: AMBIGUOUS_NOTICE },
    });
    expect(halted.runError).toBeNull();
    expect(halted.interrupt?.reason).toBe('needs_clarification');
    expect(halted.snapshot?.workflowState).toBe('NEEDS_CLARIFICATION');
    expect(halted.snapshot?.a2aTranscript).toEqual([]);
    expect(dbCounts(stack.api)).toMatchObject({ offers: 0, localOrders: 0, approvals: 0 });
    expect((await getState(api(), thread)).initialOrder?.status).toBe('CONFIRMED');

    const resumed = await runSse(api(), thread, 'run-http-clarify-2', {
      forwardedProps: { actorRole: 'Aprobator financiar' },
      resume: [
        {
          interruptId: halted.interrupt!.id,
          status: 'resolved',
          payload: {
            clarificationText: 'Directorul fabricii confirmă oprirea completă a laminorului.',
            confirmedReleasedQtyT: 500,
            releaseReference: 'REL-UA-1042-CONFIRMED',
          },
        },
      ],
    });
    expect(resumed.runError).toBeNull();
    expect(resumed.interrupt?.reason).toBe('hitl_plan_approval');
    expect(resumed.snapshot?.winningPlan?.planKey).toBe(POST.winnerPlanKey);
    expect(resumed.snapshot?.a2aTranscript.length).toBeGreaterThan(0);
  });

  it('POST /api/dev/expire-offers blocks the pending approval over SSE; a fresh re-discovery then commits', async () => {
    const thread = 'thread-http-expiry';
    const first = await runSse(api(), thread, 'run-http-expiry-1', recoveryProps());
    expect(first.interrupt?.reason).toBe('hitl_plan_approval');

    const expired = await postJson(api(), '/api/dev/expire-offers', { threadId: thread });
    expect(expired.status).toBe(200);
    expect(expired.json.updatedOffers).toBeGreaterThan(0);

    const before = dbCounts(stack.api);
    const blocked = await runSse(api(), thread, 'run-http-expiry-approve', approvalResume(first.interrupt!, CFO, 'idem-expired'));
    expect(blocked.runError?.code).toBe('QUOTE_EXPIRED');
    expect(dbCounts(stack.api)).toEqual(before);

    const fresh = await runSse(api(), thread, 'run-http-expiry-2', recoveryProps());
    expect(fresh.interrupt?.planId).not.toBe(first.interrupt?.planId);
    expect(fresh.snapshot?.winningPlan?.planKey).toBe(POST.winnerPlanKey);
    const commit = await runSse(api(), thread, 'run-http-expiry-commit', approvalResume(fresh.interrupt!, CFO, 'idem-fresh'));
    expect(commit.runError).toBeNull();
    const state = await getState(api(), thread);
    expect(state.workflowState).toBe('COMMITTED_LOCAL');
    expect(state.createdLocalOrders).toHaveLength(2);
    expect(dbCounts(stack.api).localOrders).toBe(2);
  });

  it('reload & retry: cancelled dialog, F5 via GET /api/state, API restart, network retry -> zero duplicate orders', async () => {
    const thread = 'thread-http-reload';
    const run = await runSse(api(), thread, 'run-http-reload', recoveryProps());
    const live = run.snapshot!;

    // Closing the HITL dialog decides nothing: the interrupt stays pending.
    const cancelled = await runSse(api(), thread, 'run-http-cancel', approvalResume(run.interrupt!, CFO, 'idem-cancel', 'cancelled'));
    expect(cancelled.interrupt?.id).toBe(run.interrupt!.id);
    expect(dbCounts(stack.api).approvals).toBe(0);

    // F5 before approval, after an API process restart on the same SQLite file.
    await stack.restartApi();
    const reloaded = await getState(api(), thread);
    expect(reloaded).toMatchObject({
      llmMode: 'REPLAY',
      workflowState: 'AWAITING_APPROVAL',
      planId: live.planId,
      revision: live.revision,
      planHash: live.planHash,
    });
    expect(reloaded.winningPlan).toEqual(live.winningPlan);
    expect(reloaded.offerEvaluations).toEqual(live.offerEvaluations);
    expect(reloaded.a2aTranscript).toEqual(live.a2aTranscript);
    expect(reloaded.benchmarkA).toEqual(live.benchmarkA);
    expect(reloaded.timeline.length).toBeGreaterThan(0);
    expect(reloaded.pendingInterrupt?.id).toBe(run.interrupt!.id);

    // Approve from the rehydrated interrupt (what the browser holds after F5).
    const approve = approvalResume(reloaded.pendingInterrupt!, CFO, 'idem-reload');
    const committed = await runSse(api(), thread, 'run-http-reload-approve', approve);
    expect(committed.runError).toBeNull();
    const result = JSON.parse(
      (committed.events.find((e) => e.type === 'TOOL_CALL_RESULT') as any).content,
    ) as { createdOrderIds: string[]; alreadyCommitted: boolean };
    expect(result).toMatchObject({ alreadyCommitted: false });
    expect(result.createdOrderIds).toHaveLength(2);

    // Network retry of the same click (same idempotency key) after another restart replays, never re-commits.
    await stack.restartApi();
    const retry = await runSse(api(), thread, 'run-http-reload-retry', approve);
    expect(retry.runError).toBeNull();
    const replay = retry.custom.find((c) => c.name === 'carbonclear.hitl_replay')!.value as {
      alreadyCommitted: boolean;
      createdOrderIds: string[];
    };
    expect(replay.alreadyCommitted).toBe(true);
    expect([...replay.createdOrderIds].sort()).toEqual([...result.createdOrderIds].sort());

    const after = await getState(api(), thread);
    expect(after.workflowState).toBe('COMMITTED_LOCAL');
    expect(after.pendingInterrupt).toBeNull();
    expect(after.initialOrder?.status).toBe('RECOVERY_AUTHORIZED_LOCAL');
    expect(after.createdLocalOrders.map((o) => `${o.supplierId}:${o.routeId}:${o.qtyT}`)).toEqual(['B:B1:200', 'C:C2:300']);
    expect(after.createdLocalOrders.reduce((s, o) => s + o.totalLandedCents, 0)).toBe(POST.plans['B1+C2'].landedCostCents);
    expect(dbCounts(stack.api)).toMatchObject({ localOrders: 2, approvals: 1 });
  });
});
