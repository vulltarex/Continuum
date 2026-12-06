import type {
  CarbonClearUiState,
  ComplianceStatus,
  DecisionCandidateDto,
  DecisionSetDto,
  PlanCategoryTag,
  EvaluatedPlan,
  OfferConditions,
  OfferDto,
  OfferEligibilityReasonCode,
  PlanReasonCode,
  RequestConfig,
} from '@carbonclear/shared';

/**
 * Pure formatting & validation helpers for the procurement entry workspace and the offer/plan drawer (#16).
 * Kept JSX-free so they are unit-tested in Node. Never fabricates values that the backend did not send.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */

export function formatEur(cents: number | null | undefined, opts: { signed?: boolean } = {}): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—';
  const abs = Math.abs(cents) / 100;
  const body = abs.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const sign = cents < 0 ? '−' : opts.signed && cents > 0 ? '+' : '';
  return `${sign}€${body}`;
}

export function formatEurPerT(cents: number | null | undefined): string {
  return cents === null || cents === undefined ? '—' : `${formatEur(cents)}/t`;
}

/** "14:05 left" style countdown; "Expired" at or past expiry; "—" for missing/invalid timestamps. */
export function formatTtl(expiresAtIso: string | null | undefined, nowMs: number): { label: string; expired: boolean; urgent: boolean } {
  if (!expiresAtIso) return { label: '—', expired: false, urgent: false };
  const expiresMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresMs)) return { label: 'Invalid expiry', expired: true, urgent: true };
  const leftMs = expiresMs - nowMs;
  if (leftMs <= 0) return { label: 'Expired', expired: true, urgent: true };
  const totalSec = Math.floor(leftMs / 1000);
  const mm = Math.floor(totalSec / 60);
  const ss = String(totalSec % 60).padStart(2, '0');
  return { label: `${mm}:${ss} left`, expired: false, urgent: leftMs < 3 * 60 * 1000 };
}

/** Transport wording: only shows a separate freight figure when the supplier actually quoted one. */
export function transportLabel(offer: Pick<OfferDto, 'priceIncludesTransport' | 'originMetadata'>): string {
  const independent = offer.originMetadata?.independentTransportCentsPerT;
  if (independent !== null && independent !== undefined) {
    return `Transport quoted separately: ${formatEurPerT(independent)}`;
  }
  if (offer.priceIncludesTransport === false || offer.originMetadata?.priceIncludesTransport === false) {
    return 'Transport not included (no freight quote received)';
  }
  return 'Transport included (unbundled freight not separately quoted)';
}

