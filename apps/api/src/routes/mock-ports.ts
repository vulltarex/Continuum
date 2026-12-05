import { createHash } from 'node:crypto';
import {
  canonicalJsonStringify,
  computeExpiryIso,
  computeOfferTermsFingerprint,
  type AgentTimelineItem,
  type AssistantAskRequest,
  type AssistantAskResponse,
  type AssistantCitation,
  type CarbonClearUiState,
  type CbamComparisonSummary,
  type CbamEvidenceStatus,
  type ClarificationResumePayload,
  type ContextualAssistantPort,
  type DailyStockPoint,
  type DemoRole,
  type DiagnosisOutcome,
  type EvaluatedPlan,
  type OfferConditions,
  type OfferDto,
  type OfferEvaluation,
  type PendingInterruptDto,
  type PersistencePort,
  type PlanLine,
  type PlanReasonCode,
  type RecoveryWorkflowPort,
  type RecoveryWorkflowState,
  type RequestConfig,
  type SupplierId,
  type WorkflowEventSink,
  type WorkflowMode,
  type WorkflowRunInput,
  type WorkflowRunResult,
} from '@carbonclear/shared';
import { loadBuyerFixture } from '../db/seed.js';

/**
 * Deterministic dev/fallback implementations of RecoveryWorkflowPort & ContextualAssistantPort.
 * They write through the REAL PersistencePort (SQLite), so HITL approval, F5 hydration, expiry and
 * RBAC behave exactly as in production; only peers, LLM agents and the optimizer are simulated.
 * Numbers reproduce fixtures/expected_results.json (B1+C2 €377,000 · €370k → B1+C1 · B max 150 t → C1+D1).
 * Replaced by the live ports in #12. Owned by Claude 1 Pro (Full-Stack Engineer).
 */

// ---------------------------------------------------------------------------
// Synthetic supplier catalogue (public quote data only — never peers' private policies)
// ---------------------------------------------------------------------------

interface MockRoute {
  supplierId: SupplierId;
  supplierName: string;
  country: string;
  originSummary: string;
  routeId: string;
  routeLabel: string;
  lotId: string;
  lotMaxT: number;
  etaDay: number;
  minT: number;
  maxT: number;
  stepT: number;
  indicativePriceCentsPerT: number;
  /** Price the peer accepts after one buyer counteroffer (only B flexes in V4). */
  counterPriceCentsPerT?: number;
  cbamCentsPerT: number;
  cbamEvidenceStatus: CbamEvidenceStatus;
  cbamEvidence: Record<string, unknown>;
  productionRoute?: string;
  installationId?: string;
  reportingPeriod?: string;
  indicativeTerms: string;
  confirmedConditions: OfferConditions;
  peerUrl: string;
}

const MOCK_ROUTES: MockRoute[] = [
  {
    supplierId: 'B',
    supplierName: 'Danube EU Steel Hub (Peer B — EU Regional Warehouse)',
    country: 'EU',
    originSummary: 'EU regional warehouse stock, already in EU free circulation',
    routeId: 'B1',
    routeLabel: 'EU Regional Truck Dispatch',
    lotId: 'B-LOT-2026',
    lotMaxT: 200,
    etaDay: 1,
    minT: 50,
    maxT: 200,
    stepT: 50,
    indicativePriceCentsPerT: 86000,
    counterPriceCentsPerT: 82000,
    cbamCentsPerT: 0,
    cbamEvidenceStatus: 'EU_FREE_CIRCULATION',
    cbamEvidence: { origin: 'EU Free Circulation (Regional Warehouse)' },
    indicativeTerms: 'Spot EU regional warehouse rate €860/t (transport included, EU free circulation).',
    confirmedConditions: { requiresFullLotT: 200, dispatchAfterApproval: true },
    peerUrl: 'mock://peer-b',
  },
  {
    supplierId: 'C',
    supplierName: 'Anatolia EAF Mill (Peer C — Non-EU Verified Simulated)',
    country: 'TR',
    originSummary: 'Non-EU EAF mill with simulated verified installation evidence',
    routeId: 'C1',
    routeLabel: 'Standard Intermodal Sea + Rail',
    lotId: 'C-LOT-EAF-2026',
    lotMaxT: 300,
    etaDay: 8,
    minT: 50,
    maxT: 300,
    stepT: 50,
    indicativePriceCentsPerT: 66000,
    cbamCentsPerT: 2500,
    cbamEvidenceStatus: 'VERIFIED_SIMULATED',
    cbamEvidence: { installationId: 'INST-TR-EAF-09-SIM', reportingPeriod: '2026-Q1..Q4', productionRoute: 'EAF' },
    productionRoute: 'EAF',
    installationId: 'INST-TR-EAF-09-SIM',
    reportingPeriod: '2026-Q1..Q4',
    indicativeTerms: 'Firm export rate €660/t delivered Day 8 via intermodal (shared 300 t EAF lot).',
    confirmedConditions: { firmQuote: true, dispatchAfterApproval: true },
    peerUrl: 'mock://peer-c',
  },
  {
    supplierId: 'C',
    supplierName: 'Anatolia EAF Mill (Peer C — Non-EU Verified Simulated)',
    country: 'TR',
    originSummary: 'Non-EU EAF mill with simulated verified installation evidence',
    routeId: 'C2',
    routeLabel: 'Express Dedicated Corridor',
    lotId: 'C-LOT-EAF-2026',
    lotMaxT: 300,
    etaDay: 5,
    minT: 50,
    maxT: 300,
    stepT: 50,
    indicativePriceCentsPerT: 68500,
    cbamCentsPerT: 2500,
    cbamEvidenceStatus: 'VERIFIED_SIMULATED',
    cbamEvidence: { installationId: 'INST-TR-EAF-09-SIM', reportingPeriod: '2026-Q1..Q4', productionRoute: 'EAF' },
    productionRoute: 'EAF',
    installationId: 'INST-TR-EAF-09-SIM',
    reportingPeriod: '2026-Q1..Q4',
    indicativeTerms: 'Firm export rate €685/t delivered Day 5 via express corridor (shared 300 t EAF lot).',
    confirmedConditions: { firmQuote: true, dispatchAfterApproval: true },
    peerUrl: 'mock://peer-c',
  },
  {
    supplierId: 'D',
    supplierName: 'Black Sea BOF Works (Peer D — Non-EU Default Unverified)',
    country: 'Non-EU',
    originSummary: 'Non-EU BOF works without usable verified CBAM evidence (default values)',
    routeId: 'D1',
    routeLabel: 'Express Sea + Truck Corridor',
    lotId: 'D-LOT-BOF-2026',
    lotMaxT: 300,
    etaDay: 5,
    minT: 50,
    maxT: 300,
    stepT: 50,
    indicativePriceCentsPerT: 66500,
    cbamCentsPerT: 6500,
    cbamEvidenceStatus: 'DEFAULT_UNVERIFIED',
    cbamEvidence: { installationId: 'INST-EXT-BOF-04-SIM', reportingPeriod: '2026', productionRoute: 'BOF' },
    productionRoute: 'BOF',
    installationId: 'INST-EXT-BOF-04-SIM',
    reportingPeriod: '2026',
    indicativeTerms: 'Firm export rate €665/t delivered Day 5 (max 300 t); CBAM priced at 2026 default values.',
    confirmedConditions: { firmQuote: true, dispatchAfterApproval: true },
    peerUrl: 'mock://peer-d',
  },
];

