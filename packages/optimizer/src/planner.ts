import {
  isConfirmedOfferAllocationValid,
  parseExpiryTimestampMs,
  type BenchmarkOffer,
  type BuyerPreferences,
  type ComplianceStatus,
  type EvaluatedPlan,
  type MoneyCents,
  type OfferComplianceSummary,
  type OfferDto,
  type OfferEligibilityReasonCode,
  type OptimizerPort,
  type OptimizerResult,
  type PlanLine,
  type RequestConfig,
  type SupplierProfile,
  type WorkflowMode,
} from '@carbonclear/shared';
import { computeInternalBargainTargets } from './bargaining-targets.js';
import { classifyCandidatePlans } from './candidate-classifier.js';
import { isValidCbamRate, SYNTHETIC_CBAM_RATES_CENTS_PER_T, resolveCbamRateCentsPerT } from './cbam.js';
import {
  annotatePlans,
  buildCbamComparison,
  buildOfferEvaluations,
} from './explanations.js';
import { assertSafeCents, multiplyCents } from './money.js';
import { simulateInventory } from './inventory.js';

/** P0 material scope: only hot-rolled coil (CN 72083800) has pre-qualified A2A peers. Full catalog checks live in the orchestrator (#10). */
export const DEFAULT_SUPPORTED_MATERIALS: readonly string[] = Object.freeze(['72083800']);

/**
 * P0 supports 1- and 2-supplier plans only. A request with maxSuppliers > 2 is clamped to 2:
 * 3-way splits are out of P0 scope and are never enumerated.
 */
export const MAX_SUPPLIERS_PER_PLAN = 2;

export interface EvaluateOptions {
  /** Single clock for quote expiry. Defaults to Date.now() when omitted. */
  nowIso?: string;
  /** CN codes the optimizer will plan for. Defaults to DEFAULT_SUPPORTED_MATERIALS. */
  supportedMaterials?: readonly string[];
  /** Deterministic compliance evaluations keyed by offerId. Non-PASS offers are strictly excluded from plans. */
  complianceByOfferId?: Record<string, OfferComplianceSummary>;
  /** Supplier qualification & historical profiles used for transparent alternative classification. */
  supplierProfiles?: SupplierProfile[];
  /** Buyer preference settings (favorites & optional trustedOnly filter). Never overrides compliance. */
  preferences?: BuyerPreferences;
}

/** Internal screening result for one offer (one per input offer, in canonical order). */
export interface OfferScreening {
  offer: OfferDto;
  eligible: boolean;
  reasonCodes: OfferEligibilityReasonCode[];
  /** English, UI-facing notes. Machine-only codes without an enum value yet (INVALID_CBAM_RATE, INVALID_EXPIRY_TIMESTAMP, QUOTE_EXPIRED) are prefixed here. */
  notes: string[];
  /** Quantities this offer may contribute, honoring lot step, offer step, min/max, lot cap, confirmed cap and full-lot conditions. */
  allowedQtys: number[];
  /** Trusted per-tonne CBAM rate (table rate) — only meaningful when the rate is valid. */
  cbamRateCentsPerT: MoneyCents;
  supersededBy?: OfferDto;
}

interface Allocation {
  screening: OfferScreening;
  qtyT: number;
}

// ---------------------------------------------------------------------------
// Canonical ordering
// ---------------------------------------------------------------------------

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Canonical order: supplierId asc, routeId asc, revision desc, offerId asc. Arrival order never matters. */
export function compareOffersCanonical(a: OfferDto, b: OfferDto): number {
  return (
    cmpStr(a.supplierId, b.supplierId) ||
    cmpStr(a.routeId, b.routeId) ||
    b.revision - a.revision ||
    cmpStr(a.id, b.id)
  );
}

// ---------------------------------------------------------------------------
// Request validation
// ---------------------------------------------------------------------------

function assertPositiveInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`INVALID_REQUEST: ${label}=${String(value)} must be a positive integer`);
  }
}

function assertNonNegativeInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`INVALID_REQUEST: ${label}=${String(value)} must be a non-negative integer`);
  }
}

