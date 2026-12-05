/** All monetary values across CarbonClear V4 are integer EUR cents. */
export type MoneyCents = number;

export type WorkflowMode = 'RECOVERY' | 'SOURCING';

export type SupplierId = 'B' | 'C' | 'D';
export type DemoRole = 'Achizitor' | 'Aprobator financiar';
export type DemoScenarioId = 'v4_frozen' | 'demo_recovery_compliance' | 'demo_restricted_origin';
export type PeerEvidenceBehavior =
  | 'provide_valid'
  | 'provide_invalid'
  | 'provide_mismatched_lot'
  | 'provide_stale'
  | 'refuse';

export type ComplianceStatus =
  | 'PASS'
  | 'REVIEW_REQUIRED'
  | 'EVIDENCE_REQUESTED'
  | 'BLOCKED'
  | 'UNRESOLVED'
  | 'STALE';

export type EvidenceType =
  | 'MILL_TEST_CERT_EN10204'
  | 'MELT_AND_POUR_CERT'
  | 'ORIGIN_DECLARATION'
  | 'CBAM_INSTALLATION_ATTESTATION'
  | 'TECHNICAL_QUALIFICATION';

export type CatalogVerificationStatus = 'UNVERIFIED_DEV_STUB' | 'VERIFIED_PRIMARY_SOURCE';

export type ComplianceSourceMode =
  | 'LOCAL_CATALOG_STUB'
  | 'LOCAL_CATALOG_VERIFIED'
  | 'SIMULATED_REGULATORY_REPLAY'
  | 'LIVE_EURLEX_RSS';

export type ComplianceCheckDomain =
  | 'TRADE_RESTRICTIONS_SANCTIONS'
  | 'MATERIAL_ORIGIN_PROVENANCE'
  | 'STEEL_MELT_AND_POUR'
  | 'TECHNICAL_QUALIFICATION'
  | 'REQUIRED_DOCUMENTATION'
  | 'CBAM_APPLICABILITY';

export type SupplierQualificationStatus = 'QUALIFIED' | 'PROVISIONAL' | 'EXPIRED' | 'UNQUALIFIED';

export type PlanCategoryTag =
  | 'RECOMMENDED'
  | 'FASTEST_RECOVERY'
  | 'LOWEST_PURCHASE_COST'
  | 'TRUSTED_ALTERNATIVE';

export type DecisionSetStatus = 'OPEN' | 'COMMITTED' | 'REJECTED' | 'SUPERSEDED';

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
  supplierRegistrationCountry?: string;
  shipmentOriginCountry?: string;
  customsOriginCountry?: string;
  meltAndPourCountry?: string;
  steelInputOriginCountry?: string;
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
  compliance?: OfferComplianceSummary | null;
  evidenceDocuments?: EvidenceDocument[];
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
  | 'NEGOTIATED_DISCOUNT_APPLIED'
  | 'TRUSTED_SUPPLIER_PREFERENCE'
  | 'FASTEST_RECOVERY'
  | 'LOWEST_PURCHASE_COST';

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
  | 'OVER_BUDGET_IN_COMBINATIONS'
  | 'COMPLIANCE_BLOCKED'
  | 'COMPLIANCE_EVIDENCE_REQUIRED'
  | 'COMPLIANCE_UNRESOLVED'
  | 'COMPLIANCE_REVIEW_REQUIRED'
  | 'COMPLIANCE_STALE';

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
  categories?: PlanCategoryTag[];
  complianceStatus?: ComplianceStatus;
  usesFavoriteSupplier?: boolean;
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

/**
 * Structured provenance/compliance evidence document (synthetic or supplier-provided via A2A).
 * Treat supplier-provided documents strictly as untrusted input until validated deterministically.
 */
export interface EvidenceDocument {
  documentId: string;
  evidenceType: EvidenceType;
  supplierId: SupplierId;
  offerId?: string;
  offerRevision?: number;
  lotId: string;
  cnCode?: string;
  documentRef: string;
  issuer: string;
  issuedAt: string;
  expiresAt?: string | null;
  synthetic: boolean;
  verified?: boolean;
  provenanceClaims?: {
    supplierRegistrationCountry?: string;
    shipmentOriginCountry?: string;
    customsOriginCountry?: string;
    meltAndPourCountry?: string;
    steelInputOriginCountry?: string;
    enStandard?: string;
    millName?: string;
    installationId?: string;
    reportingPeriod?: string;
    productionRoute?: string;
  };
  summary?: string;
}

export interface ComplianceCheckTarget {
  supplierId: SupplierId;
  offerId: string;
  lotId: string;
  routeId?: string;
  cnCode: string;
}

/**
 * Single deterministic compliance evaluation result bound to a rule, target, legal reference, and provenance.
 * PASS means implemented checks passed using available evidence; it does NOT certify complete legal compliance.
 */
export interface ComplianceCheckResult {
  ruleId: string;
  domain: ComplianceCheckDomain;
  target: ComplianceCheckTarget;
  status: ComplianceStatus;
  reason: string;
  requiredEvidence: EvidenceType[];
  legalReference: string;
  celexId?: string;
  articleRef?: string;
  sourceUrl: string;
  applicableDate: string;
  verifiedAt: string;
  sourceMode: ComplianceSourceMode;
  provenance: string;
  verificationStatus: CatalogVerificationStatus;
  simulated?: boolean;
  legalDisclaimer?: string;
}