// ---------------------------------------------------------------------------
// Deterministic arithmetic (integer EUR cents)
// ---------------------------------------------------------------------------

export function simulateDailyStock(
  request: Pick<RequestConfig, 'initialStockT' | 'dailyConsumptionT' | 'horizonDays'>,
  deliveries: Array<{ etaDay: number; qtyT: number }>,
): { timeline: DailyStockPoint[]; downtimeDayIndices: number[]; minPreArrivalBufferT: number } {
  const timeline: DailyStockPoint[] = [];
  const downtimeDayIndices: number[] = [];
  const lastArrivalDay = deliveries.reduce((max, d) => Math.max(max, d.etaDay), -1);
  let stock = request.initialStockT;
  let minBuffer = Number.POSITIVE_INFINITY;
  for (let day = 0; day < request.horizonDays; day += 1) {
    const arrivalsT = deliveries.filter((d) => d.etaDay === day).reduce((sum, d) => sum + d.qtyT, 0);
    const startStockT = stock + arrivalsT;
    const servedT = Math.min(startStockT, request.dailyConsumptionT);
    const deficitT = request.dailyConsumptionT - servedT;
    const endStockT = startStockT - servedT;
    if (deficitT > 0) downtimeDayIndices.push(day);
    if (day < lastArrivalDay) minBuffer = Math.min(minBuffer, endStockT);
    timeline.push({ day, arrivalsT, startStockT, servedT, deficitT, endStockT });
    stock = endStockT;
  }
  return {
    timeline,
    downtimeDayIndices,
    minPreArrivalBufferT: downtimeDayIndices.length > 0 || !Number.isFinite(minBuffer) ? 0 : minBuffer,
  };
}

function buildLine(lineId: string, offer: OfferDto, qtyT: number): PlanLine {
  const lineExCbamCents = qtyT * offer.deliveredPriceCentsPerT;
  const lineCbamCents = qtyT * offer.estimatedCbamCentsPerT;
  const confirmed = offer.status === 'CONFIRMED' && offer.confirmedQtyT === qtyT;
  return {
    lineId,
    offerId: offer.id,
    offerRevision: offer.revision,
    supplierId: offer.supplierId,
    lotId: offer.lotId,
    routeId: offer.routeId,
    qtyT,
    etaDay: offer.etaDay,
    deliveredPriceCentsPerT: offer.deliveredPriceCentsPerT,
    estimatedCbamCentsPerT: offer.estimatedCbamCentsPerT,
    lineExCbamCents,
    lineCbamCents,
    lineLandedCents: lineExCbamCents + lineCbamCents,
    cbamEvidenceStatus: offer.cbamEvidenceStatus,
    conditions: offer.conditions,
    expiresAt: offer.expiresAt,
    confirmed,
    confirmedQtyT: confirmed ? offer.confirmedQtyT : null,
  };
}

function finishPlan(
  base: { planKey: string; label: string; isBenchmark: boolean; lines: PlanLine[] },
  request: RequestConfig,
  mode: WorkflowMode,
  benchmarkEconomicCents: number | null,
): EvaluatedPlan {
  const exCbamCents = base.lines.reduce((s, l) => s + l.lineExCbamCents, 0);
  const cbamCents = base.lines.reduce((s, l) => s + l.lineCbamCents, 0);
  const landedCostCents = exCbamCents + cbamCents;
  const stock = simulateDailyStock(request, base.lines.map((l) => ({ etaDay: l.etaDay, qtyT: l.qtyT })));
  const downtimeCostCents = stock.downtimeDayIndices.length * request.downtimeCostCentsPerDay;
  const economicCostCents = landedCostCents + downtimeCostCents;
  return {
    ...base,
    mode,
    exCbamCents,
    cbamCents,
    landedCostCents,
    downtimeDays: stock.downtimeDayIndices.length,
    downtimeDayIndices: stock.downtimeDayIndices,
    downtimeCostCents,
    economicCostCents,
    netBenefitVsBenchmarkCents:
      mode === 'RECOVERY' && benchmarkEconomicCents !== null && !base.isBenchmark
        ? benchmarkEconomicCents - economicCostCents
        : null,
    budgetHeadroomCents: request.budgetCents - landedCostCents,
    minPreArrivalBufferT: stock.minPreArrivalBufferT,
    withinBudget: landedCostCents <= request.budgetCents,
    continuity: stock.downtimeDayIndices.length === 0,
    confirmed: !base.isBenchmark && base.lines.every((l) => l.confirmed === true),
    verdictTag: base.isBenchmark ? 'BENCHMARK' : 'ALTERNATIVE',
    dailyTimeline: stock.timeline,
  };
}

