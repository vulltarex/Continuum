import { afterAll, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  assertPlanLineMatchesConfirmedOffer,
  computeOfferTermsFingerprint,
  isConfirmedOfferAllocationValid,
  type AgentTimelineItem,
  type BargainTarget,
  type BenchmarkOffer,
  type CarbonClearUiState,
  type EvaluatedPlan,
  type OfferDto,
  type OptimizerPort,
  type OptimizerResult,
  type OrderDto,
  type PersistencePort,
  type PlanLine,
  type RecoveryWorkflowState,
  type RequestConfig,
  type SupplierId,
  type WorkflowEventSink,
} from '@carbonclear/shared';
import { createAgentRuntime, createReplayLlmClient } from '@carbonclear/agents';
import { PolicyGateway } from '../../apps/api/src/gateway/policy-gateway.js';
import {
  assertValidTransition,
  getAllowedTransitions,
} from '../../apps/api/src/orchestrator/state-machine.js';
import { createRecoveryWorkflow } from '../../apps/api/src/orchestrator/recovery-workflow.js';
import { startPeerServer, type RunningPeerServer } from '../../apps/peers/src/server.js';

const NOMINAL_REQUEST: RequestConfig = {
  id: 'req-po-1042',
  cnCode: '72083800',
  materialSpec: 'Hot-Rolled Steel Coil (EN 10025 / CN 72083800)',
  requiredQtyT: 500,
  initialStockT: 100,
  dailyConsumptionT: 50,
  horizonDays: 12,
  budgetCents: 38000000,
  downtimeCostCentsPerDay: 8000000,
  maxSuppliers: 2,
  lotStepT: 50,
  deliveryDeadlineDay: 8,
  destinationRegion: 'EU-RO-Pitesti',
  quoteTtlSeconds: 900,
  achizitorApprovalLimitCents: 20000000,
};

const BENCHMARK_A: BenchmarkOffer = {
  supplierId: 'A_MANUAL',
  supplierName: 'Manual Benchmark Supplier A',
  routeId: 'A1',
  qtyT: 500,
  etaDay: 6,
  deliveredPriceCentsPerT: 66500,
  estimatedCbamCentsPerT: 2500,
  cbamEvidenceStatus: 'VERIFIED_SIMULATED',
};

function makeInitialOrder(): OrderDto {
  return {
    id: 'ord-po-1042',
    orderCode: 'PO-1042',
    requestId: 'req-po-1042',
    supplierId: 'UA_INITIAL',
    routeId: 'UA-RAIL-STD',
    qtyT: 500,
    unitPriceCents: 65000,
    cbamCentsPerT: 2500,
    totalLandedCents: 33750000,
    etaDay: 2,
    status: 'CONFIRMED',
    parentOrderId: null,
    recoveryPlanId: null,
    lineId: null,
    releaseEvidence: {
      verified: true,
      releasedQtyT: 500,
      reference: 'REL-UA-1042-SIGNED',
      penaltyCents: 0,
      note: 'Full 500 t released without penalty.',
    },
    createdBy: 'seed',
    createdAt: new Date().toISOString(),
  };
}

/**
 * Lightweight deterministic mock OptimizerPort for #10 unit tests
 * (real full optimizer is implemented independently by claude-2 in #18).
 */
