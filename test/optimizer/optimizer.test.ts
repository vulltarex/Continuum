import { describe, it, expect } from 'vitest';
import {
  assertConfirmedOfferAllocation,
  computeExpiryIso,
  isConfirmedOfferAllocationValid,
  type OfferDto,
} from '@carbonclear/shared';
import {
  computeInternalBargainTargets,
  computeNegotiatedSavingsCents,
  createDeterministicOptimizer,
  deterministicOptimizer,
  evaluateOffers,
  resolveCbamRateCentsPerT,
  simulateInventory,
  SYNTHETIC_CBAM_RATES_CENTS_PER_T,
} from '@carbonclear/optimizer';
import type { EvaluatedPlan, OptimizerResult } from '@carbonclear/shared';
import { BENCHMARK_A, buildOffers, EXPECTED, NOW_ISO, REQUEST, withRequest } from './fixture-offers.js';

function makeOffer(overrides: Partial<OfferDto> = {}): OfferDto {
  const issuedAt = new Date('2026-12-05T12:00:00.000Z');
  return {
    id: 'offer-run1-C-C2',
    runId: 'run-1',
    rfqId: 'rfq-1042',
    supplierId: 'C',
    lotId: 'C-LOT-EAF-2026',
    lotMaxT: 300,
    routeId: 'C2',
    revision: 2,
    minT: 50,
    maxT: 300,
    stepT: 50,
    confirmedQtyT: 300,
    etaDay: 5,
    deliveredPriceCentsPerT: 68500,
    estimatedCbamCentsPerT: 2500,
    cbamEvidenceStatus: 'VERIFIED_SIMULATED',
    cbamEvidence: { installationId: 'INST-TR-EAF-09-SIM' },
    commercialTermsText: 'Firm contract rate',
    conditions: { firmQuote: true, dispatchAfterApproval: true },
    status: 'CONFIRMED',
    issuedAt: issuedAt.toISOString(),
    expiresAt: computeExpiryIso(issuedAt),
    sourcePeerUrl: 'http://localhost:4102',
    ...overrides,
  };
}

