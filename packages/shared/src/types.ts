/** All monetary values across CarbonClear V4 are integer EUR cents. */
export type MoneyCents = number;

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
 * Explicit binding for a confirmed supplier allocation.
 * Indicative availability (minT..maxT) MUST NEVER be treated as a confirmed allocation.
 */
export interface OfferConfirmationBinding {
  supplierId: SupplierId;
  offerId: string;
  offerRevision: number;
  routeId: string;
  confirmedQtyT: number;
  confirmedPriceCentsPerT: MoneyCents;
  conditions: OfferConditions;
  expiresAt: string;
}

export interface OfferDto {
  id: string;
  runId: string;
  rfqId: string;
  supplierId: SupplierId;
  lotId: string;
  lotMaxT: number;
  routeId: string;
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
}

export interface EvaluatedPlan {
  planKey: string;
  label: string;
  isBenchmark: boolean;
  lines: PlanLine[];
  exCbamCents: MoneyCents;
  cbamCents: MoneyCents;
  landedCostCents: MoneyCents;
  downtimeDays: number;
  downtimeDayIndices: number[];
  downtimeCostCents: MoneyCents;
  economicCostCents: MoneyCents;
  netBenefitVsBenchmarkCents: MoneyCents;
  minPreArrivalBufferT: number;
  withinBudget: boolean;
  continuity: boolean;
  confirmed: boolean;
  verdictTag: string;
  dailyTimeline: DailyStockPoint[];
}

export interface OptimizerResult {
  benchmarkA: EvaluatedPlan;
  allPlans: EvaluatedPlan[];
  recommendedPlan: EvaluatedPlan | null;
  diagnosticCode:
    | 'OPTIMAL_CONTINUITY'
    | 'NO_CONTINUITY_PLAN_WITHIN_BUDGET'
    | 'DOWNTIME_FALLBACK_ONLY'
    | 'NO_FEASIBLE_PLAN';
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
