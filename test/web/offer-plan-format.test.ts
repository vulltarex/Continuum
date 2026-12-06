import { describe, expect, it } from 'vitest';
import {
  describeConditions,
  formatEur,
  formatTtl,
  formValuesFromRequest,
  netBenefitDisplay,
  planRejectionDetails,
  planRejectionReason,
  toSourcingLaunchInput,
  transportLabel,
  validateSourcingForm,
} from '../../apps/web/src/components/offer-plan-format.js';

/** #16 procurement workspace & offer/plan drawer helpers. Owned by Claude 1 Pro (Full-Stack Engineer). */

const REQUEST = {
  id: 'req-src-hrc-500',
  cnCode: '72083800',
  materialSpec: 'Hot-Rolled Steel Coil (EN 10025 / CN 72083800)',
  requiredQtyT: 500,
  initialStockT: 100,
  dailyConsumptionT: 50,
  horizonDays: 12,
  budgetCents: 38_000_000,
  downtimeCostCentsPerDay: 8_000_000,
  maxSuppliers: 2,
  lotStepT: 50,
  deliveryDeadlineDay: 8,
  destinationRegion: 'EU-RO-Pitesti',
  quoteTtlSeconds: 900,
  achizitorApprovalLimitCents: 20_000_000,
};

describe('#16 money, TTL and wording helpers', () => {
  it('formats integer cents as euros without floating-point drift', () => {
    expect(formatEur(37_700_000)).toBe('€377,000');
    expect(formatEur(-800_000)).toBe('−€8,000');
    expect(formatEur(28_800_000, { signed: true })).toBe('+€288,000');
    expect(formatEur(82_050)).toBe('€820.5');
    expect(formatEur(null)).toBe('—');
  });

  it('counts down the 15-minute quote TTL and flags expiry and invalid timestamps', () => {
    const now = Date.parse('2026-12-05T12:00:00.000Z');
    expect(formatTtl('2026-12-05T12:15:00.000Z', now)).toEqual({ label: '15:00 left', expired: false, urgent: false });
    expect(formatTtl('2026-12-05T12:02:05.000Z', now)).toEqual({ label: '2:05 left', expired: false, urgent: true });
    expect(formatTtl('2026-12-05T12:00:00.000Z', now)).toMatchObject({ label: 'Expired', expired: true });
    expect(formatTtl('not-a-date', now)).toMatchObject({ expired: true });
    expect(formatTtl(null, now).label).toBe('—');
  });

  it('never fabricates a freight split: shows separate transport only when the supplier quoted it', () => {
    expect(transportLabel({ priceIncludesTransport: true })).toBe('Transport included (unbundled freight not separately quoted)');
    expect(transportLabel({})).toBe('Transport included (unbundled freight not separately quoted)');
    expect(
      transportLabel({
        originMetadata: { supplierName: 'X', originSummary: 'x', priceIncludesTransport: false, independentTransportCentsPerT: 3_500, pricingBasisLabel: 'EXW' },
      }),
    ).toBe('Transport quoted separately: €35/t');
  });

  it('describes structured conditions in plain language', () => {
    expect(describeConditions({ requiresFullLotT: 200, dispatchAfterApproval: true })).toEqual([
      'Requires full lot of 200 t',
      'Dispatch only after buyer approval',
    ]);
    expect(describeConditions(undefined)).toEqual([]);
  });

  it('shows net benefit vs benchmark only in RECOVERY mode with a real benchmark', () => {
    const plan = { netBenefitVsBenchmarkCents: 28_800_000, isBenchmark: false };
    expect(netBenefitDisplay(plan, 'RECOVERY')).toBe('+€288,000');
    expect(netBenefitDisplay(plan, 'SOURCING')).toBeNull();
    expect(netBenefitDisplay({ netBenefitVsBenchmarkCents: null, isBenchmark: false }, 'RECOVERY')).toBeNull();
    expect(netBenefitDisplay({ netBenefitVsBenchmarkCents: 0, isBenchmark: true }, 'RECOVERY')).toBeNull();
  });
});

