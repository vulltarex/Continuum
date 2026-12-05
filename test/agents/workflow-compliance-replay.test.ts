import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  validateDecisionCandidateBindings,
  type AgentTimelineItem,
  type BenchmarkOffer,
  type BuyerPreferences,
  type CarbonClearUiState,
  type DecisionSetDto,
  type EvaluatedPlan,
  type OfferDto,
  type OptimizerPort,
  type OrderDto,
  type PeerQuoteResponse,
  type PersistedComplianceState,
  type PersistencePort,
  type PolicyGatewayPort,
  type RecoveryWorkflowState,
  type RequestConfig,
  type SupplierId,
  type WorkflowEventSink,
} from '@carbonclear/shared';
import {
  createComplianceEngine,
  createDeterministicOptimizer,
  createSupplierProfileStore,
  loadSupplierProfiles,
} from '@carbonclear/optimizer';
import { createAgentRuntime, createReplayLlmClient } from '@carbonclear/agents';
import { PolicyGateway } from '../../apps/api/src/gateway/policy-gateway.js';
import { assertValidTransition } from '../../apps/api/src/orchestrator/state-machine.js';
import { createRecoveryWorkflow } from '../../apps/api/src/orchestrator/recovery-workflow.js';
import { startPeerServer, type RunningPeerServer } from '../../apps/peers/src/server.js';

const FIXED_NOW_ISO = '2026-12-05T12:05:00.000Z';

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

const NOMINAL_NOTICE =
  'Alertă furnizor #1042 (Ucraina): Linia de laminare la cald aferentă PO #1042 (500 t, CN 72083800) s-a oprit complet. Confirmarea semnată de eliberare integrală fără penalități (REL-UA-1042-SIGNED) este atașată.';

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
    createdAt: FIXED_NOW_ISO,
  };
}

interface PersistenceHarness {
  persistence: PersistencePort;
  offersById: Map<string, OfferDto>;
  planHistory: Array<Parameters<PersistencePort['upsertRecoveryPlan']>[0]>;
  lastPlan: Parameters<PersistencePort['upsertRecoveryPlan']>[0] | null;
  auditLogs: Array<Parameters<PersistencePort['appendAuditLog']>[0]>;
  preferences: BuyerPreferences;
}