function createMockOptimizer(): OptimizerPort {
  function buildLine(offer: OfferDto, qtyT: number, lineId: string, nowMs: number): PlanLine {
    const lineExCbamCents = qtyT * offer.deliveredPriceCentsPerT;
    const lineCbamCents = qtyT * offer.estimatedCbamCentsPerT;
    const confirmed = isConfirmedOfferAllocationValid(
      offer,
      {
        supplierId: offer.supplierId,
        offerId: offer.id,
        offerRevision: offer.revision,
        routeId: offer.routeId,
        qtyT,
        expectedPriceCentsPerT: offer.deliveredPriceCentsPerT,
        expectedCbamCentsPerT: offer.estimatedCbamCentsPerT,
        expectedCbamEvidenceStatus: offer.cbamEvidenceStatus,
        expectedEtaDay: offer.etaDay,
        expectedConditions: offer.conditions,
        expectedExpiresAt: offer.expiresAt,
      },
      nowMs,
    );
    return {
      lineId,
      offerId: offer.id,
      offerRevision: offer.revision,
      supplierId: offer.supplierId,
      lotId: offer.lotId,
      routeId: offer.routeId,
      qtyT,
      etaDay: offer.etaDay,
      deliveredPriceCentsPerT: offer.deliveredPriceCentsPerT,
      estimatedCbamCentsPerT: offer.estimatedCbamCentsPerT,
      lineExCbamCents,
      lineCbamCents,
      lineLandedCents: lineExCbamCents + lineCbamCents,
      cbamEvidenceStatus: offer.cbamEvidenceStatus,
      conditions: offer.conditions,
      expiresAt: offer.expiresAt,
      confirmed,
      confirmedQtyT: offer.confirmedQtyT,
    };
  }

  function simulateDowntimeDays(
    request: RequestConfig,
    arrivals: Array<{ etaDay: number; qtyT: number }>,
  ): { downtimeDays: number; indices: number[] } {
    let stock = request.initialStockT;
    const indices: number[] = [];
    for (let day = 0; day < request.horizonDays; day += 1) {
      const arrived = arrivals.filter((a) => a.etaDay === day).reduce((s, a) => s + a.qtyT, 0);
      stock += arrived;
      if (stock < request.dailyConsumptionT) {
        indices.push(day);
        stock = 0;
      } else {
        stock -= request.dailyConsumptionT;
      }
    }
    return { downtimeDays: indices.length, indices };
  }

  return {
    evaluateAll(offers, request, benchmarkA, nowIso): OptimizerResult {
      const nowMs = nowIso ? Date.parse(nowIso) : Date.now();
      const mode = benchmarkA ? 'RECOVERY' : 'SOURCING';
      const benchmarkPlan: EvaluatedPlan | null = benchmarkA
        ? {
            planKey: 'A1',
            label: 'Benchmark A (500t D6)',
            mode,
            isBenchmark: true,
            lines: [
              {
                lineId: 'bench-1',
                offerId: 'benchmark-A1',
                offerRevision: 1,
                supplierId: 'A_MANUAL',
                lotId: 'A-LOT',
                routeId: benchmarkA.routeId,
                qtyT: benchmarkA.qtyT,
                etaDay: benchmarkA.etaDay,
                deliveredPriceCentsPerT: benchmarkA.deliveredPriceCentsPerT,
                estimatedCbamCentsPerT: benchmarkA.estimatedCbamCentsPerT,
                lineExCbamCents: benchmarkA.qtyT * benchmarkA.deliveredPriceCentsPerT,
                lineCbamCents: benchmarkA.qtyT * benchmarkA.estimatedCbamCentsPerT,
                lineLandedCents:
                  benchmarkA.qtyT *
                  (benchmarkA.deliveredPriceCentsPerT + benchmarkA.estimatedCbamCentsPerT),
                cbamEvidenceStatus: benchmarkA.cbamEvidenceStatus,
                expiresAt: null,
                confirmed: false,
                confirmedQtyT: null,
              },
            ],
            exCbamCents: 33250000,
            cbamCents: 1250000,
            landedCostCents: 34500000,
            downtimeDays: 4,
            downtimeDayIndices: [2, 3, 4, 5],
            downtimeCostCents: 32000000,
            economicCostCents: 66500000,
            netBenefitVsBenchmarkCents: 0,
            minPreArrivalBufferT: 0,
            withinBudget: true,
            continuity: false,
            confirmed: false,
            verdictTag: 'BENCHMARK',
            dailyTimeline: [],
          }
        : null;

      const sorted = [...offers].sort((a, b) =>
        `${a.supplierId}-${a.routeId}`.localeCompare(`${b.supplierId}-${b.routeId}`),
      );
      const plans: EvaluatedPlan[] = [];

      // 1-supplier plans
      for (const o of sorted) {
        const cap = Math.min(o.maxT, o.lotMaxT);
        if (request.requiredQtyT >= o.minT && request.requiredQtyT <= cap) {
          const line = buildLine(o, request.requiredQtyT, `line-${o.routeId}`, nowMs);
          const dt = simulateDowntimeDays(request, [{ etaDay: o.etaDay, qtyT: request.requiredQtyT }]);
          const downtimeCostCents = dt.downtimeDays * request.downtimeCostCentsPerDay;
          const econ = line.lineLandedCents + downtimeCostCents;
          plans.push({
            planKey: o.routeId,
            label: `${o.routeId} (${request.requiredQtyT}t D${o.etaDay})`,
            mode,
            isBenchmark: false,
            lines: [line],
            exCbamCents: line.lineExCbamCents,
            cbamCents: line.lineCbamCents,
            landedCostCents: line.lineLandedCents,
            downtimeDays: dt.downtimeDays,
            downtimeDayIndices: dt.indices,
            downtimeCostCents,
            economicCostCents: econ,
            netBenefitVsBenchmarkCents: benchmarkPlan ? benchmarkPlan.economicCostCents - econ : null,
            minPreArrivalBufferT: 50,
            withinBudget: line.lineLandedCents <= request.budgetCents,
            continuity: dt.downtimeDays === 0,
            confirmed: Boolean(line.confirmed),
            verdictTag: line.lineLandedCents <= request.budgetCents ? 'CANDIDATE' : 'OVER_BUDGET',
            dailyTimeline: [],
          });
        }
      }

      // 2-supplier plans (distinct suppliers & lots)
      for (let i = 0; i < sorted.length; i += 1) {
        for (let j = i + 1; j < sorted.length; j += 1) {
          const o1 = sorted[i]!;
          const o2 = sorted[j]!;
          if (o1.supplierId === o2.supplierId || o1.lotId === o2.lotId) continue;
          const cap1 = Math.min(o1.maxT, o1.lotMaxT);
          const cap2 = Math.min(o2.maxT, o2.lotMaxT);
          for (let q1 = o1.minT; q1 <= cap1; q1 += request.lotStepT) {
            const q2 = request.requiredQtyT - q1;
            if (q2 < o2.minT || q2 > cap2 || q2 % request.lotStepT !== 0) continue;
            const l1 = buildLine(o1, q1, `line-${o1.routeId}`, nowMs);
            const l2 = buildLine(o2, q2, `line-${o2.routeId}`, nowMs);
            const landed = l1.lineLandedCents + l2.lineLandedCents;
            const dt = simulateDowntimeDays(request, [
              { etaDay: o1.etaDay, qtyT: q1 },
              { etaDay: o2.etaDay, qtyT: q2 },
            ]);
            const downtimeCostCents = dt.downtimeDays * request.downtimeCostCentsPerDay;
            const econ = landed + downtimeCostCents;
            const key = `${o1.routeId}+${o2.routeId}`;
            plans.push({
              planKey: key,
              label: `${o1.routeId} (${q1}t D${o1.etaDay}) + ${o2.routeId} (${q2}t D${o2.etaDay})`,
              mode,
              isBenchmark: false,
              lines: [l1, l2],
              exCbamCents: l1.lineExCbamCents + l2.lineExCbamCents,
              cbamCents: l1.lineCbamCents + l2.lineCbamCents,
              landedCostCents: landed,
              downtimeDays: dt.downtimeDays,
              downtimeDayIndices: dt.indices,
              downtimeCostCents,
              economicCostCents: econ,
              netBenefitVsBenchmarkCents: benchmarkPlan
                ? benchmarkPlan.economicCostCents - econ
                : null,
              minPreArrivalBufferT: dt.downtimeDays === 0 ? 50 : 0,
              withinBudget: landed <= request.budgetCents,
              continuity: dt.downtimeDays === 0,
              confirmed: Boolean(l1.confirmed && l2.confirmed),
              verdictTag: landed <= request.budgetCents ? 'CANDIDATE' : 'OVER_BUDGET',
              dailyTimeline: [],
            });
          }
        }
      }

      const rank = (arr: EvaluatedPlan[]) =>
        [...arr].sort((a, b) => {
          if (a.confirmed !== b.confirmed) return a.confirmed ? -1 : 1;
          if (a.economicCostCents !== b.economicCostCents) {
            return a.economicCostCents - b.economicCostCents;
          }
          return a.landedCostCents - b.landedCostCents;
        });

      const affordableCont = rank(plans.filter((p) => p.withinBudget && p.continuity));
      const affordableFallback = rank(plans.filter((p) => p.withinBudget && !p.continuity));
      const recommendedPlan = affordableCont[0] ?? affordableFallback[0] ?? null;

      const diagnosticCode =
        affordableCont.length > 0
          ? 'OPTIMAL_CONTINUITY'
          : plans.some((p) => p.continuity && !p.withinBudget)
            ? 'NO_CONTINUITY_PLAN_WITHIN_BUDGET'
            : affordableFallback.length > 0
              ? 'DOWNTIME_FALLBACK_ONLY'
              : 'NO_FEASIBLE_PLAN';

      return {
        mode,
        benchmarkA: benchmarkPlan,
        allPlans: plans,
        recommendedPlan,
        diagnosticCode,
      };
    },

    computeInternalBargainTargets(result, request): BargainTarget[] {
      if (result.allPlans.some((p) => p.withinBudget && p.continuity)) return [];
      const overBudgetCont = result.allPlans.filter((p) => !p.withinBudget && p.continuity);
      return overBudgetCont.map((plan) => ({
        planKey: plan.planKey,
        overageCents: plan.landedCostCents - request.budgetCents,
        flexibleLines: plan.lines
          .filter((l): l is PlanLine & { supplierId: SupplierId } => l.supplierId !== 'A_MANUAL')
          .map((l) => {
            const otherLanded = plan.landedCostCents - l.lineLandedCents;
            const maxUnit = Math.floor(
              (request.budgetCents - otherLanded - l.lineCbamCents) / l.qtyT,
            );
            return {
              supplierId: l.supplierId,
              offerId: l.offerId,
              offerRevision: l.offerRevision,
              routeId: l.routeId,
              qtyT: l.qtyT,
              currentPriceCentsPerT: l.deliveredPriceCentsPerT,
              internalMaxAllowablePriceCentsPerT: maxUnit,
            };
          }),
      }));
    },
  };
}

