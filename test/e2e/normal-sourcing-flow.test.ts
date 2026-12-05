/**
 * #19 stage 1: service-level end-to-end acceptance for initial SOURCING (claude-2).
 *
 * Same shared engine as recovery, without a disrupted PO: real A2A peers B/C/D on ephemeral
 * ports -> PolicyGateway -> REPLAY agents -> createRecoveryWorkflow(mode SOURCING) ->
 * deterministicOptimizer -> SQLite repository -> executeHitlApprovalTransaction.
 * Requests come from fixtures/sourcing_fixture.json; figures from fixtures/expected_results.json.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertPlanLineMatchesConfirmedOffer,
  type CarbonClearUiState,
  type DemoRole,
  type PendingInterruptDto,
  type RequestConfig,
  type SupplierId,
  type WorkflowEventSink,
  type RecoveryWorkflowState,
} from '@carbonclear/shared';
import { createAgentRuntime, createReplayLlmClient } from '@carbonclear/agents';
import { deterministicOptimizer } from '@carbonclear/optimizer';
import { PolicyGateway } from '../../apps/api/src/gateway/policy-gateway.js';
import { createRecoveryWorkflow } from '../../apps/api/src/orchestrator/recovery-workflow.js';
import { openDatabase } from '../../apps/api/src/db/connection.js';
import { createRepository, executeHitlApprovalTransaction } from '../../apps/api/src/db/repository.js';
import {
  buildSourcingRequest,
  loadSourcingFixture,
  seedRecoveryBaseline,
  SEEDED_ORDER_ID,
  upsertSourcingRequest,
} from '../../apps/api/src/db/seed.js';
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

const CFO = { actorId: 'cfo-ana-popescu', actorRole: 'Aprobator financiar' as DemoRole };
const BUYER = { actorId: 'buyer-ion-marin', actorRole: 'Achizitor' as DemoRole };
const POST = EXPECTED.postBargainB820;
const FIXTURE = loadSourcingFixture();

function recordingSink() {
  const started: RecoveryWorkflowState[] = [];
  const sink: WorkflowEventSink = {
    onStepStarted: (step) => void started.push(step),
    onStepFinished: () => {},
    onToolCall: () => {},
    onTimelineEntry: () => {},
    onStateSnapshot: () => {},
  };
  return { sink, started };
}

function seededDb(): Db {
  const db = openDatabase(':memory:');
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

function counts(db: Db) {
  const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  return {
    requests: n('SELECT COUNT(*) AS n FROM requests'),
    offers: n('SELECT COUNT(*) AS n FROM offers'),
    plans: n('SELECT COUNT(*) AS n FROM recovery_plans'),
    orders: n('SELECT COUNT(*) AS n FROM orders'),
    approvals: n('SELECT COUNT(*) AS n FROM approvals'),
    audit: n('SELECT COUNT(*) AS n FROM audit_log'),
  };
}

function sourcingOrders(db: Db, requestId: string) {
  return db
    .prepare(
      `SELECT supplier_id, route_id, qty_t, total_landed_cents, parent_order_id
       FROM orders WHERE request_id = ? AND status = 'CREATED_LOCAL' ORDER BY supplier_id, route_id`,
    )
    .all(requestId) as Array<{
    supplier_id: string;
    route_id: string;
    qty_t: number;
    total_landed_cents: number;
    parent_order_id: string | null;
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

function expectWinningPlanBound(state: CarbonClearUiState) {
  const plan = state.winningPlan!;
  for (const line of plan.lines) {
    const offer = state.offers.find((o) => o.id === line.offerId)!;
    expect(assertPlanLineMatchesConfirmedOffer(offer, line).confirmedQtyT).toBe(line.qtyT);
  }
}

/** Sourcing never carries recovery-only economics: no benchmark, no net benefit, no parent PO. */
function expectNoRecoveryArtifacts(state: CarbonClearUiState) {
  expect(state.workflowMode).toBe('SOURCING');
  expect(state.initialOrder).toBeNull();
  expect(state.diagnosis).toBeNull();
  expect(state.benchmarkA).toBeNull();
  expect(state.netEconomicBenefitVsACents).toBeNull();
  expect(state.evaluatedPlans.some((p) => p.isBenchmark)).toBe(false);
  expect(state.evaluatedPlans.every((p) => p.netBenefitVsBenchmarkCents === null)).toBe(true);
}

