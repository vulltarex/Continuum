/** All monetary values across CarbonClear V4 are integer EUR cents. */
export type MoneyCents = number;

export type WorkflowMode = 'RECOVERY' | 'SOURCING';

export type SupplierId = 'B' | 'C' | 'D';
export type DemoRole = 'Achizitor' | 'Aprobator financiar';

export type OrderStatus =
  | 'CONFIRMED'
  | 'AT_RISK'
  | 'RECOVERY_AUTHORIZED_LOCAL'
  | 'STILL_AT_RISK'
  | 'CREATED_LOCAL';

export type OfferStatus = 'INDICATIVE' | 'COUNTERED' | 'CONFIRMED' | 'REJECTED' | 'EXPIRED';

export type CbamEvidenceStatus =
  | 'EU_FREE_CIRCULATION'
  | 'VERIFIED_SIMULATED'
  | 'DEFAULT_UNVERIFIED';

export type RecoveryWorkflowState =
  | 'DETECTED'
  | 'DIAGNOSING'
  | 'DISCOVERY'
  | 'OPTIMIZING'
  | 'BARGAINING'
  | 'REVALIDATING'
  | 'AWAITING_APPROVAL'
  | 'COMMITTED_LOCAL'
  | 'NEEDS_CLARIFICATION'
  | 'NO_FEASIBLE_PLAN'
  | 'TIMED_OUT'
  | 'REJECTED';

export interface RequestConfig {
  id: string;
  cnCode: string;
  materialSpec: string;
  requiredQtyT: number;
  initialStockT: number;
  dailyConsumptionT: number;
  horizonDays: number;
  budgetCents: MoneyCents;
  downtimeCostCentsPerDay: MoneyCents;
  maxSuppliers: number;
  lotStepT: number;
  deliveryDeadlineDay: number;
  destinationRegion: string;
  quoteTtlSeconds: number;
  achizitorApprovalLimitCents: MoneyCents;
}

export interface ReleaseEvidence {
  verified: boolean;
  releasedQtyT: number;
  reference: string;
  penaltyCents: MoneyCents;
  note: string;
}

export interface OrderDto {
  id: string;
  orderCode: string;
  requestId: string;
  supplierId: string;
  routeId: string | null;
  qtyT: number;
  unitPriceCents: MoneyCents;
  cbamCentsPerT: MoneyCents;
  totalLandedCents: MoneyCents;
  etaDay: number;
  status: OrderStatus;
  parentOrderId: string | null;
  recoveryPlanId: string | null;
  lineId: string | null;
  releaseEvidence: ReleaseEvidence | null;
  createdBy: string;
  createdAt: string;
}

export interface BenchmarkOffer {
  supplierId: string;
  supplierName: string;
  routeId: string;
  qtyT: number;
  etaDay: number;
  deliveredPriceCentsPerT: MoneyCents;
  estimatedCbamCentsPerT: MoneyCents;
  cbamEvidenceStatus: CbamEvidenceStatus;
}

export interface OfferConditions {
  requiresFullLotT?: number;
  commitFullLotT?: number;
  dispatchAfterApproval?: boolean;
  firmQuote?: boolean;
  preferredEtaDay?: number;
  validityMinutes?: number;
}

/**
 * Explicit binding for a confirmed supplier allocation across all 10 commercial terms.
 * Indicative availability (minT..maxT) MUST NEVER be treated as a confirmed allocation.
 */
export interface OfferConfirmationBinding {
  supplierId: SupplierId;
  offerId: string;
  offerRevision: number;
  routeId: string;
  confirmedQtyT: number;
  confirmedPriceCentsPerT: MoneyCents;
  estimatedCbamCentsPerT: MoneyCents;
  etaDay: number;
  conditions: OfferConditions;
  expiresAt: string;
  cbamEvidenceStatus?: CbamEvidenceStatus;
}

/**
 * Factual origin, CBAM evidence, and pricing-basis metadata derived solely from supplier responses.
 * Never fabricate missing country, mill, or separate freight figures.
 */
export interface OfferOriginMetadata {
  supplierName: string;
  country?: string;
  routeLabel?: string;
  originSummary: string;
  productionRoute?: string;
  installationId?: string;
  reportingPeriod?: string;
  priceIncludesTransport: boolean;
  independentTransportCentsPerT?: MoneyCents | null;
  pricingBasisLabel: string;
}

