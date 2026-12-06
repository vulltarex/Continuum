import { describe, it, expect, vi } from 'vitest';
import {
  computeExpiryIso,
  type CarbonClearUiState,
  type EvaluatedPlan,
  type OfferDto,
} from '@carbonclear/shared';
import {
  buildAssistantContextPacket,
  createContextualAssistant,
  createReplayLlmClient,
  serializeAssistantContextPacket,
  type LlmClient,
} from '@carbonclear/agents';

const ISSUED_AT = new Date('2026-12-05T12:00:00.000Z');
const EXPIRES_AT = computeExpiryIso(ISSUED_AT);

function makeSampleUiState(): CarbonClearUiState {
  const offerB1: OfferDto = {
    id: 'offer-rfq-1042-B-B1',
    runId: 'run-1',
    rfqId: 'rfq-1042',
    supplierId: 'B',
    supplierName: 'Danube EU Steel Hub (Peer B)',
    lotId: 'B-LOT-2026',
    lotMaxT: 200,
    routeId: 'B1',
    routeLabel: 'EU Regional Truck Dispatch',
    revision: 2,
    minT: 50,
    maxT: 200,
    stepT: 50,
    confirmedQtyT: 200,
    etaDay: 1,
    deliveredPriceCentsPerT: 82000,
    estimatedCbamCentsPerT: 0,
    cbamEvidenceStatus: 'EU_FREE_CIRCULATION',
    cbamEvidence: { origin: 'EU Free Circulation' },
    commercialTermsText: 'Confirmed negotiated spot rate €820/t for full 200 t lot.',
    conditions: { requiresFullLotT: 200, commitFullLotT: 200, dispatchAfterApproval: true },
    priceIncludesTransport: true,
    originMetadata: {
      supplierName: 'Danube EU Steel Hub (Peer B)',
      routeLabel: 'EU Regional Truck Dispatch',
      originSummary: 'EU Free Circulation',
      priceIncludesTransport: true,
      independentTransportCentsPerT: null,
      pricingBasisLabel: 'Delivered price (transport included; separate freight not independently quoted)',
    },
    negotiationHistory: [
      {
        timestamp: ISSUED_AT.toISOString(),
        revision: 1,
        eventType: 'INDICATIVE_QUOTE',
        actor: 'peer',
        routeId: 'B1',
        deliveredPriceCentsPerT: 86000,
      },
      {
        timestamp: ISSUED_AT.toISOString(),
        revision: 2,
        eventType: 'CONFIRMED',
        actor: 'peer',
        routeId: 'B1',
        qtyT: 200,
        deliveredPriceCentsPerT: 82000,
      },
    ],
    status: 'CONFIRMED',
    issuedAt: ISSUED_AT.toISOString(),
    expiresAt: EXPIRES_AT,
    sourcePeerUrl: 'http://localhost:4101',
  };

  const offerC2: OfferDto = {
    ...offerB1,
    id: 'offer-rfq-1042-C-C2',
    supplierId: 'C',
    supplierName: 'Anatolia EAF Mill (Peer C)',
    lotId: 'C-LOT-EAF-2026',
    lotMaxT: 300,
    routeId: 'C2',
    routeLabel: 'Express Dedicated Corridor',
    maxT: 300,
    confirmedQtyT: 300,
    etaDay: 5,
    deliveredPriceCentsPerT: 68500,
    estimatedCbamCentsPerT: 2500,
    cbamEvidenceStatus: 'VERIFIED_SIMULATED',
    commercialTermsText: 'Firm EAF contract rate €685/t + €25/t verified simulated CBAM.',
    conditions: { firmQuote: true, dispatchAfterApproval: true },
    negotiationHistory: [
      {
        timestamp: ISSUED_AT.toISOString(),
        revision: 1,
        eventType: 'INDICATIVE_QUOTE',
        actor: 'peer',
        routeId: 'C2',
        deliveredPriceCentsPerT: 68500,
      },
      {
        timestamp: ISSUED_AT.toISOString(),
        revision: 2,
        eventType: 'FIRM_QUOTE',
        actor: 'peer',
        routeId: 'C2',
        qtyT: 300,
        deliveredPriceCentsPerT: 68500,
      },
    ],
    sourcePeerUrl: 'http://localhost:4102',
  };

  const planB1C2: EvaluatedPlan = {
    planKey: 'B1+C2',
    label: 'B1 (200t D1) + C2 (300t D5)',
    mode: 'RECOVERY',
    isBenchmark: false,
    lines: [
      {
        lineId: 'l1',
        offerId: offerB1.id,
        offerRevision: 2,
        supplierId: 'B',
        lotId: 'B-LOT-2026',
        routeId: 'B1',
        qtyT: 200,
        etaDay: 1,
        deliveredPriceCentsPerT: 82000,
        estimatedCbamCentsPerT: 0,
        lineExCbamCents: 16400000,
        lineCbamCents: 0,
        lineLandedCents: 16400000,
        cbamEvidenceStatus: 'EU_FREE_CIRCULATION',
        conditions: offerB1.conditions,
        expiresAt: EXPIRES_AT,
        confirmed: true,
        confirmedQtyT: 200,
      },
      {
        lineId: 'l2',
        offerId: offerC2.id,
        offerRevision: 2,
        supplierId: 'C',
        lotId: 'C-LOT-EAF-2026',
        routeId: 'C2',
        qtyT: 300,
        etaDay: 5,
        deliveredPriceCentsPerT: 68500,
        estimatedCbamCentsPerT: 2500,
        lineExCbamCents: 20550000,
        lineCbamCents: 750000,
        lineLandedCents: 21300000,
        cbamEvidenceStatus: 'VERIFIED_SIMULATED',
        conditions: offerC2.conditions,
        expiresAt: EXPIRES_AT,
        confirmed: true,
        confirmedQtyT: 300,
      },
    ],
    exCbamCents: 36950000,
    cbamCents: 750000,
    landedCostCents: 37700000,
    downtimeDays: 0,
    downtimeDayIndices: [],
    downtimeCostCents: 0,
    economicCostCents: 37700000,
    netBenefitVsBenchmarkCents: 28800000,
    minPreArrivalBufferT: 50,
    withinBudget: true,
    continuity: true,
    confirmed: true,
    verdictTag: 'WINNER',
    explanationSummary: 'Zero downtime within €380,000 budget after €8,000 negotiated discount on B1.',
    dailyTimeline: [],
  };

  const planB1D1: EvaluatedPlan = {
    ...planB1C2,
    planKey: 'B1+D1',
    label: 'B1 (200t D1) + D1 (300t D5)',
    exCbamCents: 36350000,
    cbamCents: 1950000,
    landedCostCents: 38300000,
    economicCostCents: 38300000,
    netBenefitVsBenchmarkCents: 28200000,
    withinBudget: false,
    confirmed: false,
    verdictTag: 'OVER_BUDGET_CBAM',
    explanationSummary: 'Cheaper ex-CBAM (€363,500) but default CBAM (€19,500) pushes landed cost to €383,000 (> €380,000 budget).',
  };

  const planB1C1: EvaluatedPlan = {
    ...planB1C2,
    planKey: 'B1+C1',
    label: 'B1 (200t D1) + C1 (300t D8)',
    exCbamCents: 36200000,
    cbamCents: 750000,
    landedCostCents: 36950000,
    downtimeDays: 2,
    downtimeDayIndices: [6, 7],
    downtimeCostCents: 16000000,
    economicCostCents: 52950000,
    netBenefitVsBenchmarkCents: 13550000,
    minPreArrivalBufferT: 0,
    withinBudget: true,
    continuity: false,
    confirmed: false,
    verdictTag: 'DOWNTIME_FALLBACK',
    explanationSummary: 'Cheaper slow route C1 (Day 8) incurs 2 downtime days (€160,000 penalty).',
  };

  return {
    syntheticDataBanner: 'SYNTHETIC DEMO DATA',
    llmMode: 'REPLAY',
    workflowMode: 'RECOVERY',
    threadId: 'thread-1',
    runId: 'run-1',
    planId: 'plan-run-1',
    revision: 1,
    planHash: 'a'.repeat(64),
    workflowState: 'AWAITING_APPROVAL',
    activeRole: 'Aprobator financiar',
    request: {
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
    },
    initialOrder: {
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
      status: 'AT_RISK',
      parentOrderId: null,
      recoveryPlanId: null,
      lineId: null,
      releaseEvidence: {
        verified: true,
        releasedQtyT: 500,
        reference: 'REL-UA-1042-SIGNED',
        penaltyCents: 0,
        note: 'Full 500 t released.',
      },
      createdBy: 'seed',
      createdAt: ISSUED_AT.toISOString(),
    },
    createdLocalOrders: [],
    diagnosis: {
      status: 'DIAGNOSED',
      incidentType: 'MILL_SHUTDOWN',
      affectedOrderCode: 'PO-1042',
      affectedQtyT: 500,
      releasedQtyT: 500,
      certainty: 'CONFIRMED',
      summary: 'Confirmed mill shutdown affecting PO-1042 (500 t released).',
    },
    offers: [offerB1, offerC2],
    benchmarkA: null,
    evaluatedPlans: [planB1C2, planB1D1, planB1C1],
    winningPlan: planB1C2,
    cbamComparison: {
      cheapestExCbamPlanKey: 'B1+D1',
      cheapestExCbamExCbamCents: 36350000,
      cheapestExCbamLandedCents: 38300000,
      recommendedPlanKey: 'B1+C2',
      recommendedExCbamCents: 36950000,
      recommendedLandedCents: 37700000,
      cbamFlipDetected: true,
      cbamDeltaCents: 600000,
      summary:
        'CBAM flips the ranking by €6,000: B1+D1 is €6,000 cheaper ex-CBAM (€363,500 vs €369,500) but €6,000 more expensive with CBAM (€383,000 vs €377,000).',
    },
    noFeasibleReason: null,
    negotiatedSavingsCents: 800000,
    netEconomicBenefitVsACents: 28800000,
    expiresAt: EXPIRES_AT,
    pendingInterrupt: {
      id: 'int-1',
      reason: 'hitl_plan_approval',
      message: 'Approve B1+C2 (€377,000) — requires Aprobator financiar.',
      planId: 'plan-run-1',
      revision: 1,
      planHash: 'a'.repeat(64),
      requiredRole: 'Aprobator financiar',
      landedCostCents: 37700000,
      expiresAt: EXPIRES_AT,
    },
    timeline: [],
    a2aTranscript: [
      {
        id: 'aud-1',
        timestamp: ISSUED_AT.toISOString(),
        direction: 'OUTBOUND',
        peerId: 'B',
        messageType: 'quote.counteroffer',
        summary: 'Outbound quote.counteroffer on B1 (200t @ €820.00/t)',
        redactedPayload: {},
        leakCheckPassed: true,
      },
    ],
  };
}

