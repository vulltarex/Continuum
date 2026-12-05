import type {
  CbamComparisonSummary,
  EvaluatedPlan,
  OfferDto,
  OfferEvaluation,
  PlanReasonCode,
  RequestConfig,
} from '@carbonclear/shared';
import { formatEur } from './money.js';
import type { OfferScreening } from './planner.js';

/**
 * Deterministic, English-only explanation engine (UI-facing text).
 * Pure functions of optimizer output: identical inputs always yield identical codes and sentences.
 * Owned by Claude 2 Pro (Optimization & Reliability Engineer).
 */

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function formatDays(indices: number[]): string {
  return indices.length === 0 ? '' : ` (day${indices.length === 1 ? '' : 's'} ${indices.join(', ')})`;
}

// ---------------------------------------------------------------------------
// CBAM comparison
// ---------------------------------------------------------------------------

/**
 * Compares the recommended plan with the cheapest ex-CBAM plan of the same continuity class
 * (like-for-like: a zero-downtime winner is never compared against a downtime plan).
 * A flip means the ex-CBAM ranking reverses once CBAM is included (e.g. B1+D1 vs B1+C2: €6,000).
 */
export function buildCbamComparison(
  plans: EvaluatedPlan[],
  recommended: EvaluatedPlan | null,
): CbamComparisonSummary | null {
  if (plans.length === 0) return null;
  const pool = recommended ? plans.filter((p) => p.continuity === recommended.continuity) : plans;
  const cheapest = [...pool].sort(
    (a, b) => a.exCbamCents - b.exCbamCents || a.landedCostCents - b.landedCostCents || cmpStr(a.planKey, b.planKey),
  )[0]!;

  const flip =
    recommended !== null &&
    cheapest.planKey !== recommended.planKey &&
    cheapest.exCbamCents < recommended.exCbamCents &&
    cheapest.landedCostCents > recommended.landedCostCents;

  let summary: string;
  if (!recommended) {
    summary = `No plan is recommended. Cheapest before CBAM: ${cheapest.planKey} at ${formatEur(cheapest.exCbamCents)} ex-CBAM (${formatEur(cheapest.landedCostCents)} landed).`;
  } else if (flip) {
    summary =
      `CBAM flips the ranking: ${cheapest.planKey} is ${formatEur(recommended.exCbamCents - cheapest.exCbamCents)} cheaper before CBAM, ` +
      `but its ${formatEur(cheapest.cbamCents)} CBAM (vs ${formatEur(recommended.cbamCents)} for ${recommended.planKey}) ` +
      `makes it ${formatEur(cheapest.landedCostCents - recommended.landedCostCents)} more expensive landed.`;
  } else if (cheapest.planKey === recommended.planKey) {
    summary = `${recommended.planKey} is the cheapest comparable plan both before and after CBAM (${formatEur(recommended.cbamCents)} CBAM).`;
  } else {
    summary = `CBAM does not change the ranking: ${recommended.planKey} carries ${formatEur(recommended.cbamCents)} CBAM; ${cheapest.planKey} has the lowest ex-CBAM cost but is not preferred.`;
  }

  return {
    cheapestExCbamPlanKey: cheapest.planKey,
    cheapestExCbamExCbamCents: cheapest.exCbamCents,
    cheapestExCbamLandedCents: cheapest.landedCostCents,
    recommendedPlanKey: recommended?.planKey ?? null,
    recommendedExCbamCents: recommended?.exCbamCents ?? null,
    recommendedLandedCents: recommended?.landedCostCents ?? null,
    cbamFlipDetected: flip,
    cbamDeltaCents: recommended ? cheapest.landedCostCents - recommended.landedCostCents : null,
    summary,
  };
}

// ---------------------------------------------------------------------------
// Plan annotation (verdictTag, reasonCodes, explanationSummary)
// ---------------------------------------------------------------------------

function wasNegotiated(offer: OfferDto | undefined): boolean {
  if (!offer) return false;
  if (offer.status === 'COUNTERED') return true;
  const history = offer.negotiationHistory ?? [];
  const first = history[0];
  return offer.revision > 1 && first !== undefined && first.deliveredPriceCentsPerT > offer.deliveredPriceCentsPerT;
}

function verdictTagFor(p: EvaluatedPlan, isRecommended: boolean): string {
  if (p.isBenchmark) return 'BENCHMARK';
  if (isRecommended) return p.continuity ? 'RECOMMENDED_CONTINUITY' : 'RECOMMENDED_DOWNTIME_FALLBACK';
  if (p.withinBudget && p.continuity) return 'ALTERNATIVE_CONTINUITY';
  if (p.withinBudget) return 'DOWNTIME_FALLBACK';
  if (p.continuity) return 'CONTINUITY_OVER_BUDGET';
  return 'OVER_BUDGET_WITH_DOWNTIME';
}