function buildBenchmarkPlan(request: RequestConfig): EvaluatedPlan {
  const a = loadBuyerFixture().benchmarkA as unknown as {
    supplierId: 'A_MANUAL';
    routeId: string;
    qtyT: number;
    etaDay: number;
    deliveredPriceCentsPerT: number;
    estimatedCbamCentsPerT: number;
    cbamEvidenceStatus: CbamEvidenceStatus;
  };
  const lineExCbamCents = a.qtyT * a.deliveredPriceCentsPerT;
  const lineCbamCents = a.qtyT * a.estimatedCbamCentsPerT;
  const plan = finishPlan(
    {
      planKey: 'A',
      label: `Benchmark A — manual non-A2A supplier (${a.qtyT} t, Day ${a.etaDay})`,
      isBenchmark: true,
      lines: [
        {
          lineId: 'benchmark-a',
          offerId: 'benchmark-a',
          offerRevision: 1,
          supplierId: 'A_MANUAL',
          lotId: 'A-MANUAL',
          routeId: a.routeId,
          qtyT: a.qtyT,
          etaDay: a.etaDay,
          deliveredPriceCentsPerT: a.deliveredPriceCentsPerT,
          estimatedCbamCentsPerT: a.estimatedCbamCentsPerT,
          lineExCbamCents,
          lineCbamCents,
          lineLandedCents: lineExCbamCents + lineCbamCents,
          cbamEvidenceStatus: a.cbamEvidenceStatus,
          expiresAt: null,
          confirmed: false,
          confirmedQtyT: null,
        },
      ],
    },
    request,
    'RECOVERY',
    null,
  );
  return { ...plan, reasonCodes: ['BENCHMARK_BASELINE'], explanationSummary: 'Manual benchmark used as the economic baseline.' };
}

/** Best quantity split per route combination (≤ maxSuppliers distinct suppliers, shared lots never doubled). */
export function enumeratePlans(
  offers: OfferDto[],
  request: RequestConfig,
  mode: WorkflowMode,
  benchmarkEconomicCents: number | null,
): EvaluatedPlan[] {
  const usable = offers.filter((o) => o.status !== 'REJECTED' && o.status !== 'EXPIRED' && o.etaDay <= request.deliveryDeadlineDay);
  const candidates: EvaluatedPlan[] = [];
  const step = request.lotStepT;
  const fitsOffer = (o: OfferDto, q: number) => q >= o.minT && q <= Math.min(o.maxT, o.lotMaxT) && q % o.stepT === 0 && q % step === 0;
  const keyFor = (parts: Array<{ o: OfferDto; q: number }>) => {
    const routes = parts.map((p) => p.o.routeId).join('+');
    const allAtMax = parts.every((p) => p.q === Math.min(p.o.maxT, p.o.lotMaxT));
    return allAtMax ? routes : `${routes}_${parts.map((p) => p.q).join('_')}`;
  };

  for (const o of usable) {
    if (fitsOffer(o, request.requiredQtyT)) {
      const parts = [{ o, q: request.requiredQtyT }];
      candidates.push(finishPlan({ planKey: keyFor(parts), label: `${o.routeId} (${request.requiredQtyT} t)`, isBenchmark: false, lines: [buildLine('line-1', o, request.requiredQtyT)] }, request, mode, benchmarkEconomicCents));
    }
  }
  if (request.maxSuppliers >= 2) {
    for (let i = 0; i < usable.length; i += 1) {
      for (let j = i + 1; j < usable.length; j += 1) {
        const a = usable[i]!;
        const b = usable[j]!;
        if (a.supplierId === b.supplierId || a.lotId === b.lotId) continue;
        let best: EvaluatedPlan | null = null;
        for (let qa = step; qa < request.requiredQtyT; qa += step) {
          const qb = request.requiredQtyT - qa;
          if (!fitsOffer(a, qa) || !fitsOffer(b, qb)) continue;
          const parts = [{ o: a, q: qa }, { o: b, q: qb }];
          const plan = finishPlan(
            { planKey: keyFor(parts), label: `${a.routeId} (${qa} t, Day ${a.etaDay}) + ${b.routeId} (${qb} t, Day ${b.etaDay})`, isBenchmark: false, lines: [buildLine('line-1', a, qa), buildLine('line-2', b, qb)] },
            request,
            mode,
            benchmarkEconomicCents,
          );
          if (!best || plan.economicCostCents < best.economicCostCents || (plan.economicCostCents === best.economicCostCents && plan.landedCostCents < best.landedCostCents)) {
            best = plan;
          }
        }
        if (best) candidates.push(best);
      }
    }
  }
  return candidates.sort((x, y) => x.economicCostCents - y.economicCostCents || x.landedCostCents - y.landedCostCents);
}

/** Continuity within budget first, then the cheapest downtime fallback within budget. */
export function selectWinner(plans: EvaluatedPlan[]): EvaluatedPlan | null {
  const affordable = plans.filter((p) => p.withinBudget);
  const continuity = affordable.filter((p) => p.continuity);
  const pool = continuity.length > 0 ? continuity : affordable;
  return pool.reduce<EvaluatedPlan | null>(
    (best, p) => (!best || p.economicCostCents < best.economicCostCents || (p.economicCostCents === best.economicCostCents && p.landedCostCents < best.landedCostCents) ? p : best),
    null,
  );
}

function annotatePlans(plans: EvaluatedPlan[], winner: EvaluatedPlan | null, negotiated: boolean): EvaluatedPlan[] {
  return plans.map((p) => {
    if (p.isBenchmark) return p;
    const reasons: PlanReasonCode[] = [];
    const isWinner = winner !== null && p.planKey === winner.planKey;
    if (isWinner) reasons.push(p.continuity ? 'SELECTED_OPTIMAL_CONTINUITY' : 'SELECTED_DOWNTIME_FALLBACK');
    reasons.push(p.continuity ? 'ZERO_DOWNTIME' : 'HAS_DOWNTIME');
    if (p.withinBudget) reasons.push('WITHIN_BUDGET');
    else {
      const budgetCents = (p.budgetHeadroomCents ?? 0) + p.landedCostCents;
      // Fits the budget before CBAM, breaks it once estimated CBAM is added.
      reasons.push(p.cbamCents > 0 && p.exCbamCents <= budgetCents ? 'OVER_BUDGET_AFTER_CBAM' : 'OVER_BUDGET');
    }
    if (!p.confirmed) reasons.push('UNCONFIRMED_INDICATIVE');
    if (!isWinner && winner) reasons.push(p.economicCostCents >= winner.economicCostCents ? 'HIGHER_ECONOMIC_COST' : 'LOWER_ECONOMIC_COST');
    if (isWinner && negotiated && p.lines.some((l) => l.supplierId === 'B')) reasons.push('NEGOTIATED_DISCOUNT_APPLIED');
    const verdictTag = isWinner ? 'WINNER' : !p.withinBudget ? 'OVER_BUDGET' : !p.continuity ? 'DOWNTIME' : 'ALTERNATIVE';
    const explanationSummary = isWinner
      ? `${p.planKey}: €${(p.landedCostCents / 100).toLocaleString('en-US')} landed, ${p.downtimeDays} downtime day(s), within budget.`
      : `${p.planKey}: €${(p.landedCostCents / 100).toLocaleString('en-US')} landed, ${p.downtimeDays} downtime day(s)${p.withinBudget ? '' : ', over budget'}.`;
    return { ...p, reasonCodes: reasons, verdictTag, explanationSummary };
  });
}