/** Turns any backend SCREAMING_CASE code into readable text ("OVER_BUDGET_AFTER_CBAM" → "Over budget after CBAM"). */
export function humanizeCode(code: string): string {
  const text = code.toLowerCase().replaceAll('_', ' ').replace(/\bcbam\b/g, 'CBAM').replace(/\beta\b/g, 'ETA');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const CBAM_EVIDENCE_LABELS: Record<OfferDto['cbamEvidenceStatus'], { label: string; tone: 'good' | 'ok' | 'warn' }> = {
  EU_FREE_CIRCULATION: { label: 'EU free circulation — no additional buyer CBAM', tone: 'good' },
  VERIFIED_SIMULATED: { label: 'Verified installation evidence (simulated)', tone: 'ok' },
  DEFAULT_UNVERIFIED: { label: 'No usable evidence — 2026 default values applied', tone: 'warn' },
};

export const OFFER_REASON_LABELS: Record<OfferEligibilityReasonCode, string> = {
  ELIGIBLE: 'Eligible',
  CONFIRMED_ALLOCATION: 'Firm, route-bound confirmation received',
  INDICATIVE_ONLY: 'Indicative only — cannot be approved until confirmed',
  SUPERSEDED_REVISION: 'Superseded by a newer revision',
  EXPIRED: 'Quote expired',
  REJECTED: 'Rejected by supplier',
  EXCEEDS_DEADLINE: 'Arrives after the delivery deadline',
  SHARED_LOT_CONSTRAINT: 'Shares one physical lot with another route (never double-counted)',
  REQUIRES_FULL_LOT: 'Supplier requires the full lot to be taken',
  INSUFFICIENT_CAPACITY: 'Not enough capacity for this allocation',
  HIGH_CBAM_DEFAULT_MARKUP: 'High estimated CBAM (default values, no verified evidence)',
  UNSUPPORTED_CN_CODE: 'Material not supported',
  OVER_BUDGET_IN_COMBINATIONS: 'Every combination using it exceeds the budget',
  COMPLIANCE_BLOCKED: 'Blocked by a mandatory trade or origin restriction',
  COMPLIANCE_EVIDENCE_REQUIRED: 'Missing required compliance or provenance evidence',
  COMPLIANCE_UNRESOLVED: 'Compliance evidence could not be verified',
  COMPLIANCE_REVIEW_REQUIRED: 'Requires compliance review before approval',
  COMPLIANCE_STALE: 'Compliance evaluation is stale after a regulatory update',
};

export const PLAN_REASON_LABELS: Record<PlanReasonCode, string> = {
  SELECTED_OPTIMAL_CONTINUITY: 'Selected: cheapest plan that keeps the line running',
  SELECTED_DOWNTIME_FALLBACK: 'Selected: best fallback — no zero-downtime plan fits the budget',
  ZERO_DOWNTIME: 'No downtime days',
  WITHIN_BUDGET: 'Within the commercial budget',
  OVER_BUDGET: 'Over the commercial budget',
  OVER_BUDGET_AFTER_CBAM: 'Fits before CBAM, over budget once estimated CBAM is added',
  CBAM_RANK_FLIP: 'Estimated CBAM changes the ranking',
  HAS_DOWNTIME: 'Causes production downtime',
  UNCONFIRMED_INDICATIVE: 'Uses indicative quotes — not approvable',
  LOWER_ECONOMIC_COST: 'Lower total economic cost',
  HIGHER_ECONOMIC_COST: 'Higher total economic cost than the selected plan',
  BENCHMARK_BASELINE: 'Manual benchmark used as the baseline',
  NEGOTIATED_DISCOUNT_APPLIED: 'Includes a negotiated supplier discount',
  TRUSTED_SUPPLIER_PREFERENCE: 'Matches buyer favorite or previously qualified supplier preference',
  FASTEST_RECOVERY: 'Fastest production recovery option',
  LOWEST_PURCHASE_COST: 'Lowest commercial purchase cost among eligible plans',
};

const CONDITION_LABELS: Record<keyof OfferConditions, (v: unknown) => string> = {
  requiresFullLotT: (v) => `Requires full lot of ${String(v)} t`,
  commitFullLotT: (v) => `Commits full lot of ${String(v)} t`,
  dispatchAfterApproval: (v) => (v ? 'Dispatch only after buyer approval' : 'Dispatch independent of approval'),
  firmQuote: (v) => (v ? 'Firm quote' : 'Non-firm quote'),
  preferredEtaDay: (v) => `Preferred delivery Day ${String(v)}`,
  validityMinutes: (v) => `Valid for ${String(v)} minutes`,
};

export function describeConditions(conditions: OfferConditions | null | undefined): string[] {
  if (!conditions) return [];
  return (Object.keys(conditions) as Array<keyof OfferConditions>)
    .filter((k) => conditions[k] !== undefined)
    .map((k) => (CONDITION_LABELS[k] ? CONDITION_LABELS[k](conditions[k]) : `${String(k)}: ${String(conditions[k])}`));
}

export function offerIsConfirmed(offer: Pick<OfferDto, 'status' | 'confirmedQtyT'>): boolean {
  return offer.status === 'CONFIRMED' && offer.confirmedQtyT !== null && offer.confirmedQtyT > 0;
}

/** Shows net benefit vs benchmark only where it legitimately exists (RECOVERY with a real benchmark). */
export function netBenefitDisplay(plan: Pick<EvaluatedPlan, 'netBenefitVsBenchmarkCents' | 'isBenchmark'>, mode: 'RECOVERY' | 'SOURCING' | undefined): string | null {
  if (mode === 'SOURCING' || plan.isBenchmark || plan.netBenefitVsBenchmarkCents === null) return null;
  return formatEur(plan.netBenefitVsBenchmarkCents, { signed: true });
}

// ---------------------------------------------------------------------------
// Procurement entry form
// ---------------------------------------------------------------------------

export interface SourcingFormValues {
  cnCode: string;
  requiredQtyT: number;
  destinationRegion: string;
  deliveryDeadlineDay: number;
  budgetEur: number;
  initialStockT: number;
  dailyConsumptionT: number;
  downtimeCostEurPerDay: number;
  maxSuppliers: number;
  lotStepT: number;
}

export type { SourcingLaunchInput } from '../state/useCarbonClearRun.js';
import type { SourcingLaunchInput } from '../state/useCarbonClearRun.js';

export function validateSourcingForm(v: SourcingFormValues): Partial<Record<keyof SourcingFormValues, string>> {
  const errors: Partial<Record<keyof SourcingFormValues, string>> = {};
  const positiveInt = (n: number) => Number.isInteger(n) && n > 0;
  if (!positiveInt(v.lotStepT)) errors.lotStepT = 'Lot step must be a positive whole number of tonnes';
  if (!positiveInt(v.requiredQtyT)) errors.requiredQtyT = 'Quantity must be a positive whole number of tonnes';
  else if (positiveInt(v.lotStepT) && v.requiredQtyT % v.lotStepT !== 0) errors.requiredQtyT = `Quantity must be a multiple of ${v.lotStepT} t`;
  if (!Number.isInteger(v.deliveryDeadlineDay) || v.deliveryDeadlineDay < 0 || v.deliveryDeadlineDay > 60) errors.deliveryDeadlineDay = 'Deadline must be a day between 0 and 60';
  if (!(v.budgetEur > 0)) errors.budgetEur = 'Budget must be greater than €0';
  if (!Number.isInteger(v.initialStockT) || v.initialStockT < 0) errors.initialStockT = 'Stock cannot be negative';
  if (!Number.isInteger(v.dailyConsumptionT) || v.dailyConsumptionT < 0) errors.dailyConsumptionT = 'Consumption cannot be negative';
  if (!(v.downtimeCostEurPerDay >= 0)) errors.downtimeCostEurPerDay = 'Downtime cost cannot be negative';
  if (!Number.isInteger(v.maxSuppliers) || v.maxSuppliers < 1 || v.maxSuppliers > 5) errors.maxSuppliers = 'Between 1 and 5 suppliers';
  return errors;
}

/** Converts the euro-denominated form into integer-cent launch input (no floating-point money downstream). */
export function toSourcingLaunchInput(v: SourcingFormValues, materialSpec?: string): SourcingLaunchInput {
  return {
    cnCode: v.cnCode,
    ...(materialSpec ? { materialSpec } : {}),
    requiredQtyT: v.requiredQtyT,
    budgetCents: Math.round(v.budgetEur * 100),
    deliveryDeadlineDay: v.deliveryDeadlineDay,
    initialStockT: v.initialStockT,
    dailyConsumptionT: v.dailyConsumptionT,
    destinationRegion: v.destinationRegion,
    maxSuppliers: v.maxSuppliers,
    lotStepT: v.lotStepT,
    downtimeCostCentsPerDay: Math.round(v.downtimeCostEurPerDay * 100),
  };
}

export function formValuesFromRequest(r: RequestConfig): SourcingFormValues {
  return {
    cnCode: r.cnCode,
    requiredQtyT: r.requiredQtyT,
    destinationRegion: r.destinationRegion,
    deliveryDeadlineDay: r.deliveryDeadlineDay,
    budgetEur: r.budgetCents / 100,
    initialStockT: r.initialStockT,
    dailyConsumptionT: r.dailyConsumptionT,
    downtimeCostEurPerDay: r.downtimeCostCentsPerDay / 100,
    maxSuppliers: r.maxSuppliers,
    lotStepT: r.lotStepT,
  };
}

// ---------------------------------------------------------------------------
// Continuum decision-set UI logic (#50) — pure, unit-tested; the server re-validates everything.
// ---------------------------------------------------------------------------

export const COMPLIANCE_STATUS_LABELS: Record<ComplianceStatus, { label: string; tone: 'good' | 'warn' | 'bad' | 'muted' }> = {
  PASS: { label: 'Checks passed', tone: 'good' },
  EVIDENCE_REQUESTED: { label: 'Evidence requested', tone: 'warn' },
  REVIEW_REQUIRED: { label: 'Review required', tone: 'warn' },
  UNRESOLVED: { label: 'Unresolved', tone: 'bad' },
  STALE: { label: 'Stale — re-check', tone: 'warn' },
  BLOCKED: { label: 'Blocked', tone: 'bad' },
};

export const PLAN_CATEGORY_LABELS: Record<PlanCategoryTag, string> = {
  RECOMMENDED: 'Recommended',
  FASTEST_RECOVERY: 'Fastest recovery',
  LOWEST_PURCHASE_COST: 'Lowest purchase cost',
  TRUSTED_ALTERNATIVE: 'Trusted alternative',
};

export type CandidateAvailability = 'APPROVABLE' | 'INDICATIVE' | 'BLOCKED' | 'MISSING_EVIDENCE' | 'OVER_BUDGET' | 'EXPIRED' | 'BENCHMARK' | 'CLOSED';

export const CANDIDATE_AVAILABILITY_LABELS: Record<CandidateAvailability, { label: string; tone: 'good' | 'warn' | 'bad' | 'muted' }> = {
  APPROVABLE: { label: 'Confirmed · approvable', tone: 'good' },
  INDICATIVE: { label: 'Indicative', tone: 'warn' },
  BLOCKED: { label: 'Blocked', tone: 'bad' },
  MISSING_EVIDENCE: { label: 'Compliance review needed', tone: 'warn' },
  OVER_BUDGET: { label: 'Over budget', tone: 'bad' },
  EXPIRED: { label: 'Expired', tone: 'bad' },
  BENCHMARK: { label: 'Benchmark', tone: 'muted' },
  CLOSED: { label: 'Decision closed', tone: 'muted' },
};

function isExpired(iso: string | null | undefined, nowMs: number): boolean {
  if (!iso) return true;
  const ms = Date.parse(iso);
  return !Number.isFinite(ms) || ms <= nowMs;
}

/** Why a candidate can or cannot be approved right now (mirrors the server's fail-closed order). */
export function candidateAvailability(candidate: DecisionCandidateDto, decisionSet: Pick<DecisionSetDto, 'status' | 'complianceSnapshotHash'>, nowMs: number): CandidateAvailability {
  if (candidate.plan.isBenchmark) return 'BENCHMARK';
  if (decisionSet.status !== 'OPEN') return 'CLOSED';
  if (candidate.complianceStatus === 'BLOCKED') return 'BLOCKED';
  if (candidate.complianceStatus !== 'PASS') return 'MISSING_EVIDENCE';
  if (!candidate.plan.withinBudget) return 'OVER_BUDGET';
  if (!candidate.executable || !candidate.plan.confirmed) return 'INDICATIVE';
  if (isExpired(candidate.expiresAt, nowMs)) return 'EXPIRED';
  return 'APPROVABLE';
}

/** True only for a complete, confirmed, executable, within-budget, compliant (PASS), unexpired, current candidate. */
export function canApproveCandidate(
  candidate: DecisionCandidateDto | null | undefined,
  decisionSet: Pick<DecisionSetDto, 'status' | 'complianceSnapshotHash'> | null | undefined,
  nowMs: number,
): boolean {
  if (!candidate || !decisionSet) return false;
  return candidateAvailability(candidate, decisionSet, nowMs) === 'APPROVABLE' && candidate.complianceSnapshotHash === decisionSet.complianceSnapshotHash;
}

/** "Confirm favorite alternative": an eligible, compliant, within-budget plan using a favorite supplier, not yet confirmed. */
export function canConfirmFavoriteAlternative(
  candidate: DecisionCandidateDto | null | undefined,
  decisionSet: Pick<DecisionSetDto, 'status'> | null | undefined,
  favoriteSupplierIds: readonly string[],
): boolean {
  if (!candidate || !decisionSet || decisionSet.status !== 'OPEN' || candidate.executable || candidate.plan.isBenchmark) return false;
  const usesFavorite = candidate.plan.lines.some((l) => favoriteSupplierIds.includes(l.supplierId));
  return usesFavorite && candidate.complianceStatus === 'PASS' && candidate.plan.withinBudget;
}

/**
 * Short human-readable reason why the currently selected/displayed plan cannot be approved
 * (or was rejected). Returns `null` when the plan is approvable or already committed.
 */
export function planRejectionReason(params: {
  state: Pick<CarbonClearUiState, 'workflowState' | 'noFeasibleReason' | 'complianceByOfferId' | 'request'> | null;
  plan: EvaluatedPlan | null | undefined;
  candidate: DecisionCandidateDto | null | undefined;
  canApprove: boolean;
  expired: boolean;
  committed: boolean;
}): string | null {
  const { state, plan, candidate, canApprove, expired, committed } = params;
  if (committed) return null;
  if (state?.workflowState === 'REJECTED') {
    return 'Rejected by approver — no local POs created';
  }
  if (state?.workflowState === 'NO_FEASIBLE_PLAN') {
    return state.noFeasibleReason ?? 'No feasible compliant plan fits budget and deadline';
  }
  if (!plan || canApprove) return null;

  if (plan.isBenchmark) {
    return 'Manual benchmark baseline — not an executable supplier plan';
  }

  // Check compliance status on candidate, plan, or backing offers
  const complianceEntries = plan.lines
    .map((line) => state?.complianceByOfferId?.[line.offerId])
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
  const blockedOffer = complianceEntries.find((entry) => entry.overallStatus === 'BLOCKED');
  const effectiveCompliance = candidate?.complianceStatus ?? plan.complianceStatus ?? blockedOffer?.overallStatus;

  if (effectiveCompliance === 'BLOCKED' || blockedOffer) {
    const blockedCheck = blockedOffer?.checks.find((c) => c.status === 'BLOCKED');
    const supplier = blockedOffer ? `Peer ${blockedOffer.supplierId}` : 'supplier';
    const detail = blockedCheck?.reason ?? blockedOffer?.summary ?? 'trade or origin restriction';
    const compact = detail.length > 72 ? `${detail.slice(0, 71)}…` : detail;
    return `Blocked (${supplier}): ${compact}`;
  }
  if (effectiveCompliance && effectiveCompliance !== 'PASS') {
    if (effectiveCompliance === 'STALE') return 'Compliance stale after regulatory update — re-check required';
    const nonPass = complianceEntries.find((entry) => entry.overallStatus !== 'PASS');
    if (nonPass && nonPass.missingEvidence.length > 0) {
      return `Missing compliance evidence (Peer ${nonPass.supplierId}): ${nonPass.missingEvidence.join(', ')}`;
    }
    return `Compliance ${COMPLIANCE_STATUS_LABELS[effectiveCompliance].label.toLowerCase()} — cannot approve`;
  }

  if (!plan.withinBudget) {
    const budgetCents = state?.request?.budgetCents;
    const delta = budgetCents !== undefined ? plan.landedCostCents - budgetCents : null;
    if (plan.reasonCodes?.includes('OVER_BUDGET_AFTER_CBAM')) {
      return delta && delta > 0
        ? `Over budget after CBAM (+${formatEur(delta)})`
        : 'Over budget once estimated CBAM is added';
    }
    return delta && delta > 0
      ? `Over commercial budget by ${formatEur(delta)}`
      : 'Exceeds commercial budget';
  }

  if (expired) {
    return 'Quote expired (15-min TTL) — re-run recovery for fresh terms';
  }

  if (candidate?.nonExecutableReason) {
    return candidate.nonExecutableReason.length > 90
      ? `${candidate.nonExecutableReason.slice(0, 89)}…`
      : candidate.nonExecutableReason;
  }

  if (!plan.confirmed) {
    return plan.downtimeDays > 0
      ? `Indicative only (not confirmed) · ${plan.downtimeDays}d production outage`
      : 'Indicative quote only — not confirmed by suppliers';
  }

  if (plan.downtimeDays > 0) {
    return `Causes ${plan.downtimeDays}d production outage — superseded by zero-downtime plan`;
  }

  return 'Not part of the confirmed decision set — inspect only';
}

export interface PlanRejectionDetails {
  headline: string;
  details: string[];
}

/**
 * Detailed multi-factor explanation for the About drawer when a plan is rejected or cannot be
 * approved. Strictly derived from backend state; returns `null` for approvable or committed plans.
 */
export function planRejectionDetails(params: {
  state: Pick<
    CarbonClearUiState,
    'workflowState' | 'noFeasibleReason' | 'complianceByOfferId' | 'request' | 'winningPlan' | 'decisionSet'
  > | null;
  plan: EvaluatedPlan | null | undefined;
  candidate: DecisionCandidateDto | null | undefined;
  nowMs: number;
}): PlanRejectionDetails | null {
  const { state, plan, candidate, nowMs } = params;
  if (!plan || state?.workflowState === 'COMMITTED_LOCAL') return null;

  const decisionSet = state?.decisionSet ?? null;
  const expiryIso = candidate?.expiresAt ?? plan.lines.map((l) => l.expiresAt).find((v): v is string => Boolean(v));
  const expired = expiryIso ? isExpired(expiryIso, nowMs) : false;
  const approvable = decisionSet
    ? canApproveCandidate(candidate, decisionSet, nowMs)
    : !plan.isBenchmark && plan.withinBudget && plan.confirmed && !expired;

  if (state?.workflowState !== 'REJECTED' && state?.workflowState !== 'NO_FEASIBLE_PLAN' && approvable) {
    return null;
  }

  const details: string[] = [];
  let headline = 'Why this plan cannot be approved';

  if (state?.workflowState === 'REJECTED') {
    headline = 'Plan rejected by approver';
    details.push('The human approver rejected this run. No local purchase orders were created.');
  }

  if (plan.isBenchmark) {
    headline = 'Benchmark baseline (non-executable)';
    details.push(
      'Benchmark A represents the manual baseline route used only to calculate net economic benefit; it cannot be approved or converted into local purchase orders.',
    );
    return { headline, details };
  }

  const complianceEntries = plan.lines
    .map((line) => state?.complianceByOfferId?.[line.offerId])
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
  const blockedOffer = complianceEntries.find((entry) => entry.overallStatus === 'BLOCKED');
  const effectiveCompliance = candidate?.complianceStatus ?? plan.complianceStatus ?? blockedOffer?.overallStatus;

  if (effectiveCompliance === 'BLOCKED' || blockedOffer) {
    headline = 'Blocked by trade compliance';
    if (blockedOffer) {
      const blockedCheck = blockedOffer.checks.find((c) => c.status === 'BLOCKED');
      const ref = blockedCheck ? `${blockedCheck.legalReference}${blockedCheck.articleRef ? ` (${blockedCheck.articleRef})` : ''}` : null;
      details.push(
        `Peer ${blockedOffer.supplierId} (${blockedOffer.lotId}) failed mandatory compliance screening${ref ? ` under ${ref}` : ''}: ${blockedCheck?.reason ?? blockedOffer.summary}.`,
      );
    } else {
      details.push('At least one supplier allocation in this plan is blocked by a mandatory trade or origin restriction.');
    }
  } else if (effectiveCompliance && effectiveCompliance !== 'PASS') {
    headline = 'Compliance review required';
    if (effectiveCompliance === 'STALE') {
      details.push('Compliance evaluation became stale after a regulatory update and must be re-validated before approval.');
    } else {
      const nonPass = complianceEntries.find((entry) => entry.overallStatus !== 'PASS');
      if (nonPass && nonPass.missingEvidence.length > 0) {
        details.push(
          `Peer ${nonPass.supplierId} is missing verified compliance documentation (${nonPass.missingEvidence.join(', ')}): ${nonPass.summary}.`,
        );
      } else {
        details.push(`Plan compliance status is ${COMPLIANCE_STATUS_LABELS[effectiveCompliance].label.toLowerCase()}; only PASS plans may be approved.`);
      }
    }
  }

  if (!plan.withinBudget) {
    if (headline === 'Why this plan cannot be approved') headline = 'Excluded — exceeds commercial budget';
    const budgetCents = state?.request?.budgetCents;
    const delta = budgetCents !== undefined ? plan.landedCostCents - budgetCents : null;
    if (plan.reasonCodes?.includes('OVER_BUDGET_AFTER_CBAM') && budgetCents !== undefined) {
      details.push(
        `Fits before CBAM (${formatEur(plan.exCbamCents)} ex-CBAM vs ${formatEur(budgetCents)} budget), but adding ${formatEur(plan.cbamCents)} estimated CBAM brings landed cost to ${formatEur(plan.landedCostCents)} (${delta && delta > 0 ? `+${formatEur(delta)}` : 'over cap'}).`,
      );
    } else if (budgetCents !== undefined && delta && delta > 0) {
      details.push(
        `Total landed cost of ${formatEur(plan.landedCostCents)} exceeds the ${formatEur(budgetCents)} commercial budget cap by ${formatEur(delta)}.`,
      );
    } else {
      details.push(`Total landed cost of ${formatEur(plan.landedCostCents)} exceeds the commercial budget cap.`);
    }
  }

  if (!plan.confirmed) {
    const unconfirmedLines = plan.lines.filter((l) => l.supplierId !== 'A_MANUAL' && !l.confirmed);
    if (unconfirmedLines.length > 0) {
      const list = unconfirmedLines.map((l) => `${l.routeId} (${l.qtyT} t)`).join(', ');
      details.push(
        `Unconfirmed indicative allocation on ${list}: suppliers did not issue a firm route-bound confirmation for this split, and indicative quotes can never be approved.`,
      );
    } else {
      details.push('Allocations are indicative only and lack firm route-bound supplier confirmation.');
    }
  }

  if (plan.downtimeDays > 0) {
    const daysText = plan.downtimeDayIndices.length > 0 ? ` (days ${plan.downtimeDayIndices.join(', ')})` : '';
    const winner = state?.winningPlan;
    const vsWinner =
      winner && winner.planKey !== plan.planKey && winner.economicCostCents < plan.economicCostCents
        ? ` — ${formatEur(plan.economicCostCents - winner.economicCostCents)} worse in total economic cost than ${winner.planKey} (${formatEur(winner.economicCostCents)}).`
        : '.';
    details.push(
      `Causes ${plan.downtimeDays} day${plan.downtimeDays > 1 ? 's' : ''} of production downtime${daysText}, adding ${formatEur(plan.downtimeCostCents)} in outage cost (total economic cost ${formatEur(plan.economicCostCents)})${vsWinner}`,
    );
  }

  if (expired) {
    details.push('Backing supplier quote validity (15-minute TTL) has expired. Re-run recovery to obtain fresh firm quotes.');
  }

  if (candidate?.nonExecutableReason && !details.some((d) => d.includes(candidate.nonExecutableReason!))) {
    details.push(candidate.nonExecutableReason);
  }

  if (details.length === 0) {
    details.push(plan.explanationSummary ?? 'This plan is not part of the active confirmed decision set and is shown for read-only inspection.');
  }

  return { headline, details };
}