describe('CarbonClear V4 End-to-End Acceptance Flow: initial SOURCING (service level)', () => {
  let peers: Record<SupplierId, RunningPeerServer>;
  let peerUrls: Record<SupplierId, string>;

  beforeAll(async () => {
    const [B, C, D] = await Promise.all([
      startPeerServer('B', { port: 0 }),
      startPeerServer('C', { port: 0 }),
      startPeerServer('D', { port: 0 }),
    ]);
    peers = { B, C, D };
    peerUrls = { B: B.baseUrl, C: C.baseUrl, D: D.baseUrl };
  });

  afterAll(async () => {
    await Promise.all(Object.values(peers ?? {}).map((p) => p.close()));
  });

  beforeEach(async () => {
    await Promise.all(Object.values(peers).map((p) => fetch(`${p.baseUrl}/dev/reset`, { method: 'POST' })));
  });

  it('500 t CN 72083800 (€380k cap): shared negotiation -> B1+C2 -> CFO HITL -> 2 local POs without parent', async () => {
    const request = buildSourcingRequest({}, 'hrc-500t-continuity');
    expect(request.cnCode).toBe('72083800');
    const db = seededDb();
    upsertSourcingRequest(db, request);
    const { workflow, agents } = buildStack(db);
    const diagnoseSpy = vi.spyOn(agents, 'diagnoseIncident');
    const ev = recordingSink();

    const result = await workflow.runWorkflow!({
      mode: 'SOURCING',
      threadId: 'thread-src-500',
      runId: 'run-e2e-src-500',
      requestId: request.id,
      actorRole: 'Aprobator financiar',
      peerUrls,
      sink: ev.sink,
    });

    expect(diagnoseSpy).not.toHaveBeenCalled();
    expect(ev.started[0]).toBe('DISCOVERY');
    expect(ev.started).toContain('BARGAINING');
    expect(ev.started.at(-1)).toBe('AWAITING_APPROVAL');

    const state = result.state;
    expect(state.llmMode).toBe('REPLAY');
    expectNoRecoveryArtifacts(state);
    const exp = POST.plans['B1+C2'];
    expect(state.winningPlan).toMatchObject({
      planKey: POST.winnerPlanKey,
      landedCostCents: exp.landedCostCents,
      downtimeDays: exp.downtimeDays,
      economicCostCents: exp.economicCostCents,
      netBenefitVsBenchmarkCents: null,
      confirmed: true,
      withinBudget: true,
    });
    expect(state.negotiatedSavingsCents).toBe(POST.negotiatedSavingsCents);
    expectWinningPlanBound(state);
    expect(result.interrupt).toMatchObject({ reason: 'hitl_plan_approval', requiredRole: 'Aprobator financiar' });

    expect(() => approve(db, result.interrupt!, BUYER, 'key-src-buyer')).toThrow(/ROLE_LIMIT_EXCEEDED/);
    const commit = approve(db, result.interrupt!, CFO, 'key-src-cfo');
    expect(commit.createdOrderIds).toHaveLength(2);

    const orders = sourcingOrders(db, request.id);
    expect(orders.map((o) => [o.supplier_id, o.route_id, o.qty_t])).toEqual([
      ['B', 'B1', 200],
      ['C', 'C2', 300],
    ]);
    expect(orders.every((o) => o.parent_order_id === null)).toBe(true);
    expect(orders.reduce((s, o) => s + o.total_landed_cents, 0)).toBe(exp.landedCostCents);
    // The seeded recovery PO is untouched by a sourcing run.
    const po1042 = db.prepare('SELECT status FROM orders WHERE id = ?').get(SEEDED_ORDER_ID) as { status: string };
    expect(po1042.status).toBe('CONFIRMED');
  });

  it('250 t scheduled replenishment (€190k cap): single supplier, Achizitor approves 1 local PO without parent', async () => {
    const request = buildSourcingRequest({}, 'hrc-250t-scheduled');
    const db = seededDb();
    upsertSourcingRequest(db, request);
    const result = await buildStack(db).workflow.runWorkflow!({
      mode: 'SOURCING',
      threadId: 'thread-src-250',
      runId: 'run-e2e-src-250',
      requestId: request.id,
      actorRole: 'Achizitor',
      peerUrls,
      sink: recordingSink().sink,
    });

    const state = result.state;
    expectNoRecoveryArtifacts(state);
    const plan = state.winningPlan!;
    expect(plan.lines).toHaveLength(1);
    expect(plan.lines[0]!.qtyT).toBe(250);
    expect(plan).toMatchObject({ confirmed: true, withinBudget: true, downtimeDays: 0, netBenefitVsBenchmarkCents: null });
    expect(plan.landedCostCents).toBeLessThanOrEqual(request.budgetCents);
    expect(plan.landedCostCents).toBeLessThanOrEqual(request.achizitorApprovalLimitCents);
    expectWinningPlanBound(state);
    expect(result.interrupt?.requiredRole).toBe('Achizitor');

    const commit = approve(db, result.interrupt!, BUYER, 'key-src-250');
    expect(commit.createdOrderIds).toHaveLength(1);
    const [order] = sourcingOrders(db, request.id);
    expect(order).toMatchObject({ qty_t: 250, parent_order_id: null, total_landed_cents: plan.landedCostCents });
  });

  it('unsupported CN 76061220 is refused by the catalog with zero writes', () => {
    const material = FIXTURE.materialCatalog.find((m) => m.cnCode === '76061220')!;
    expect(material.supported).toBe(false);
    const request: RequestConfig = buildSourcingRequest({
      id: 'req-src-alu-200',
      cnCode: material.cnCode,
      materialSpec: material.materialSpec,
      requiredQtyT: 200,
    });
    const db = seededDb();
    const before = counts(db);
    expect(() => upsertSourcingRequest(db, request)).toThrow(/CATALOG_MATERIAL_UNSUPPORTED/);
    expect(counts(db)).toEqual(before);
  });

  it('unsupported CN that bypasses the catalog still ends in NO_FEASIBLE_PLAN with 0 fabricated offers or orders', async () => {
    const material = FIXTURE.materialCatalog.find((m) => m.cnCode === '76061220')!;
    const request: RequestConfig = buildSourcingRequest({
      id: 'req-src-alu-bypass',
      cnCode: material.cnCode,
      materialSpec: material.materialSpec,
      requiredQtyT: 200,
    });
    const db = seededDb();
    // Defense in depth: plant the row directly, as if the catalog check had been skipped.
    db.prepare(
      `INSERT INTO requests (id, cn_code, material_spec, required_qty_t, initial_stock_t, daily_consumption_t,
        horizon_days, budget_cents, downtime_cost_cents_per_day, max_suppliers, lot_step_t, delivery_deadline_day,
        workflow_mode, destination_region, quote_ttl_seconds, achizitor_approval_limit_cents, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SOURCING', ?, ?, ?, datetime('now'), datetime('now'))`,
    ).run(
      request.id,
      request.cnCode,
      request.materialSpec,
      request.requiredQtyT,
      request.initialStockT,
      request.dailyConsumptionT,
      request.horizonDays,
      request.budgetCents,
      request.downtimeCostCentsPerDay,
      request.maxSuppliers,
      request.lotStepT,
      request.deliveryDeadlineDay,
      request.destinationRegion,
      request.quoteTtlSeconds,
      request.achizitorApprovalLimitCents,
    );

    const result = await buildStack(db).workflow.runWorkflow!({
      mode: 'SOURCING',
      threadId: 'thread-src-alu',
      runId: 'run-e2e-src-alu',
      requestId: request.id,
      actorRole: 'Achizitor',
      peerUrls,
      sink: recordingSink().sink,
    });

    expect(result.interrupt).toBeNull();
    expect(result.state.workflowState).toBe('NO_FEASIBLE_PLAN');
    expect(result.state.winningPlan).toBeNull();
    expect(result.state.offers).toEqual([]);
    expect(result.state.noFeasibleReason).toContain('76061220');
    const c = counts(db);
    expect(c.offers).toBe(0);
    expect(c.approvals).toBe(0);
    expect(c.orders).toBe(1); // only the seeded PO-1042
  });
});