function validateRequest(request: RequestConfig): void {
  assertPositiveInt(request.requiredQtyT, 'requiredQtyT');
  assertPositiveInt(request.lotStepT, 'lotStepT');
  assertPositiveInt(request.maxSuppliers, 'maxSuppliers');
  assertPositiveInt(request.horizonDays, 'horizonDays');
  assertNonNegativeInt(request.initialStockT, 'initialStockT');
  assertNonNegativeInt(request.dailyConsumptionT, 'dailyConsumptionT');
  assertNonNegativeInt(request.deliveryDeadlineDay, 'deliveryDeadlineDay');
  assertSafeCents(request.budgetCents, 'budgetCents');
  assertSafeCents(request.downtimeCostCentsPerDay, 'downtimeCostCentsPerDay');
  if (request.budgetCents < 0 || request.downtimeCostCentsPerDay < 0) {
    throw new Error('INVALID_REQUEST: budgetCents and downtimeCostCentsPerDay must be non-negative');
  }
}

function resolveNowMs(nowIso: string | undefined): number {
  if (nowIso === undefined) return Date.now();
  // The clock is our own trusted input: a malformed clock is a programming error, not a supplier fault.
  return parseExpiryTimestampMs(nowIso);
}

// ---------------------------------------------------------------------------
// Offer screening (fail-closed: invalid offers are excluded, never crash the run)
// ---------------------------------------------------------------------------

function isConfirmedStatus(offer: OfferDto): boolean {
  return offer.status === 'CONFIRMED';
}

function computeAllowedQtys(offer: OfferDto, request: RequestConfig): number[] {
  const confirmedCap =
    isConfirmedStatus(offer) && offer.confirmedQtyT !== null ? offer.confirmedQtyT : Number.POSITIVE_INFINITY;
  const cap = Math.min(offer.maxT, offer.lotMaxT, confirmedCap, request.requiredQtyT);
  const qtys: number[] = [];
  const start = Math.max(request.lotStepT, Math.ceil(offer.minT / request.lotStepT) * request.lotStepT);
  for (let q = start; q <= cap; q += request.lotStepT) {
    if (q < offer.minT) continue;
    if (q % offer.stepT !== 0) continue;
    if (offer.conditions.requiresFullLotT !== undefined && q !== offer.conditions.requiresFullLotT) continue;
    if (offer.conditions.commitFullLotT !== undefined && q !== offer.conditions.commitFullLotT) continue;
    qtys.push(q);
  }
  return qtys;
}

function hasValidOfferTerms(offer: OfferDto): boolean {
  const ints = [offer.minT, offer.maxT, offer.stepT, offer.lotMaxT, offer.etaDay, offer.revision];
  if (!ints.every((v) => Number.isSafeInteger(v))) return false;
  if (offer.minT <= 0 || offer.maxT < offer.minT || offer.stepT <= 0 || offer.lotMaxT <= 0 || offer.etaDay < 0) {
    return false;
  }
  return Number.isSafeInteger(offer.deliveredPriceCentsPerT) && offer.deliveredPriceCentsPerT > 0;
}

function complianceStatusToReasonCode(status: ComplianceStatus): OfferEligibilityReasonCode {
  switch (status) {
    case 'BLOCKED':
      return 'COMPLIANCE_BLOCKED';
    case 'EVIDENCE_REQUESTED':
      return 'COMPLIANCE_EVIDENCE_REQUIRED';
    case 'REVIEW_REQUIRED':
      return 'COMPLIANCE_REVIEW_REQUIRED';
    case 'STALE':
      return 'COMPLIANCE_STALE';
    case 'UNRESOLVED':
    default:
      return 'COMPLIANCE_UNRESOLVED';
  }
}

