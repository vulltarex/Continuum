import { describe, expect, it } from 'vitest';
import type {
  DecisionCandidateDto,
  EvidenceDocument,
  OfferDto,
  SupplierId,
} from '@carbonclear/shared';
import {
  classifyCandidatePlans,
  createComplianceEngine,
  createDeterministicOptimizer,
  evaluateOffers,
  loadSupplierProfiles,
  rerankDecisionCandidatesForPreferences,
} from '../../packages/optimizer/src/index.js';
import { BENCHMARK_A, EXPIRES_AT, ISSUED_AT, NOW_ISO, REQUEST, loadJson, withRequest } from './fixture-offers.js';

interface ScenarioPeerFixture {
  scenarioId: 'demo_recovery_compliance' | 'demo_restricted_origin';
  supplierId: SupplierId;
  supplierName: string;
  port: number;
  cnCode: string;
  lotId: string;
  lotMaxT: number;
  cbamEvidenceStatus: OfferDto['cbamEvidenceStatus'];
  estimatedCbamCentsPerT: number;
  cbamEvidence: Record<string, unknown>;
  commercialTermsText: string;
  routes: Array<{
    routeId: string;
    label: string;
    etaDay: number;
    minT: number;
    maxT: number;
    stepT: number;
    indicativeDeliveredPriceCentsPerT: number;
    open: boolean;
  }>;
  evidencePolicy: {
    documents: EvidenceDocument[];
  };
}

function buildComplianceScenarioOffers(
  scenarioId: 'demo_recovery_compliance' | 'demo_restricted_origin',
  opts: { bPriceCentsPerT?: number; confirmedQty?: Record<string, number> } = {},
): { offers: OfferDto[]; dDocs: EvidenceDocument[] } {
  const peers = (['B', 'C', 'D'] as const).map((id) =>
    loadJson<ScenarioPeerFixture>(`fixtures/scenarios/${scenarioId}/peer_${id}.json`),
  );
  const offers: OfferDto[] = [];
  let dDocs: EvidenceDocument[] = [];

  for (const peer of peers) {
    if (peer.supplierId === 'D') dDocs = peer.evidencePolicy.documents;
    for (const r of peer.routes) {
      if (!r.open) continue;
      const bargained = peer.supplierId === 'B' && opts.bPriceCentsPerT !== undefined;
      const revision = bargained ? 2 : 1;
      const confirmed = opts.confirmedQty?.[r.routeId];
      offers.push({
        id: `offer-${scenarioId}-${peer.supplierId}-${r.routeId}-r${revision}`,
        runId: `run-${scenarioId}`,
        rfqId: `rfq-${scenarioId}`,
        supplierId: peer.supplierId,
        supplierName: peer.supplierName,
        lotId: peer.lotId,
        lotMaxT: peer.lotMaxT,
        routeId: r.routeId,
        routeLabel: r.label,
        revision,
        minT: r.minT,
        maxT: Math.min(r.maxT, peer.lotMaxT),
        stepT: r.stepT,
        confirmedQtyT: confirmed ?? null,
        etaDay: r.etaDay,
        deliveredPriceCentsPerT: bargained ? opts.bPriceCentsPerT! : r.indicativeDeliveredPriceCentsPerT,
        estimatedCbamCentsPerT: peer.estimatedCbamCentsPerT,
        cbamEvidenceStatus: peer.cbamEvidenceStatus,
        cbamEvidence: peer.cbamEvidence,
        commercialTermsText: peer.commercialTermsText,
        conditions: bargained ? { requiresFullLotT: 200, dispatchAfterApproval: true } : { firmQuote: true },
        status: confirmed !== undefined ? 'CONFIRMED' : bargained ? 'COUNTERED' : 'INDICATIVE',
        issuedAt: ISSUED_AT,
        expiresAt: EXPIRES_AT,
        sourcePeerUrl: `http://localhost:${peer.port}`,
      });
    }
  }

  return { offers, dDocs };
}