// ---------------------------------------------------------------------------
// Stage 2: the same sourcing flows through POST /api/requests + AG-UI SSE + GET /api/state
// ---------------------------------------------------------------------------

describe('CarbonClear V4 End-to-End Acceptance Flow: initial SOURCING over HTTP/AG-UI SSE', () => {
  let stack: E2eStack;
  const api = () => stack.api.baseUrl;

  beforeAll(async () => {
    stack = await startE2eStack();
  });

  afterAll(async () => {
    await stack?.close();
  });

  beforeEach(async () => {
    await resetStack(stack);
  });

  it('500 t preset via POST /api/requests -> SSE run -> CFO resume -> 2 local POs without parent, PO-1042 untouched', async () => {
    const created = await postJson(api(), '/api/requests', { workflowMode: 'SOURCING', presetId: 'hrc-500t-continuity' });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ workflowMode: 'SOURCING', request: { cnCode: '72083800', requiredQtyT: 500 } });
    const { threadId } = created.json as { threadId: string };
    const requestId = created.json.request.id as string;

    const run = await runSse(api(), threadId, 'run-http-src-500', {
      forwardedProps: { workflowMode: 'SOURCING', requestId, actorRole: 'Aprobator financiar' },
    });
    expect(run.runError).toBeNull();
    const steps = run.events.filter((e) => e.type === 'STEP_STARTED').map((e) => (e as any).stepName);
    expect(steps[0]).toBe('DISCOVERY');
    expect(steps).not.toContain('DIAGNOSING');
    expect(run.snapshot?.llmMode).toBe('REPLAY');
    expect(run.snapshot).toMatchObject({ workflowMode: 'SOURCING', initialOrder: null, benchmarkA: null, netEconomicBenefitVsACents: null });
    expect(run.snapshot?.winningPlan).toMatchObject({
      planKey: POST.winnerPlanKey,
      landedCostCents: POST.plans['B1+C2'].landedCostCents,
      netBenefitVsBenchmarkCents: null,
    });
    expect(run.interrupt?.requiredRole).toBe('Aprobator financiar');

    const denied = await runSse(api(), threadId, 'run-http-src-500-deny', approvalResume(run.interrupt!, BUYER, 'idem-src-deny'));
    expect(denied.runError?.code).toBe('ROLE_LIMIT_EXCEEDED');
    expect(dbCounts(stack.api)).toMatchObject({ localOrders: 0, approvals: 0 });

    const approved = await runSse(api(), threadId, 'run-http-src-500-ok', approvalResume(run.interrupt!, CFO, 'idem-src-cfo'));
    expect(approved.runError).toBeNull();

    const state = await getState(api(), threadId);
    expect(state.workflowState).toBe('COMMITTED_LOCAL');
    expect(state.createdLocalOrders.map((o) => `${o.supplierId}:${o.routeId}:${o.qtyT}`)).toEqual(['B:B1:200', 'C:C2:300']);
    expect(state.createdLocalOrders.every((o) => o.parentOrderId === null)).toBe(true);
    expect(state.createdLocalOrders.reduce((s, o) => s + o.totalLandedCents, 0)).toBe(POST.plans['B1+C2'].landedCostCents);
    const po1042 = await getState(api(), 'thread-untouched-recovery');
    expect(po1042.initialOrder?.status).toBe('CONFIRMED');
  });

  it('unsupported CN 76061220 via POST /api/requests -> 422 CATALOG_MATERIAL_UNSUPPORTED with zero writes', async () => {
    const before = dbCounts(stack.api);
    const material = FIXTURE.materialCatalog.find((m) => m.cnCode === '76061220')!;
    const res = await postJson(api(), '/api/requests', {
      workflowMode: 'SOURCING',
      request: { cnCode: material.cnCode, materialSpec: material.materialSpec, requiredQtyT: 200 },
    });
    expect(res.status).toBe(422);
    expect(res.json.error).toBe('CATALOG_MATERIAL_UNSUPPORTED');
    expect(dbCounts(stack.api)).toEqual(before);
  });
});