describe('Optimizer & CBAM Engine (Claude 2 Pro)', () => {
  it('simulates Baseline A (500 t Day 6) with exactly 4 downtime days (Days 2–5)', () => {
    const res = simulateInventory(100, 50, 12, [{ etaDay: 6, qtyT: 500 }]);
    expect(res.downtimeDays).toBe(4);
    expect(res.downtimeDayIndices).toEqual([2, 3, 4, 5]);
  });

  it('simulates B+C2 (200 t Day 1 + 300 t Day 5) with 0 downtime days and 50 t buffer before Day 5', () => {
    const res = simulateInventory(100, 50, 12, [
      { etaDay: 1, qtyT: 200 },
      { etaDay: 5, qtyT: 300 },
    ]);
    expect(res.downtimeDays).toBe(0);
    expect(res.minPreArrivalBufferT).toBe(50);
  });

  it('prevents treating indicative availability as a confirmed allocation', () => {
    const nowMs = Date.parse('2026-12-05T12:05:00.000Z');
    const indicative = makeOffer({ status: 'INDICATIVE', confirmedQtyT: null });

    expect(
      isConfirmedOfferAllocationValid(
        indicative,
        { supplierId: 'C', offerId: indicative.id, offerRevision: 2, routeId: 'C2', qtyT: 300 },
        nowMs,
      ),
    ).toBe(false);

    expect(() =>
      assertConfirmedOfferAllocation(
        indicative,
        { supplierId: 'C', offerId: indicative.id, offerRevision: 2, routeId: 'C2', qtyT: 300 },
        nowMs,
      ),
    ).toThrow(/UNCONFIRMED_OFFER/);
  });

  it('rejects allocating more than confirmed quantity or substituting an unconfirmed route', () => {
    const nowMs = Date.parse('2026-12-05T12:05:00.000Z');
    const confirmedC2Partial = makeOffer({ routeId: 'C2', confirmedQtyT: 200, maxT: 300 });

    // Cannot allocate 300t when only 200t was confirmed (even though indicative maxT is 300t)
    expect(() =>
      assertConfirmedOfferAllocation(
        confirmedC2Partial,
        { supplierId: 'C', offerId: confirmedC2Partial.id, offerRevision: 2, routeId: 'C2', qtyT: 300 },
        nowMs,
      ),
    ).toThrow(/CONFIRMED_QTY_EXCEEDED/);

    // Cannot substitute unconfirmed route C1 using C2 confirmation
    expect(() =>
      assertConfirmedOfferAllocation(
        confirmedC2Partial,
        { supplierId: 'C', offerId: confirmedC2Partial.id, offerRevision: 2, routeId: 'C1', qtyT: 200 },
        nowMs,
      ),
    ).toThrow(/ROUTE_MISMATCH/);

    // Rejects revision mismatch, price mismatch, and unmet full-lot condition
    const confirmedB = makeOffer({
      id: 'offer-run1-B-B1',
      supplierId: 'B',
      lotId: 'B-LOT-2026',
      lotMaxT: 200,
      routeId: 'B1',
      maxT: 200,
      confirmedQtyT: 200,
      deliveredPriceCentsPerT: 82000,
      conditions: { requiresFullLotT: 200, dispatchAfterApproval: true },
    });
    expect(() =>
      assertConfirmedOfferAllocation(
        confirmedB,
        { supplierId: 'B', offerId: confirmedB.id, offerRevision: 1, routeId: 'B1', qtyT: 200 },
        nowMs,
      ),
    ).toThrow(/OFFER_REVISION_MISMATCH/);
    expect(() =>
      assertConfirmedOfferAllocation(
        confirmedB,
        {
          supplierId: 'B',
          offerId: confirmedB.id,
          offerRevision: 2,
          routeId: 'B1',
          qtyT: 200,
          expectedPriceCentsPerT: 86000,
        },
        nowMs,
      ),
    ).toThrow(/PRICE_MISMATCH/);
  });

  it('supports distinct route-specific confirmations for fallback plans (B1+C1 and C1+D1)', () => {
    const nowMs = Date.parse('2026-12-05T12:05:00.000Z');
    const confirmedC1 = makeOffer({
      id: 'offer-run1-C-C1',
      routeId: 'C1',
      etaDay: 8,
      confirmedQtyT: 300,
      deliveredPriceCentsPerT: 66000,
    });
    const confirmedD1 = makeOffer({
      id: 'offer-run1-D-D1',
      supplierId: 'D',
      lotId: 'D-LOT-BOF-2026',
      routeId: 'D1',
      etaDay: 5,
      confirmedQtyT: 200,
      deliveredPriceCentsPerT: 66500,
      estimatedCbamCentsPerT: 6500,
      cbamEvidenceStatus: 'DEFAULT_UNVERIFIED',
    });

    const c1Binding = assertConfirmedOfferAllocation(
      confirmedC1,
      {
        supplierId: 'C',
        offerId: 'offer-run1-C-C1',
        offerRevision: 2,
        routeId: 'C1',
        qtyT: 300,
        expectedPriceCentsPerT: 66000,
      },
      nowMs,
    );
    const d1Binding = assertConfirmedOfferAllocation(
      confirmedD1,
      {
        supplierId: 'D',
        offerId: 'offer-run1-D-D1',
        offerRevision: 2,
        routeId: 'D1',
        qtyT: 200,
        expectedPriceCentsPerT: 66500,
      },
      nowMs,
    );

    expect(c1Binding).toMatchObject({ supplierId: 'C', routeId: 'C1', confirmedQtyT: 300, confirmedPriceCentsPerT: 66000 });
    expect(d1Binding).toMatchObject({ supplierId: 'D', routeId: 'D1', confirmedQtyT: 200, confirmedPriceCentsPerT: 66500 });
  });

});