function reasonCodesFor(
  p: EvaluatedPlan,
  recommended: EvaluatedPlan | null,
  request: RequestConfig,
  cbam: CbamComparisonSummary | null | undefined,
  offersById: Map<string, OfferDto> | undefined,
): PlanReasonCode[] {
  const codes: PlanReasonCode[] = [];
  const isRecommended = recommended !== null && p.planKey === recommended.planKey && !p.isBenchmark;
  if (p.isBenchmark) codes.push('BENCHMARK_BASELINE');
  if (isRecommended) codes.push(p.continuity ? 'SELECTED_OPTIMAL_CONTINUITY' : 'SELECTED_DOWNTIME_FALLBACK');
  codes.push(p.continuity ? 'ZERO_DOWNTIME' : 'HAS_DOWNTIME');
  if (p.withinBudget) {
    codes.push('WITHIN_BUDGET');
  } else {
    codes.push('OVER_BUDGET');
    if (p.exCbamCents <= request.budgetCents) codes.push('OVER_BUDGET_AFTER_CBAM');
  }
  if (
    cbam?.cbamFlipDetected &&
    !p.isBenchmark &&
    (p.planKey === cbam.cheapestExCbamPlanKey || p.planKey === cbam.recommendedPlanKey)
  ) {
    codes.push('CBAM_RANK_FLIP');
  }
  if (!p.isBenchmark && !p.confirmed) codes.push('UNCONFIRMED_INDICATIVE');
  if (recommended && !isRecommended) {
    if (p.economicCostCents < recommended.economicCostCents) codes.push('LOWER_ECONOMIC_COST');
    else if (p.economicCostCents > recommended.economicCostCents) codes.push('HIGHER_ECONOMIC_COST');
  }
  if (!p.isBenchmark && p.lines.some((l) => wasNegotiated(offersById?.get(l.offerId)))) {
    codes.push('NEGOTIATED_DISCOUNT_APPLIED');
  }
  if (!p.isBenchmark && p.categories) {
    if (p.categories.includes('FASTEST_RECOVERY')) codes.push('FASTEST_RECOVERY');
    if (p.categories.includes('LOWEST_PURCHASE_COST')) codes.push('LOWEST_PURCHASE_COST');
    if (p.categories.includes('TRUSTED_ALTERNATIVE') || p.usesFavoriteSupplier) {
      codes.push('TRUSTED_SUPPLIER_PREFERENCE');
    }
  }
  return codes;
}

function summaryFor(p: EvaluatedPlan, isRecommended: boolean, request: RequestConfig): string {
  const parts: string[] = [];
  const head = p.isBenchmark
    ? `Benchmark ${p.planKey}`
    : isRecommended
      ? `Recommended: ${p.label}`
      : p.label;
  parts.push(`${head}: ${formatEur(p.landedCostCents)} landed (${formatEur(p.exCbamCents)} + ${formatEur(p.cbamCents)} CBAM).`);

  parts.push(
    p.continuity
      ? `Zero downtime${p.minPreArrivalBufferT > 0 ? `, minimum ${p.minPreArrivalBufferT} t buffer before arrivals` : ''}.`
      : `${plural(p.downtimeDays, 'downtime day')}${formatDays(p.downtimeDayIndices)} costing ${formatEur(p.downtimeCostCents)}; economic cost ${formatEur(p.economicCostCents)}.`,
  );

  const headroom = request.budgetCents - p.landedCostCents;
  parts.push(
    headroom >= 0
      ? `${formatEur(headroom)} under the ${formatEur(request.budgetCents)} budget.`
      : `${formatEur(-headroom)} over the ${formatEur(request.budgetCents)} budget.`,
  );

  if (!p.isBenchmark) {
    parts.push(p.confirmed ? 'All lines confirmed by suppliers.' : 'Indicative only: requires supplier confirmation before approval.');
    if (p.netBenefitVsBenchmarkCents !== null) {
      const nb = p.netBenefitVsBenchmarkCents;
      parts.push(
        nb >= 0
          ? `${formatEur(nb)} lower economic cost than the benchmark.`
          : `${formatEur(-nb)} higher economic cost than the benchmark.`,
      );
    }
    if (p.categories?.includes('TRUSTED_ALTERNATIVE')) {
      parts.push(
        p.usesFavoriteSupplier
          ? 'Matches buyer favorite and qualified supplier preference.'
          : 'Matches qualified previously used supplier preference.',
      );
    } else if (p.usesFavoriteSupplier) {
      parts.push('Includes a buyer favorite supplier.');
    }
  }
  return parts.join(' ');
}