describe('#16 procurement form validation & launch payload', () => {
  it('prefills from the fixture request and converts euros back to integer cents', () => {
    const values = formValuesFromRequest(REQUEST);
    expect(values).toMatchObject({ requiredQtyT: 500, budgetEur: 380_000, downtimeCostEurPerDay: 80_000 });
    expect(validateSourcingForm(values)).toEqual({});
    expect(toSourcingLaunchInput(values, REQUEST.materialSpec)).toEqual({
      cnCode: '72083800',
      materialSpec: REQUEST.materialSpec,
      requiredQtyT: 500,
      budgetCents: 38_000_000,
      deliveryDeadlineDay: 8,
      initialStockT: 100,
      dailyConsumptionT: 50,
      destinationRegion: 'EU-RO-Pitesti',
      maxSuppliers: 2,
      lotStepT: 50,
      downtimeCostCentsPerDay: 8_000_000,
    });
  });

  it('rejects quantities off the lot step, non-positive budgets and impossible deadlines', () => {
    const values = formValuesFromRequest(REQUEST);
    expect(validateSourcingForm({ ...values, requiredQtyT: 230 }).requiredQtyT).toMatch(/multiple of 50/);
    expect(validateSourcingForm({ ...values, budgetEur: 0 }).budgetEur).toBeDefined();
    expect(validateSourcingForm({ ...values, deliveryDeadlineDay: -1 }).deliveryDeadlineDay).toBeDefined();
    expect(validateSourcingForm({ ...values, maxSuppliers: 0 }).maxSuppliers).toBeDefined();
    expect(validateSourcingForm({ ...values, lotStepT: 0 }).lotStepT).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// #50 Continuum decision-set UI logic
// ---------------------------------------------------------------------------
import type { DecisionCandidateDto, DecisionSetDto } from '@carbonclear/shared';
import {
  CANDIDATE_AVAILABILITY_LABELS,
  COMPLIANCE_STATUS_LABELS,
  PLAN_CATEGORY_LABELS,
  candidateAvailability,
  canApproveCandidate,
  canConfirmFavoriteAlternative,
} from '../../apps/web/src/components/offer-plan-format.js';

const NOW = Date.parse('2026-12-05T12:05:00.000Z');
const FUTURE = '2026-12-05T12:15:00.000Z';
const PAST = '2026-12-05T12:00:00.000Z';
const DS: Pick<DecisionSetDto, 'status' | 'complianceSnapshotHash'> = { status: 'OPEN', complianceSnapshotHash: 'snap-1' };

function cand(over: Partial<DecisionCandidateDto> & { plan?: Partial<DecisionCandidateDto['plan']> } = {}): DecisionCandidateDto {
  const { plan, ...rest } = over;
  return {
    candidateId: 'c1', decisionSetId: 'ds-1', revision: 1, planKey: 'B1+C2', categories: ['RECOMMENDED'], confirmationBindings: [],
    offerTermsFingerprint: 'f', planHash: 'h', complianceSnapshotHash: 'snap-1', complianceStatus: 'PASS', requiredRole: 'Aprobator financiar',
    expiresAt: FUTURE, executable: true,
    plan: {
      planKey: 'B1+C2', label: 'B1+C2', isBenchmark: false, exCbamCents: 0, cbamCents: 0, landedCostCents: 37700000, downtimeDays: 0, downtimeDayIndices: [],
      downtimeCostCents: 0, economicCostCents: 37700000, netBenefitVsBenchmarkCents: null, minPreArrivalBufferT: 50, withinBudget: true, continuity: true,
      confirmed: true, verdictTag: 'WINNER', dailyTimeline: [],
      lines: [{ lineId: 'l1', offerId: 'o1', offerRevision: 2, supplierId: 'D', lotId: 'D-LOT', routeId: 'D1', qtyT: 300, etaDay: 5, deliveredPriceCentsPerT: 69000, estimatedCbamCentsPerT: 2500, lineExCbamCents: 0, lineCbamCents: 0, lineLandedCents: 0 }],
      ...plan,
    },
    ...rest,
  };
}

describe('#50 approvability & favorite confirmation', () => {
  it('approves ONLY a confirmed, executable, within-budget, compliant, unexpired, current candidate', () => {
    expect(canApproveCandidate(cand(), DS, NOW)).toBe(true);
    expect(canApproveCandidate(cand({ complianceStatus: 'BLOCKED' }), DS, NOW)).toBe(false);
    expect(canApproveCandidate(cand({ complianceStatus: 'EVIDENCE_REQUESTED' }), DS, NOW)).toBe(false);
    expect(canApproveCandidate(cand({ executable: false, plan: { confirmed: false } }), DS, NOW)).toBe(false);
    expect(canApproveCandidate(cand({ plan: { isBenchmark: true } }), DS, NOW)).toBe(false);
    expect(canApproveCandidate(cand({ plan: { withinBudget: false } }), DS, NOW)).toBe(false);
    expect(canApproveCandidate(cand({ expiresAt: PAST }), DS, NOW)).toBe(false);
    expect(canApproveCandidate(cand({ complianceSnapshotHash: 'snap-old' }), DS, NOW)).toBe(false);
    expect(canApproveCandidate(cand(), { ...DS, status: 'COMMITTED' }, NOW)).toBe(false);
    expect(canApproveCandidate(null, DS, NOW)).toBe(false);
  });

  it('classifies availability in the same fail-closed order as the server', () => {
    expect(candidateAvailability(cand({ complianceStatus: 'BLOCKED', plan: { withinBudget: false } }), DS, NOW)).toBe('BLOCKED');
    expect(candidateAvailability(cand({ complianceStatus: 'REVIEW_REQUIRED' }), DS, NOW)).toBe('MISSING_EVIDENCE');
    expect(candidateAvailability(cand({ plan: { withinBudget: false } }), DS, NOW)).toBe('OVER_BUDGET');
    expect(candidateAvailability(cand({ executable: false }), DS, NOW)).toBe('INDICATIVE');
    expect(candidateAvailability(cand({ expiresAt: PAST }), DS, NOW)).toBe('EXPIRED');
    expect(candidateAvailability(cand(), DS, NOW)).toBe('APPROVABLE');
  });

  it('offers "Confirm favorite alternative" only for an eligible, compliant, within-budget indicative favorite', () => {
    const indicative = cand({ executable: false, plan: { confirmed: false } });
    expect(canConfirmFavoriteAlternative(indicative, DS, ['D'])).toBe(true);
    expect(canConfirmFavoriteAlternative(indicative, DS, ['C'])).toBe(false);
    expect(canConfirmFavoriteAlternative(cand(), DS, ['D'])).toBe(false);
    expect(canConfirmFavoriteAlternative(cand({ executable: false, complianceStatus: 'BLOCKED' }), DS, ['D'])).toBe(false);
    expect(canConfirmFavoriteAlternative(cand({ executable: false, plan: { withinBudget: false } }), DS, ['D'])).toBe(false);
    expect(canConfirmFavoriteAlternative(indicative, { status: 'REJECTED' }, ['D'])).toBe(false);
  });

  it('has human-readable labels for every compliance status, category and availability (no SCREAMING_CASE)', () => {
    for (const map of [COMPLIANCE_STATUS_LABELS, CANDIDATE_AVAILABILITY_LABELS]) {
      for (const entry of Object.values(map)) expect(entry.label).not.toMatch(/^[A-Z_]+$/);
    }
    expect(Object.keys(COMPLIANCE_STATUS_LABELS).sort()).toEqual(['BLOCKED', 'EVIDENCE_REQUESTED', 'PASS', 'REVIEW_REQUIRED', 'STALE', 'UNRESOLVED']);
    expect(Object.values(PLAN_CATEGORY_LABELS)).toEqual(['Recommended', 'Fastest recovery', 'Lowest purchase cost', 'Trusted alternative']);
  });

  it('produces concise rejection reasons for non-approvable/rejected plans and null for approvable ones', () => {
    const baseState = {
      workflowState: 'AWAITING_APPROVAL' as const,
      noFeasibleReason: null,
      complianceByOfferId: {},
      request: REQUEST,
    };
    const okCand = cand();
    expect(planRejectionReason({ state: baseState, plan: okCand.plan, candidate: okCand, canApprove: true, expired: false, committed: false })).toBeNull();

    const blockedCand = cand({ executable: false, complianceStatus: 'BLOCKED' });
    expect(planRejectionReason({ state: baseState, plan: blockedCand.plan, candidate: blockedCand, canApprove: false, expired: false, committed: false })).toMatch(/Blocked/i);

    const overBudget = cand({ executable: false, plan: { withinBudget: false, landedCostCents: 38_300_000, reasonCodes: ['OVER_BUDGET_AFTER_CBAM'] } });
    expect(planRejectionReason({ state: baseState, plan: overBudget.plan, candidate: overBudget, canApprove: false, expired: false, committed: false })).toContain('Over budget after CBAM (+€3,000)');

    const indicativeOutage = cand({ executable: false, plan: { confirmed: false, downtimeDays: 3 } });
    expect(planRejectionReason({ state: baseState, plan: indicativeOutage.plan, candidate: null, canApprove: false, expired: false, committed: false })).toBe('Indicative only (not confirmed) · 3d production outage');

    expect(planRejectionReason({ state: { ...baseState, workflowState: 'REJECTED' }, plan: okCand.plan, candidate: okCand, canApprove: false, expired: false, committed: false })).toMatch(/Rejected by approver/i);
  });

  it('produces detailed drawer rejection bullets for non-approvable plans and null for approvable candidates', () => {
    const okCand = cand();
    const state = {
      workflowState: 'AWAITING_APPROVAL' as const,
      noFeasibleReason: null,
      complianceByOfferId: {},
      request: REQUEST,
      winningPlan: okCand.plan,
      decisionSet: { ...DS, decisionSetId: 'ds-1', runId: 'r-1', revision: 1, mode: 'RECOVERY' as const, recommendedCandidateId: okCand.candidateId, selectedCandidateId: okCand.candidateId, committedCandidateId: null, complianceSnapshotHash: DS.complianceSnapshotHash, favoriteSupplierIds: [], trustedOnly: false, candidates: [okCand], updatedAt: '2026-12-06T00:00:00Z' },
    };
    expect(planRejectionDetails({ state, plan: okCand.plan, candidate: okCand, nowMs: NOW })).toBeNull();

    const fallback = cand({
      executable: false,
      plan: {
        planKey: 'C2+D1_300_200',
        confirmed: false,
        downtimeDays: 3,
        downtimeDayIndices: [2, 3, 4],
        downtimeCostCents: 24_000_000,
        economicCostCents: 59_600_000,
        lines: [
          { ...okCand.plan.lines[0]!, routeId: 'C2', qtyT: 300, confirmed: true },
          { ...okCand.plan.lines[1]!, routeId: 'D1', qtyT: 200, confirmed: false },
        ],
      },
    });
    const detail = planRejectionDetails({ state, plan: fallback.plan, candidate: null, nowMs: NOW });
    expect(detail).not.toBeNull();
    expect(detail!.details.some((d) => d.includes('D1 (200 t)'))).toBe(true);
    expect(detail!.details.some((d) => d.includes('3 days of production downtime'))).toBe(true);
  });
});