interface InMemoryPersistenceHarness {
  persistence: PersistencePort;
  order: OrderDto;
  savedOffers: OfferDto[];
  lastUpsertedPlan: Parameters<PersistencePort['upsertRecoveryPlan']>[0] | null;
  auditLogs: Array<Parameters<PersistencePort['appendAuditLog']>[0]>;
}

function createInMemoryPersistence(
  request: RequestConfig,
  initialOrder: OrderDto | null = makeInitialOrder(),
): InMemoryPersistenceHarness {
  let order = initialOrder ? { ...initialOrder } : makeInitialOrder();
  const offersById = new Map<string, OfferDto>();
  const auditLogs: Array<Parameters<PersistencePort['appendAuditLog']>[0]> = [];
  let lastPlan: Parameters<PersistencePort['upsertRecoveryPlan']>[0] | null = null;

  const harness: InMemoryPersistenceHarness = {
    order,
    savedOffers: [],
    lastUpsertedPlan: null,
    auditLogs,
    persistence: {
      getActiveRequest() {
        return request;
      },
      getOriginalOrder() {
        return order;
      },
      markOrderStatus(_orderId, status) {
        order = { ...order, status };
        harness.order = order;
      },
      saveOffers(offers) {
        for (const o of offers) {
          offersById.set(o.id, o);
        }
        harness.savedOffers = [...offersById.values()];
      },
      listOffersForRun(runId) {
        return [...offersById.values()].filter((o) => o.runId === runId);
      },
      upsertRecoveryPlan(plan) {
        lastPlan = plan;
        harness.lastUpsertedPlan = plan;
      },
      appendAuditLog(entry) {
        auditLogs.push(entry);
      },
      buildUiStateSnapshot(threadId): CarbonClearUiState {
        const metrics = (lastPlan?.metrics ?? {}) as Record<string, unknown>;
        return {
          syntheticDataBanner: 'SYNTHETIC DEMO DATA',
          llmMode: (metrics.llmMode as 'LIVE' | 'REPLAY') ?? 'REPLAY',
          workflowMode: lastPlan?.workflowMode,
          threadId,
          runId: lastPlan?.runId ?? null,
          planId: lastPlan?.id ?? null,
          revision: lastPlan?.revision ?? 0,
          planHash: lastPlan?.planHash ?? null,
          workflowState: lastPlan?.state ?? 'DETECTED',
          activeRole: 'Aprobator financiar',
          request,
          initialOrder: lastPlan?.workflowMode === 'SOURCING' ? null : order,
          createdLocalOrders: [],
          diagnosis: lastPlan?.diagnosis ?? null,
          offers: [...offersById.values()],
          benchmarkA: null,
          evaluatedPlans: lastPlan?.alternatives ?? [],
          winningPlan: lastPlan?.winningPlan ?? null,
          noFeasibleReason: (metrics.noFeasibleReason as string | null) ?? null,
          negotiatedSavingsCents: (metrics.negotiatedSavingsCents as number) ?? 0,
          netEconomicBenefitVsACents:
            (metrics.netEconomicBenefitVsACents as number | null) ?? null,
          expiresAt: lastPlan?.expiresAt ?? null,
          pendingInterrupt: null,
          timeline: [],
          a2aTranscript: [],
        };
      },
    },
  };

  return harness;
}