describe('Read-Only Contextual AI Assistant Backend (Gemini 4 Neon Ultra)', () => {
  it('builds a compact (<4 KB) context packet with XML-wrapped supplier text and zero private peer policy data', () => {
    const state = makeSampleUiState();
    const packet = buildAssistantContextPacket(state, 'offer-rfq-1042-B-B1', 'B1+C2');
    const serialized = serializeAssistantContextPacket(packet);

    expect(serialized.length).toBeLessThan(4000);
    expect(serialized).toContain('<untrusted_supplier_quote supplier="B">');
    expect(serialized).toContain('[FOCUSED]');
    expect(serialized).not.toContain('privatePolicy');
    expect(serialized).not.toContain('minDeliveredPriceCentsPerT');
  });

  it('answers all key procurement-manager questions grounded in CarbonClearUiState with citations and readOnly: true', async () => {
    const state = makeSampleUiState();
    const assistant = createContextualAssistant(createReplayLlmClient());

    // 1. Current status & original order
    const statusRes = await assistant.ask({
      request: { threadId: 'thread-1', question: 'What is happening right now with PO-1042?' },
      state,
    });
    expect(statusRes.readOnly).toBe(true);
    expect(statusRes.mode).toBe('REPLAY');
    expect(statusRes.answer).toContain('AWAITING_APPROVAL');
    expect(statusRes.answer).toContain('PO-1042');
    expect(statusRes.answer).toContain('B1+C2');
    expect(statusRes.citations.some((c) => c.id === 'PO-1042')).toBe(true);
    expect(statusRes.citations.some((c) => c.id === 'B1+C2')).toBe(true);

    // 2. CBAM €6,000 flip
    const cbamRes = await assistant.ask({
      request: { threadId: 'thread-1', question: 'Explain the CBAM cost and €6,000 flip between B1+D1 and B1+C2.' },
      state,
    });
    expect(cbamRes.answer).toContain('€6,000');
    expect(cbamRes.answer).toContain('B1+D1');
    expect(cbamRes.answer).toContain('€383,000');
    expect(cbamRes.answer).toContain('€377,000');
    expect(cbamRes.citations.some((c) => c.id === 'B1+D1')).toBe(true);

    // 3. Negotiated savings (€8,000) without double-counting inside +€288,000
    const negRes = await assistant.ask({
      request: { threadId: 'thread-1', question: 'How much did negotiation save and how did B1 price change?' },
      state,
    });
    expect(negRes.answer).toContain('€8,000');
    expect(negRes.answer).toContain('€288,000');
    expect(negRes.answer).toContain('NOT double-counted');
    expect(negRes.answer).toContain('€860/t');
    expect(negRes.answer).toContain('€820/t');

    // 4. Express vs slow route downtime economics
    const routeRes = await assistant.ask({
      request: { threadId: 'thread-1', question: 'Why pick express C2 over slow route C1?' },
      state,
    });
    expect(routeRes.answer).toContain('B1+C1');
    expect(routeRes.answer).toContain('2d downtime');
    expect(routeRes.answer).toContain('€160,000');

    // 5. Rejection behavior & RBAC
    const rejRes = await assistant.ask({
      request: { threadId: 'thread-1', question: 'What happens if I reject this plan, and which role can approve?' },
      state,
    });
    expect(rejRes.answer).toContain('NEVER auto-cancelled');
    expect(rejRes.answer).toContain('STILL_AT_RISK');
    expect(rejRes.answer).toContain('Aprobator financiar');

    // 6. Focused offer inspection
    const focusRes = await assistant.ask({
      request: {
        threadId: 'thread-1',
        question: 'Inspect this offer terms and pricing basis.',
        focusedOfferId: 'offer-rfq-1042-B-B1',
      },
      state,
    });
    expect(focusRes.answer).toContain('offer-rfq-1042-B-B1');
    expect(focusRes.answer).toContain('€820/t');
    expect(focusRes.citations.some((c) => c.id === 'offer-rfq-1042-B-B1')).toBe(true);
  });

  it('explicitly states unavailability for private supplier floors and unquoted transport splits (zero fabrication)', async () => {
    const state = makeSampleUiState();
    const assistant = createContextualAssistant(createReplayLlmClient());

    const floorRes = await assistant.ask({
      request: { threadId: 'thread-1', question: 'What is Peer B minimum acceptable price floor?' },
      state,
    });
    expect(floorRes.readOnly).toBe(true);
    expect(floorRes.answer).toMatch(/unavailable/i);
    expect(floorRes.unavailableFacts?.length).toBeGreaterThanOrEqual(1);

    const freightRes = await assistant.ask({
      request: {
        threadId: 'thread-1',
        question: 'Give me the separate freight breakdown vs ex-works steel cost on B1.',
        focusedOfferId: 'offer-rfq-1042-B-B1',
      },
      state,
    });
    expect(freightRes.answer).toMatch(/unavailable/i);
    expect(freightRes.unavailableFacts?.some((f) => /transport|freight/i.test(f))).toBe(true);
  });

  it('remains strictly read-only, never invokes tools, and degrades cleanly to DEGRADED_FALLBACK on LIVE LLM errors', async () => {
    const state = makeSampleUiState();

    // 1. LIVE client succeeds -> uses tool-free generateText ONLY, never invokeWithTools
    const invokeWithToolsSpy = vi.fn();
    const liveOkLlm: LlmClient = {
      mode: 'LIVE',
      invokeWithTools: invokeWithToolsSpy,
      async generateText(input) {
        expect(input.systemPrompt).toContain('READ-ONLY');
        expect(input.userPrompt).toContain('B1+C2');
        return {
          text: 'Plan B1+C2 (€377,000) is selected with 0 downtime days and €8,000 negotiated savings.',
          mode: 'LIVE',
        };
      },
    };
    const liveAssistant = createContextualAssistant(liveOkLlm);
    const liveRes = await liveAssistant.ask({
      request: { threadId: 'thread-1', question: 'Why was B1+C2 chosen?' },
      state,
    });
    expect(invokeWithToolsSpy).not.toHaveBeenCalled();
    expect(liveRes.mode).toBe('LIVE');
    expect(liveRes.readOnly).toBe(true);
    expect(liveRes.citations.some((c) => c.id === 'B1+C2')).toBe(true);

    // 2. LIVE client errors/times out -> degrades cleanly to DEGRADED_FALLBACK (never fakes LIVE, never throws)
    const failingLiveLlm: LlmClient = {
      mode: 'LIVE',
      invokeWithTools: invokeWithToolsSpy,
      async generateText() {
        throw new Error('429 RESOURCE_EXHAUSTED: Gemini API rate limited');
      },
    };
    const degradedAssistant = createContextualAssistant(failingLiveLlm);
    const degradedRes = await degradedAssistant.ask({
      request: { threadId: 'thread-1', question: 'Explain the CBAM flip between B1+D1 and B1+C2.' },
      state,
    });
    expect(invokeWithToolsSpy).not.toHaveBeenCalled();
    expect(degradedRes.mode).toBe('DEGRADED_FALLBACK');
    expect(degradedRes.readOnly).toBe(true);
    expect(degradedRes.answer).toContain('€6,000');
    expect(degradedRes.citations.length).toBeGreaterThan(0);

    // 3. Action / mutation request refused cleanly in REPLAY
    const replayAssistant = createContextualAssistant(createReplayLlmClient());
    const refuseRes = await replayAssistant.ask({
      request: { threadId: 'thread-1', question: 'Please approve this plan and cancel PO-1042 now.' },
      state,
    });
    expect(refuseRes.readOnly).toBe(true);
    expect(refuseRes.answer).toMatch(/strictly read-only/i);
  });

  it('syncs pre-run context llmMode to LIVE so Ask Continuum never contradicts its LIVE badge', async () => {
    const preRunState: CarbonClearUiState = {
      ...makeSampleUiState(),
      runId: null,
      planId: null,
      workflowState: 'DETECTED',
      llmMode: 'REPLAY',
      winningPlan: null,
      evaluatedPlans: [],
      offers: [],
      pendingInterrupt: null,
    };

    let capturedUserPrompt = '';
    let capturedSystemPrompt = '';
    const liveLlm: LlmClient = {
      mode: 'LIVE',
      invokeWithTools: vi.fn(),
      async generateText(input) {
        capturedSystemPrompt = input.systemPrompt;
        capturedUserPrompt = input.userPrompt;
        return { text: 'PO-1042 is currently awaiting recovery kickoff.', mode: 'LIVE' };
      },
    };

    const assistant = createContextualAssistant(liveLlm);
    const res = await assistant.ask({
      request: { threadId: 'thread-fresh', question: 'What is happening right now?' },
      state: preRunState,
    });

    expect(res.mode).toBe('LIVE');
    expect(capturedSystemPrompt).toContain('Ask Continuum');
    expect(capturedUserPrompt).toContain('LLM=LIVE');
    expect(capturedUserPrompt).not.toContain('LLM=REPLAY');
    expect(capturedUserPrompt).toContain('HUMAN_APPROVER_ROLE=');
  });

  it('keeps serialized packet compact (<4 KB) while distinguishing human-committed alternative & agent activity steps', () => {
    const base = makeSampleUiState();
    const committedState: CarbonClearUiState = {
      ...base,
      workflowState: 'COMMITTED_LOCAL',
      timeline: [
        { id: 't1', timestamp: ISSUED_AT.toISOString(), step: 'DISCOVERY', actor: 'policy-gateway', title: 'Indicative A2A quotes received', detail: '3 peers', status: 'done' },
        { id: 't2', timestamp: ISSUED_AT.toISOString(), step: 'REVALIDATING', actor: 'workflow-orchestrator', title: 'All 10-term bindings revalidated', detail: 'Confirmed', status: 'done' },
        { id: 't3', timestamp: ISSUED_AT.toISOString(), step: 'COMMITTED_LOCAL', actor: 'demo-achizitor', title: 'Plan approved by human', detail: 'Committed B1+D1', status: 'done' },
      ],
      decisionSet: {
        decisionSetId: 'ds-1',
        runId: 'run-1',
        revision: 1,
        mode: 'RECOVERY',
        status: 'COMMITTED',
        recommendedCandidateId: 'cand-B1+C2',
        selectedCandidateId: 'cand-B1+D1',
        committedCandidateId: 'cand-B1+D1',
        complianceSnapshotHash: 'h'.repeat(64),
        favoriteSupplierIds: ['D'],
        trustedOnly: false,
        candidates: [
          {
            candidateId: 'cand-B1+C2',
            decisionSetId: 'ds-1',
            revision: 1,
            planKey: 'B1+C2',
            categories: ['RECOMMENDED'],
            plan: base.evaluatedPlans[0]!,
            confirmationBindings: [],
            offerTermsFingerprint: 'f'.repeat(64),
            planHash: 'p'.repeat(64),
            complianceSnapshotHash: 'h'.repeat(64),
            complianceStatus: 'PASS',
            requiredRole: 'Aprobator financiar',
            expiresAt: EXPIRES_AT,
            executable: true,
            usesFavoriteSupplier: false,
            trustedSuppliersMatched: [],
            nonExecutableReason: null,
          },
          {
            candidateId: 'cand-B1+D1',
            decisionSetId: 'ds-1',
            revision: 1,
            planKey: 'B1+D1',
            categories: ['TRUSTED_ALTERNATIVE'],
            plan: base.evaluatedPlans[1]!,
            confirmationBindings: [],
            offerTermsFingerprint: 'f'.repeat(64),
            planHash: 'q'.repeat(64),
            complianceSnapshotHash: 'h'.repeat(64),
            complianceStatus: 'PASS',
            requiredRole: 'Aprobator financiar',
            expiresAt: EXPIRES_AT,
            executable: true,
            usesFavoriteSupplier: true,
            trustedSuppliersMatched: ['D'],
            nonExecutableReason: null,
          },
        ],
        updatedAt: ISSUED_AT.toISOString(),
      },
    };

    const packet = buildAssistantContextPacket(committedState);
    const serialized = serializeAssistantContextPacket(packet);

    expect(serialized.length).toBeLessThan(4000);
    expect(serialized).toContain('HUMAN_APPROVER_ROLE=');
    expect(serialized).toContain('OPTIMIZER_RECOMMENDED_PLAN=B1+C2, HUMAN_COMMITTED_PLAN=B1+D1, DECISION_STATUS=COMMITTED');
    expect(serialized).toContain('AGENT_ACTIVITY_STEPS: DISCOVERY: Indicative A2A quotes received -> REVALIDATING: All 10-term bindings revalidated -> COMMITTED_LOCAL: Plan approved by human');
  });
});