export type OfferNegotiationEventType =
  | 'INDICATIVE_QUOTE'
  | 'COUNTEROFFER_SENT'
  | 'COUNTER_RECEIVED'
  | 'FIRM_QUOTE'
  | 'CONFIRM_REQUESTED'
  | 'CONFIRMED'
  | 'REJECTED'
  | 'EXPIRED';

export interface OfferNegotiationEvent {
  timestamp: string;
  revision: number;
  eventType: OfferNegotiationEventType;
  actor: 'buyer' | 'peer' | 'system';
  routeId: string;
  qtyT?: number;
  deliveredPriceCentsPerT: MoneyCents;
  conditions?: OfferConditions;
  note?: string;
}

export interface OfferDto {
  id: string;
  runId: string;
  rfqId: string;
  supplierId: SupplierId;
  supplierName?: string;
  lotId: string;
  lotMaxT: number;
  routeId: string;
  routeLabel?: string;
  revision: number;
  minT: number;
  maxT: number;
  stepT: number;
  /** Non-null exact quantity ONLY when status === 'CONFIRMED'. Must be null for indicative/unconfirmed offers. */
  confirmedQtyT: number | null;
  confirmation?: OfferConfirmationBinding | null;
  etaDay: number;
  deliveredPriceCentsPerT: MoneyCents;
  estimatedCbamCentsPerT: MoneyCents;
  cbamEvidenceStatus: CbamEvidenceStatus;
  cbamEvidence: Record<string, unknown>;
  commercialTermsText: string;
  conditions: OfferConditions;
  priceIncludesTransport?: boolean;
  originMetadata?: OfferOriginMetadata;
  negotiationHistory?: OfferNegotiationEvent[];
  status: OfferStatus;
  issuedAt: string;
  expiresAt: string;
  sourcePeerUrl: string;
}

export interface DailyStockPoint {
  day: number;
  arrivalsT: number;
  startStockT: number;
  servedT: number;
  deficitT: number;
  endStockT: number;
}

export interface PlanLine {
  lineId: string;
  offerId: string;
  offerRevision: number;
  supplierId: SupplierId | 'A_MANUAL';
  lotId: string;
  routeId: string;
  qtyT: number;
  etaDay: number;
  deliveredPriceCentsPerT: MoneyCents;
  estimatedCbamCentsPerT: MoneyCents;
  lineExCbamCents: MoneyCents;
  lineCbamCents: MoneyCents;
  lineLandedCents: MoneyCents;
  cbamEvidenceStatus?: CbamEvidenceStatus;
  conditions?: OfferConditions;
  /** Null ONLY for A_MANUAL benchmark lines; required non-null ISO-8601 string for supplier lines at HITL commit. */
  expiresAt?: string | null;
  confirmed?: boolean;
  confirmedQtyT?: number | null;
}

export type PlanReasonCode =
  | 'SELECTED_OPTIMAL_CONTINUITY'
  | 'SELECTED_DOWNTIME_FALLBACK'
  | 'ZERO_DOWNTIME'
  | 'WITHIN_BUDGET'
  | 'OVER_BUDGET'
  | 'OVER_BUDGET_AFTER_CBAM'
  | 'CBAM_RANK_FLIP'
  | 'HAS_DOWNTIME'
  | 'UNCONFIRMED_INDICATIVE'
  | 'LOWER_ECONOMIC_COST'
  | 'HIGHER_ECONOMIC_COST'
  | 'BENCHMARK_BASELINE'
  | 'NEGOTIATED_DISCOUNT_APPLIED';

export type OfferEligibilityReasonCode =
  | 'ELIGIBLE'
  | 'CONFIRMED_ALLOCATION'
  | 'INDICATIVE_ONLY'
  | 'SUPERSEDED_REVISION'
  | 'EXPIRED'
  | 'REJECTED'
  | 'EXCEEDS_DEADLINE'
  | 'SHARED_LOT_CONSTRAINT'
  | 'REQUIRES_FULL_LOT'
  | 'INSUFFICIENT_CAPACITY'
  | 'HIGH_CBAM_DEFAULT_MARKUP'
  | 'UNSUPPORTED_CN_CODE'
  | 'OVER_BUDGET_IN_COMBINATIONS';