function createRecordingSink() {
  const startedSteps: RecoveryWorkflowState[] = [];
  const finishedSteps: RecoveryWorkflowState[] = [];
  const toolCalls: Array<{ toolName: string; args: Record<string, unknown> }> = [];
  const timeline: AgentTimelineItem[] = [];
  const snapshots: CarbonClearUiState[] = [];

  const sink: WorkflowEventSink = {
    onStepStarted(step) {
      startedSteps.push(step);
    },
    onStepFinished(step) {
      finishedSteps.push(step);
    },
    onToolCall(event) {
      toolCalls.push({ toolName: event.toolName, args: event.args });
    },
    onTimelineEntry(entry) {
      timeline.push(entry);
    },
    onStateSnapshot(snapshot) {
      snapshots.push(snapshot);
    },
  };

  return { sink, startedSteps, finishedSteps, toolCalls, timeline, snapshots };
}

describe('Mode-Aware State Machine (state-machine.ts)', () => {
  it('enforces RECOVERY requires DETECTED->DIAGNOSING while SOURCING enters DETECTED->DISCOVERY directly', () => {
    expect(() => assertValidTransition('DETECTED', 'DIAGNOSING', 'RECOVERY')).not.toThrow();
    expect(() => assertValidTransition('DETECTED', 'DISCOVERY', 'RECOVERY')).toThrow(
      /INVALID_STATE_TRANSITION/,
    );

    expect(() => assertValidTransition('DETECTED', 'DISCOVERY', 'SOURCING')).not.toThrow();
    expect(() => assertValidTransition('DETECTED', 'DIAGNOSING', 'SOURCING')).toThrow(
      /INVALID_STATE_TRANSITION/,
    );
    expect(getAllowedTransitions('DIAGNOSING', 'SOURCING')).toEqual([]);

    // Shared transitions for unsupported CN and direct affordable sourcing plans
    expect(() => assertValidTransition('DISCOVERY', 'NO_FEASIBLE_PLAN', 'SOURCING')).not.toThrow();
    expect(() => assertValidTransition('DISCOVERY', 'NO_FEASIBLE_PLAN', 'RECOVERY')).not.toThrow();
    expect(() => assertValidTransition('OPTIMIZING', 'REVALIDATING', 'SOURCING')).not.toThrow();
    expect(() => assertValidTransition('OPTIMIZING', 'REVALIDATING', 'RECOVERY')).not.toThrow();
  });
});