function plan(result: OptimizerResult, key: string): EvaluatedPlan {
  const p = result.allPlans.find((x) => x.planKey === key);
  if (!p) throw new Error(`plan ${key} missing; have ${result.allPlans.map((x) => x.planKey).join(', ')}`);
  return p;
}

function expectPlanMatches(actual: EvaluatedPlan, expected: Record<string, unknown>): void {
  for (const [field, value] of Object.entries(expected)) {
    expect({ field, value: (actual as unknown as Record<string, unknown>)[field] }).toEqual({ field, value });
  }
}

const pre = () => evaluateOffers(buildOffers(), REQUEST, BENCHMARK_A, { nowIso: NOW_ISO });
const post = () => evaluateOffers(buildOffers({ bPriceCentsPerT: 82000 }), REQUEST, BENCHMARK_A, { nowIso: NOW_ISO });

describe('V4 fixture parity (fixtures/expected_results.json, cent-for-cent)', () => {
  it('reproduces benchmark A: €345k landed, 4 downtime days [2..5], €665k economic', () => {
    const r = pre();
    expect(r.mode).toBe('RECOVERY');
    expectPlanMatches(r.benchmarkA!, EXPECTED.benchmarkA);
    expect(r.benchmarkA!.isBenchmark).toBe(true);
    expect(r.benchmarkA!.netBenefitVsBenchmarkCents).toBe(0);
    expect(r.benchmarkA!.lines[0]).toMatchObject({ supplierId: 'A_MANUAL', expiresAt: null, confirmed: false });
  });

  it('reproduces pre-bargain plans (B = €860/t): 0 affordable continuity plans, B1+C1 fallback', () => {
    const r = pre();
    for (const [key, exp] of Object.entries(EXPECTED.preBargain.plans)) {
      expectPlanMatches(plan(r, key), exp as Record<string, unknown>);
    }
    expect(r.allPlans.filter((p) => p.withinBudget && p.continuity)).toHaveLength(
      EXPECTED.preBargain.affordableContinuityPlanCount,
    );
    expect(r.diagnosticCode).toBe('NO_CONTINUITY_PLAN_WITHIN_BUDGET');
    expect(r.recommendedPlan?.planKey).toBe('B1+C1');
    expect(r.recommendedPlan?.verdictTag).toBe('RECOMMENDED_DOWNTIME_FALLBACK');
  });

  it('computes the internal B ceiling for B1+C2 (€835/t) without hardcoding B, skipping firm quotes', () => {
    const targets = computeInternalBargainTargets(pre(), REQUEST);
    const b1c2 = targets.find((t) => t.planKey === 'B1+C2')!;
    expect(b1c2.overageCents).toBe(500000);
    expect(b1c2.flexibleLines).toEqual([
      expect.objectContaining({
        supplierId: 'B',
        routeId: 'B1',
        qtyT: 200,
        currentPriceCentsPerT: 86000,
        internalMaxAllowablePriceCentsPerT: EXPECTED.preBargain.internalMaxBPriceCentsPerTForB1C2,
      }),
    ]);
    const b1d1 = targets.find((t) => t.planKey === 'B1+D1')!;
    expect(b1d1.flexibleLines.map((l) => l.internalMaxAllowablePriceCentsPerT)).toEqual([80500]);
    // Ordered by smallest overage first; C and D lines are firm quotes and never targeted.
    expect(targets.map((t) => t.planKey)).toEqual(['B1+C2', 'B1+D1']);
    expect(targets.flatMap((t) => t.flexibleLines).every((l) => l.supplierId === 'B')).toBe(true);
  });

  it('reproduces post-bargain plans (B = €820/t): B1+C2 wins at €377k with 0 downtime and 50 t buffer', () => {
    const r = post();
    for (const [key, exp] of Object.entries(EXPECTED.postBargainB820.plans)) {
      expectPlanMatches(plan(r, key), exp as Record<string, unknown>);
    }
    expect(r.diagnosticCode).toBe('OPTIMAL_CONTINUITY');
    expect(r.recommendedPlan?.planKey).toBe(EXPECTED.postBargainB820.winnerPlanKey);
    expect(r.recommendedPlan?.minPreArrivalBufferT).toBe(50);
    expect(r.recommendedPlan?.netBenefitVsBenchmarkCents).toBe(EXPECTED.postBargainB820.netEconomicBenefitVsACents);
    expect(r.allPlans.filter((p) => p.withinBudget && p.continuity)).toHaveLength(1);
    expect(computeInternalBargainTargets(r, REQUEST)).toEqual([]);
  });

  it('reports negotiated savings (€8k) separately from net benefit vs A (€288k), never double-counted', () => {
    const preR = pre();
    const postR = post();
    const savings = computeNegotiatedSavingsCents(preR, postR, 'B1+C2');
    expect(savings).toBe(EXPECTED.postBargainB820.negotiatedSavingsCents);
    const winner = postR.recommendedPlan!;
    expect(postR.benchmarkA!.economicCostCents - winner.economicCostCents).toBe(winner.netBenefitVsBenchmarkCents);
    expect(winner.netBenefitVsBenchmarkCents).toBe(28800000);
    expect(() => computeNegotiatedSavingsCents(preR, postR, 'Z9')).toThrow(/PLAN_NOT_FOUND/);
  });

  it('detects the €6,000 CBAM rank flip between B1+D1 and B1+C2', () => {
    const r = post();
    const d1 = plan(r, 'B1+D1');
    const c2 = plan(r, 'B1+C2');
    expect(c2.exCbamCents - d1.exCbamCents).toBe(EXPECTED.postBargainB820.exCbamAdvantageD1OverC2Cents);
    expect(d1.landedCostCents - c2.landedCostCents).toBe(EXPECTED.postBargainB820.withCbamAdvantageC2OverD1Cents);
    expect(r.cbamComparison).toMatchObject({
      cheapestExCbamPlanKey: 'B1+D1',
      cheapestExCbamExCbamCents: 36350000,
      recommendedPlanKey: 'B1+C2',
      cbamFlipDetected: true,
      cbamDeltaCents: 600000,
    });
    expect(r.cbamComparison!.summary).toContain('€6,000');
    expect(d1.reasonCodes).toEqual(expect.arrayContaining(['CBAM_RANK_FLIP', 'OVER_BUDGET', 'OVER_BUDGET_AFTER_CBAM']));
    expect(c2.reasonCodes).toEqual(expect.arrayContaining(['CBAM_RANK_FLIP', 'SELECTED_OPTIMAL_CONTINUITY']));
  });

  it('edge case budget €370k: B1+C2 is over budget, B1+C1 wins as downtime fallback (+€135.5k vs A)', () => {
    const e = EXPECTED.edgeCases.budget370k;
    const r = evaluateOffers(buildOffers({ bPriceCentsPerT: 82000 }), withRequest({ budgetCents: e.budgetCents }), BENCHMARK_A, {
      nowIso: NOW_ISO,
    });
    expect(r.recommendedPlan).toMatchObject({
      planKey: e.winnerPlanKey,
      landedCostCents: e.landedCostCents,
      downtimeDays: e.downtimeDays,
      economicCostCents: e.economicCostCents,
      netBenefitVsBenchmarkCents: e.netBenefitVsACents,
      verdictTag: 'RECOMMENDED_DOWNTIME_FALLBACK',
    });
    expect(r.recommendedPlan!.reasonCodes).toContain('SELECTED_DOWNTIME_FALLBACK');
    expect(r.diagnosticCode).not.toBe('NO_FEASIBLE_PLAN');
  });

  it('edge case B max = 150 t: zero continuity plans, C1+D1_300_200 is the best fallback', () => {
    const e = EXPECTED.edgeCases.peerBMax150t;
    const r = evaluateOffers(buildOffers({ bPriceCentsPerT: 82000, bMaxT: 150 }), REQUEST, BENCHMARK_A, { nowIso: NOW_ISO });
    expect(r.allPlans.filter((p) => p.continuity)).toHaveLength(e.continuityPlanCount);
    expect(r.recommendedPlan).toMatchObject({
      planKey: e.bestFallbackPlanKey,
      landedCostCents: e.bestFallbackLandedCostCents,
      downtimeDays: e.bestFallbackDowntimeDays,
      economicCostCents: e.bestFallbackEconomicCostCents,
    });
    expect(r.diagnosticCode).toBe('DOWNTIME_FALLBACK_ONLY');
    expect(computeInternalBargainTargets(r, REQUEST)).toEqual([]);
  });

  it('keeps every monetary field a safe integer (EUR cents)', () => {
    for (const r of [pre(), post()]) {
      for (const p of [r.benchmarkA!, ...r.allPlans]) {
        for (const v of [p.exCbamCents, p.cbamCents, p.landedCostCents, p.downtimeCostCents, p.economicCostCents]) {
          expect(Number.isSafeInteger(v)).toBe(true);
        }
        for (const l of p.lines) expect(Number.isSafeInteger(l.lineLandedCents)).toBe(true);
      }
    }
  });
});