describe('Deterministic alternative plan classification & preference re-ranking', () => {
  const engine = createComplianceEngine();
  const profiles = loadSupplierProfiles();

  it('Acceptance Tests #7 & #8: produces 3 distinct compliant multi-supplier alternatives in demo_recovery_compliance and never approves partial offers alone', () => {
    const { offers, dDocs } = buildComplianceScenarioOffers('demo_recovery_compliance', {
      bPriceCentsPerT: 82000,
      confirmedQty: { B1: 200, C1: 300, C2: 300, D1: 300 },
    });
    const offerD = offers.find((o) => o.supplierId === 'D')!;

    const compliance = engine.evaluateOffers({
      offers,
      request: REQUEST,
      supplierProfiles: profiles,
      evidenceByOfferId: { [offerD.id]: dDocs },
      nowIso: NOW_ISO,
    });

    const optimizer = createDeterministicOptimizer();
    const result = optimizer.evaluateAll(offers, REQUEST, BENCHMARK_A, NOW_ISO, {
      complianceByOfferId: compliance.complianceByOfferId,
      supplierProfiles: profiles,
      preferences: { favoriteSupplierIds: ['D'] },
    });

    // Partial-lot invariant (Acceptance Test #7): every plan supplies the full 500 t; no 200 t or 300 t partial plan exists
    expect(result.allPlans.length).toBeGreaterThanOrEqual(3);
    for (const plan of result.allPlans) {
      const totalQty = plan.lines.reduce((sum, l) => sum + l.qtyT, 0);
      expect(totalQty).toBe(REQUEST.requiredQtyT);
      expect(plan.complianceStatus).toBe('PASS');
    }

    const classified = classifyCandidatePlans({
      result,
      supplierProfiles: profiles,
      preferences: { favoriteSupplierIds: ['D'] },
    });

    // 3 distinct within-budget compliant decision candidates:
    // 1. B1+C2 (€377,000, 0d)         -> RECOMMENDED + FASTEST_RECOVERY
    // 2. B1+D1 (€378,500, 0d)         -> TRUSTED_ALTERNATIVE
    // 3. C1+D1_300_200 (€348,500, 2d) -> LOWEST_PURCHASE_COST
    expect(classified.decisionCandidates.map((p) => p.planKey)).toEqual([
      'B1+C2',
      'B1+D1',
      'C1+D1_300_200',
    ]);
    expect(classified.recommendedPlan?.planKey).toBe('B1+C2');
    expect(classified.fastestRecoveryPlan?.planKey).toBe('B1+C2');
    expect(classified.trustedAlternativePlan?.planKey).toBe('B1+D1');
    expect(classified.lowestPurchaseCostPlan?.planKey).toBe('C1+D1_300_200');
    expect(classified.lowestPurchaseCostPlan?.landedCostCents).toBe(34_850_000);

    expect(classified.categoriesByPlanKey['B1+C2']).toEqual(['RECOMMENDED', 'FASTEST_RECOVERY']);
    expect(classified.categoriesByPlanKey['B1+D1']).toEqual(['TRUSTED_ALTERNATIVE']);
    expect(classified.categoriesByPlanKey['C1+D1_300_200']).toEqual(['LOWEST_PURCHASE_COST']);

    // Check annotated plan metadata and English-only explanations (no Romanian diacritics)
    const planBD = result.allPlans.find((p) => p.planKey === 'B1+D1')!;
    expect(planBD.categories).toEqual(['TRUSTED_ALTERNATIVE']);
    expect(planBD.usesFavoriteSupplier).toBe(true);
    expect(planBD.reasonCodes).toContain('TRUSTED_SUPPLIER_PREFERENCE');

    const diacritics = /[ăâîșțşţĂÂÎȘȚ]/;
    for (const p of result.allPlans) {
      expect(p.explanationSummary).toBeTruthy();
      expect(p.explanationSummary).not.toMatch(diacritics);
    }
    for (const ev of result.offerEvaluations ?? []) {
      expect(ev.explanation).toBeTruthy();
      expect(ev.explanation).not.toMatch(diacritics);
    }
  });

  it('never fabricates 3 distinct plans when fewer valid plans exist (one plan carries multiple category tags)', () => {
    const { offers } = buildComplianceScenarioOffers('demo_recovery_compliance', {
      bPriceCentsPerT: 82000,
    });
    // Without D's lot evidence, D is EVIDENCE_REQUESTED (excluded), leaving only B1+C2 (€377k) and B1+C1 (€369.5k)
    const complianceWithoutD = engine.evaluateOffers({
      offers,
      request: REQUEST,
      supplierProfiles: profiles,
      nowIso: NOW_ISO,
    });

    // Tight €370,000 budget with D excluded: ONLY B1+C1 (€369,500) fits within budget
    const tightResult = evaluateOffers(offers, withRequest({ budgetCents: 37_000_000 }), BENCHMARK_A, {
      nowIso: NOW_ISO,
      complianceByOfferId: complianceWithoutD.complianceByOfferId,
      supplierProfiles: profiles,
      preferences: { favoriteSupplierIds: ['D'] },
    });
    const tightClassified = classifyCandidatePlans({
      result: tightResult,
      supplierProfiles: profiles,
      preferences: { favoriteSupplierIds: ['D'] },
    });

    expect(tightClassified.decisionCandidates).toHaveLength(1);
    expect(tightClassified.decisionCandidates[0]?.planKey).toBe('B1+C1');
    expect(tightClassified.categoriesByPlanKey['B1+C1']).toEqual([
      'RECOMMENDED',
      'FASTEST_RECOVERY',
      'LOWEST_PURCHASE_COST',
      'TRUSTED_ALTERNATIVE',
    ]);

    // Restricted-origin scenario: D is blocked, so only 2 distinct valid plans exist (B1+C2 and B1+C1)
    const restricted = buildComplianceScenarioOffers('demo_restricted_origin', { bPriceCentsPerT: 82000 });
    const restrictedCompliance = engine.evaluateOffers({
      offers: restricted.offers,
      request: REQUEST,
      supplierProfiles: profiles,
      nowIso: NOW_ISO,
    });
    const restrictedResult = evaluateOffers(restricted.offers, REQUEST, BENCHMARK_A, {
      nowIso: NOW_ISO,
      complianceByOfferId: restrictedCompliance.complianceByOfferId,
      supplierProfiles: profiles,
      preferences: { favoriteSupplierIds: ['D'] },
    });
    const restrictedClassified = classifyCandidatePlans({
      result: restrictedResult,
      supplierProfiles: profiles,
      preferences: { favoriteSupplierIds: ['D'] },
    });
    expect(restrictedClassified.decisionCandidates.map((p) => p.planKey)).toEqual(['B1+C2', 'B1+C1']);
  });

  it('reranks candidates deterministically on preference update (zero LLM/A2A) and surfaces unconfirmed favorite alternatives', () => {
    const { offers, dDocs } = buildComplianceScenarioOffers('demo_recovery_compliance', {
      bPriceCentsPerT: 82000,
      // Only B1+C2 and B1+C1 are confirmed; D1 is still indicative
      confirmedQty: { B1: 200, C1: 300, C2: 300 },
    });
    const offerD = offers.find((o) => o.supplierId === 'D')!;
    const compliance = engine.evaluateOffers({
      offers,
      request: REQUEST,
      supplierProfiles: profiles,
      evidenceByOfferId: { [offerD.id]: dDocs },
      nowIso: NOW_ISO,
    });

    const result = evaluateOffers(offers, REQUEST, BENCHMARK_A, {
      nowIso: NOW_ISO,
      complianceByOfferId: compliance.complianceByOfferId,
      supplierProfiles: profiles,
      preferences: { favoriteSupplierIds: [] },
    });

    const mockCandidates: DecisionCandidateDto[] = result.allPlans.map((plan) => ({
      candidateId: `cand-${plan.planKey}`,
      decisionSetId: 'ds-1',
      revision: 1,
      planKey: plan.planKey,
      categories: plan.categories ?? [],
      plan,
      confirmationBindings: [],
      offerTermsFingerprint: `fp-${plan.planKey}`,
      planHash: `hash-${plan.planKey}`,
      complianceSnapshotHash: compliance.complianceSnapshotHash,
      complianceStatus: 'PASS',
      requiredRole: 'approver',
      expiresAt: EXPIRES_AT,
      executable: plan.confirmed,
      nonExecutableReason: plan.confirmed ? null : 'Requires supplier confirmation before approval.',
    }));

    // User toggles favorite = ['D'] without triggering any LLM or A2A call
    const rerankedWithD = rerankDecisionCandidatesForPreferences({
      candidates: mockCandidates,
      allPlans: result.allPlans,
      recommendedPlan: result.recommendedPlan,
      supplierProfiles: profiles,
      preferences: { favoriteSupplierIds: ['D'] },
    });

    expect(rerankedWithD.candidates.map((c) => c.planKey)).toEqual([
      'B1+C2',
      'B1+D1',
      'C1+D1_300_200',
    ]);
    expect(rerankedWithD.recommendedCandidateId).toBe('cand-B1+C2');
    const candBD = rerankedWithD.candidates.find((c) => c.planKey === 'B1+D1')!;
    expect(candBD.categories).toEqual(['TRUSTED_ALTERNATIVE']);
    expect(candBD.usesFavoriteSupplier).toBe(true);
    expect(candBD.executable).toBe(false); // Never fabricates confirmation
    expect(rerankedWithD.unconfirmedFavoritePlans.some((p) => p.planKey === 'B1+D1')).toBe(true);
    expect(rerankedWithD.unconfirmedFavoritePlans.every((p) => !p.confirmed)).toBe(true);

    // User switches to trustedOnly = true with favorite = ['D']: only B1+D1 remains (B & D both qualified/favorite)
    const rerankedTrustedOnly = rerankDecisionCandidatesForPreferences({
      candidates: mockCandidates,
      allPlans: result.allPlans,
      recommendedPlan: result.recommendedPlan,
      supplierProfiles: profiles,
      preferences: { favoriteSupplierIds: ['D'], trustedOnly: true },
    });
    expect(rerankedTrustedOnly.candidates.map((c) => c.planKey)).toEqual(['B1+D1']);
    expect(rerankedTrustedOnly.candidates[0]?.executable).toBe(false);
  });

  it('is strictly invariant to offer arrival order', () => {
    const { offers, dDocs } = buildComplianceScenarioOffers('demo_recovery_compliance', {
      bPriceCentsPerT: 82000,
      confirmedQty: { B1: 200, C1: 300, C2: 300, D1: 300 },
    });
    const offerD = offers.find((o) => o.supplierId === 'D')!;
    const compA = engine.evaluateOffers({
      offers,
      request: REQUEST,
      supplierProfiles: profiles,
      evidenceByOfferId: { [offerD.id]: dDocs },
      nowIso: NOW_ISO,
    });
    const compB = engine.evaluateOffers({
      offers: [...offers].reverse(),
      request: REQUEST,
      supplierProfiles: profiles,
      evidenceByOfferId: { [offerD.id]: dDocs },
      nowIso: NOW_ISO,
    });

    expect(compB.complianceSnapshotHash).toBe(compA.complianceSnapshotHash);

    const resA = evaluateOffers(offers, REQUEST, BENCHMARK_A, {
      nowIso: NOW_ISO,
      complianceByOfferId: compA.complianceByOfferId,
      supplierProfiles: profiles,
      preferences: { favoriteSupplierIds: ['D'] },
    });
    const resB = evaluateOffers([...offers].reverse(), REQUEST, BENCHMARK_A, {
      nowIso: NOW_ISO,
      complianceByOfferId: compB.complianceByOfferId,
      supplierProfiles: profiles,
      preferences: { favoriteSupplierIds: ['D'] },
    });

    expect(JSON.stringify(resB)).toBe(JSON.stringify(resA));
  });
});