describe('Shared Sourcing & Recovery Workflow Orchestrator (Gemini 4 Neon Ultra)', () => {
  let peerB: RunningPeerServer;
  let peerC: RunningPeerServer;
  let peerD: RunningPeerServer;
  let peerUrls: Record<SupplierId, string>;

  beforeAll(async () => {
    [peerB, peerC, peerD] = await Promise.all([
      startPeerServer('B', { port: 0 }),
      startPeerServer('C', { port: 0 }),
      startPeerServer('D', { port: 0 }),
    ]);
    peerUrls = { B: peerB.baseUrl, C: peerC.baseUrl, D: peerD.baseUrl };
  });

  afterAll(async () => {
    await Promise.all([peerB?.close(), peerC?.close(), peerD?.close()]);
  });

  beforeEach(async () => {
    await Promise.all([
      fetch(`${peerB.baseUrl}/dev/reset`, { method: 'POST' }),
      fetch(`${peerC.baseUrl}/dev/reset`, { method: 'POST' }),
      fetch(`${peerD.baseUrl}/dev/reset`, { method: 'POST' }),
    ]);
  });

  it('executes full RECOVERY workflow on PO #1042 (B1+C2 €377k, 10-term bindings, -€8k savings, Aprobator financiar HITL)', async () => {
    const store = createInMemoryPersistence(NOMINAL_REQUEST);
    const gateway = new PolicyGateway();
    const agents = createAgentRuntime(createReplayLlmClient());
    const optimizer = createMockOptimizer();
    const workflow = createRecoveryWorkflow({
      persistence: store.persistence,
      optimizer,
      gateway,
      agents,
      benchmarkA: BENCHMARK_A,
    });

    const events = createRecordingSink();
    const result = await workflow.runRecovery({
      threadId: 'thread-rec-1',
      runId: 'run-rec-1',
      rawNotice:
        'Alertă furnizor #1042 (Ucraina): Linia de laminare la cald aferentă PO #1042 (500 t, CN 72083800) s-a oprit complet. Confirmarea semnată de eliberare integrală fără penalități (REL-UA-1042-SIGNED) este atașată.',
      actorRole: 'Aprobator financiar',
      peerUrls,
      sink: events.sink,
    });

    // State & event ordering
    expect(events.startedSteps).toEqual([
      'DIAGNOSING',
      'DISCOVERY',
      'OPTIMIZING',
      'BARGAINING',
      'REVALIDATING',
      'AWAITING_APPROVAL',
    ]);
    expect(events.snapshots).toHaveLength(1);
    expect(events.timeline.length).toBeGreaterThanOrEqual(6);

    // Original PO marked AT_RISK (never cancelled)
    expect(store.order.status).toBe('AT_RISK');

    // Persisted plan & HITL interrupt
    const persisted = store.lastUpsertedPlan!;
    expect(persisted.state).toBe('AWAITING_APPROVAL');
    expect(persisted.workflowMode).toBe('RECOVERY');
    expect(persisted.parentOrderId).toBe('ord-po-1042');
    expect(persisted.winningPlan?.planKey).toBe('B1+C2');
    expect(persisted.winningPlan?.landedCostCents).toBe(37700000);
    expect(persisted.winningPlan?.downtimeDays).toBe(0);
    expect(persisted.winningPlan?.confirmed).toBe(true);
    expect(persisted.metrics?.negotiatedSavingsCents).toBe(800000);
    expect(persisted.planHash).toMatch(/^[0-9a-f]{64}$/);
    expect(persisted.offerTermsFingerprint).toMatch(/^[0-9a-f]{64}$/);

    // Verify offerTermsFingerprint matches computeOfferTermsFingerprint on winning offers
    const winningOfferIds = new Set(persisted.winningPlan!.lines.map((l) => l.offerId));
    const winningOffers = store.savedOffers.filter((o) => winningOfferIds.has(o.id));
    expect(persisted.offerTermsFingerprint).toBe(computeOfferTermsFingerprint(winningOffers));

    // Verify EVERY line in winningPlan passes strict 10-term assertPlanLineMatchesConfirmedOffer
    for (const line of persisted.winningPlan!.lines) {
      const backing = winningOffers.find((o) => o.id === line.offerId)!;
      const binding = assertPlanLineMatchesConfirmedOffer(backing, line);
      expect(binding.confirmedQtyT).toBe(line.qtyT);
    }

    // Shared lot guard: C1 was NOT confirmed alongside C2
    const offerC1 = store.savedOffers.find((o) => o.routeId === 'C1');
    expect(offerC1?.status).toBe('INDICATIVE');

    expect(result.interrupt).toMatchObject({
      reason: 'hitl_plan_approval',
      planId: 'plan-run-rec-1',
      revision: 1,
      planHash: persisted.planHash,
      requiredRole: 'Aprobator financiar',
      landedCostCents: 37700000,
    });
  });

  it('halts ambiguous RECOVERY notice in NEEDS_CLARIFICATION with 0 A2A calls and resumes cleanly with ClarificationResumePayload', async () => {
    const store = createInMemoryPersistence(NOMINAL_REQUEST);
    const gateway = new PolicyGateway();
    const discoverSpy = vi.spyOn(gateway, 'discoverAll');
    const agents = createAgentRuntime(createReplayLlmClient());
    const workflow = createRecoveryWorkflow({
      persistence: store.persistence,
      optimizer: createMockOptimizer(),
      gateway,
      agents,
      benchmarkA: BENCHMARK_A,
    });

    const events1 = createRecordingSink();
    const ambiguousNotice =
      'Zvon neconfirmat din piață: fabrica parteneră pentru PO #1042 ar putea avea întârzieri săptămâna viitoare. Nu avem încă confirmare scrisă.';

    const halted = await workflow.runRecovery({
      threadId: 'thread-clarify-1',
      runId: 'run-clarify-1',
      rawNotice: ambiguousNotice,
      actorRole: 'Achizitor',
      peerUrls,
      sink: events1.sink,
    });

    expect(halted.interrupt?.reason).toBe('needs_clarification');
    expect(store.lastUpsertedPlan?.state).toBe('NEEDS_CLARIFICATION');
    expect(discoverSpy).not.toHaveBeenCalled();
    expect(store.order.status).toBe('CONFIRMED'); // Untouched!

    // Resume with ClarificationResumePayload -> completes full workflow
    const events2 = createRecordingSink();
    const resumed = await workflow.runRecovery({
      threadId: 'thread-clarify-1',
      runId: 'run-clarify-2',
      rawNotice: ambiguousNotice,
      actorRole: 'Aprobator financiar',
      clarification: {
        clarificationText: 'Confirmed complete mill shutdown by plant director.',
        confirmedReleasedQtyT: 500,
        releaseReference: 'REL-UA-1042-CONFIRMED',
      },
      peerUrls,
      sink: events2.sink,
    });

    expect(discoverSpy).toHaveBeenCalledTimes(1);
    expect(resumed.interrupt?.reason).toBe('hitl_plan_approval');
    expect(store.lastUpsertedPlan?.state).toBe('AWAITING_APPROVAL');
    expect(store.lastUpsertedPlan?.winningPlan?.planKey).toBe('B1+C2');
  });

  it('executes SOURCING mode directly (DETECTED -> DISCOVERY, 0 RecoveryAgent calls, parentOrderId=null, benchmarkA=null, Achizitor limit)', async () => {
    const sourcingRequest: RequestConfig = {
      ...NOMINAL_REQUEST,
      id: 'req-src-250',
      requiredQtyT: 250,
      initialStockT: 300,
      dailyConsumptionT: 0,
      budgetCents: 19000000, // €190k (<= €200k Achizitor limit)
    };
    const store = createInMemoryPersistence(sourcingRequest, null);
    const gateway = new PolicyGateway();
    const agents = createAgentRuntime(createReplayLlmClient());
    const diagnoseSpy = vi.spyOn(agents, 'diagnoseIncident');
    const workflow = createRecoveryWorkflow({
      persistence: store.persistence,
      optimizer: createMockOptimizer(),
      gateway,
      agents,
      benchmarkA: BENCHMARK_A,
    });

    const events = createRecordingSink();
    const result = await workflow.runWorkflow!({
      mode: 'SOURCING',
      threadId: 'thread-src-1',
      runId: 'run-src-1',
      requestId: sourcingRequest.id,
      actorRole: 'Achizitor',
      peerUrls,
      sink: events.sink,
    });

    // Zero RecoveryAgent calls; direct OPTIMIZING -> REVALIDATING without unnecessary BARGAINING
    expect(diagnoseSpy).not.toHaveBeenCalled();
    expect(events.startedSteps).toEqual([
      'DISCOVERY',
      'OPTIMIZING',
      'REVALIDATING',
      'AWAITING_APPROVAL',
    ]);

    const persisted = store.lastUpsertedPlan!;
    expect(persisted.workflowMode).toBe('SOURCING');
    expect(persisted.parentOrderId).toBeNull();
    expect(persisted.diagnosis).toBeNull();
    expect(persisted.winningPlan?.netBenefitVsBenchmarkCents).toBeNull();
    expect(persisted.winningPlan?.confirmed).toBe(true);
    expect(persisted.winningPlan?.withinBudget).toBe(true);
    expect(persisted.winningPlan?.landedCostCents).toBeLessThanOrEqual(19000000);

    // Every line passes 10-term binding check
    for (const line of persisted.winningPlan!.lines) {
      const offer = store.savedOffers.find((o) => o.id === line.offerId)!;
      assertPlanLineMatchesConfirmedOffer(offer, line);
    }

    // Under €200,000 -> requires Achizitor (not Aprobator financiar)
    expect(result.interrupt?.requiredRole).toBe('Achizitor');
    expect(result.state.initialOrder).toBeNull();
  });

  it('transitions to NO_FEASIBLE_PLAN with explicit noFeasibleReason and 0 fabricated offers on unsupported CN 76061220', async () => {
    const unsupportedRequest: RequestConfig = {
      ...NOMINAL_REQUEST,
      id: 'req-src-alu',
      cnCode: '76061220',
      materialSpec: 'Aluminum Alloy Sheet (EN AW-5754 / CN 76061220)',
      requiredQtyT: 200,
    };
    const store = createInMemoryPersistence(unsupportedRequest, null);
    const gateway = new PolicyGateway();
    const agents = createAgentRuntime(createReplayLlmClient());
    const workflow = createRecoveryWorkflow({
      persistence: store.persistence,
      optimizer: createMockOptimizer(),
      gateway,
      agents,
      benchmarkA: BENCHMARK_A,
    });

    const events = createRecordingSink();
    const result = await workflow.runWorkflow!({
      mode: 'SOURCING',
      threadId: 'thread-alu-1',
      runId: 'run-alu-1',
      requestId: unsupportedRequest.id,
      actorRole: 'Achizitor',
      peerUrls,
      sink: events.sink,
    });

    expect(result.interrupt).toBeNull();
    expect(store.savedOffers).toEqual([]);
    expect(store.lastUpsertedPlan?.state).toBe('NO_FEASIBLE_PLAN');
    expect(result.state.noFeasibleReason).toContain('UNSUPPORTED_CN_CODE');
    expect(result.state.noFeasibleReason).toContain('72083800');
  });

  it('obtains route-specific firm confirmation on fallback plan B1+C1 under €370k budget without confirming C2', async () => {
    const tightBudgetRequest: RequestConfig = {
      ...NOMINAL_REQUEST,
      budgetCents: 37000000, // €370k -> B1+C2 (€377k) over budget; B1+C1 (€369.5k, 2d downtime) wins!
    };
    const store = createInMemoryPersistence(tightBudgetRequest);
    const gateway = new PolicyGateway();
    const agents = createAgentRuntime(createReplayLlmClient());
    const workflow = createRecoveryWorkflow({
      persistence: store.persistence,
      optimizer: createMockOptimizer(),
      gateway,
      agents,
      benchmarkA: BENCHMARK_A,
    });

    const events = createRecordingSink();
    const result = await workflow.runRecovery({
      threadId: 'thread-370k',
      runId: 'run-370k',
      rawNotice:
        'Alertă furnizor #1042 (Ucraina): Linia de laminare la cald aferentă PO #1042 s-a oprit complet. Eliberare semnată REL-UA-1042-SIGNED atașată.',
      actorRole: 'Aprobator financiar',
      peerUrls,
      sink: events.sink,
    });

    const persisted = store.lastUpsertedPlan!;
    expect(persisted.state).toBe('AWAITING_APPROVAL');
    expect(persisted.winningPlan?.planKey).toBe('B1+C1');
    expect(persisted.winningPlan?.landedCostCents).toBe(36950000);
    expect(persisted.winningPlan?.downtimeDays).toBe(2);
    expect(persisted.winningPlan?.confirmed).toBe(true);
    expect(result.interrupt?.reason).toBe('hitl_plan_approval');

    // C1 confirmed, C2 remains INDICATIVE (never confirms both routes on shared 300t lot!)
    const offerC1 = store.savedOffers.find((o) => o.routeId === 'C1')!;
    const offerC2 = store.savedOffers.find((o) => o.routeId === 'C2')!;
    expect(offerC1.status).toBe('CONFIRMED');
    expect(offerC1.confirmedQtyT).toBe(300);
    expect(offerC2.status).toBe('INDICATIVE');
    expect(offerC2.confirmedQtyT).toBeNull();

    for (const line of persisted.winningPlan!.lines) {
      const offer = store.savedOffers.find((o) => o.id === line.offerId)!;
      assertPlanLineMatchesConfirmedOffer(offer, line);
    }
  });
});