export function screenOffers(
  offers: OfferDto[],
  request: RequestConfig,
  nowMs: number,
  complianceByOfferId?: Record<string, OfferComplianceSummary>,
): OfferScreening[] {
  const sorted = [...offers].sort(compareOffersCanonical);
  const activeBySupplierRoute = new Map<string, OfferDto>();
  const screenings: OfferScreening[] = [];

  for (const offer of sorted) {
    const tableRate = SYNTHETIC_CBAM_RATES_CENTS_PER_T[offer.cbamEvidenceStatus];
    const screening: OfferScreening = {
      offer,
      eligible: false,
      reasonCodes: [],
      notes: [],
      allowedQtys: [],
      cbamRateCentsPerT: tableRate ?? offer.estimatedCbamCentsPerT,
    };
    screenings.push(screening);

    // Active revision = highest revision per (supplierId, routeId). Older revisions are never
    // resurrected, even when the newest revision is REJECTED or EXPIRED.
    const key = `${offer.supplierId}|${offer.routeId}`;
    const active = activeBySupplierRoute.get(key);
    if (active) {
      screening.reasonCodes.push('SUPERSEDED_REVISION');
      screening.supersededBy = active;
      screening.notes.push(
        `Superseded by revision ${active.revision} (${active.id}); older revisions are never reused.`,
      );
      continue;
    }
    activeBySupplierRoute.set(key, offer);

    if (offer.status === 'REJECTED') {
      screening.reasonCodes.push('REJECTED');
      screening.notes.push(`Revision ${offer.revision} was rejected and cannot be allocated.`);
      continue;
    }
    if (offer.status === 'EXPIRED') {
      screening.reasonCodes.push('EXPIRED');
      screening.notes.push(`Revision ${offer.revision} is marked expired.`);
      continue;
    }

    let expiryMs: number;
    try {
      expiryMs = parseExpiryTimestampMs(offer.expiresAt);
    } catch {
      // TODO(#7 follow-up): switch to a dedicated INVALID_EXPIRY_TIMESTAMP enum value once added to shared.
      screening.reasonCodes.push('EXPIRED');
      screening.notes.push('INVALID_EXPIRY_TIMESTAMP: quote validity timestamp is malformed; excluded (fail-closed).');
      continue;
    }
    if (expiryMs <= nowMs) {
      screening.reasonCodes.push('EXPIRED');
      screening.notes.push(`QUOTE_EXPIRED: 15-minute quote validity ended at ${offer.expiresAt}.`);
      continue;
    }

    if (!isValidCbamRate(offer.cbamEvidenceStatus, offer.estimatedCbamCentsPerT)) {
      // TODO(#7 follow-up): switch to a dedicated INVALID_CBAM_RATE enum value once added to shared.
      screening.reasonCodes.push('REJECTED');
      screening.notes.push(
        `INVALID_CBAM_RATE: declared CBAM ${String(offer.estimatedCbamCentsPerT)} cents/t does not match the synthetic 2026 rate for ${String(offer.cbamEvidenceStatus)}.`,
      );
      continue;
    }

    if (!hasValidOfferTerms(offer)) {
      screening.reasonCodes.push('REJECTED');
      screening.notes.push('INVALID_OFFER_TERMS: quantities, ETA or price are not valid positive integers.');
      continue;
    }

    if (isConfirmedStatus(offer)) {
      const c = offer.confirmedQtyT;
      if (c === null || !Number.isSafeInteger(c) || c <= 0 || c < offer.minT || c > Math.min(offer.maxT, offer.lotMaxT)) {
        screening.reasonCodes.push('REJECTED');
        screening.notes.push('INVALID_CONFIRMED_QTY: confirmed status without a valid confirmed quantity.');
        continue;
      }
    }

    const compliance =
      complianceByOfferId !== undefined
        ? complianceByOfferId[offer.id]
        : offer.compliance ?? undefined;
    if (complianceByOfferId !== undefined && compliance === undefined) {
      screening.reasonCodes.push('COMPLIANCE_UNRESOLVED');
      screening.notes.push(
        'Compliance status UNRESOLVED: deterministic compliance evaluation is missing for this offer.',
      );
      continue;
    }
    if (compliance !== undefined && compliance.overallStatus !== 'PASS') {
      screening.reasonCodes.push(complianceStatusToReasonCode(compliance.overallStatus));
      screening.notes.push(`Compliance status ${compliance.overallStatus}: ${compliance.summary}`);
      continue;
    }

    if (offer.etaDay > request.deliveryDeadlineDay) {
      screening.reasonCodes.push('EXCEEDS_DEADLINE');
      screening.notes.push(
        `Arrives on day ${offer.etaDay}, after the day-${request.deliveryDeadlineDay} delivery deadline.`,
      );
      continue;
    }

    screening.allowedQtys = computeAllowedQtys(offer, request);
    if (screening.allowedQtys.length === 0) {
      const fullLot = offer.conditions.requiresFullLotT ?? offer.conditions.commitFullLotT;
      if (fullLot !== undefined) {
        screening.reasonCodes.push('REQUIRES_FULL_LOT');
        screening.notes.push(`Requires the full ${fullLot} t lot, which no valid allocation can take.`);
      } else {
        screening.reasonCodes.push('INSUFFICIENT_CAPACITY');
        screening.notes.push('No quantity fits the lot step, minimum and capacity limits.');
      }
      continue;
    }

    screening.eligible = true;
    screening.reasonCodes.push('ELIGIBLE');
    if (isConfirmedStatus(offer)) {
      screening.reasonCodes.push('CONFIRMED_ALLOCATION');
    } else {
      screening.reasonCodes.push('INDICATIVE_ONLY');
    }
    if (offer.conditions.requiresFullLotT !== undefined || offer.conditions.commitFullLotT !== undefined) {
      screening.reasonCodes.push('REQUIRES_FULL_LOT');
    }
    if (offer.cbamEvidenceStatus === 'DEFAULT_UNVERIFIED') {
      screening.reasonCodes.push('HIGH_CBAM_DEFAULT_MARKUP');
    }
  }

  // Shared-lot annotation: two eligible routes drawing from the same physical lot.
  const eligible = screenings.filter((s) => s.eligible);
  for (const s of eligible) {
    if (eligible.some((o) => o !== s && o.offer.lotId === s.offer.lotId)) {
      s.reasonCodes.push('SHARED_LOT_CONSTRAINT');
    }
  }

  return screenings;
}