function buildCbamComparison(plans: EvaluatedPlan[], winner: EvaluatedPlan | null): CbamComparisonSummary {
  // Compare like with like: continuity plans against continuity plans, fallbacks against fallbacks.
  const sameClass = plans.filter((p) => !p.isBenchmark && p.continuity === (winner?.continuity ?? true));
  const cheapestExCbam = sameClass.reduce<EvaluatedPlan | null>((b, p) => (!b || p.exCbamCents < b.exCbamCents ? p : b), null);
  const flip = Boolean(cheapestExCbam && winner && cheapestExCbam.planKey !== winner.planKey && cheapestExCbam.landedCostCents > winner.landedCostCents);
  const delta = flip && cheapestExCbam && winner ? cheapestExCbam.landedCostCents - winner.landedCostCents : null;
  return {
    cheapestExCbamPlanKey: cheapestExCbam?.planKey ?? null,
    cheapestExCbamExCbamCents: cheapestExCbam?.exCbamCents ?? null,
    cheapestExCbamLandedCents: cheapestExCbam?.landedCostCents ?? null,
    recommendedPlanKey: winner?.planKey ?? null,
    recommendedExCbamCents: winner?.exCbamCents ?? null,
    recommendedLandedCents: winner?.landedCostCents ?? null,
    cbamFlipDetected: flip,
    cbamDeltaCents: delta,
    summary: flip && cheapestExCbam && winner
      ? `${cheapestExCbam.planKey} is cheapest before CBAM but costs €${((delta ?? 0) / 100).toLocaleString('en-US')} more than ${winner.planKey} once estimated CBAM is included.`
      : 'Estimated CBAM does not change the ranking of comparable plans.',
  };
}

function buildOfferEvaluations(offers: OfferDto[], winner: EvaluatedPlan | null, request: RequestConfig): OfferEvaluation[] {
  return offers.map((o) => {
    const used = Boolean(winner?.lines.some((l) => l.offerId === o.id));
    const reasonCodes: OfferEvaluation['reasonCodes'] = [];
    if (o.status === 'CONFIRMED') reasonCodes.push('CONFIRMED_ALLOCATION');
    else reasonCodes.push('INDICATIVE_ONLY');
    if (o.etaDay > request.deliveryDeadlineDay) reasonCodes.push('EXCEEDS_DEADLINE');
    if (o.lotId === 'C-LOT-EAF-2026') reasonCodes.push('SHARED_LOT_CONSTRAINT');
    if (o.conditions.requiresFullLotT) reasonCodes.push('REQUIRES_FULL_LOT');
    if (o.cbamEvidenceStatus === 'DEFAULT_UNVERIFIED') reasonCodes.push('HIGH_CBAM_DEFAULT_MARKUP');
    return {
      offerId: o.id,
      supplierId: o.supplierId,
      ...(o.supplierName ? { supplierName: o.supplierName } : {}),
      routeId: o.routeId,
      ...(o.routeLabel ? { routeLabel: o.routeLabel } : {}),
      revision: o.revision,
      status: o.status,
      eligible: o.etaDay <= request.deliveryDeadlineDay,
      usedInRecommendedPlan: used,
      landedUnitCostCentsPerT: o.deliveredPriceCentsPerT + o.estimatedCbamCentsPerT,
      reasonCodes,
      explanation: `${o.routeId}: €${((o.deliveredPriceCentsPerT + o.estimatedCbamCentsPerT) / 100).toLocaleString('en-US')}/t landed (incl. €${(o.estimatedCbamCentsPerT / 100).toLocaleString('en-US')}/t est. CBAM), Day ${o.etaDay}${used ? ' — used in recommended plan' : ''}.`,
    };
  });
}

function computePlanHash(input: Record<string, unknown>): string {
  return createHash('sha256').update(canonicalJsonStringify(input)).digest('hex');
}

/** Mock diagnosis: a notice is actionable only when it names PO #1042 and cites a signed release reference. */
export function diagnoseNotice(rawNotice: string, clarification?: ClarificationResumePayload): DiagnosisOutcome {
  if (clarification) {
    if (clarification.confirmedReleasedQtyT > 0 && clarification.releaseReference.trim().length > 0) {
      return {
        status: 'DIAGNOSED',
        incidentType: 'MILL_SHUTDOWN',
        affectedOrderCode: 'PO-1042',
        affectedQtyT: 500,
        releasedQtyT: clarification.confirmedReleasedQtyT,
        certainty: 'CONFIRMED',
        summary: `Human clarification confirmed ${clarification.confirmedReleasedQtyT} t released (${clarification.releaseReference}).`,
      };
    }
  } else {
    const mentionsOrder = /1042/.test(rawNotice);
    const releaseRef = rawNotice.match(/REL-[A-Z0-9-]+/)?.[0];
    if (mentionsOrder && releaseRef) {
      return {
        status: 'DIAGNOSED',
        incidentType: 'MILL_SHUTDOWN',
        affectedOrderCode: 'PO-1042',
        affectedQtyT: 500,
        releasedQtyT: 500,
        certainty: 'CONFIRMED',
        summary: `Confirmed mill shutdown for PO-1042: 500 t unshipped, full release ${releaseRef} attached.`,
      };
    }
  }
  return {
    status: 'NEEDS_CLARIFICATION',
    affectedOrderCode: 'PO-1042',
    certainty: 'AMBIGUOUS',
    summary: 'Notice is unconfirmed: no signed release evidence for PO-1042.',
    missingFields: ['verified_release_evidence', 'released_qty_t'],
    clarificationQuestion:
      'Please confirm in writing how many tonnes of PO-1042 the supplier released and the signed release reference before suppliers are contacted.',
  };
}

// ---------------------------------------------------------------------------
// Mock RecoveryWorkflowPort
// ---------------------------------------------------------------------------

export interface MockScenario {
  /** Q&A override: Peer B maximum available tonnage (V4 edge case B = 150 t). */
  peerBMaxT: number | null;
}

export interface MockWorkflowOptions {
  persistence: PersistencePort;
  now?: () => Date;
  /** Pause between workflow steps so the UI can show live progress (0 in tests). */
  stepDelayMs?: number;
}