export interface OfferComplianceSummary {
  offerId: string;
  offerRevision: number;
  supplierId: SupplierId;
  lotId: string;
  overallStatus: ComplianceStatus;
  approvable: boolean;
  summary: string;
  missingEvidence: EvidenceType[];
  checks: ComplianceCheckResult[];
  documents: EvidenceDocument[];
  evaluatedAt: string;
  catalogVersion: string;
  verificationStatus: CatalogVerificationStatus;
  caveat: string;
}

export interface OriginRestrictionRule {
  restrictedMeltAndPourCountries?: string[];
  restrictedSteelInputCountries?: string[];
  restrictedCustomsOriginCountries?: string[];
  restrictedShipmentOriginCountries?: string[];
  exemptEuFreeCirculation?: boolean;
  note?: string;
}

export interface RegulatoryRule {
  ruleId: string;
  title: string;
  domain: ComplianceCheckDomain;
  regulationId: string;
  celexId?: string;
  articleRef: string;
  annexRef?: string;
  publicationDate: string;
  applicableDate: string;
  cnCodes: string[];
  originRestriction?: OriginRestrictionRule;
  requiredEvidence: EvidenceType[];
  missingEvidenceStatus: 'EVIDENCE_REQUESTED' | 'REVIEW_REQUIRED';
  violationStatus: 'BLOCKED' | 'REVIEW_REQUIRED';
  sourceUrl: string;
  verificationStatus: CatalogVerificationStatus;
  notes?: string;
}

export interface RegulatoryCatalogMetadata {
  catalogVersion: string;
  verificationStatus: CatalogVerificationStatus;
  lastUpdated: string;
  unverifiedRuleCount: number;
  verifiedRuleCount: number;
  sourceMode: ComplianceSourceMode;
  legalDisclaimer: string;
  officialSourceUrls: string[];
}

export interface RegulatoryCatalog {
  schemaVersion: string;
  catalogVersion: string;
  verificationStatus: CatalogVerificationStatus;
  lastUpdated: string;
  legalDisclaimer: string;
  rules: RegulatoryRule[];
}

export interface RegulatoryUpdateEvent {
  updateId: string;
  simulated: boolean;
  label: string;
  summary: string;
  regulationId: string;
  celexId?: string;
  articleRef: string;
  effectiveDate: string;
  publishedAt: string;
  sourceUrl: string;
  affectedCnCodes: string[];
  targetSupplierIds?: SupplierId[];
  rulePatch: RegulatoryRule;
  invalidationReason: string;
}

export interface RegulatoryAlertDto {
  alertId: string;
  ruleId: string;
  regulationId: string;
  articleRef: string;
  effectiveDate: string;
  sourceUrl: string;
  affectedOfferIds: string[];
  affectedSupplierIds: SupplierId[];
  missingRequirement: string;
  agentAction: string;
  resolutionStatus: ComplianceStatus;
  eligibilityImpact: string;
  simulated: boolean;
  verificationStatus: CatalogVerificationStatus;
  createdAt: string;
}

export interface SupplierProfile {
  supplierId: SupplierId;
  supplierName: string;
  syntheticHistory: true;
  registrationCountry: string;
  previouslyUsed: boolean;
  completedOrdersCount: number;
  deliveredTonnageT: number;
  historicallyConforming: boolean;
  conformingGradeRange?: string;
  onTimeDeliveryRatePct: number;
  qualificationStatus: SupplierQualificationStatus;
  lastVerifiedAt: string;
  qualificationExpiresAt?: string | null;
  documentsOnFile: EvidenceDocument[];
  defaultFavorite: boolean;
  historySummary: string;
}

export interface BuyerPreferences {
  favoriteSupplierIds: SupplierId[];
  trustedOnly?: boolean;
}

export interface DecisionCandidateDto {
  candidateId: string;
  decisionSetId: string;
  revision: number;
  planKey: string;
  categories: PlanCategoryTag[];
  plan: EvaluatedPlan;
  confirmationBindings: OfferConfirmationBinding[];
  offerTermsFingerprint: string;
  planHash: string;
  complianceSnapshotHash: string;
  complianceStatus: ComplianceStatus;
  requiredRole: DemoRole;
  expiresAt: string;
  executable: boolean;
  usesFavoriteSupplier?: boolean;
  trustedSuppliersMatched?: SupplierId[];
  nonExecutableReason?: string | null;
}

export interface DecisionSetDto {
  decisionSetId: string;
  runId: string;
  revision: number;
  status: DecisionSetStatus;
  selectedCandidateId: string | null;
  recommendedCandidateId: string | null;
  committedCandidateId: string | null;
  complianceCatalogVersion: string;
  complianceSnapshotHash: string;
  favoriteSupplierIds: SupplierId[];
  trustedOnly?: boolean;
  candidates: DecisionCandidateDto[];
  indicativeFavorites?: DecisionCandidateDto[];
  updatedAt: string;
}
