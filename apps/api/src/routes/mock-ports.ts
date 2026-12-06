import { createHash } from 'node:crypto';
import {
  canonicalJsonStringify,
  computeComplianceSnapshotHash,
  computeDecisionCandidateHash,
  computeExpiryIso,
  computeOfferTermsFingerprint,
  type BuyerPreferences,
  type ComplianceCheckResult,
  type ComplianceStatus,
  type DecisionCandidateDto,
  type DecisionSetDto,
  type DemoScenarioId,
  type EvidenceDocument,
  type EvidenceType,
  type OfferComplianceSummary,
  type PlanCategoryTag,
  type RegulatoryAlertDto,
  type RegulatoryCatalogMetadata,
  type RegulatoryRule,
  type RegulatoryUpdateEvent,
  type WorkflowActionResult,
  type WorkflowConfirmCandidateInput,
  type WorkflowRegulatoryReplayInput,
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
import { catalogMetadata, loadBuyerFixture, loadRegulatoryCatalog, loadRegulatoryReplayUpdates, loadSupplierProfiles } from '../db/seed.js';
import { rerankDecisionSetForPreferences, TIMELINE_AUDIT_EVENT_TYPE } from '../db/repository.js';
import { ASSISTANT_GREETING_ANSWER, ASSISTANT_OFF_TOPIC_ANSWER, classifyAssistantIntent } from '@carbonclear/agents';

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
// Continuum mock compliance & decision sets (#49) — deterministic, synthetic, never legal certification
// ---------------------------------------------------------------------------

type MockScenarioId = DemoScenarioId;

interface RouteProvenance {
  registrationCountry: string;
  shipmentOriginCountry: string;
  customsOriginCountry: string;
  meltAndPourCountry: string;
  euFreeCirculation: boolean;
  /** Evidence the supplier can provide on an A2A compliance.evidence_request. */
  evidence: EvidenceType[];
  /** Evidence whose lot reference does not match (deterministic replay narrative). */
  mismatchedEvidence?: EvidenceType[];
}

const PROVENANCE_BY_SCENARIO: Record<MockScenarioId, Record<SupplierId, RouteProvenance>> = {
  v4_frozen: {
    B: { registrationCountry: 'DE', shipmentOriginCountry: 'DE', customsOriginCountry: 'DE', meltAndPourCountry: 'DE', euFreeCirculation: true, evidence: ['ORIGIN_DECLARATION', 'MILL_TEST_CERT_EN10204'] },
    C: { registrationCountry: 'TR', shipmentOriginCountry: 'TR', customsOriginCountry: 'TR', meltAndPourCountry: 'TR', euFreeCirculation: false, evidence: ['ORIGIN_DECLARATION', 'MELT_AND_POUR_CERT', 'MILL_TEST_CERT_EN10204'] },
    D: { registrationCountry: 'IN', shipmentOriginCountry: 'IN', customsOriginCountry: 'IN', meltAndPourCountry: 'IN', euFreeCirculation: false, evidence: ['ORIGIN_DECLARATION', 'MELT_AND_POUR_CERT'] },
  },
  demo_recovery_compliance: {
    B: { registrationCountry: 'DE', shipmentOriginCountry: 'DE', customsOriginCountry: 'DE', meltAndPourCountry: 'DE', euFreeCirculation: true, evidence: ['ORIGIN_DECLARATION', 'MILL_TEST_CERT_EN10204'] },
    C: { registrationCountry: 'TR', shipmentOriginCountry: 'TR', customsOriginCountry: 'TR', meltAndPourCountry: 'TR', euFreeCirculation: false, evidence: ['ORIGIN_DECLARATION', 'MELT_AND_POUR_CERT', 'MILL_TEST_CERT_EN10204'] },
    D: { registrationCountry: 'RS', shipmentOriginCountry: 'RS', customsOriginCountry: 'RS', meltAndPourCountry: 'RS', euFreeCirculation: false, evidence: ['ORIGIN_DECLARATION', 'MELT_AND_POUR_CERT', 'CBAM_INSTALLATION_ATTESTATION', 'MILL_TEST_CERT_EN10204'], mismatchedEvidence: ['MILL_TEST_CERT_EN10204'] },
  },
  demo_restricted_origin: {
    B: { registrationCountry: 'DE', shipmentOriginCountry: 'DE', customsOriginCountry: 'DE', meltAndPourCountry: 'DE', euFreeCirculation: true, evidence: ['ORIGIN_DECLARATION'] },
    C: { registrationCountry: 'TR', shipmentOriginCountry: 'TR', customsOriginCountry: 'TR', meltAndPourCountry: 'TR', euFreeCirculation: false, evidence: ['ORIGIN_DECLARATION', 'MELT_AND_POUR_CERT', 'MILL_TEST_CERT_EN10204'] },
    D: { registrationCountry: 'KZ', shipmentOriginCountry: 'KZ', customsOriginCountry: 'KZ', meltAndPourCountry: 'RU', euFreeCirculation: false, evidence: ['MELT_AND_POUR_CERT'] },
  },
};

/** Public quote deltas per scenario (only price/CBAM/name — peers' private policies stay in apps/peers). */
export function routesForScenario(scenarioId: MockScenarioId): MockRoute[] {
  if (scenarioId === 'v4_frozen') return MOCK_ROUTES;
  const profileName = (id: SupplierId) => loadSupplierProfiles().find((p) => p.supplierId === id)?.supplierName;
  return MOCK_ROUTES.map((r) => {
    const named = { ...r, supplierName: profileName(r.supplierId) ?? r.supplierName };
    if (r.supplierId !== 'D') return named;
    return scenarioId === 'demo_recovery_compliance'
      ? { ...named, indicativePriceCentsPerT: 69000, cbamCentsPerT: 2500, cbamEvidenceStatus: 'VERIFIED_SIMULATED' as const, country: 'RS', originSummary: 'Serbian EAF lot with lot-specific origin, melt-and-pour and CBAM attestations', indicativeTerms: 'Firm export rate €690/t delivered Day 5 (max 300 t); verified installation attestation available.' }
      : { ...named, indicativePriceCentsPerT: 61000, cbamCentsPerT: 2500, cbamEvidenceStatus: 'VERIFIED_SIMULATED' as const, country: 'KZ', originSummary: 'Low-price lot shipped from KZ; melt-and-pour disclosed as RU', indicativeTerms: 'Export rate €610/t delivered Day 5 (max 300 t).' };
  });
}

const STATUS_SEVERITY: Record<ComplianceStatus, number> = { PASS: 0, EVIDENCE_REQUESTED: 1, STALE: 2, UNRESOLVED: 2, REVIEW_REQUIRED: 3, BLOCKED: 4 };
export const worstComplianceStatus = (statuses: ComplianceStatus[]): ComplianceStatus =>
  statuses.reduce<ComplianceStatus>((worst, st) => (STATUS_SEVERITY[st] > STATUS_SEVERITY[worst] ? st : worst), 'PASS');

function evidenceDocs(offer: OfferDto, prov: RouteProvenance, types: EvidenceType[], issuedAt: string): EvidenceDocument[] {
  return types.map((evidenceType) => ({
    documentId: `doc-${offer.supplierId}-${offer.lotId}-${evidenceType}`,
    evidenceType,
    supplierId: offer.supplierId,
    offerId: offer.id,
    offerRevision: offer.revision,
    lotId: prov.mismatchedEvidence?.includes(evidenceType) ? `${offer.lotId}-OTHER` : offer.lotId,
    cnCode: '72083800',
    documentRef: `SYN-${offer.supplierId}-${evidenceType}-2026`,
    issuer: offer.supplierName ?? `Supplier ${offer.supplierId}`,
    issuedAt,
    expiresAt: null,
    synthetic: true,
    verified: !prov.mismatchedEvidence?.includes(evidenceType),
    provenanceClaims: { supplierRegistrationCountry: prov.registrationCountry, meltAndPourCountry: prov.meltAndPourCountry, customsOriginCountry: prov.customsOriginCountry },
    summary: `Synthetic ${evidenceType.replaceAll('_', ' ').toLowerCase()} for lot ${offer.lotId}`,
  }));
}

export interface MockComplianceOutcome {
  complianceByOfferId: Record<string, OfferComplianceSummary>;
  alerts: RegulatoryAlertDto[];
  catalogMeta: RegulatoryCatalogMetadata;
  complianceSnapshotHash: string;
  activeRegulatoryUpdateIds: string[];
}

/** Deterministic screening of every offer against the local catalog (+ any active simulated updates). */
export function evaluateMockCompliance(input: {
  offers: OfferDto[];
  scenarioId: MockScenarioId;
  activeUpdates: RegulatoryUpdateEvent[];
  nowIso: string;
}): MockComplianceOutcome {
  const catalog = loadRegulatoryCatalog();
  const meta = catalogMetadata(input.activeUpdates.length > 0 ? 'SIMULATED_REGULATORY_REPLAY' : 'LOCAL_CATALOG_STUB');
  const rule = (id: string) => catalog.rules.find((r) => r.ruleId === id)!;
  const complianceByOfferId: Record<string, OfferComplianceSummary> = {};
  const alerts: RegulatoryAlertDto[] = [];

  for (const offer of input.offers) {
    const prov = PROVENANCE_BY_SCENARIO[input.scenarioId][offer.supplierId];
    const docs = evidenceDocs(offer, prov, prov.evidence, input.nowIso);
    const has = (t: EvidenceType) => docs.some((d) => d.evidenceType === t && d.verified && d.lotId === offer.lotId);
    const checks: ComplianceCheckResult[] = [];
    const check = (r: RegulatoryRule, status: ComplianceStatus, reason: string, simulated = false) =>
      checks.push({
        ruleId: r.ruleId, domain: r.domain, target: { supplierId: offer.supplierId, offerId: offer.id, lotId: offer.lotId, routeId: offer.routeId, cnCode: '72083800' },
        status, reason, requiredEvidence: r.requiredEvidence, legalReference: `${r.regulationId} — ${r.articleRef}`, ...(r.celexId ? { celexId: r.celexId } : {}),
        articleRef: r.articleRef, sourceUrl: r.sourceUrl, applicableDate: r.applicableDate, verifiedAt: input.nowIso,
        sourceMode: simulated ? 'SIMULATED_REGULATORY_REPLAY' : 'LOCAL_CATALOG_STUB', provenance: simulated ? 'Simulated regulatory replay fixture' : 'Local rules catalog (dev stub)',
        verificationStatus: r.verificationStatus, simulated, legalDisclaimer: catalog.legalDisclaimer,
      });

    const sanctions = rule('RULE-EU-833-2014-ART3G-7208');
    const restricted = sanctions.originRestriction?.restrictedMeltAndPourCountries ?? [];
    if (prov.euFreeCirculation) check(sanctions, 'PASS', 'EU free-circulation stock — origin restriction not applicable.');
    else if (restricted.includes(prov.meltAndPourCountry)) check(sanctions, 'BLOCKED', `Melt-and-pour country ${prov.meltAndPourCountry} is restricted for CN 72083800.`);
    else check(sanctions, 'PASS', `Melt-and-pour country ${prov.meltAndPourCountry} is not restricted.`);

    const origin = rule('RULE-EU-ORIGIN-PROVENANCE-7208');
    check(origin, prov.euFreeCirculation || has('ORIGIN_DECLARATION') ? 'PASS' : origin.missingEvidenceStatus, has('ORIGIN_DECLARATION') ? 'Origin declaration received and lot-matched.' : 'Origin declaration missing.');
    if (!prov.euFreeCirculation) {
      const melt = rule('RULE-EU-MELT-POUR-EVIDENCE-7208');
      check(melt, has('MELT_AND_POUR_CERT') ? 'PASS' : melt.missingEvidenceStatus, has('MELT_AND_POUR_CERT') ? 'Melt-and-pour certificate received.' : 'Melt-and-pour certificate missing.');
    }
    for (const update of input.activeUpdates) {
      if (update.targetSupplierIds && !update.targetSupplierIds.includes(offer.supplierId)) continue;
      const required = update.rulePatch.requiredEvidence;
      const satisfied = required.every((t) => has(t));
      const mismatched = required.some((t) => prov.mismatchedEvidence?.includes(t));
      check(
        update.rulePatch,
        satisfied ? 'PASS' : mismatched ? 'REVIEW_REQUIRED' : update.rulePatch.missingEvidenceStatus,
        satisfied ? 'Supplier provided the newly required evidence over A2A.' : mismatched ? 'Supplied evidence references a different lot — manual review required.' : 'Newly required evidence not yet provided.',
        true,
      );
    }

    const overallStatus = worstComplianceStatus(checks.map((c) => c.status));
    const missingEvidence = [...new Set(checks.filter((c) => c.status !== 'PASS').flatMap((c) => c.requiredEvidence))];
    complianceByOfferId[offer.id] = {
      offerId: offer.id, offerRevision: offer.revision, supplierId: offer.supplierId, lotId: offer.lotId, overallStatus, approvable: overallStatus === 'PASS',
      summary: overallStatus === 'PASS' ? `${checks.length} implemented checks passed.` : checks.filter((c) => c.status !== 'PASS').map((c) => c.reason).join(' '),
      missingEvidence, checks, documents: docs, evaluatedAt: input.nowIso, catalogVersion: catalog.catalogVersion, verificationStatus: catalog.verificationStatus,
      caveat: 'PASS means implemented checks passed on available synthetic evidence; it is not a legal certification.',
    };
    const worst = checks.filter((c) => c.status === overallStatus && overallStatus !== 'PASS')[0];
    if (worst) {
      alerts.push({
        alertId: `alert-${offer.id}-${worst.ruleId}`, ruleId: worst.ruleId, regulationId: worst.legalReference.split(' — ')[0]!, articleRef: worst.articleRef ?? '',
        effectiveDate: worst.applicableDate, sourceUrl: worst.sourceUrl, affectedOfferIds: [offer.id], affectedSupplierIds: [offer.supplierId],
        missingRequirement: worst.requiredEvidence.join(', ') || worst.reason, agentAction: overallStatus === 'BLOCKED' ? 'Excluded the offer from executable plans.' : 'Requested evidence over A2A; approval disabled until resolved.',
        resolutionStatus: overallStatus, eligibilityImpact: `Plans using ${offer.routeId} cannot be approved.`, simulated: worst.simulated === true,
        verificationStatus: worst.verificationStatus, createdAt: input.nowIso,
      });
    }
  }
  const activeRegulatoryUpdateIds = input.activeUpdates.map((u) => u.updateId);
  return {
    complianceByOfferId,
    alerts,
    catalogMeta: meta,
    complianceSnapshotHash: computeComplianceSnapshotHash({ catalogVersion: catalog.catalogVersion, complianceByOfferId, activeRegulatoryUpdateIds }),
    activeRegulatoryUpdateIds,
  };
}

/** Attaches provenance countries and the compliance summary/evidence to each offer (kept in offers.metadata_json). */
export function attachComplianceToOffers(list: OfferDto[], outcome: MockComplianceOutcome, scenarioId: MockScenarioId): OfferDto[] {
  return list.map((o) => {
    const prov = PROVENANCE_BY_SCENARIO[scenarioId][o.supplierId];
    const c = outcome.complianceByOfferId[o.id];
    return {
      ...o,
      ...(o.originMetadata
        ? { originMetadata: { ...o.originMetadata, supplierRegistrationCountry: prov.registrationCountry, shipmentOriginCountry: prov.shipmentOriginCountry, customsOriginCountry: prov.customsOriginCountry, meltAndPourCountry: prov.meltAndPourCountry } }
        : {}),
      ...(c ? { compliance: c, evidenceDocuments: c.documents } : {}),
    };
  });
}

/** Builds the decision set from evaluated plans: executable = confirmed + within budget + compliance PASS. */
export function buildMockDecisionSet(input: {
  runId: string;
  revision: number;
  mode: WorkflowMode;
  request: RequestConfig;
  parentOrderId: string | null;
  plans: EvaluatedPlan[];
  offers: OfferDto[];
  recommendedPlanKey: string;
  compliance: MockComplianceOutcome;
  preferences: BuyerPreferences;
  nowIso: string;
}): DecisionSetDto {
  const decisionSetId = `ds-${input.runId}-r${input.revision}`;
  const offerById = new Map(input.offers.map((o) => [o.id, o]));
  const candidatePlans = input.plans.filter((p) => !p.isBenchmark);
  const statusOf = (p: EvaluatedPlan) => worstComplianceStatus(p.lines.map((l) => input.compliance.complianceByOfferId[l.offerId]?.overallStatus ?? 'UNRESOLVED'));
  const eligible = candidatePlans.filter((p) => p.withinBudget && statusOf(p) === 'PASS');
  const fastest = [...eligible].sort((a, b) => a.downtimeDays - b.downtimeDays || Math.max(...a.lines.map((l) => l.etaDay)) - Math.max(...b.lines.map((l) => l.etaDay)) || a.landedCostCents - b.landedCostCents)[0];
  const cheapest = [...eligible].sort((a, b) => a.landedCostCents - b.landedCostCents)[0];
  const candidates: DecisionCandidateDto[] = candidatePlans.map((p) => {
    const complianceStatus = statusOf(p);
    const offers = p.lines.map((l) => offerById.get(l.offerId)!).filter(Boolean);
    const offerTermsFingerprint = computeOfferTermsFingerprint(offers);
    const categories: PlanCategoryTag[] = [
      ...(p.planKey === input.recommendedPlanKey ? (['RECOMMENDED'] as const) : []),
      ...(fastest && p.planKey === fastest.planKey ? (['FASTEST_RECOVERY'] as const) : []),
      ...(cheapest && p.planKey === cheapest.planKey ? (['LOWEST_PURCHASE_COST'] as const) : []),
    ];
    const executable = p.confirmed && p.withinBudget && complianceStatus === 'PASS';
    const candidateId = `cand-${input.runId}-${p.planKey}`;
    const expiresAt = p.lines.reduce<string>((min, l) => (l.expiresAt && l.expiresAt < min ? l.expiresAt : min), offers[0]?.expiresAt ?? input.nowIso);
    return {
      candidateId, decisionSetId, revision: input.revision, planKey: p.planKey, categories, plan: { ...p, complianceStatus, categories },
      confirmationBindings: [], offerTermsFingerprint,
      planHash: computeDecisionCandidateHash({ decisionSetId, candidateId, revision: input.revision, mode: input.mode, requestId: input.request.id, parentOrderId: input.parentOrderId, planKey: p.planKey, landedCostCents: p.landedCostCents, offerTermsFingerprint, complianceSnapshotHash: input.compliance.complianceSnapshotHash, complianceStatus, lines: p.lines }),
      complianceSnapshotHash: input.compliance.complianceSnapshotHash, complianceStatus,
      requiredRole: p.landedCostCents > input.request.achizitorApprovalLimitCents ? 'Aprobator financiar' : 'Achizitor',
      expiresAt, executable,
      nonExecutableReason: executable ? null
        : complianceStatus !== 'PASS' ? `Compliance ${complianceStatus.replaceAll('_', ' ').toLowerCase()}`
        : !p.withinBudget ? 'Over the commercial budget'
        : 'Indicative quotes — firm confirmation required',
    };
  });
  const recommended = candidates.find((c) => c.planKey === input.recommendedPlanKey) ?? null;
  return rerankDecisionSetForPreferences(
    {
      decisionSetId, runId: input.runId, revision: input.revision, status: 'OPEN', selectedCandidateId: recommended?.candidateId ?? null,
      recommendedCandidateId: recommended?.candidateId ?? null, committedCandidateId: null, complianceCatalogVersion: input.compliance.catalogMeta.catalogVersion,
      complianceSnapshotHash: input.compliance.complianceSnapshotHash, favoriteSupplierIds: input.preferences.favoriteSupplierIds,
      trustedOnly: input.preferences.trustedOnly === true, candidates, indicativeFavorites: [], updatedAt: input.nowIso,
    },
    input.preferences,
    input.nowIso,
  );
}

// ---------------------------------------------------------------------------
// Mock RecoveryWorkflowPort
// ---------------------------------------------------------------------------

export interface MockScenario {
  /** Q&A override: Peer B maximum available tonnage (V4 edge case B = 150 t). */
  peerBMaxT: number | null;
  /** Continuum demo scenario (#49): which synthetic supplier/compliance world the next run uses. */
  scenarioId: DemoScenarioId;
}

export interface MockWorkflowOptions {
  persistence: PersistencePort;
  now?: () => Date;
  /** Pause between workflow steps so the UI can show live progress (0 in tests). */
  stepDelayMs?: number;
}

export interface MockRecoveryWorkflow extends RecoveryWorkflowPort {
  runWorkflow(input: WorkflowRunInput): Promise<WorkflowRunResult>;
  confirmCandidate(input: WorkflowConfirmCandidateInput): Promise<WorkflowActionResult>;
  replayRegulatoryUpdate(input: WorkflowRegulatoryReplayInput): Promise<WorkflowActionResult>;
  setScenario(patch: Partial<MockScenario>): MockScenario;
  resetScenario(): void;
}

export function createMockRecoveryWorkflow(options: MockWorkflowOptions): MockRecoveryWorkflow {
  const persistence = options.persistence;
  const now = options.now ?? (() => new Date());
  const stepDelayMs = options.stepDelayMs ?? 0;
  let scenario: MockScenario = { peerBMaxT: null, scenarioId: 'v4_frozen' };
  const pause = () => (stepDelayMs > 0 ? new Promise<void>((r) => setTimeout(r, stepDelayMs)) : Promise.resolve());

  async function runWorkflow(input: WorkflowRunInput): Promise<WorkflowRunResult> {
    const mode = input.mode;
    const sink: WorkflowEventSink = input.sink;
    const request = persistence.getActiveRequest(input.requestId);
    const planId = `plan-${input.runId}`;
    const revision = 1;
    const rawNotice = input.rawNotice ?? (mode === 'SOURCING' ? `Initial sourcing request ${request.id}` : '');
    const rfqId = `rfq-${input.runId}`;
    const scenarioId: DemoScenarioId = input.scenarioId ?? scenario.scenarioId;
    const routes = routesForScenario(scenarioId);
    if (input.preferences) persistence.saveBuyerPreferences?.(input.preferences, request.id);
    const preferences: BuyerPreferences = input.preferences ?? persistence.getBuyerPreferences?.(request.id) ?? { favoriteSupplierIds: [] };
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
    let offers: OfferDto[] = routes.map((r) => {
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

    // 2b. COMPLIANCE (inside DISCOVERY): deterministic screening + A2A evidence requests (agent never authoritative)
    const nonEu = [...new Set(offers.map((o) => o.supplierId))].filter((id) => !PROVENANCE_BY_SCENARIO[scenarioId][id].euFreeCirculation);
    for (const peerId of nonEu) {
      const required: EvidenceType[] = ['ORIGIN_DECLARATION', 'MELT_AND_POUR_CERT'];
      a2a(peerId, 'OUTBOUND', 'COMPLIANCE_EVIDENCE_REQUEST', `Evidence requested from peer ${peerId}: ${required.join(', ')}`, { rfqId, cnCode: request.cnCode, requiredEvidence: required });
      const provided = PROVENANCE_BY_SCENARIO[scenarioId][peerId].evidence;
      a2a(peerId, 'INBOUND', 'COMPLIANCE_EVIDENCE_RESPONSE', `Peer ${peerId} provided ${provided.length} document(s)`, { rfqId, decision: provided.length > 0 ? 'PROVIDED' : 'UNAVAILABLE', documentTypes: provided });
    }
    const attachCompliance = (list: OfferDto[], outcome: MockComplianceOutcome) => attachComplianceToOffers(list, outcome, scenarioId);
    let compliance = evaluateMockCompliance({ offers, scenarioId, activeUpdates: [], nowIso: now().toISOString() });
    offers = attachCompliance(offers, compliance);
    persistence.saveOffers(offers);
    const notPass = Object.values(compliance.complianceByOfferId).filter((c) => c.overallStatus !== 'PASS');
    sink.onToolCall({ toolName: 'compliance_screen_offers', args: { offers: offers.length, catalogVersion: compliance.catalogMeta.catalogVersion }, result: { pass: offers.length - notPass.length, flagged: notPass.length } });
    timeline(
      'DISCOVERY',
      'compliance-agent',
      notPass.length === 0 ? 'Compliance screening passed' : 'Compliance issues found',
      notPass.length === 0
        ? `All ${offers.length} offers passed the implemented checks (dev-stub catalog, not legal certification).`
        : notPass.map((c) => `${offers.find((o) => o.id === c.offerId)?.routeId}: ${c.overallStatus.replaceAll('_', ' ').toLowerCase()}`).join('; '),
      notPass.length === 0 ? 'done' : 'warn',
    );
    sink.onStepFinished('DISCOVERY', `${offers.length} indicative quotes · ${notPass.length} flagged by compliance`);
    const compliant = (p: EvaluatedPlan) => p.lines.every((l) => compliance.complianceByOfferId[l.offerId]?.approvable === true);

    // 3. OPTIMIZING (phase 1)
    sink.onStepStarted('OPTIMIZING', 'Deterministic supplier × route × quantity × CBAM × stock evaluation');
    const benchmarkEconomic = benchmark?.economicCostCents ?? null;
    const phase1 = enumeratePlans(offers, request, mode, benchmarkEconomic);
    const phase1Continuity = phase1.filter((p) => p.continuity && p.withinBudget && compliant(p));
    sink.onToolCall({ toolName: 'optimizer_evaluate_all', args: { offers: offers.length, budgetCents: request.budgetCents }, result: { plans: phase1.length, affordableContinuityPlans: phase1Continuity.length } });
    timeline('OPTIMIZING', 'optimizer', 'Evaluated plans', `${phase1.length} plans; ${phase1Continuity.length} keep the line running within budget at indicative prices.`, phase1Continuity.length > 0 ? 'done' : 'warn');
    sink.onStepFinished('OPTIMIZING', `${phase1.length} plans evaluated`);
    await pause();

    // 4. BARGAINING: one structured counteroffer to B when no affordable continuity plan exists
    let negotiated = false;
    const bOffer = offers.find((o) => o.supplierId === 'B');
    const bRoute = routes.find((r) => r.supplierId === 'B');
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
    const provisionalWinner = selectWinner(phase2.filter(compliant));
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
    const favorites = new Set(preferences.favoriteSupplierIds);
    const favoriteAlternative = phase2
      .filter((p) => compliant(p) && p.withinBudget && p.continuity && p.planKey !== provisionalWinner.planKey)
      .filter((p) => p.lines.some((l) => l.supplierId !== 'A_MANUAL' && favorites.has(l.supplierId)))
      .filter((p) => p.lines.every((l) => !provisionalWinner.lines.some((w) => w.offerId === l.offerId && w.qtyT !== l.qtyT)))
      .sort((a, b) => a.economicCostCents - b.economicCostCents)[0];
    const linesToConfirm = [...provisionalWinner.lines, ...(favoriteAlternative?.lines ?? [])].filter(
      (l, i, all) => all.findIndex((x) => x.offerId === l.offerId) === i,
    );
    if (favoriteAlternative) {
      timeline('REVALIDATING', 'workflow-orchestrator', 'Pre-confirming favorite alternative', `${favoriteAlternative.planKey} uses a favorite supplier and fits the budget — confirming it too, so you can choose.`, 'running');
    }
    for (const line of linesToConfirm) {
      const route = routes.find((r) => r.routeId === line.routeId);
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
    compliance = evaluateMockCompliance({ offers, scenarioId, activeUpdates: [], nowIso: now().toISOString() });
    offers = attachCompliance(offers, compliance);
    persistence.saveOffers(offers.filter((o) => linesToConfirm.some((l) => l.offerId === o.id)));

    const finalPlans = annotatePlans(enumeratePlans(offers, request, mode, benchmarkEconomic), null, negotiated);
    const winnerBase = finalPlans.find((p) => p.planKey === provisionalWinner.planKey && p.confirmed) ?? null;
    if (!winnerBase) {
      throw new Error(`MOCK_CONFIRMATION_FAILED: confirmed plan ${provisionalWinner.planKey} could not be rebuilt`);
    }
    const allPlans = annotatePlans(finalPlans, winnerBase, negotiated);
    const winningPlan = allPlans.find((p) => p.planKey === winnerBase.planKey)!;
    const winningOffers = winningPlan.lines.map((l) => offers.find((o) => o.id === l.offerId)!).filter(Boolean);
    const decisionSet = buildMockDecisionSet({
      runId: input.runId, revision, mode, request, parentOrderId, plans: allPlans, offers, recommendedPlanKey: winningPlan.planKey,
      compliance, preferences, nowIso: now().toISOString(),
    });
    const recommendedCandidate = decisionSet.candidates.find((c) => c.candidateId === decisionSet.recommendedCandidateId)!;
    const offerTermsFingerprint = recommendedCandidate?.offerTermsFingerprint ?? computeOfferTermsFingerprint(winningOffers);
    const planHash = recommendedCandidate?.planHash ?? computePlanHash({ planId, revision, mode, requestId: request.id, parentOrderId, planKey: winningPlan.planKey, landedCostCents: winningPlan.landedCostCents, offerTermsFingerprint, lines: winningPlan.lines });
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
      decisionSetId: decisionSet.decisionSetId,
      selectedCandidateId: decisionSet.selectedCandidateId,
      executableCandidateIds: decisionSet.candidates.filter((c) => c.executable).map((c) => c.candidateId),
      complianceSnapshotHash: decisionSet.complianceSnapshotHash,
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
      decisionSet,
      selectedCandidateId: decisionSet.selectedCandidateId,
      complianceState: {
        complianceByOfferId: compliance.complianceByOfferId,
        regulatoryAlerts: compliance.alerts,
        catalogMeta: compliance.catalogMeta,
        complianceSnapshotHash: compliance.complianceSnapshotHash,
        activeRegulatoryUpdateIds: [],
        scenarioId,
      },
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

  // -------------------------------------------------------------------------
  // Continuum post-run actions (REST-triggered, no AG-UI sink): confirm favorite & regulatory replay
  // -------------------------------------------------------------------------

  const recordTimeline = (state: CarbonClearUiState, step: RecoveryWorkflowState, actor: string, title: string, detail: string, status: AgentTimelineItem['status']) => {
    const item: AgentTimelineItem = { id: `${state.runId}-tl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, timestamp: now().toISOString(), step, actor, title, detail, status };
    persistence.appendAuditLog({ runId: state.runId!, planId: state.planId, actorType: 'agent', actorId: actor, eventType: TIMELINE_AUDIT_EVENT_TYPE, summary: title, redactedPayload: item as unknown as Record<string, unknown> });
  };
  const recordA2a = (state: CarbonClearUiState, peerId: SupplierId, direction: 'OUTBOUND' | 'INBOUND', messageType: string, summary: string, wirePayload: Record<string, unknown>) => {
    persistence.appendAuditLog({
      runId: state.runId!, planId: state.planId, actorType: direction === 'OUTBOUND' ? 'agent' : 'peer', actorId: direction === 'OUTBOUND' ? 'policy-gateway' : `peer-${peerId}`,
      eventType: `A2A_${direction}_${messageType}`, summary, redactedPayload: { peerId, direction, leakCheckPassed: true, wirePayload },
    });
  };

  function requireOpenDecisionState(threadId: string, expectedRevision?: number): CarbonClearUiState & { decisionSet: DecisionSetDto } {
    const state = persistence.buildUiStateSnapshot(threadId);
    if (!state.decisionSet || !state.planId || !state.runId) throw new Error(`DECISION_SET_MISSING: thread "${threadId}" has no decision set`);
    if (state.decisionSet.status !== 'OPEN') throw new Error(`DECISION_SET_CLOSED: decision set "${state.decisionSet.decisionSetId}" is ${state.decisionSet.status}`);
    if (state.workflowState !== 'AWAITING_APPROVAL') throw new Error(`PLAN_STATE_INVALID: plan is in state "${state.workflowState}"`);
    if (expectedRevision !== undefined && state.revision !== expectedRevision) throw new Error('PLAN_REVISION_STALE: revision or planHash no longer matches current plan');
    return state as CarbonClearUiState & { decisionSet: DecisionSetDto };
  }

  /** Re-enumerates plans on the given offers and persists a fresh decision set (same or bumped revision). */
  function persistDecisionState(input: {
    state: CarbonClearUiState & { decisionSet: DecisionSetDto };
    offers: OfferDto[];
    compliance: MockComplianceOutcome;
    revision: number;
    interruptId: string;
    selectPlanKey?: string | null;
  }): CarbonClearUiState {
    const { state } = input;
    const mode = state.workflowMode ?? 'RECOVERY';
    const benchmarkEconomic = state.benchmarkA?.economicCostCents ?? null;
    const compliantConfirmed = (p: EvaluatedPlan) => p.confirmed && p.lines.every((l) => input.compliance.complianceByOfferId[l.offerId]?.approvable === true);
    const plans = enumeratePlans(input.offers, state.request, mode, benchmarkEconomic);
    const currentWinnerKey = state.winningPlan?.planKey ?? null;
    const winnerBase =
      plans.find((p) => p.planKey === currentWinnerKey && compliantConfirmed(p) && p.withinBudget) ??
      selectWinner(plans.filter(compliantConfirmed));
    const allPlans = annotatePlans(plans, winnerBase, state.negotiatedSavingsCents > 0);
    const winningPlan = winnerBase ? allPlans.find((p) => p.planKey === winnerBase.planKey)! : null;
    const preferences = state.preferences ?? { favoriteSupplierIds: [] };
    const parentOrderId = state.initialOrder?.id ?? null;
    let decisionSet = buildMockDecisionSet({
      runId: state.runId!, revision: input.revision, mode, request: state.request, parentOrderId, plans: allPlans, offers: input.offers,
      recommendedPlanKey: winningPlan?.planKey ?? '', compliance: input.compliance, preferences, nowIso: now().toISOString(),
    });
    const keep = input.selectPlanKey ?? state.decisionSet.candidates.find((c) => c.candidateId === state.selectedCandidateId)?.planKey;
    const kept = decisionSet.candidates.find((c) => c.planKey === keep);
    if (kept) decisionSet = { ...decisionSet, selectedCandidateId: kept.candidateId };
    const recommended = decisionSet.candidates.find((c) => c.candidateId === decisionSet.recommendedCandidateId) ?? null;
    const executable = decisionSet.candidates.some((c) => c.executable);
    persistence.saveOffers(input.offers);
    persistence.upsertRecoveryPlan({
      id: state.planId!, runId: state.runId!, threadId: state.threadId, requestId: state.request.id, workflowMode: mode, parentOrderId,
      rawNotice: '', diagnosis: state.diagnosis, state: executable ? 'AWAITING_APPROVAL' : 'NO_FEASIBLE_PLAN', revision: input.revision,
      planHash: recommended?.planHash ?? null, offerTermsFingerprint: recommended?.offerTermsFingerprint ?? null,
      pendingInterruptId: executable ? input.interruptId : null, winningPlan: winningPlan ?? null,
      alternatives: [...(state.benchmarkA ? [state.benchmarkA] : []), ...allPlans],
      metrics: {
        workflowMode: mode, llmMode: state.llmMode, negotiatedSavingsCents: state.negotiatedSavingsCents,
        netEconomicBenefitVsACents: winningPlan?.netBenefitVsBenchmarkCents ?? null,
        offerEvaluations: buildOfferEvaluations(input.offers, winningPlan, state.request),
        cbamComparison: buildCbamComparison(allPlans, winningPlan), noFeasibleReason: executable ? null : 'No compliant, confirmed plan is currently executable.',
        requiredRole: recommended?.requiredRole,
      },
      expiresAt: recommended?.expiresAt ?? null,
      decisionSet,
      selectedCandidateId: decisionSet.selectedCandidateId,
      complianceState: {
        complianceByOfferId: input.compliance.complianceByOfferId, regulatoryAlerts: input.compliance.alerts, catalogMeta: input.compliance.catalogMeta,
        complianceSnapshotHash: input.compliance.complianceSnapshotHash, activeRegulatoryUpdateIds: input.compliance.activeRegulatoryUpdateIds,
        scenarioId: state.scenarioId ?? 'v4_frozen',
      },
    });
    return persistence.buildUiStateSnapshot(state.threadId);
  }

  const activeUpdatesFrom = (state: CarbonClearUiState): RegulatoryUpdateEvent[] => {
    const simulatedRuleIds = new Set(Object.values(state.complianceByOfferId ?? {}).flatMap((c) => c.checks.filter((ch) => ch.simulated).map((ch) => ch.ruleId)));
    return loadRegulatoryReplayUpdates().filter((u) => simulatedRuleIds.has(u.rulePatch.ruleId));
  };

  async function confirmCandidate(input: WorkflowConfirmCandidateInput): Promise<WorkflowActionResult> {
    const state = requireOpenDecisionState(input.threadId, input.expectedRevision);
    const ds = state.decisionSet;
    const candidate = [...ds.candidates, ...(ds.indicativeFavorites ?? [])].find((c) => c.candidateId === input.candidateId);
    if (!candidate) throw new Error(`CANDIDATE_NOT_IN_DECISION_SET: candidate "${input.candidateId}" is not part of decision set "${ds.decisionSetId}"`);
    if (candidate.executable) {
      return { state, interrupt: state.pendingInterrupt, status: 'NO_CHANGE', summary: `${candidate.planKey} is already confirmed.`, complianceStatus: candidate.complianceStatus };
    }
    if (candidate.complianceStatus !== 'PASS') throw new Error(`COMPLIANCE_BLOCKED: candidate "${candidate.candidateId}" (${candidate.planKey}) has compliance status "${candidate.complianceStatus}"`);
    if (!candidate.plan.withinBudget) throw new Error(`CANDIDATE_NOT_EXECUTABLE: candidate "${candidate.candidateId}" (${candidate.planKey}) is over budget`);

    const scenarioId = state.scenarioId ?? 'v4_frozen';
    const routes = routesForScenario(scenarioId);
    const ts = now().toISOString();
    const expiresAt = computeExpiryIso(now());
    let offers = state.offers;
    for (const line of candidate.plan.lines) {
      const o = offers.find((x) => x.id === line.offerId);
      const route = routes.find((r) => r.routeId === line.routeId);
      if (!o || !route || (o.status === 'CONFIRMED' && o.confirmedQtyT === line.qtyT)) continue;
      const lotCommitted = offers.filter((x) => x.lotId === o.lotId && x.id !== o.id && x.status === 'CONFIRMED').reduce((sum, x) => sum + (x.confirmedQtyT ?? 0), 0);
      if (lotCommitted + line.qtyT > o.lotMaxT) {
        recordTimeline(state, 'REVALIDATING', 'negotiation-agent', 'Confirmation declined', `${o.routeId}: shared lot ${o.lotId} has no free capacity for ${line.qtyT} t.`, 'warn');
        return { state: persistence.buildUiStateSnapshot(input.threadId), interrupt: state.pendingInterrupt, status: 'REJECTED', summary: `Peer ${o.supplierId} cannot confirm ${line.qtyT} t on shared lot ${o.lotId}.` };
      }
      recordA2a(state, o.supplierId, 'OUTBOUND', 'CONFIRM_REQUEST', `Confirmation requested from peer ${o.supplierId}: ${o.routeId} ${line.qtyT} t`, { routeId: o.routeId, qtyT: line.qtyT, deliveredPriceCentsPerT: o.deliveredPriceCentsPerT });
      const rev = o.revision + 1;
      offers = offers.map((x) =>
        x.id !== o.id
          ? x
          : {
              ...x, revision: rev, status: 'CONFIRMED' as const, confirmedQtyT: line.qtyT, conditions: route.confirmedConditions, expiresAt,
              commercialTermsText: `Firm confirmation: ${line.qtyT} t via ${x.routeId} at €${x.deliveredPriceCentsPerT / 100}/t delivered Day ${x.etaDay} (transport included); valid 15 minutes.`,
              confirmation: { supplierId: x.supplierId, offerId: x.id, offerRevision: rev, routeId: x.routeId, confirmedQtyT: line.qtyT, confirmedPriceCentsPerT: x.deliveredPriceCentsPerT, estimatedCbamCentsPerT: x.estimatedCbamCentsPerT, etaDay: x.etaDay, conditions: route.confirmedConditions, expiresAt, cbamEvidenceStatus: x.cbamEvidenceStatus },
              negotiationHistory: [...(x.negotiationHistory ?? []), { timestamp: ts, revision: rev, eventType: 'CONFIRMED' as const, actor: 'peer' as const, routeId: x.routeId, qtyT: line.qtyT, deliveredPriceCentsPerT: x.deliveredPriceCentsPerT, conditions: route.confirmedConditions }],
            },
      );
      recordA2a(state, o.supplierId, 'INBOUND', 'CONFIRMED', `Peer ${o.supplierId} confirmed ${o.routeId} ${line.qtyT} t`, { routeId: o.routeId, qtyT: line.qtyT, decision: 'CONFIRMED' });
    }
    const compliance = evaluateMockCompliance({ offers, scenarioId, activeUpdates: activeUpdatesFrom(state), nowIso: ts });
    offers = attachComplianceToOffers(offers, compliance, scenarioId);
    recordTimeline(state, 'REVALIDATING', 'workflow-orchestrator', 'Favorite alternative confirmed', `${candidate.planKey} now has firm, route-bound confirmations and can be approved.`, 'done');
    const updated = persistDecisionState({ state, offers, compliance, revision: state.revision, interruptId: state.pendingInterrupt?.id ?? `int-${state.runId}-r${state.revision}`, selectPlanKey: candidate.planKey });
    return { state: updated, interrupt: updated.pendingInterrupt, status: 'UPDATED', summary: `${candidate.planKey} confirmed and selected.`, complianceStatus: 'PASS' };
  }

  async function replayRegulatoryUpdate(input: WorkflowRegulatoryReplayInput): Promise<WorkflowActionResult> {
    const state = requireOpenDecisionState(input.threadId);
    const updates = loadRegulatoryReplayUpdates();
    const update = input.updateId ? updates.find((u) => u.updateId === input.updateId) : updates[0];
    if (!update) throw new Error(`REGULATORY_UPDATE_NOT_FOUND: no simulated update "${input.updateId}"`);
    const prior = activeUpdatesFrom(state);
    if (prior.some((u) => u.updateId === update.updateId)) {
      return { state, interrupt: state.pendingInterrupt, status: 'NO_CHANGE', summary: `${update.label} is already applied.` };
    }
    const scenarioId = state.scenarioId ?? 'v4_frozen';
    const ts = now().toISOString();
    recordTimeline(state, 'REVALIDATING', 'compliance-agent', 'SIMULATED regulatory update', `${update.label} (${update.regulationId}, effective ${update.effectiveDate}). Prior approval revision invalidated.`, 'warn');
    for (const peerId of update.targetSupplierIds ?? []) {
      if (!state.offers.some((o) => o.supplierId === peerId)) continue;
      recordA2a(state, peerId, 'OUTBOUND', 'COMPLIANCE_EVIDENCE_REQUEST', `Evidence requested from peer ${peerId}: ${update.rulePatch.requiredEvidence.join(', ')}`, { cnCode: state.request.cnCode, requiredEvidence: update.rulePatch.requiredEvidence });
      const provided = PROVENANCE_BY_SCENARIO[scenarioId][peerId].evidence.filter((t) => update.rulePatch.requiredEvidence.includes(t));
      recordA2a(state, peerId, 'INBOUND', 'COMPLIANCE_EVIDENCE_RESPONSE', `Peer ${peerId} provided ${provided.length} of ${update.rulePatch.requiredEvidence.length} required document(s)`, { decision: provided.length ? 'PROVIDED' : 'UNAVAILABLE', documentTypes: provided });
    }
    const compliance = evaluateMockCompliance({ offers: state.offers, scenarioId, activeUpdates: [...prior, update], nowIso: ts });
    const offers = attachComplianceToOffers(state.offers, compliance, scenarioId);
    const newRevision = state.revision + 1;
    persistDecisionState({ state, offers, compliance, revision: newRevision, interruptId: `int-${state.runId}-r${newRevision}` });
    persistence.appendAuditLog({
      runId: state.runId!, planId: state.planId, actorType: 'system', actorId: 'compliance-engine', eventType: 'REGULATORY_UPDATE_INVALIDATION',
      summary: `Revision ${state.revision} → ${newRevision}: ${update.invalidationReason}`,
      redactedPayload: { updateId: update.updateId, simulated: true, previousRevision: state.revision, newRevision, supersededInterruptId: state.pendingInterrupt?.id ?? null },
    });
    const flagged = Object.values(compliance.complianceByOfferId).filter((c) => c.overallStatus !== 'PASS');
    recordTimeline(state, 'REVALIDATING', 'compliance-agent', 'Compliance re-evaluated', flagged.length ? flagged.map((c) => `${offers.find((o) => o.id === c.offerId)?.routeId}: ${c.overallStatus.replaceAll('_', ' ').toLowerCase()}`).join('; ') : 'All offers still pass the implemented checks.', flagged.length ? 'warn' : 'done');
    const finalState = persistence.buildUiStateSnapshot(input.threadId);
    return {
      state: finalState, interrupt: finalState.pendingInterrupt, status: 'UPDATED',
      summary: `${update.label}: revision ${state.revision} → ${newRevision}.`,
      complianceStatus: worstComplianceStatus(flagged.map((c) => c.overallStatus)),
    };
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
      scenario = { peerBMaxT: null, scenarioId: 'v4_frozen' };
    },
    confirmCandidate,
    replayRegulatoryUpdate,
  };
}

// ---------------------------------------------------------------------------
// Mock ContextualAssistantPort (strictly read-only, grounded only in the authorized UI state)
// ---------------------------------------------------------------------------

const eur = (cents: number) => `€${(cents / 100).toLocaleString('en-US')}`;

export function createMockContextualAssistant(now: () => Date = () => new Date()): ContextualAssistantPort {
  return {
    async ask({ request, state }: { request: AssistantAskRequest; state: CarbonClearUiState }): Promise<AssistantAskResponse> {
      // Same scope guard as the live assistant: unrelated questions get a friendly redirect, never a state dump.
      const intent = classifyAssistantIntent(request.question);
      if (intent !== 'IN_SCOPE') {
        return { answer: intent === 'GREETING' ? ASSISTANT_GREETING_ANSWER : ASSISTANT_OFF_TOPIC_ANSWER, citations: [], readOnly: true, mode: 'REPLAY', generatedAt: now().toISOString() };
      }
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
