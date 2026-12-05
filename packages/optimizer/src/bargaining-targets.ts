import type { BargainTarget, OptimizerResult, RequestConfig, SupplierId } from '@carbonclear/shared';

/**
 * Computes internal per-line max allowable prices (e.g. €835/t for B in B1+C2) to fit budget.
 * Result stays strictly internal to NegotiationAgent — NEVER sent in outbound A2A payloads.
 *
 * Generalized: works for any 1- or 2-supplier over-budget continuity plan. For each flexible line
 *   ceiling = floor((budget − landed of the other lines − this line's CBAM) / line qty)
 * Lines with firmQuote === true, benchmark lines, and ceilings <= 0 are excluded.
 * Returns [] when an affordable continuity plan already exists, or when no continuity plan exists at all.
 * Owned by Claude 2 Pro (Optimization & Reliability Engineer).
 */
export function computeInternalBargainTargets(
  result: OptimizerResult,
  request: RequestConfig,
): BargainTarget[] {
  const budget = request.budgetCents;
  if (result.allPlans.some((p) => p.withinBudget && p.continuity)) return [];

  const targets: BargainTarget[] = [];
  for (const plan of result.allPlans) {
    if (plan.isBenchmark || !plan.continuity || plan.landedCostCents <= budget) continue;

    const flexibleLines: BargainTarget['flexibleLines'] = [];
    for (const line of plan.lines) {
      if (line.supplierId === 'A_MANUAL') continue;
      if (line.conditions?.firmQuote === true) continue;
      const otherLanded = plan.lines.filter((l) => l !== line).reduce((s, l) => s + l.lineLandedCents, 0);
      const ceiling = Math.floor((budget - otherLanded - line.lineCbamCents) / line.qtyT);
      if (!Number.isSafeInteger(ceiling) || ceiling <= 0) continue;
      flexibleLines.push({
        supplierId: line.supplierId as SupplierId,
        offerId: line.offerId,
        offerRevision: line.offerRevision,
        routeId: line.routeId,
        qtyT: line.qtyT,
        currentPriceCentsPerT: line.deliveredPriceCentsPerT,
        internalMaxAllowablePriceCentsPerT: ceiling,
      });
    }
    if (flexibleLines.length === 0) continue;
    targets.push({ planKey: plan.planKey, overageCents: plan.landedCostCents - budget, flexibleLines });
  }

  return targets.sort((a, b) => a.overageCents - b.overageCents || (a.planKey < b.planKey ? -1 : a.planKey > b.planKey ? 1 : 0));
}