function createCompliancePersistence(
  request: RequestConfig = NOMINAL_REQUEST,
  initialPreferences: BuyerPreferences = { favoriteSupplierIds: ['D'], trustedOnly: false },
): PersistenceHarness {
  let order = makeInitialOrder();
  const offersById = new Map<string, OfferDto>();
  const auditLogs: Array<Parameters<PersistencePort['appendAuditLog']>[0]> = [];
  const planHistory: Array<Parameters<PersistencePort['upsertRecoveryPlan']>[0]> = [];
  let lastPlan: Parameters<PersistencePort['upsertRecoveryPlan']>[0] | null = null;
  let preferences: BuyerPreferences = { ...initialPreferences };

  const harness: PersistenceHarness = {
    offersById,
    planHistory,
    lastPlan: null,
    auditLogs,
    preferences,
    persistence: {
      getActiveRequest() {
        return request;
      },
      getOriginalOrder() {
        return order;
      },
      markOrderStatus(_orderId, status) {
        order = { ...order, status };
      },
      saveOffers(offers) {
        for (const o of offers) offersById.set(o.id, o);
      },
      listOffersForRun(runId) {
        return [...offersById.values()].filter((o) => o.runId === runId);
      },
      upsertRecoveryPlan(plan) {
        lastPlan = plan;
        harness.lastPlan = plan;
        planHistory.push(plan);
      },
      getBuyerPreferences() {
        return preferences;
      },
      saveBuyerPreferences(next) {
        preferences = { ...next };
        harness.preferences = preferences;
      },
      appendAuditLog(entry) {
        auditLogs.push(entry);
      },
      buildUiStateSnapshot(threadId): CarbonClearUiState {
        const metrics = (lastPlan?.metrics ?? {}) as Record<string, unknown>;
        const comp: PersistedComplianceState | null = lastPlan?.complianceState ?? null;
        const ds: DecisionSetDto | null = lastPlan?.decisionSet ?? null;
        return {
          syntheticDataBanner: 'SYNTHETIC DEMO DATA',
          llmMode: (metrics.llmMode as 'LIVE' | 'REPLAY') ?? 'REPLAY',
          workflowMode: lastPlan?.workflowMode,
          scenarioId: comp?.scenarioId,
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
          decisionSet: ds,
          selectedCandidateId: lastPlan?.selectedCandidateId ?? ds?.selectedCandidateId ?? null,
          preferences,
          complianceByOfferId: comp?.complianceByOfferId,
          regulatoryAlerts: comp?.regulatoryAlerts,
          catalogMeta: comp?.catalogMeta ?? null,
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
  const timeline: AgentTimelineItem[] = [];
  const snapshots: CarbonClearUiState[] = [];
  const sink: WorkflowEventSink = {
    onStepStarted(step) {
      startedSteps.push(step);
    },
    onStepFinished() {},
    onToolCall() {},
    onTimelineEntry(entry) {
      timeline.push(entry);
    },
    onStateSnapshot(snapshot) {
      snapshots.push(snapshot);
    },
  };
  return { sink, startedSteps, timeline, snapshots };
}

async function switchPeersScenario(
  peers: RunningPeerServer[],
  scenarioId: 'v4_frozen' | 'demo_recovery_compliance' | 'demo_restricted_origin',
): Promise<void> {
  await Promise.all(
    peers.map((p) =>
      fetch(`${p.baseUrl}/dev/override`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scenarioId }),
      }),
    ),
  );
}

describe('Compliance-Aware Workflow, Pre-Confirmation Integrity, Favorite Confirm & Mid-Flight Replay (#48)', () => {
  let peerB: RunningPeerServer;
  let peerC: RunningPeerServer;
  let peerD: RunningPeerServer;
  let peerUrls: Record<SupplierId, string>;
  const fixedClock = () => new Date(FIXED_NOW_ISO);
  const fixedNowMs = Date.parse(FIXED_NOW_ISO);

  beforeAll(async () => {
    [peerB, peerC, peerD] = await Promise.all([
      startPeerServer('B', { port: 0, now: fixedClock }),
      startPeerServer('C', { port: 0, now: fixedClock }),
      startPeerServer('D', { port: 0, now: fixedClock }),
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

  it('allows AWAITING_APPROVAL -> REVALIDATING transition in state machine', () => {
    expect(() => assertValidTransition('AWAITING_APPROVAL', 'REVALIDATING', 'RECOVERY')).not.toThrow();
    expect(() => assertValidTransition('AWAITING_APPROVAL', 'REVALIDATING', 'SOURCING')).not.toThrow();
  });

  it('Acceptance Tests #3, #4, #8: demo_recovery_compliance retrieves D evidence via real A2A, reuses B1 confirmation without re-confirming, and publishes 3 executable candidates', async () => {
    await switchPeersScenario([peerB, peerC, peerD], 'demo_recovery_compliance');

    const store = createCompliancePersistence();
    const gateway = new PolicyGateway();
    const confirmSpy = vi.spyOn(gateway, 'confirmOffer');
    const evidenceSpy = vi.spyOn(gateway, 'requestComplianceEvidence');

    const workflow = createRecoveryWorkflow({
      persistence: store.persistence,
      optimizer: createDeterministicOptimizer(),
      gateway,
      agents: createAgentRuntime(createReplayLlmClient()),
      benchmarkA: BENCHMARK_A,
      complianceEngine: createComplianceEngine(),
      supplierProfileStore: createSupplierProfileStore(loadSupplierProfiles()),
      now: fixedClock,
    });

    const events = createRecordingSink();
    const result = await workflow.runWorkflow!({
      mode: 'RECOVERY',
      scenarioId: 'demo_recovery_compliance',
      threadId: 'thread-comp-1',
      runId: 'run-comp-1',
      rawNotice: NOMINAL_NOTICE,
      actorRole: 'Aprobator financiar',
      preferences: { favoriteSupplierIds: ['D'], trustedOnly: false },
      peerUrls,
      sink: events.sink,
    });

    expect(result.interrupt?.reason).toBe('hitl_plan_approval');
    expect(result.interrupt?.revision).toBe(1);
    expect(result.interrupt?.decisionSetId).toBe('ds-run-comp-1');

    // Real A2A evidence retrieval dispatched ONLY to Peer D (missing melt-and-pour + origin)
    expect(evidenceSpy).toHaveBeenCalledTimes(1);
    expect(evidenceSpy.mock.calls[0]?.[0].offerId).toContain('-D-D1');

    // Timeline sub-events emitted truthfully
    const titles = events.timeline.map((t) => t.title);
    expect(titles).toContain('Compliance screening started');
    expect(titles).toContain('Missing evidence identified');
    expect(titles).toContain('A2A evidence request dispatched');
    expect(titles).toContain('Supplier evidence received');
    expect(titles).toContain('Evidence validated');
    expect(titles).toContain('Alternatives reevaluated');
    expect(titles).toContain('Decision set ready');

    // DecisionSet has 3 distinct non-conflicting executable candidates:
    // B1+C2 (€377k, 0d), B1+D1 (€378.5k, 0d), C1+D1 (€351.5k, 2d, safely reusing D1@300t!)
    const ds = store.lastPlan?.decisionSet!;
    expect(ds).toBeDefined();
    expect(ds.status).toBe('OPEN');
    expect(ds.revision).toBe(1);
    expect(ds.candidates).toHaveLength(3);
    expect(ds.candidates.map((c) => c.planKey)).toEqual(['B1+C2', 'B1+D1', 'C1+D1']);
    expect(ds.candidates.every((c) => c.executable === true)).toBe(true);
    expect(ds.candidates.every((c) => c.complianceStatus === 'PASS')).toBe(true);

    // Every single executable candidate passes strict 10-term binding validation against live offers
    for (const candidate of ds.candidates) {
      validateDecisionCandidateBindings(candidate, store.offersById, fixedNowMs);
    }

    // B1 was already CONFIRMED during bargaining (@ €820/t for 200t) and REUSED across B1+C2 and B1+D1 — 0 redundant confirmOffer calls!
    const offerB1 = [...store.offersById.values()].find((o) => o.routeId === 'B1')!;
    expect(offerB1.status).toBe('CONFIRMED');
    expect(offerB1.confirmedQtyT).toBe(200);
    expect(offerB1.deliveredPriceCentsPerT).toBe(82000);
    const b1ConfirmCalls = confirmSpy.mock.calls.filter(([cmd]) => cmd.offerId.includes('-B-B1'));
    expect(b1ConfirmCalls.length).toBeLessThanOrEqual(1);

    // D1 was confirmed ONCE at 300t and safely reused across B1+D1 and C1+D1_200_300 — conflicting 200t plans stayed indicative!
    const offerD1 = [...store.offersById.values()].find((o) => o.routeId === 'D1')!;
    expect(offerD1.status).toBe('CONFIRMED');
    expect(offerD1.confirmedQtyT).toBe(300);
    expect(ds.indicativeFavorites?.some((c) => !c.executable)).toBe(true);
  });

  it('Acceptance Tests #1 & #2: demo_restricted_origin excludes cheapest favorite Peer D deterministically', async () => {
    await switchPeersScenario([peerB, peerC, peerD], 'demo_restricted_origin');

    const store = createCompliancePersistence();
    const gateway = new PolicyGateway();
    const workflow = createRecoveryWorkflow({
      persistence: store.persistence,
      optimizer: createDeterministicOptimizer(),
      gateway,
      agents: createAgentRuntime(createReplayLlmClient()),
      benchmarkA: BENCHMARK_A,
      complianceEngine: createComplianceEngine(),
      supplierProfileStore: createSupplierProfileStore(loadSupplierProfiles()),
      now: fixedClock,
    });

    const events = createRecordingSink();
    await workflow.runWorkflow!({
      mode: 'RECOVERY',
      scenarioId: 'demo_restricted_origin',
      threadId: 'thread-restr-1',
      runId: 'run-restr-1',
      rawNotice: NOMINAL_NOTICE,
      actorRole: 'Aprobator financiar',
      preferences: { favoriteSupplierIds: ['D'], trustedOnly: false },
      peerUrls,
      sink: events.sink,
    });

    const ds = store.lastPlan?.decisionSet!;
    expect(ds.candidates.map((c) => c.planKey)).toEqual(['B1+C2', 'B1+C1']);
    expect(ds.candidates.some((c) => c.plan.lines.some((l) => l.supplierId === 'D'))).toBe(false);
    expect(events.timeline.some((t) => t.title === 'Supplier excluded')).toBe(true);
    const offerD = [...store.offersById.values()].find((o) => o.supplierId === 'D')!;
    expect(store.lastPlan?.complianceState?.complianceByOfferId[offerD.id]?.overallStatus).toBe(
      'BLOCKED',
    );
  });

  it('Acceptance Test #14: conflicting same-offerId confirmation terms protect higher-priority candidate and keep lower-priority indicative', async () => {
    const store = createCompliancePersistence();
    const nowIso = FIXED_NOW_ISO;
    const expiresAt = '2026-12-05T12:20:00.000Z';

    const offerX: OfferDto = {
      id: 'offer-X1',
      runId: 'run-conflict',
      rfqId: 'rfq-conflict',
      supplierId: 'B',
      lotId: 'B-LOT-2026',
      lotMaxT: 300,
      routeId: 'B1',
      revision: 1,
      minT: 100,
      maxT: 300,
      stepT: 50,
      confirmedQtyT: null,
      etaDay: 1,
      deliveredPriceCentsPerT: 70000,
      estimatedCbamCentsPerT: 0,
      cbamEvidenceStatus: 'EU_FREE_CIRCULATION',
      cbamEvidence: {
        supplierRegistrationCountry: 'DE',
        shipmentOriginCountry: 'DE',
        customsOriginCountry: 'DE',
        meltAndPourCountry: 'DE',
        steelInputOriginCountry: 'DE',
      },
      commercialTermsText: 'Firm EU lot.',
      conditions: { firmQuote: true },
      status: 'INDICATIVE',
      issuedAt: nowIso,
      expiresAt,
      sourcePeerUrl: peerB.baseUrl,
    };

    const offerY: OfferDto = {
      ...offerX,
      id: 'offer-Y1',
      supplierId: 'C',
      lotId: 'C-LOT-EAF-2026',
      routeId: 'C2',
      lotMaxT: 350,
      maxT: 350,
      etaDay: 5,
      deliveredPriceCentsPerT: 68000,
    };

    const confirmCalls: Array<{ offerId: string; qtyT: number }> = [];
    const mockGateway: PolicyGatewayPort = {
      async discoverAll() {
        return { rfqId: 'rfq-conflict', offers: [offerX, offerY], noOfferResponses: [], errors: [] };
      },
      async sendCounteroffer() {
        throw new Error('unexpected counteroffer');
      },
      async confirmOffer(cmd): Promise<PeerQuoteResponse> {
        confirmCalls.push({ offerId: cmd.offerId, qtyT: cmd.qtyT });
        const target = cmd.offerId === offerX.id ? offerX : offerY;
        const rev = target.revision + confirmCalls.filter((c) => c.offerId === cmd.offerId).length;
        return {
          type: 'quote.response',
          commandId: 'cmd-conf',
          rfqId: 'rfq-conflict',
          offerId: target.id,
          offerRevision: rev,
          supplierId: target.supplierId,
          routeId: target.routeId,
          decision: 'CONFIRMED',
          qtyT: cmd.qtyT,
          etaDay: target.etaDay,
          deliveredPriceCentsPerT: cmd.expectedPriceCentsPerT,
          estimatedCbamCentsPerT: 0,
          conditions: { dispatchAfterApproval: true, validityMinutes: 15 },
          commercialTermsText: 'Confirmed',
          expiresAt,
        };
      },
      registerTrustedOffers() {},
      getRedactedAuditTranscript: () => [],
    };

    // Custom optimizer returning ONLY 2 plans that conflict on offerX (200t vs 150t)
    const conflictOptimizer: OptimizerPort = {
      evaluateAll(offers) {
        const bx = offers.find((o) => o.id === 'offer-X1')!;
        const cy = offers.find((o) => o.id === 'offer-Y1')!;
        const mkPlan = (planKey: string, qx: number, qy: number, landed: number): EvaluatedPlan => ({
          planKey,
          label: `${planKey} (${qx}+${qy})`,
          isBenchmark: false,
          lines: [
            {
              lineId: `${planKey}:L1`,
              offerId: bx.id,
              offerRevision: bx.revision,
              supplierId: 'B',
              lotId: bx.lotId,
              routeId: bx.routeId,
              qtyT: qx,
              etaDay: 1,
              deliveredPriceCentsPerT: bx.deliveredPriceCentsPerT,
              estimatedCbamCentsPerT: 0,
              lineExCbamCents: qx * bx.deliveredPriceCentsPerT,
              lineCbamCents: 0,
              lineLandedCents: qx * bx.deliveredPriceCentsPerT,
              cbamEvidenceStatus: bx.cbamEvidenceStatus,
              conditions: bx.conditions,
              expiresAt: bx.expiresAt,
              confirmed: bx.status === 'CONFIRMED' && bx.confirmedQtyT === qx,
              confirmedQtyT: bx.confirmedQtyT,
            },
            {
              lineId: `${planKey}:L2`,
              offerId: cy.id,
              offerRevision: cy.revision,
              supplierId: 'C',
              lotId: cy.lotId,
              routeId: cy.routeId,
              qtyT: qy,
              etaDay: 5,
              deliveredPriceCentsPerT: cy.deliveredPriceCentsPerT,
              estimatedCbamCentsPerT: 0,
              lineExCbamCents: qy * cy.deliveredPriceCentsPerT,
              lineCbamCents: 0,
              lineLandedCents: qy * cy.deliveredPriceCentsPerT,
              cbamEvidenceStatus: cy.cbamEvidenceStatus,
              conditions: cy.conditions,
              expiresAt: cy.expiresAt,
              confirmed: cy.status === 'CONFIRMED' && cy.confirmedQtyT === qy,
              confirmedQtyT: cy.confirmedQtyT,
            },
          ],
          exCbamCents: landed,
          cbamCents: 0,
          landedCostCents: landed,
          downtimeDays: planKey === 'PLAN_200_300' ? 0 : 1,
          downtimeDayIndices: planKey === 'PLAN_200_300' ? [] : [4],
          downtimeCostCents: planKey === 'PLAN_200_300' ? 0 : 8000000,
          economicCostCents: landed + (planKey === 'PLAN_200_300' ? 0 : 8000000),
          netBenefitVsBenchmarkCents: null,
          minPreArrivalBufferT: 50,
          withinBudget: true,
          continuity: planKey === 'PLAN_200_300',
          confirmed:
            bx.status === 'CONFIRMED' &&
            bx.confirmedQtyT === qx &&
            cy.status === 'CONFIRMED' &&
            cy.confirmedQtyT === qy,
          verdictTag: 'CANDIDATE',
          dailyTimeline: [],
        });

        const p1 = mkPlan('PLAN_200_300', 200, 300, 34400000);
        const p2 = mkPlan('PLAN_150_350', 150, 350, 34300000);
        return {
          benchmarkA: null,
          allPlans: [p1, p2],
          recommendedPlan: p1,
          diagnosticCode: 'OPTIMAL_CONTINUITY',
        };
      },
      computeInternalBargainTargets: () => [],
    };

    const workflow = createRecoveryWorkflow({
      persistence: store.persistence,
      optimizer: conflictOptimizer,
      gateway: mockGateway,
      agents: createAgentRuntime(createReplayLlmClient()),
      benchmarkA: BENCHMARK_A,
      complianceEngine: createComplianceEngine(),
      supplierProfileStore: createSupplierProfileStore(loadSupplierProfiles()),
      now: fixedClock,
    });

    await workflow.runWorkflow!({
      mode: 'SOURCING',
      threadId: 'thread-conflict',
      runId: 'run-conflict',
      actorRole: 'Aprobator financiar',
      peerUrls,
      sink: createRecordingSink().sink,
    });

    // offerX was confirmed ONLY ONCE at 200t — NEVER overwritten to 150t!
    expect(confirmCalls.filter((c) => c.offerId === 'offer-X1')).toEqual([
      { offerId: 'offer-X1', qtyT: 200 },
    ]);

    const ds = store.lastPlan?.decisionSet!;
    const cand1 = ds.candidates.find((c) => c.planKey === 'PLAN_200_300')!;
    const cand2 = ds.candidates.find((c) => c.planKey === 'PLAN_150_350')!;
    expect(cand1.executable).toBe(true);
    expect(cand2.executable).toBe(false);
    expect(cand2.nonExecutableReason).toContain('Conflicts with higher-priority confirmation');
    validateDecisionCandidateBindings(cand1, store.offersById, fixedNowMs);
  });

  it('explicit confirmCandidate confirms an indicative favorite alternative, bumps revision, demotes superseded sibling cleanly, and guards against concurrent calls', async () => {
    await switchPeersScenario([peerB, peerC, peerD], 'demo_recovery_compliance');

    const store = createCompliancePersistence();
    const gateway = new PolicyGateway();
    const workflow = createRecoveryWorkflow({
      persistence: store.persistence,
      optimizer: createDeterministicOptimizer(),
      gateway,
      agents: createAgentRuntime(createReplayLlmClient()),
      benchmarkA: BENCHMARK_A,
      complianceEngine: createComplianceEngine(),
      supplierProfileStore: createSupplierProfileStore(loadSupplierProfiles()),
      now: fixedClock,
    });

    await workflow.runWorkflow!({
      mode: 'RECOVERY',
      scenarioId: 'demo_recovery_compliance',
      threadId: 'thread-fav-confirm',
      runId: 'run-fav-confirm',
      rawNotice: NOMINAL_NOTICE,
      actorRole: 'Aprobator financiar',
      preferences: { favoriteSupplierIds: ['D'], trustedOnly: false },
      peerUrls,
      sink: createRecordingSink().sink,
    });

    const rev1Ds = store.lastPlan?.decisionSet!;
    const indicativeFav = rev1Ds.indicativeFavorites?.find((c) => !c.executable)!;
    expect(indicativeFav).toBeDefined();
    expect(indicativeFav.executable).toBe(false);

    // Reject stale expectedRevision
    const staleAttempt = await workflow.confirmCandidate!({
      threadId: 'thread-fav-confirm',
      candidateId: indicativeFav.candidateId,
      expectedRevision: 99,
      actorId: 'user-approver',
      actorRole: 'Aprobator financiar',
      peerUrls,
    });
    expect(staleAttempt.status).toBe('REJECTED');
    expect(staleAttempt.summary).toContain('REVISION_MISMATCH');

    // Concurrent duplicate confirmCandidate calls on the same thread -> one wins UPDATED, second gets CONFIRMATION_IN_FLIGHT
    const [firstCall, concurrentCall] = await Promise.all([
      workflow.confirmCandidate!({
        threadId: 'thread-fav-confirm',
        candidateId: indicativeFav.candidateId,
        expectedRevision: 1,
        actorId: 'user-approver',
        actorRole: 'Aprobator financiar',
        peerUrls,
      }),
      workflow.confirmCandidate!({
        threadId: 'thread-fav-confirm',
        candidateId: indicativeFav.candidateId,
        expectedRevision: 1,
        actorId: 'user-approver',
        actorRole: 'Aprobator financiar',
        peerUrls,
      }),
    ]);

    expect(firstCall.status).toBe('UPDATED');
    expect(firstCall.interrupt?.revision).toBe(2);
    expect(firstCall.interrupt?.id).toBe('int-run-fav-confirm-r2');
    expect(concurrentCall.status).toBe('REJECTED');
    expect(concurrentCall.summary).toContain('CONFIRMATION_IN_FLIGHT');

    const rev2Ds = store.lastPlan?.decisionSet!;
    expect(rev2Ds.revision).toBe(2);
    const targetSig = indicativeFav.plan.lines
      .map((l) => `${l.offerId}:${l.routeId}:${l.qtyT}`)
      .sort()
      .join('|');
    const confirmedTarget = rev2Ds.candidates.find(
      (c) =>
        c.plan.lines
          .map((l) => `${l.offerId}:${l.routeId}:${l.qtyT}`)
          .sort()
          .join('|') === targetSig,
    )!;
    expect(confirmedTarget).toBeDefined();
    expect(confirmedTarget.executable).toBe(true);
    validateDecisionCandidateBindings(confirmedTarget, store.offersById, fixedNowMs);

    // Unaffected B1+C2 stays executable; superseded B1+D1 (whose D1 changed 300t -> 200t) is demoted to indicative (NEVER stale executable!)
    const candBC2 = rev2Ds.candidates.find((c) => c.planKey === 'B1+C2')!;
    const candBD1 = rev2Ds.candidates.find((c) => c.planKey === 'B1+D1');
    expect(candBC2.executable).toBe(true);
    validateDecisionCandidateBindings(candBC2, store.offersById, fixedNowMs);
    if (candBD1) {
      expect(candBD1.executable).toBe(false);
    }
  });

  it('Acceptance Test #15: mid-flight replayRegulatoryUpdate bumps revision, invalidates stale approval, queries ONLY affected peers via A2A, and publishes revised decision set', async () => {
    await switchPeersScenario([peerB, peerC, peerD], 'demo_recovery_compliance');

    const store = createCompliancePersistence();
    const gateway = new PolicyGateway();
    const evidenceSpy = vi.spyOn(gateway, 'requestComplianceEvidence');

    const workflow = createRecoveryWorkflow({
      persistence: store.persistence,
      optimizer: createDeterministicOptimizer(),
      gateway,
      agents: createAgentRuntime(createReplayLlmClient()),
      benchmarkA: BENCHMARK_A,
      complianceEngine: createComplianceEngine(),
      supplierProfileStore: createSupplierProfileStore(loadSupplierProfiles()),
      now: fixedClock,
    });

    const initialRun = await workflow.runWorkflow!({
      mode: 'RECOVERY',
      scenarioId: 'demo_recovery_compliance',
      threadId: 'thread-replay-1',
      runId: 'run-replay-1',
      rawNotice: NOMINAL_NOTICE,
      actorRole: 'Aprobator financiar',
      preferences: { favoriteSupplierIds: ['D'], trustedOnly: false },
      peerUrls,
      sink: createRecordingSink().sink,
    });

    const hashBefore = store.lastPlan?.complianceState?.complianceSnapshotHash!;
    expect(initialRun.interrupt?.revision).toBe(1);
    expect(initialRun.interrupt?.id).toBe('int-run-replay-1-r1');

    evidenceSpy.mockClear();
    const replaySink = createRecordingSink();

    // Replay simulated mid-flight regulatory update SIM-UPD-2026-MTC-7208
    const replayed = await workflow.replayRegulatoryUpdate!({
      threadId: 'thread-replay-1',
      updateId: 'SIM-UPD-2026-MTC-7208',
      actorId: 'demo-operator',
      peerUrls,
      sink: replaySink.sink,
    });

    expect(replayed.status).toBe('UPDATED');
    expect(replayed.interrupt?.revision).toBe(2);
    expect(replayed.interrupt?.id).toBe('int-run-replay-1-r2');

    // Verify intermediate invalidation checkpoint was persisted before re-publishing rev 2
    const invalidationStep = store.planHistory.find(
      (p) => p.state === 'REVALIDATING' && p.revision === 2 && p.pendingInterruptId === null,
    );
    expect(invalidationStep).toBeDefined();
    expect(invalidationStep?.decisionSet?.status).toBe('SUPERSEDED');

    // Verify real A2A evidence requests went ONLY to affected non-EU Peers C and D (NEVER to EU Peer B!)
    const requestedOffers = evidenceSpy.mock.calls.map(([cmd]) => cmd.offerId);
    expect(requestedOffers.length).toBeGreaterThanOrEqual(2);
    expect(requestedOffers.some((id) => id.includes('-B-'))).toBe(false);
    expect(requestedOffers.some((id) => id.includes('-C-'))).toBe(true);
    expect(requestedOffers.some((id) => id.includes('-D-'))).toBe(true);

    // Revised decision set has new complianceSnapshotHash, simulated alert flag, and valid executable candidates
    const hashAfter = store.lastPlan?.complianceState?.complianceSnapshotHash!;
    expect(hashAfter).not.toBe(hashBefore);
    const rev2Ds = store.lastPlan?.decisionSet!;
    expect(rev2Ds.revision).toBe(2);
    expect(rev2Ds.status).toBe('OPEN');
    expect(rev2Ds.candidates.filter((c) => c.executable).length).toBe(3);
    for (const cand of rev2Ds.candidates) {
      validateDecisionCandidateBindings(cand, store.offersById, fixedNowMs);
    }

    // Now test refusal case: if Peer D refuses supplemental evidence during a second replay, B1+D1 drops out while B1+C2 survives!
    await fetch(`${peerD.baseUrl}/dev/override`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ evidenceBehavior: 'refuse' }),
    });

    const secondReplay = await workflow.replayRegulatoryUpdate!({
      threadId: 'thread-replay-1',
      updateId: 'SIM-UPD-2026-PROVENANCE-REVIEW',
      actorId: 'demo-operator',
      peerUrls,
      sink: createRecordingSink().sink,
    });
    expect(secondReplay.status).toBe('UPDATED');
    expect(secondReplay.interrupt?.revision).toBe(3);
    const rev3Ds = store.lastPlan?.decisionSet!;
    expect(rev3Ds.candidates.some((c) => c.planKey === 'B1+C2' && c.executable)).toBe(true);
    expect(rev3Ds.candidates.some((c) => c.planKey === 'B1+D1' && c.executable)).toBe(false);
  });
});
