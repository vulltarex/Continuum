import { describe, expect, it } from 'vitest';
import type { RequestConfig } from '@carbonclear/shared';
import { computeInternalBargainTargets, deterministicOptimizer, evaluateOffers } from '@carbonclear/optimizer';
import { buildOffers, loadJson, NOW_ISO } from './fixture-offers.js';

interface SourcingFixture {
  defaultSourcingRequest: RequestConfig;
  sourcingPresets: Array<{ presetId: string; request: RequestConfig }>;
}

const sourcing = loadJson<SourcingFixture>('fixtures/sourcing_fixture.json');
const preset = (id: string): RequestConfig => sourcing.sourcingPresets.find((p) => p.presetId === id)!.request;

describe('Normal initial sourcing (benchmarkA = null)', () => {
  it('never fabricates a benchmark: benchmarkA and every netBenefitVsBenchmarkCents stay null', () => {
    for (const bench of [null, undefined]) {
      const r = evaluateOffers(buildOffers(), sourcing.defaultSourcingRequest, bench, { nowIso: NOW_ISO });
      expect(r.mode).toBe('SOURCING');
      expect(r.benchmarkA).toBeNull();
      expect(r.allPlans.length).toBeGreaterThan(0);
      for (const p of r.allPlans) {
        expect(p.mode).toBe('SOURCING');
        expect(p.netBenefitVsBenchmarkCents).toBeNull();
        expect(p.reasonCodes).not.toContain('BENCHMARK_BASELINE');
        expect(p.explanationSummary).not.toMatch(/benchmark/i);
      }
    }
  });

  it('500 t continuity preset evaluates 2-supplier plans with the same math as recovery', () => {
    const r = deterministicOptimizer.evaluateAll(
      buildOffers({ bPriceCentsPerT: 82000 }),
      preset('hrc-500t-continuity'),
      null,
      NOW_ISO,
    );
    expect(r.recommendedPlan).toMatchObject({ planKey: 'B1+C2', landedCostCents: 37700000, downtimeDays: 0 });
    expect(r.diagnosticCode).toBe('OPTIMAL_CONTINUITY');
  });

  it('250 t scheduled preset (zero consumption) builds complete 1-supplier plans with zero downtime', () => {
    const req = preset('hrc-250t-scheduled');
    const r = evaluateOffers(buildOffers(), req, null, { nowIso: NOW_ISO });
    const singles = r.allPlans.filter((p) => p.lines.length === 1).map((p) => p.planKey);
    // B lot is 200 t, so B alone cannot cover 250 t; C1, C2 and D1 can.
    expect(singles.sort()).toEqual(['C1', 'C2', 'D1']);
    expect(r.allPlans.every((p) => p.downtimeDays === 0)).toBe(true);
    expect(r.recommendedPlan).toMatchObject({ planKey: 'C1', landedCostCents: 250 * (66000 + 2500), withinBudget: true });
    expect(r.recommendedPlan!.landedCostCents).toBeLessThanOrEqual(req.achizitorApprovalLimitCents);
  });

  it('supports 200 t and 300 t single-supplier plans and 400 t two-supplier plans', () => {
    const base = sourcing.defaultSourcingRequest;
    const keysFor = (qty: number) =>
      evaluateOffers(buildOffers(), { ...base, requiredQtyT: qty, budgetCents: 100_000_000 }, null, { nowIso: NOW_ISO })
        .allPlans.map((p) => p.planKey);

    expect(keysFor(200)).toEqual(expect.arrayContaining(['B1', 'C1', 'C2', 'D1']));
    const k300 = keysFor(300);
    expect(k300).toEqual(expect.arrayContaining(['C1', 'C2', 'D1']));
    expect(k300).not.toContain('B1');
    const k400 = keysFor(400);
    expect(k400.every((k) => k.includes('+'))).toBe(true);
    expect(k400).toEqual(expect.arrayContaining(['C1+D1_100_300', 'B1+D1_200_200']));
  });

  it('keeps bargaining targets internal and returns none when an affordable continuity plan exists', () => {
    const r = evaluateOffers(buildOffers(), preset('hrc-250t-scheduled'), null, { nowIso: NOW_ISO });
    expect(computeInternalBargainTargets(r, preset('hrc-250t-scheduled'))).toEqual([]);
  });

  it('every offer gets a deterministic English evaluation', () => {
    const r = evaluateOffers(buildOffers(), preset('hrc-250t-scheduled'), null, { nowIso: NOW_ISO });
    expect(r.offerEvaluations!.map((o) => o.routeId)).toEqual(['B1', 'C1', 'C2', 'D1']);
    const c1 = r.offerEvaluations!.find((o) => o.routeId === 'C1')!;
    expect(c1).toMatchObject({ eligible: true, usedInRecommendedPlan: true, landedUnitCostCentsPerT: 68500 });
    expect(c1.explanation).toContain('Used in the recommended plan.');
    const d1 = r.offerEvaluations!.find((o) => o.routeId === 'D1')!;
    expect(d1.reasonCodes).toContain('HIGH_CBAM_DEFAULT_MARKUP');
  });
});