// ---------------------------------------------------------------------------
// Plan enumeration
// ---------------------------------------------------------------------------

function enumerateAllocations(
  eligible: OfferScreening[],
  request: RequestConfig,
): Array<{ planKey: string; allocations: Allocation[] }> {
  const required = request.requiredQtyT;
  const maxSuppliers = Math.min(request.maxSuppliers, MAX_SUPPLIERS_PER_PLAN);
  const out: Array<{ planKey: string; allocations: Allocation[] }> = [];

  // 1-supplier plans.
  for (const s of eligible) {
    if (s.allowedQtys.includes(required)) {
      out.push({ planKey: s.offer.routeId, allocations: [{ screening: s, qtyT: required }] });
    }
  }

  if (maxSuppliers < 2) return out;

  // 2-supplier plans: max 1 route per supplier, never two routes from the same lot
  // (prevents doubling C-LOT-EAF-2026 across C1 + C2).
  for (let i = 0; i < eligible.length; i++) {
    for (let j = i + 1; j < eligible.length; j++) {
      const s1 = eligible[i]!;
      const s2 = eligible[j]!;
      if (s1.offer.supplierId === s2.offer.supplierId) continue;
      if (s1.offer.lotId === s2.offer.lotId) continue;
      const q2Set = new Set(s2.allowedQtys);
      const splits = s1.allowedQtys.filter((q1) => q2Set.has(required - q1));
      if (splits.length === 0) continue;
      const base = `${s1.offer.routeId}+${s2.offer.routeId}`;
      for (const q1 of splits) {
        const q2 = required - q1;
        const planKey = splits.length === 1 ? base : `${base}_${q1}_${q2}`;
        out.push({
          planKey,
          allocations: [
            { screening: s1, qtyT: q1 },
            { screening: s2, qtyT: q2 },
          ],
        });
      }
    }
  }

  // Collision guard: route ids are supplier-scoped, so prefix supplier ids if two plans share a key.
  const counts = new Map<string, number>();
  for (const p of out) counts.set(p.planKey, (counts.get(p.planKey) ?? 0) + 1);
  for (const p of out) {
    if ((counts.get(p.planKey) ?? 0) > 1) {
      const routes = p.allocations.map((a) => `${a.screening.offer.supplierId}:${a.screening.offer.routeId}`).join('+');
      p.planKey = `${routes}_${p.allocations.map((a) => a.qtyT).join('_')}`;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Plan evaluation
// ---------------------------------------------------------------------------

interface CostedLineInput {
  lineId: string;
  offerId: string;
  offerRevision: number;
  supplierId: PlanLine['supplierId'];
  lotId: string;
  routeId: string;
  qtyT: number;
  etaDay: number;
  deliveredPriceCentsPerT: MoneyCents;
  estimatedCbamCentsPerT: MoneyCents;
  extra: Pick<PlanLine, 'cbamEvidenceStatus' | 'conditions' | 'expiresAt' | 'confirmed' | 'confirmedQtyT'>;
}

function buildLine(input: CostedLineInput): PlanLine {
  const lineExCbamCents = multiplyCents(input.qtyT, input.deliveredPriceCentsPerT, `${input.lineId}.exCbam`);
  const lineCbamCents = multiplyCents(input.qtyT, input.estimatedCbamCentsPerT, `${input.lineId}.cbam`);
  return {
    lineId: input.lineId,
    offerId: input.offerId,
    offerRevision: input.offerRevision,
    supplierId: input.supplierId,
    lotId: input.lotId,
    routeId: input.routeId,
    qtyT: input.qtyT,
    etaDay: input.etaDay,
    deliveredPriceCentsPerT: input.deliveredPriceCentsPerT,
    estimatedCbamCentsPerT: input.estimatedCbamCentsPerT,
    lineExCbamCents,
    lineCbamCents,
    lineLandedCents: assertSafeCents(lineExCbamCents + lineCbamCents, `${input.lineId}.landed`),
    ...input.extra,
  };
}

function evaluateLines(
  planKey: string,
  label: string,
  lines: PlanLine[],
  request: RequestConfig,
  mode: WorkflowMode,
  isBenchmark: boolean,
): EvaluatedPlan {
  const exCbamCents = assertSafeCents(lines.reduce((s, l) => s + l.lineExCbamCents, 0), `${planKey}.exCbam`);
  const cbamCents = assertSafeCents(lines.reduce((s, l) => s + l.lineCbamCents, 0), `${planKey}.cbam`);
  const landedCostCents = assertSafeCents(exCbamCents + cbamCents, `${planKey}.landed`);
  const sim = simulateInventory(
    request.initialStockT,
    request.dailyConsumptionT,
    request.horizonDays,
    lines.map((l) => ({ etaDay: l.etaDay, qtyT: l.qtyT })),
  );
  const downtimeCostCents = multiplyCents(sim.downtimeDays, request.downtimeCostCentsPerDay, `${planKey}.downtime`);
  const economicCostCents = assertSafeCents(landedCostCents + downtimeCostCents, `${planKey}.economic`);
  return {
    planKey,
    label,
    mode,
    isBenchmark,
    lines,
    exCbamCents,
    cbamCents,
    landedCostCents,
    downtimeDays: sim.downtimeDays,
    downtimeDayIndices: sim.downtimeDayIndices,
    downtimeCostCents,
    economicCostCents,
    netBenefitVsBenchmarkCents: null,
    budgetHeadroomCents: assertSafeCents(request.budgetCents - landedCostCents, `${planKey}.headroom`),
    minPreArrivalBufferT: sim.minPreArrivalBufferT,
    withinBudget: landedCostCents <= request.budgetCents,
    continuity: sim.downtimeDays === 0,
    confirmed: !isBenchmark && lines.length > 0 && lines.every((l) => l.confirmed === true),
    verdictTag: '',
    reasonCodes: [],
    explanationSummary: '',
    dailyTimeline: sim.dailyTimeline,
  };
}

function evaluateAllocationPlan(
  planKey: string,
  allocations: Allocation[],
  request: RequestConfig,
  mode: WorkflowMode,
  nowMs: number,
): EvaluatedPlan {
  const lines = allocations.map(({ screening, qtyT }, idx) => {
    const offer = screening.offer;
    const cbamRate = resolveCbamRateCentsPerT(offer.cbamEvidenceStatus, offer.estimatedCbamCentsPerT);
    // A line is confirmed only when the shared 10-term binding accepts the EXACT allocation.
    // Using part of a confirmed quantity keeps the plan listed but with confirmed=false.
    const confirmed =
      isConfirmedStatus(offer) &&
      isConfirmedOfferAllocationValid(
        offer,
        {
          supplierId: offer.supplierId,
          offerId: offer.id,
          offerRevision: offer.revision,
          routeId: offer.routeId,
          qtyT,
          expectedPriceCentsPerT: offer.deliveredPriceCentsPerT,
          expectedCbamCentsPerT: cbamRate,
          expectedCbamEvidenceStatus: offer.cbamEvidenceStatus,
          expectedEtaDay: offer.etaDay,
          expectedConditions: offer.conditions,
          expectedExpiresAt: offer.expiresAt,
        },
        nowMs,
      );
    return buildLine({
      lineId: `${planKey}:L${idx + 1}`,
      offerId: offer.id,
      offerRevision: offer.revision,
      supplierId: offer.supplierId,
      lotId: offer.lotId,
      routeId: offer.routeId,
      qtyT,
      etaDay: offer.etaDay,
      deliveredPriceCentsPerT: offer.deliveredPriceCentsPerT,
      estimatedCbamCentsPerT: cbamRate,
      extra: {
        cbamEvidenceStatus: offer.cbamEvidenceStatus,
        conditions: { ...offer.conditions },
        expiresAt: offer.expiresAt,
        confirmed,
        confirmedQtyT: isConfirmedStatus(offer) ? offer.confirmedQtyT : null,
      },
    });
  });
  const label = lines.map((l) => `${l.routeId} ${l.qtyT} t`).join(' + ');
  return evaluateLines(planKey, label, lines, request, mode, false);
}

export function evaluateBenchmark(benchmarkA: BenchmarkOffer, request: RequestConfig): EvaluatedPlan {
  const cbamRate = resolveCbamRateCentsPerT(benchmarkA.cbamEvidenceStatus, benchmarkA.estimatedCbamCentsPerT);
  const line = buildLine({
    lineId: `${benchmarkA.routeId}:L1`,
    offerId: `benchmark-${benchmarkA.routeId}`,
    offerRevision: 0,
    supplierId: 'A_MANUAL',
    lotId: `${benchmarkA.supplierId}-${benchmarkA.routeId}`,
    routeId: benchmarkA.routeId,
    qtyT: benchmarkA.qtyT,
    etaDay: benchmarkA.etaDay,
    deliveredPriceCentsPerT: benchmarkA.deliveredPriceCentsPerT,
    estimatedCbamCentsPerT: cbamRate,
    extra: {
      cbamEvidenceStatus: benchmarkA.cbamEvidenceStatus,
      conditions: {},
      expiresAt: null,
      confirmed: false,
      confirmedQtyT: null,
    },
  });
  const plan = evaluateLines(
    benchmarkA.routeId,
    `Benchmark ${benchmarkA.routeId} ${benchmarkA.qtyT} t (manual, non-A2A)`,
    [line],
    request,
    'RECOVERY',
    true,
  );
  plan.netBenefitVsBenchmarkCents = 0;
  return plan;
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

/** 0 = affordable continuity, 1 = affordable downtime fallback, 2 = continuity over budget, 3 = neither. */
export function planTier(p: EvaluatedPlan): 0 | 1 | 2 | 3 {
  if (p.withinBudget && p.continuity) return 0;
  if (p.withinBudget) return 1;
  if (p.continuity) return 2;
  return 3;
}

function comparePlans(a: EvaluatedPlan, b: EvaluatedPlan): number {
  const ta = planTier(a);
  const tb = planTier(b);
  if (ta !== tb) return ta - tb;
  if (ta === 0 && a.confirmed !== b.confirmed) return a.confirmed ? -1 : 1;
  return (
    a.economicCostCents - b.economicCostCents ||
    a.landedCostCents - b.landedCostCents ||
    cmpStr(a.planKey, b.planKey)
  );
}

// ---------------------------------------------------------------------------
// Public entry points
// ---------------------------------------------------------------------------

/**
 * Full deterministic evaluation for both RECOVERY (benchmarkA given) and SOURCING (benchmarkA null/undefined).
 * Never fabricates a benchmark: in SOURCING, benchmarkA and every netBenefitVsBenchmarkCents stay null.
 */
export function evaluateOffers(
  offers: OfferDto[],
  request: RequestConfig,
  benchmarkA?: BenchmarkOffer | null,
  options: EvaluateOptions = {},
): OptimizerResult {
  validateRequest(request);
  const nowMs = resolveNowMs(options.nowIso);
  const mode: WorkflowMode = benchmarkA ? 'RECOVERY' : 'SOURCING';
  const supported = options.supportedMaterials ?? DEFAULT_SUPPORTED_MATERIALS;
  const bench = benchmarkA ? evaluateBenchmark(benchmarkA, request) : null;

  if (!supported.includes(request.cnCode)) {
    const evaluations = [...offers].sort(compareOffersCanonical).map((offer) => ({
      offerId: offer.id,
      supplierId: offer.supplierId,
      ...(offer.supplierName !== undefined ? { supplierName: offer.supplierName } : {}),
      routeId: offer.routeId,
      ...(offer.routeLabel !== undefined ? { routeLabel: offer.routeLabel } : {}),
      revision: offer.revision,
      status: offer.status,
      eligible: false,
      usedInRecommendedPlan: false,
      landedUnitCostCentsPerT: offer.deliveredPriceCentsPerT + offer.estimatedCbamCentsPerT,
      reasonCodes: ['UNSUPPORTED_CN_CODE' as const],
      explanation: `CN ${request.cnCode} is not supported by any pre-qualified supplier in this environment.`,
    }));
    return {
      mode,
      benchmarkA: annotatePlans({ plans: [], recommendedPlan: null, benchmark: bench, request }).benchmark,
      allPlans: [],
      recommendedPlan: null,
      offerEvaluations: evaluations,
      cbamComparison: null,
      diagnosticCode: 'UNSUPPORTED_MATERIAL',
    };
  }

  const screenings = screenOffers(offers, request, nowMs, options.complianceByOfferId);
  const eligible = screenings.filter((s) => s.eligible);
  const plans = enumerateAllocations(eligible, request).map(({ planKey, allocations }) =>
    evaluateAllocationPlan(planKey, allocations, request, mode, nowMs),
  );
  plans.sort(comparePlans);

  let recommendedPlan = plans.find((p) => planTier(p) === 0) ?? plans.find((p) => planTier(p) === 1) ?? null;

  const hasComplianceGate =
    options.complianceByOfferId !== undefined || offers.some((o) => o.compliance != null);
  const hasClassificationContext =
    hasComplianceGate || options.supplierProfiles !== undefined || options.preferences !== undefined;

  if (hasComplianceGate) {
    for (const p of plans) {
      p.complianceStatus = 'PASS';
    }
  }

  if (hasClassificationContext) {
    const classification = classifyCandidatePlans({
      result: {
        mode,
        benchmarkA: bench,
        allPlans: plans,
        recommendedPlan,
        diagnosticCode: 'OPTIMAL_CONTINUITY',
      },
      ...(options.supplierProfiles !== undefined ? { supplierProfiles: options.supplierProfiles } : {}),
      ...(options.preferences !== undefined ? { preferences: options.preferences } : {}),
    });

    if (options.preferences?.trustedOnly === true) {
      recommendedPlan = classification.recommendedPlan;
    }

    for (const p of plans) {
      p.categories = classification.categoriesByPlanKey[p.planKey] ?? [];
      p.usesFavoriteSupplier =
        (classification.trustSignalsByPlanKey[p.planKey]?.favoriteSuppliersMatched.length ?? 0) > 0;
    }
  }

  let diagnosticCode: OptimizerResult['diagnosticCode'];
  if (options.preferences?.trustedOnly === true) {
    if (recommendedPlan && planTier(recommendedPlan) === 0) diagnosticCode = 'OPTIMAL_CONTINUITY';
    else if (recommendedPlan && planTier(recommendedPlan) === 1) diagnosticCode = 'DOWNTIME_FALLBACK_ONLY';
    else if (plans.some((p) => planTier(p) === 2)) diagnosticCode = 'NO_CONTINUITY_PLAN_WITHIN_BUDGET';
    else diagnosticCode = 'NO_FEASIBLE_PLAN';
  } else if (plans.some((p) => planTier(p) === 0)) {
    diagnosticCode = 'OPTIMAL_CONTINUITY';
  } else if (plans.some((p) => planTier(p) === 2)) {
    diagnosticCode = 'NO_CONTINUITY_PLAN_WITHIN_BUDGET';
  } else if (plans.some((p) => planTier(p) === 1)) {
    diagnosticCode = 'DOWNTIME_FALLBACK_ONLY';
  } else {
    diagnosticCode = 'NO_FEASIBLE_PLAN';
  }

  if (bench) {
    for (const p of plans) {
      p.netBenefitVsBenchmarkCents = assertSafeCents(
        bench.economicCostCents - p.economicCostCents,
        `${p.planKey}.netBenefit`,
      );
    }
  }

  const cbamComparison = buildCbamComparison(plans, recommendedPlan);
  const offersById = new Map(screenings.map((s) => [s.offer.id, s.offer] as const));
  const annotated = annotatePlans({ plans, recommendedPlan, benchmark: bench, request, cbamComparison, offersById });
  const offerEvaluations = buildOfferEvaluations(screenings, plans, recommendedPlan);

  return {
    mode,
    benchmarkA: annotated.benchmark,
    allPlans: plans,
    recommendedPlan,
    offerEvaluations,
    cbamComparison,
    diagnosticCode,
  };
}

/**
 * Negotiated savings for one plan key = pre-bargain landed − post-bargain landed.
 * Reported separately from netBenefitVsBenchmarkCents (which already uses post-bargain economics),
 * so the −€8,000 is never double-counted inside the +€288,000.
 */
export function computeNegotiatedSavingsCents(
  preResult: OptimizerResult,
  postResult: OptimizerResult,
  planKey: string,
): MoneyCents {
  const pre = preResult.allPlans.find((p) => p.planKey === planKey);
  const post = postResult.allPlans.find((p) => p.planKey === planKey);
  if (!pre || !post) {
    throw new Error(`PLAN_NOT_FOUND: plan "${planKey}" must exist in both pre- and post-bargain results`);
  }
  return assertSafeCents(pre.landedCostCents - post.landedCostCents, `${planKey}.negotiatedSavings`);
}

/** Factory so the API wiring (#12) can pass a different supported-material list. */
export function createDeterministicOptimizer(config: { supportedMaterials?: readonly string[] } = {}): OptimizerPort {
  return {
    evaluateAll(offers, request, benchmarkA, nowIso, options) {
      const resolvedNowIso = options?.nowIso ?? nowIso;
      return evaluateOffers(offers, request, benchmarkA, {
        ...(resolvedNowIso !== undefined ? { nowIso: resolvedNowIso } : {}),
        ...(config.supportedMaterials !== undefined ? { supportedMaterials: config.supportedMaterials } : {}),
        ...(options?.complianceByOfferId !== undefined ? { complianceByOfferId: options.complianceByOfferId } : {}),
        ...(options?.supplierProfiles !== undefined ? { supplierProfiles: options.supplierProfiles } : {}),
        ...(options?.preferences !== undefined ? { preferences: options.preferences } : {}),
      });
    },
    computeInternalBargainTargets,
  };
}

export const deterministicOptimizer: OptimizerPort = createDeterministicOptimizer();