export interface MockRecoveryWorkflow extends RecoveryWorkflowPort {
  runWorkflow(input: WorkflowRunInput): Promise<WorkflowRunResult>;
  setScenario(patch: Partial<MockScenario>): MockScenario;
  resetScenario(): void;
}

export function createMockRecoveryWorkflow(options: MockWorkflowOptions): MockRecoveryWorkflow {
  const persistence = options.persistence;
  const now = options.now ?? (() => new Date());
  const stepDelayMs = options.stepDelayMs ?? 0;
  let scenario: MockScenario = { peerBMaxT: null };
  const pause = () => (stepDelayMs > 0 ? new Promise<void>((r) => setTimeout(r, stepDelayMs)) : Promise.resolve());

  async function runWorkflow(input: WorkflowRunInput): Promise<WorkflowRunResult> {
    const mode = input.mode;
    const sink: WorkflowEventSink = input.sink;
    const request = persistence.getActiveRequest(input.requestId);
    const planId = `plan-${input.runId}`;
    const revision = 1;
    const rawNotice = input.rawNotice ?? (mode === 'SOURCING' ? `Initial sourcing request ${request.id}` : '');
    const rfqId = `rfq-${input.runId}`;
    let timelineSeq = 0;

    const timeline = (step: RecoveryWorkflowState, actor: string, title: string, detail: string, status: AgentTimelineItem['status']) => {
      timelineSeq += 1;
      sink.onTimelineEntry({ id: `${input.runId}-tl-${timelineSeq}`, timestamp: now().toISOString(), step, actor, title, detail, status });
    };
    const a2a = (peerId: SupplierId, direction: 'OUTBOUND' | 'INBOUND', messageType: string, summary: string, wirePayload: Record<string, unknown>) => {
      persistence.appendAuditLog({
        runId: input.runId,
        planId,
        actorType: direction === 'OUTBOUND' ? 'agent' : 'peer',
        actorId: direction === 'OUTBOUND' ? 'policy-gateway' : `peer-${peerId}`,
        eventType: `A2A_${direction}_${messageType}`,
        summary,
        redactedPayload: { peerId, direction, leakCheckPassed: true, wirePayload },
      });
    };
    const basePlan = (state: RecoveryWorkflowState, parentOrderId: string | null, diagnosis: DiagnosisOutcome | null) => ({
      id: planId,
      runId: input.runId,
      threadId: input.threadId,
      requestId: request.id,
      workflowMode: mode,
      parentOrderId,
      rawNotice,
      diagnosis,
      state,
      revision,
    });
    const finishWithoutInterrupt = (): WorkflowRunResult => {
      const snapshot = persistence.buildUiStateSnapshot(input.threadId);
      sink.onStateSnapshot(snapshot);
      return { state: snapshot, interrupt: null };
    };

    let parentOrderId: string | null = null;
    let diagnosis: DiagnosisOutcome | null = null;
    let benchmark: EvaluatedPlan | null = null;

    // 1. RECOVERY entry: diagnosis + clarification guardrail
    if (mode === 'RECOVERY') {
      sink.onStepStarted('DIAGNOSING', 'Diagnosing incident notice for PO-1042');
      timeline('DIAGNOSING', 'recovery-agent', 'Diagnosing disruption notice', 'Checking the notice against PO-1042 and signed release evidence.', 'running');
      const original = persistence.getOriginalOrder('PO-1042');
      parentOrderId = original.id;
      await pause();
      diagnosis = diagnoseNotice(rawNotice, input.clarification);
      sink.onToolCall({ toolName: 'diagnose_incident', args: { orderCode: original.orderCode }, result: { status: diagnosis.status, certainty: diagnosis.certainty } });

      if (original.status === 'RECOVERY_AUTHORIZED_LOCAL') {
        persistence.upsertRecoveryPlan({ ...basePlan('NO_FEASIBLE_PLAN', parentOrderId, diagnosis), planHash: null, offerTermsFingerprint: null, pendingInterruptId: null, winningPlan: null, alternatives: [], metrics: { workflowMode: mode, llmMode: 'REPLAY', noFeasibleReason: 'PO-1042 is already covered by approved local replacement orders.' }, expiresAt: null });
        timeline('NO_FEASIBLE_PLAN', 'workflow-orchestrator', 'Already recovered', 'PO-1042 is already covered by approved local replacement orders.', 'warn');
        sink.onStepFinished('DIAGNOSING', 'Already recovered');
        return finishWithoutInterrupt();
      }

      if (diagnosis.status === 'NEEDS_CLARIFICATION') {
        const interrupt: PendingInterruptDto = {
          id: `int-${input.runId}-clarify`,
          reason: 'needs_clarification',
          message: diagnosis.clarificationQuestion ?? 'Clarification required before contacting suppliers.',
          planId,
          revision,
          missingFields: diagnosis.missingFields ?? ['verified_release_evidence'],
        };
        persistence.upsertRecoveryPlan({ ...basePlan('NEEDS_CLARIFICATION', parentOrderId, diagnosis), planHash: null, offerTermsFingerprint: null, pendingInterruptId: interrupt.id, winningPlan: null, alternatives: [], metrics: { workflowMode: mode, llmMode: 'REPLAY' }, expiresAt: null });
        timeline('NEEDS_CLARIFICATION', 'recovery-agent', 'Human clarification required', interrupt.message, 'warn');
        sink.onStepFinished('DIAGNOSING', diagnosis.summary);
        const snapshot = persistence.buildUiStateSnapshot(input.threadId);
        sink.onStateSnapshot(snapshot);
        return { state: snapshot, interrupt };
      }

      persistence.markOrderStatus(original.id, 'AT_RISK', 'agent:recovery-agent');
      timeline('DIAGNOSING', 'recovery-agent', 'Disruption confirmed', diagnosis.summary, 'done');
      sink.onStepFinished('DIAGNOSING', diagnosis.summary);
      benchmark = buildBenchmarkPlan(request);
    }

    // 2. DISCOVERY: parallel non-binding A2A RFQs (no budget, downtime or rival data leaves the buyer)
    sink.onStepStarted('DISCOVERY', 'Parallel A2A RFQs to pre-qualified peers B, C, D');
    timeline('DISCOVERY', 'policy-gateway', 'Sending RFQs to 3 peers', `RFQ ${rfqId}: CN ${request.cnCode}, ${request.requiredQtyT} t, deliver by Day ${request.deliveryDeadlineDay}.`, 'running');
    const rfqArgs = { rfqId, cnCode: request.cnCode, qtyT: request.requiredQtyT, deliveryDeadlineDay: request.deliveryDeadlineDay, destinationRegion: request.destinationRegion };
    const issuedAt = now().toISOString();
    const expiresAt = computeExpiryIso(now());
    let offers: OfferDto[] = MOCK_ROUTES.map((r) => {
      const maxT = r.supplierId === 'B' && scenario.peerBMaxT !== null ? Math.min(r.maxT, scenario.peerBMaxT) : r.maxT;
      const lotMaxT = r.supplierId === 'B' && scenario.peerBMaxT !== null ? Math.min(r.lotMaxT, scenario.peerBMaxT) : r.lotMaxT;
      return {
        id: `offer-${input.runId}-${r.supplierId}-${r.routeId}`,
        runId: input.runId,
        rfqId,
        supplierId: r.supplierId,
        supplierName: r.supplierName,
        lotId: r.lotId,
        lotMaxT,
        routeId: r.routeId,
        routeLabel: r.routeLabel,
        revision: 1,
        minT: r.minT,
        maxT,
        stepT: r.stepT,
        confirmedQtyT: null,
        etaDay: r.etaDay,
        deliveredPriceCentsPerT: r.indicativePriceCentsPerT,
        estimatedCbamCentsPerT: r.cbamCentsPerT,
        cbamEvidenceStatus: r.cbamEvidenceStatus,
        cbamEvidence: r.cbamEvidence,
        commercialTermsText: r.indicativeTerms,
        conditions: { validityMinutes: 15 },
        priceIncludesTransport: true,
        originMetadata: {
          supplierName: r.supplierName,
          country: r.country,
          routeLabel: r.routeLabel,
          originSummary: r.originSummary,
          ...(r.productionRoute ? { productionRoute: r.productionRoute } : {}),
          ...(r.installationId ? { installationId: r.installationId } : {}),
          ...(r.reportingPeriod ? { reportingPeriod: r.reportingPeriod } : {}),
          priceIncludesTransport: true,
          independentTransportCentsPerT: null,
          pricingBasisLabel: 'Delivered price, transport included (freight not quoted separately)',
        },
        negotiationHistory: [{ timestamp: issuedAt, revision: 1, eventType: 'INDICATIVE_QUOTE', actor: 'peer', routeId: r.routeId, qtyT: maxT, deliveredPriceCentsPerT: r.indicativePriceCentsPerT }],
        status: 'INDICATIVE',
        issuedAt,
        expiresAt,
        sourcePeerUrl: r.peerUrl,
      };
    });
    for (const peerId of ['B', 'C', 'D'] as const) {
      a2a(peerId, 'OUTBOUND', 'SEND_RFQ', `RFQ ${rfqId} sent to peer ${peerId}`, rfqArgs);
      for (const o of offers.filter((x) => x.supplierId === peerId)) {
        a2a(peerId, 'INBOUND', 'INDICATIVE_QUOTE', `Peer ${peerId} quoted ${o.routeId} €${o.deliveredPriceCentsPerT / 100}/t, Day ${o.etaDay}, max ${o.maxT} t`, { routeId: o.routeId, deliveredPriceCentsPerT: o.deliveredPriceCentsPerT, etaDay: o.etaDay, maxT: o.maxT });
      }
    }
    persistence.saveOffers(offers);
    await pause();
    sink.onToolCall({ toolName: 'a2a_discover_all', args: rfqArgs, result: { offers: offers.length, peers: 3 } });
    timeline('DISCOVERY', 'policy-gateway', 'Received 4 indicative quotes', 'B1, C1, C2 and D1 answered; all quotes are non-binding.', 'done');
    sink.onStepFinished('DISCOVERY', `${offers.length} indicative quotes`);

    // 3. OPTIMIZING (phase 1)
    sink.onStepStarted('OPTIMIZING', 'Deterministic supplier × route × quantity × CBAM × stock evaluation');
    const benchmarkEconomic = benchmark?.economicCostCents ?? null;
    const phase1 = enumeratePlans(offers, request, mode, benchmarkEconomic);
    const phase1Continuity = phase1.filter((p) => p.continuity && p.withinBudget);
    sink.onToolCall({ toolName: 'optimizer_evaluate_all', args: { offers: offers.length, budgetCents: request.budgetCents }, result: { plans: phase1.length, affordableContinuityPlans: phase1Continuity.length } });
    timeline('OPTIMIZING', 'optimizer', 'Evaluated plans', `${phase1.length} plans; ${phase1Continuity.length} keep the line running within budget at indicative prices.`, phase1Continuity.length > 0 ? 'done' : 'warn');
    sink.onStepFinished('OPTIMIZING', `${phase1.length} plans evaluated`);
    await pause();

    // 4. BARGAINING: one structured counteroffer to B when no affordable continuity plan exists
    let negotiated = false;
    const bOffer = offers.find((o) => o.supplierId === 'B');
    const bRoute = MOCK_ROUTES.find((r) => r.supplierId === 'B');
    if (phase1Continuity.length === 0 && bOffer && bRoute?.counterPriceCentsPerT) {
      sink.onStepStarted('BARGAINING', 'Targeted counteroffer under PolicyGateway');
      const target = bRoute.counterPriceCentsPerT;
      a2a('B', 'OUTBOUND', 'COUNTEROFFER', `Counteroffer to peer B: ${bOffer.maxT} t at €${target / 100}/t`, { routeId: 'B1', qtyT: bOffer.maxT, targetPriceCentsPerT: target });
      a2a('B', 'INBOUND', 'COUNTER_RECEIVED', `Peer B accepted €${target / 100}/t for the full lot`, { routeId: 'B1', qtyT: bOffer.maxT, deliveredPriceCentsPerT: target, offerRevision: 2 });
      const ts = now().toISOString();
      offers = offers.map((o) =>
        o.id === bOffer.id
          ? {
              ...o,
              revision: 2,
              status: 'COUNTERED' as const,
              deliveredPriceCentsPerT: target,
              commercialTermsText: `Countered: €${target / 100}/t for the full ${o.maxT} t lot, transport included.`,
              negotiationHistory: [
                ...(o.negotiationHistory ?? []),
                { timestamp: ts, revision: 1, eventType: 'COUNTEROFFER_SENT' as const, actor: 'buyer' as const, routeId: 'B1', qtyT: o.maxT, deliveredPriceCentsPerT: target },
                { timestamp: ts, revision: 2, eventType: 'COUNTER_RECEIVED' as const, actor: 'peer' as const, routeId: 'B1', qtyT: o.maxT, deliveredPriceCentsPerT: target },
              ],
            }
          : o,
      );
      persistence.saveOffers(offers.filter((o) => o.id === bOffer.id));
      negotiated = true;
      sink.onToolCall({ toolName: 'a2a_send_counteroffer', args: { peerId: 'B', routeId: 'B1' }, result: { accepted: true, deliveredPriceCentsPerT: target } });
      timeline('BARGAINING', 'negotiation-agent', 'Peer B accepted counteroffer', `B1 moved from €${bRoute.indicativePriceCentsPerT / 100}/t to €${target / 100}/t (budget never disclosed).`, 'done');
      sink.onStepFinished('BARGAINING', 'B1 countered');
      await pause();
    }

    // 5. Re-optimize with negotiated prices and pick the winner
    sink.onStepStarted('OPTIMIZING', 'Re-optimizing with negotiated quotes');
    const phase2 = enumeratePlans(offers, request, mode, benchmarkEconomic);
    const provisionalWinner = selectWinner(phase2);
    sink.onStepFinished('OPTIMIZING', provisionalWinner ? `Best plan ${provisionalWinner.planKey}` : 'No feasible plan');
    if (!provisionalWinner) {
      const reason = `No plan meets ${request.requiredQtyT} t by Day ${request.deliveryDeadlineDay} within €${(request.budgetCents / 100).toLocaleString('en-US')}.`;
      persistence.upsertRecoveryPlan({ ...basePlan('NO_FEASIBLE_PLAN', parentOrderId, diagnosis), planHash: null, offerTermsFingerprint: null, pendingInterruptId: null, winningPlan: null, alternatives: [...(benchmark ? [benchmark] : []), ...annotatePlans(phase2, null, negotiated)], metrics: { workflowMode: mode, llmMode: 'REPLAY', noFeasibleReason: reason }, expiresAt: null });
      timeline('NO_FEASIBLE_PLAN', 'workflow-orchestrator', 'No feasible plan', reason, 'warn');
      return finishWithoutInterrupt();
    }

    // 6. Route-specific firm confirmation of the winning allocation, then REVALIDATING
    sink.onStepStarted('REVALIDATING', `Requesting firm confirmations for ${provisionalWinner.planKey}`);
    const confirmTs = now().toISOString();
    const confirmExpiresAt = computeExpiryIso(now());
    for (const line of provisionalWinner.lines) {
      const route = MOCK_ROUTES.find((r) => r.routeId === line.routeId);
      if (!route) continue;
      a2a(route.supplierId, 'OUTBOUND', 'CONFIRM_REQUEST', `Confirmation requested from peer ${route.supplierId}: ${line.routeId} ${line.qtyT} t`, { routeId: line.routeId, qtyT: line.qtyT, deliveredPriceCentsPerT: line.deliveredPriceCentsPerT });
      offers = offers.map((o) => {
        if (o.id !== line.offerId) return o;
        const confirmedRevision = o.revision + 1;
        const terms = `Firm confirmation: ${line.qtyT} t via ${o.routeId} at €${o.deliveredPriceCentsPerT / 100}/t delivered Day ${o.etaDay} (transport included); valid 15 minutes.`;
        return {
          ...o,
          revision: confirmedRevision,
          status: 'CONFIRMED' as const,
          confirmedQtyT: line.qtyT,
          conditions: route.confirmedConditions,
          commercialTermsText: terms,
          expiresAt: confirmExpiresAt,
          confirmation: {
            supplierId: o.supplierId,
            offerId: o.id,
            offerRevision: confirmedRevision,
            routeId: o.routeId,
            confirmedQtyT: line.qtyT,
            confirmedPriceCentsPerT: o.deliveredPriceCentsPerT,
            estimatedCbamCentsPerT: o.estimatedCbamCentsPerT,
            etaDay: o.etaDay,
            conditions: route.confirmedConditions,
            expiresAt: confirmExpiresAt,
            cbamEvidenceStatus: o.cbamEvidenceStatus,
          },
          negotiationHistory: [
            ...(o.negotiationHistory ?? []),
            { timestamp: confirmTs, revision: confirmedRevision, eventType: 'CONFIRMED' as const, actor: 'peer' as const, routeId: o.routeId, qtyT: line.qtyT, deliveredPriceCentsPerT: o.deliveredPriceCentsPerT, conditions: route.confirmedConditions },
          ],
        };
      });
      a2a(route.supplierId, 'INBOUND', 'CONFIRMED', `Peer ${route.supplierId} confirmed ${line.routeId} ${line.qtyT} t`, { routeId: line.routeId, qtyT: line.qtyT, decision: 'CONFIRMED' });
      sink.onToolCall({ toolName: 'a2a_confirm_offer', args: { peerId: line.supplierId, routeId: line.routeId }, result: { decision: 'CONFIRMED', qtyT: line.qtyT } });
    }
    persistence.saveOffers(offers.filter((o) => provisionalWinner.lines.some((l) => l.offerId === o.id)));

    const finalPlans = annotatePlans(enumeratePlans(offers, request, mode, benchmarkEconomic), null, negotiated);
    const winnerBase = finalPlans.find((p) => p.planKey === provisionalWinner.planKey && p.confirmed) ?? null;
    if (!winnerBase) {
      throw new Error(`MOCK_CONFIRMATION_FAILED: confirmed plan ${provisionalWinner.planKey} could not be rebuilt`);
    }
    const allPlans = annotatePlans(finalPlans, winnerBase, negotiated);
    const winningPlan = allPlans.find((p) => p.planKey === winnerBase.planKey)!;
    const winningOffers = winningPlan.lines.map((l) => offers.find((o) => o.id === l.offerId)!).filter(Boolean);
    const offerTermsFingerprint = computeOfferTermsFingerprint(winningOffers);
    const planHash = computePlanHash({ planId, revision, mode, requestId: request.id, parentOrderId, planKey: winningPlan.planKey, landedCostCents: winningPlan.landedCostCents, offerTermsFingerprint, lines: winningPlan.lines });
    const prePlan = phase1.find((p) => p.planKey === winningPlan.planKey);
    const negotiatedSavingsCents = prePlan ? Math.max(0, prePlan.landedCostCents - winningPlan.landedCostCents) : 0;
    const planExpiresAt = winningPlan.lines.reduce<string>((min, l) => (l.expiresAt && l.expiresAt < min ? l.expiresAt : min), confirmExpiresAt);
    timeline('REVALIDATING', 'workflow-orchestrator', 'All 10-term bindings revalidated', `${winningPlan.planKey} confirmed at €${(winningPlan.landedCostCents / 100).toLocaleString('en-US')} (${winningPlan.downtimeDays}d downtime).`, 'done');
    sink.onStepFinished('REVALIDATING', `Bound ${winningPlan.planKey} (hash ${planHash.slice(0, 12)})`);
    await pause();

    // 7. AWAITING_APPROVAL: HITL interrupt
    sink.onStepStarted('AWAITING_APPROVAL', 'Presenting confirmed plan for HITL approval');
    const requiredRole: DemoRole = winningPlan.landedCostCents > request.achizitorApprovalLimitCents ? 'Aprobator financiar' : 'Achizitor';
    const interrupt: PendingInterruptDto = {
      id: `int-${input.runId}-r${revision}`,
      reason: 'hitl_plan_approval',
      message: `Approve ${winningPlan.planKey} (€${(winningPlan.landedCostCents / 100).toLocaleString('en-US')}) — requires ${requiredRole}.`,
      planId,
      revision,
      planHash,
      requiredRole,
      landedCostCents: winningPlan.landedCostCents,
      expiresAt: planExpiresAt,
    };
    persistence.upsertRecoveryPlan({
      ...basePlan('AWAITING_APPROVAL', parentOrderId, diagnosis),
      planHash,
      offerTermsFingerprint,
      pendingInterruptId: interrupt.id,
      winningPlan,
      alternatives: [...(benchmark ? [benchmark] : []), ...allPlans],
      metrics: {
        workflowMode: mode,
        llmMode: 'REPLAY',
        negotiatedSavingsCents,
        netEconomicBenefitVsACents: winningPlan.netBenefitVsBenchmarkCents,
        offerEvaluations: buildOfferEvaluations(offers, winningPlan, request),
        cbamComparison: buildCbamComparison(allPlans, winningPlan),
        noFeasibleReason: null,
        requiredRole,
      },
      expiresAt: planExpiresAt,
    });
    persistence.appendAuditLog({
      runId: input.runId,
      planId,
      actorType: 'agent',
      actorId: 'workflow-orchestrator',
      eventType: 'PLAN_READY_FOR_HITL',
      summary: `Plan ${winningPlan.planKey} rev ${revision} bound and queued for ${requiredRole} approval.`,
      redactedPayload: { workflowMode: mode, planId, revision, planHash, offerTermsFingerprint, landedCostCents: winningPlan.landedCostCents, requiredRole, expiresAt: planExpiresAt },
    });
    timeline('AWAITING_APPROVAL', 'workflow-orchestrator', 'Awaiting human HITL approval', interrupt.message, 'running');
    const snapshot = persistence.buildUiStateSnapshot(input.threadId);
    sink.onStateSnapshot(snapshot);
    sink.onStepFinished('AWAITING_APPROVAL', `Interrupt ${interrupt.id} emitted`);
    return { state: snapshot, interrupt };
  }

  return {
    runWorkflow,
    runRecovery(input) {
      return runWorkflow({ mode: 'RECOVERY', ...input });
    },
    setScenario(patch) {
      scenario = { ...scenario, ...patch };
      return scenario;
    },
    resetScenario() {
      scenario = { peerBMaxT: null };
    },
  };
}