export interface OfferEvaluation {
  offerId: string;
  supplierId: SupplierId;
  supplierName?: string;
  routeId: string;
  routeLabel?: string;
  revision: number;
  status: OfferStatus;
  eligible: boolean;
  usedInRecommendedPlan: boolean;
  landedUnitCostCentsPerT: MoneyCents;
  reasonCodes: OfferEligibilityReasonCode[];
  explanation: string;
}

export interface CbamComparisonSummary {
  cheapestExCbamPlanKey: string | null;
  cheapestExCbamExCbamCents: MoneyCents | null;
  cheapestExCbamLandedCents: MoneyCents | null;
  recommendedPlanKey: string | null;
  recommendedExCbamCents: MoneyCents | null;
  recommendedLandedCents: MoneyCents | null;
  cbamFlipDetected: boolean;
  cbamDeltaCents: MoneyCents | null;
  summary: string;
}

export interface MaterialCatalogItem {
  cnCode: string;
  materialSpec: string;
  category: string;
  supported: boolean;
  unsupportedReason?: string;
  defaultUnit: 't';
  defaultLotStepT: number;
  defaultRequiredQtyT?: number;
  defaultBudgetCents?: MoneyCents;
}

export interface EvaluatedPlan {
  planKey: string;
  label: string;
  mode?: WorkflowMode;
  isBenchmark: boolean;
  lines: PlanLine[];
  exCbamCents: MoneyCents;
  cbamCents: MoneyCents;
  landedCostCents: MoneyCents;
  downtimeDays: number;
  downtimeDayIndices: number[];
  downtimeCostCents: MoneyCents;
  economicCostCents: MoneyCents;
  netBenefitVsBenchmarkCents: MoneyCents | null;
  budgetHeadroomCents?: MoneyCents;
  minPreArrivalBufferT: number;
  withinBudget: boolean;
  continuity: boolean;
  confirmed: boolean;
  verdictTag: string;
  reasonCodes?: PlanReasonCode[];
  explanationSummary?: string;
  dailyTimeline: DailyStockPoint[];
}

export interface OptimizerResult {
  mode?: WorkflowMode;
  benchmarkA: EvaluatedPlan | null;
  allPlans: EvaluatedPlan[];
  recommendedPlan: EvaluatedPlan | null;
  offerEvaluations?: OfferEvaluation[];
  cbamComparison?: CbamComparisonSummary | null;
  diagnosticCode:
    | 'OPTIMAL_CONTINUITY'
    | 'NO_CONTINUITY_PLAN_WITHIN_BUDGET'
    | 'DOWNTIME_FALLBACK_ONLY'
    | 'NO_FEASIBLE_PLAN'
    | 'UNSUPPORTED_MATERIAL';
}

export interface BargainTarget {
  planKey: string;
  overageCents: MoneyCents;
  flexibleLines: Array<{
    supplierId: SupplierId;
    offerId: string;
    offerRevision: number;
    routeId: string;
    qtyT: number;
    currentPriceCentsPerT: MoneyCents;
    internalMaxAllowablePriceCentsPerT: MoneyCents;
  }>;
}

export interface DiagnosisOutcome {
  status: 'DIAGNOSED' | 'NEEDS_CLARIFICATION';
  incidentType?: 'MILL_SHUTDOWN' | 'ROUTE_BLOCKED' | 'PARTIAL_SUPPLY_FAILURE';
  affectedOrderCode?: string;
  affectedQtyT?: number;
  releasedQtyT?: number;
  certainty: 'CONFIRMED' | 'AMBIGUOUS';
  summary: string;
  missingFields?: string[];
  clarificationQuestion?: string;
}

export interface RedactedA2aAuditEntry {
  id: string;
  timestamp: string;
  direction: 'OUTBOUND' | 'INBOUND';
  peerId: SupplierId;
  messageType: string;
  summary: string;
  /** Exact strict allowlisted wire payload sent/received over A2A. */
  redactedPayload: Record<string, unknown>;
  /** Internal agent reasoning/justification — stored ONLY in internal audit data, NEVER transmitted over A2A. */
  internalRationale?: string;
  leakCheckPassed: boolean;
}