export function annotatePlans(input: {
  plans: EvaluatedPlan[];
  recommendedPlan: EvaluatedPlan | null;
  benchmark: EvaluatedPlan | null;
  request: RequestConfig;
  cbamComparison?: CbamComparisonSummary | null;
  offersById?: Map<string, OfferDto>;
}): { benchmark: EvaluatedPlan | null } {
  const { plans, recommendedPlan, benchmark, request, cbamComparison, offersById } = input;
  const all = benchmark ? [benchmark, ...plans] : plans;
  for (const p of all) {
    const isRecommended = !p.isBenchmark && recommendedPlan !== null && p.planKey === recommendedPlan.planKey;
    p.verdictTag = verdictTagFor(p, isRecommended);
    p.reasonCodes = reasonCodesFor(p, recommendedPlan, request, cbamComparison, offersById);
    p.explanationSummary = summaryFor(p, isRecommended, request);
  }
  return { benchmark };
}

// ---------------------------------------------------------------------------
// Offer evaluations
// ---------------------------------------------------------------------------

const CBAM_LABEL: Record<OfferDto['cbamEvidenceStatus'], string> = {
  EU_FREE_CIRCULATION: 'EU free circulation',
  VERIFIED_SIMULATED: 'simulated verified installation evidence',
  DEFAULT_UNVERIFIED: 'default values, no verified evidence',
};

export function buildOfferEvaluations(
  screenings: OfferScreening[],
  plans: EvaluatedPlan[],
  recommended: EvaluatedPlan | null,
): OfferEvaluation[] {
  return screenings.map((s) => {
    const offer = s.offer;
    const reasonCodes = [...s.reasonCodes];
    const usedInRecommendedPlan =
      s.eligible && recommended !== null && recommended.lines.some((l) => l.offerId === offer.id);
    const plansUsing = plans.filter((p) => p.lines.some((l) => l.offerId === offer.id));
    if (s.eligible && plansUsing.length > 0 && plansUsing.every((p) => !p.withinBudget)) {
      reasonCodes.push('OVER_BUDGET_IN_COMBINATIONS');
    }

    const unit = `${formatEur(offer.deliveredPriceCentsPerT)}/t + ${formatEur(s.cbamRateCentsPerT)}/t CBAM (${CBAM_LABEL[offer.cbamEvidenceStatus] ?? 'unknown evidence'})`;
    const head = `${offer.routeId} rev ${offer.revision}`;
    const sentences: string[] = [];
    if (s.eligible) {
      const fullLot = offer.conditions.requiresFullLotT ?? offer.conditions.commitFullLotT;
      const qty =
        offer.status === 'CONFIRMED'
          ? `confirmed for ${String(offer.confirmedQtyT)} t`
          : fullLot !== undefined
            ? `indicative, full ${fullLot} t lot only`
            : `indicative ${offer.minT}–${Math.min(offer.maxT, offer.lotMaxT)} t`;
      sentences.push(`${head}: eligible, ${qty}, day-${offer.etaDay} arrival, ${unit}.`);
      if (reasonCodes.includes('SHARED_LOT_CONSTRAINT')) {
        sentences.push(`Shares lot ${offer.lotId} (${offer.lotMaxT} t max) with another route; never combined with it.`);
      }
      if (reasonCodes.includes('HIGH_CBAM_DEFAULT_MARKUP')) {
        sentences.push('Default CBAM values apply because verified emissions evidence is missing.');
      }
      if (usedInRecommendedPlan) sentences.push('Used in the recommended plan.');
      else if (plansUsing.length === 0) sentences.push('Not part of any plan that meets the required quantity.');
      else if (reasonCodes.includes('OVER_BUDGET_IN_COMBINATIONS')) sentences.push('Every plan using it exceeds the budget.');
    } else {
      sentences.push(`${head}: excluded. ${s.notes.join(' ')}`.trim());
    }

    return {
      offerId: offer.id,
      supplierId: offer.supplierId,
      ...(offer.supplierName !== undefined ? { supplierName: offer.supplierName } : {}),
      routeId: offer.routeId,
      ...(offer.routeLabel !== undefined ? { routeLabel: offer.routeLabel } : {}),
      revision: offer.revision,
      status: offer.status,
      eligible: s.eligible,
      usedInRecommendedPlan,
      landedUnitCostCentsPerT: offer.deliveredPriceCentsPerT + s.cbamRateCentsPerT,
      reasonCodes,
      explanation: sentences.join(' '),
    };
  });
}