// ---------------------------------------------------------------------------
// Mock ContextualAssistantPort (strictly read-only, grounded only in the authorized UI state)
// ---------------------------------------------------------------------------

const eur = (cents: number) => `€${(cents / 100).toLocaleString('en-US')}`;

export function createMockContextualAssistant(now: () => Date = () => new Date()): ContextualAssistantPort {
  return {
    async ask({ request, state }: { request: AssistantAskRequest; state: CarbonClearUiState }): Promise<AssistantAskResponse> {
      const q = request.question.toLowerCase();
      const citations: AssistantCitation[] = [];
      const winner = state.winningPlan;
      let answer: string;

      if (/(cbam)/.test(q)) {
        const cmp = state.cbamComparison;
        answer = winner
          ? `Estimated CBAM is quantity × estimated CBAM per tonne for each line: ${winner.lines.map((l) => `${l.routeId} ${l.qtyT} t × ${eur(l.estimatedCbamCentsPerT)}`).join(', ')} = ${eur(winner.cbamCents)}. ${cmp?.summary ?? ''} All rates are synthetic fixtures.`
          : 'No plan has been evaluated yet, so no CBAM estimate is available.';
        if (winner) citations.push({ kind: 'plan', id: winner.planKey, label: winner.label });
      } else if (/(why|beat|de ce)/.test(q) && winner) {
        const rivals = state.evaluatedPlans.filter((p) => !p.isBenchmark && p.planKey !== winner.planKey).slice(0, 2);
        answer = `${winner.planKey} was selected: ${eur(winner.landedCostCents)} landed, ${winner.downtimeDays} downtime day(s), within the budget. ${rivals.map((r) => `${r.planKey}: ${eur(r.landedCostCents)}, ${r.downtimeDays} downtime day(s)${r.withinBudget ? '' : ', over budget'}`).join('; ')}.`;
        citations.push({ kind: 'plan', id: winner.planKey, label: winner.label }, ...rivals.map((r) => ({ kind: 'plan' as const, id: r.planKey, label: r.label })));
      } else if (/(reject|resping)/.test(q)) {
        answer = state.workflowMode === 'SOURCING'
          ? 'Rejecting closes this plan with no purchase orders; no alternative plan is authorized automatically.'
          : 'Rejecting creates no purchase orders: PO-1042 stays STILL_AT_RISK and no alternative plan is authorized automatically. The original PO is never cancelled by the agent.';
        if (state.initialOrder) citations.push({ kind: 'order', id: state.initialOrder.id, label: state.initialOrder.orderCode });
      } else {
        answer = `Current state: ${state.workflowState}. ${winner ? `Recommended plan ${winner.planKey} at ${eur(winner.landedCostCents)}.` : 'No plan has been recommended yet.'} ${state.pendingInterrupt ? `Waiting for: ${state.pendingInterrupt.message}` : ''}`.trim();
        citations.push({ kind: 'request', id: state.request.id, label: `${state.request.requiredQtyT} t CN ${state.request.cnCode}` });
      }

      return { answer, citations, readOnly: true, mode: 'REPLAY', generatedAt: now().toISOString() };
    },
  };
}