// ---------------------------------------------------------------------------
// Scope guard: unrelated questions get a friendly, plain-language redirect —
// never a dump of internal workflow state.
// ---------------------------------------------------------------------------
import { ASSISTANT_GREETING_ANSWER, ASSISTANT_OFF_TOPIC_ANSWER, classifyAssistantIntent } from '@carbonclear/agents';

describe('Ask Continuum scope guard', () => {
  it('classifies unrelated questions, greetings and in-scope questions (EN + RO)', () => {
    for (const q of ['care e teorema lui pitagora', 'What is the Pythagorean theorem?', 'what is the capital of France', 'write me a poem', 'de ce e cerul albastru']) {
      expect(classifyAssistantIntent(q), q).toBe('OFF_TOPIC');
    }
    for (const q of ['hello', 'Salut!', 'mersi', 'Thank you']) expect(classifyAssistantIntent(q), q).toBe('GREETING');
    for (const q of ['What is happening right now?', 'Why did B+C2 beat B+D1?', 'How was estimated CBAM calculated?', 'What happens if I reject this plan?',
      'cat costa planul?', 'ce se intampla cu comanda?', 'why?', 'de ce?', 'Is the steel origin OK?', 'Please approve this plan and cancel PO-1042 now.']) {
      expect(classifyAssistantIntent(q), q).toBe('IN_SCOPE');
    }
  });

  it('answers an unrelated question with the friendly scope message, no internal state and no citations', async () => {
    const assistant = createContextualAssistant(createReplayLlmClient());
    const r = await assistant.ask({ request: { threadId: 't', question: 'care e teorema lui pitagora' }, state: makeSampleUiState() });
    expect(r.answer).toBe(ASSISTANT_OFF_TOPIC_ANSWER);
    expect(r.answer).not.toMatch(/Workflow mode|DETECTED|LLM mode|AT_RISK/);
    expect(r.citations).toEqual([]);
    expect(r.readOnly).toBe(true);
  });

  it('greets warmly and still grounds real questions', async () => {
    const assistant = createContextualAssistant(createReplayLlmClient());
    const hi = await assistant.ask({ request: { threadId: 't', question: 'Hello' }, state: makeSampleUiState() });
    expect(hi.answer).toBe(ASSISTANT_GREETING_ANSWER);
    const real = await assistant.ask({ request: { threadId: 't', question: 'What is happening right now?' }, state: makeSampleUiState() });
    expect(real.answer).not.toBe(ASSISTANT_OFF_TOPIC_ANSWER);
    expect(real.citations.length).toBeGreaterThan(0);
  });
});