describe('Shared lot, revisions, expiry & CBAM guards', () => {
  it('prevents doubling shared C-LOT-EAF-2026 (300 t max) across C1 and C2', () => {
    for (const r of [pre(), post()]) {
      for (const p of r.allPlans) {
        const routes = p.lines.map((l) => l.routeId);
        expect(routes.includes('C1') && routes.includes('C2')).toBe(false);
        const cTons = p.lines.filter((l) => l.lotId === 'C-LOT-EAF-2026').reduce((s, l) => s + l.qtyT, 0);
        expect(cTons).toBeLessThanOrEqual(300);
      }
      const cEvals = r.offerEvaluations!.filter((o) => o.supplierId === 'C');
      expect(cEvals.every((o) => o.reasonCodes.includes('SHARED_LOT_CONSTRAINT'))).toBe(true);
    }
  });

  it('enumerates C+D splits with collision-free keys and B pairs with a single split key', () => {
    const keys = post().allPlans.map((p) => p.planKey);
    expect(keys).toEqual(expect.arrayContaining(['B1+C1', 'B1+C2', 'B1+D1', 'C1+D1_300_200', 'C2+D1_300_200', 'C2+D1_250_250', 'C2+D1_200_300']));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.some((k) => k.startsWith('C2+B1'))).toBe(false);
  });

  it('is independent of offer arrival order (canonical sorting)', () => {
    const offers = buildOffers({ bPriceCentsPerT: 82000 });
    const a = evaluateOffers(offers, REQUEST, BENCHMARK_A, { nowIso: NOW_ISO });
    const b = evaluateOffers([...offers].reverse(), REQUEST, BENCHMARK_A, { nowIso: NOW_ISO });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it('never resurrects an older revision when the newest one is REJECTED', () => {
    const offers = buildOffers();
    const bR1 = offers.find((o) => o.supplierId === 'B')!;
    const bR2 = { ...bR1, id: 'offer-run1-B-B1-r2', revision: 2, status: 'REJECTED' as const };
    const r = evaluateOffers([...offers, bR2], REQUEST, BENCHMARK_A, { nowIso: NOW_ISO });
    expect(r.allPlans.some((p) => p.lines.some((l) => l.supplierId === 'B'))).toBe(false);
    const evR1 = r.offerEvaluations!.find((o) => o.offerId === bR1.id)!;
    expect(evR1).toMatchObject({ eligible: false, reasonCodes: ['SUPERSEDED_REVISION'] });
    expect(evR1.explanation).toContain('Superseded by revision 2');
    expect(r.offerEvaluations!.find((o) => o.offerId === bR2.id)!.reasonCodes).toEqual(['REJECTED']);
  });

  it('excludes clock-expired and malformed-timestamp quotes without aborting the run (fail-closed)', () => {
    const offers = buildOffers({ bPriceCentsPerT: 82000 }).map((o) =>
      o.routeId === 'D1' ? { ...o, expiresAt: '2026-12-05T12:01:00.000Z' } : o.routeId === 'C1' ? { ...o, expiresAt: 'not-a-date' } : o,
    );
    const r = evaluateOffers(offers, REQUEST, BENCHMARK_A, { nowIso: NOW_ISO });
    expect(r.recommendedPlan?.planKey).toBe('B1+C2');
    expect(r.allPlans.some((p) => p.lines.some((l) => l.routeId === 'D1' || l.routeId === 'C1'))).toBe(false);
    const d1 = r.offerEvaluations!.find((o) => o.routeId === 'D1')!;
    const c1 = r.offerEvaluations!.find((o) => o.routeId === 'C1')!;
    expect(d1.reasonCodes).toEqual(['EXPIRED']);
    expect(d1.explanation).toContain('QUOTE_EXPIRED');
    expect(c1.reasonCodes).toEqual(['EXPIRED']);
    expect(c1.explanation).toContain('INVALID_EXPIRY_TIMESTAMP');
  });

  it('rejects spoofed CBAM rates (INVALID_CBAM_RATE) and keeps evaluating the remaining offers', () => {
    expect(() => resolveCbamRateCentsPerT('DEFAULT_UNVERIFIED', 2500)).toThrow(/INVALID_CBAM_RATE/);
    expect(resolveCbamRateCentsPerT('VERIFIED_SIMULATED', 2500)).toBe(SYNTHETIC_CBAM_RATES_CENTS_PER_T.VERIFIED_SIMULATED);
    const offers = buildOffers({ bPriceCentsPerT: 82000 }).map((o) =>
      o.routeId === 'D1' ? { ...o, estimatedCbamCentsPerT: 0 } : o,
    );
    const r = evaluateOffers(offers, REQUEST, BENCHMARK_A, { nowIso: NOW_ISO });
    const d1 = r.offerEvaluations!.find((o) => o.routeId === 'D1')!;
    expect(d1).toMatchObject({ eligible: false, reasonCodes: ['REJECTED'] });
    expect(d1.explanation).toContain('INVALID_CBAM_RATE');
    expect(r.recommendedPlan?.planKey).toBe('B1+C2');
  });
});

describe('Confirmed allocations & PlanLine 10-term data', () => {
  const confirmedAll = { B1: 200, C1: 300, C2: 300, D1: 300 };

  it('marks a plan confirmed only when every line matches its exact confirmed quantity', () => {
    const r = evaluateOffers(buildOffers({ bPriceCentsPerT: 82000, confirmedQty: confirmedAll }), REQUEST, BENCHMARK_A, {
      nowIso: NOW_ISO,
    });
    const winner = r.recommendedPlan!;
    expect(winner.planKey).toBe('B1+C2');
    expect(winner.confirmed).toBe(true);
    for (const line of winner.lines) {
      expect(line).toMatchObject({ confirmed: true, confirmedQtyT: line.qtyT, expiresAt: '2026-12-05T12:15:00.000Z' });
      expect(line.cbamEvidenceStatus).toBeDefined();
      expect(line.conditions).toBeDefined();
    }
    // Partial use of a confirmed 300 t allocation stays listed, but unconfirmed.
    const partial = plan(r, 'C2+D1_250_250');
    expect(partial.confirmed).toBe(false);
    expect(partial.lines.every((l) => l.confirmed === false)).toBe(true);
    expect(partial.reasonCodes).toContain('UNCONFIRMED_INDICATIVE');
  });

  it('never allocates above confirmedQtyT, even when indicative maxT is larger', () => {
    const r = evaluateOffers(
      buildOffers({ bPriceCentsPerT: 82000, confirmedQty: { ...confirmedAll, C2: 200 } }),
      REQUEST,
      BENCHMARK_A,
      { nowIso: NOW_ISO },
    );
    const c2Lines = r.allPlans.flatMap((p) => p.lines).filter((l) => l.routeId === 'C2');
    expect(c2Lines.length).toBeGreaterThan(0);
    expect(c2Lines.every((l) => l.qtyT <= 200)).toBe(true);
    expect(r.allPlans.some((p) => p.planKey === 'B1+C2')).toBe(false);
  });

  it('never treats indicative offers as confirmed', () => {
    const r = post();
    expect(r.allPlans.every((p) => !p.confirmed)).toBe(true);
    expect(r.allPlans.flatMap((p) => p.lines).every((l) => l.confirmed === false && l.confirmedQtyT === null)).toBe(true);
  });
});

describe('Port wiring, material scope & supplier limits', () => {
  it('deterministicOptimizer.evaluateAll matches evaluateOffers', () => {
    const offers = buildOffers({ bPriceCentsPerT: 82000 });
    expect(deterministicOptimizer.evaluateAll(offers, REQUEST, BENCHMARK_A, NOW_ISO)).toEqual(
      evaluateOffers(offers, REQUEST, BENCHMARK_A, { nowIso: NOW_ISO }),
    );
  });

  it('returns UNSUPPORTED_MATERIAL only for CN codes outside the supported list', () => {
    const r = evaluateOffers(buildOffers(), withRequest({ cnCode: '72091690' }), BENCHMARK_A, { nowIso: NOW_ISO });
    expect(r.diagnosticCode).toBe('UNSUPPORTED_MATERIAL');
    expect(r.allPlans).toEqual([]);
    expect(r.offerEvaluations!.every((o) => o.reasonCodes.includes('UNSUPPORTED_CN_CODE'))).toBe(true);

    const custom = createDeterministicOptimizer({ supportedMaterials: ['72083800', '72091690'] });
    expect(custom.evaluateAll([], withRequest({ cnCode: '72091690' }), BENCHMARK_A, NOW_ISO).diagnosticCode).toBe('NO_FEASIBLE_PLAN');
  });

  it('returns NO_FEASIBLE_PLAN (not UNSUPPORTED_MATERIAL) when a supported material gets zero valid offers', () => {
    expect(evaluateOffers([], REQUEST, BENCHMARK_A, { nowIso: NOW_ISO }).diagnosticCode).toBe('NO_FEASIBLE_PLAN');
    const allExpired = evaluateOffers(buildOffers(), REQUEST, BENCHMARK_A, { nowIso: '2026-12-05T13:00:00.000Z' });
    expect(allExpired.diagnosticCode).toBe('NO_FEASIBLE_PLAN');
    expect(allExpired.recommendedPlan).toBeNull();
  });

  it('respects maxSuppliers = 1 and clamps maxSuppliers > 2 to 2', () => {
    const offers = buildOffers({ bPriceCentsPerT: 82000 });
    const single = evaluateOffers(offers, withRequest({ maxSuppliers: 1 }), BENCHMARK_A, { nowIso: NOW_ISO });
    expect(single.allPlans.every((p) => p.lines.length === 1)).toBe(true);
    const three = evaluateOffers(offers, withRequest({ maxSuppliers: 3 }), BENCHMARK_A, { nowIso: NOW_ISO });
    const two = evaluateOffers(offers, REQUEST, BENCHMARK_A, { nowIso: NOW_ISO });
    expect(three.allPlans.map((p) => p.planKey)).toEqual(two.allPlans.map((p) => p.planKey));
  });

  it('writes all UI-facing explanations in English only', () => {
    const r = post();
    const texts = [
      ...r.allPlans.map((p) => p.explanationSummary ?? ''),
      r.benchmarkA!.explanationSummary ?? '',
      ...r.offerEvaluations!.map((o) => o.explanation),
      r.cbamComparison!.summary,
    ];
    for (const t of texts) {
      expect(t.length).toBeGreaterThan(0);
      expect(t).not.toMatch(/[ăâîșțşţĂÂÎȘȚ]/);
    }
  });
});
