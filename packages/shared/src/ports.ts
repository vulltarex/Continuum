import type {
  DiscoveryOutcome,
  GatewayConfirmCommand,
  GatewayCounterofferCommand,
  GatewayEvidenceRequestCommand,
  PeerComplianceEvidenceResponse,
  PeerQuoteResponse,
  TrustedDiscoveryRequest,
} from './a2a-contracts.js';
import type {
  AgentTimelineItem,
  AssistantAskRequest,
  AssistantAskResponse,
  CarbonClearUiState,
  ClarificationResumePayload,
  PendingInterruptDto,
} from './agui-contracts.js';
import type {
  BargainTarget,
  BenchmarkOffer,
  BuyerPreferences,
  ComplianceStatus,
  DecisionSetDto,
  DemoRole,
  DemoScenarioId,
  DiagnosisOutcome,
  EvaluatedPlan,
  EvidenceDocument,
  MoneyCents,
  OfferComplianceSummary,
  OfferDto,
  OptimizerResult,
  OrderDto,
  RecoveryWorkflowState,
  RedactedA2aAuditEntry,
  RegulatoryAlertDto,
  RegulatoryCatalogMetadata,
  RegulatoryUpdateEvent,
  RequestConfig,
  SupplierId,
  SupplierProfile,
  WorkflowMode,
} from './types.js';

export interface ComplianceEvaluationOutcome {
  complianceByOfferId: Record<string, OfferComplianceSummary>;
  alerts: RegulatoryAlertDto[];
  catalogMeta: RegulatoryCatalogMetadata;
  complianceSnapshotHash: string;
  activeRegulatoryUpdateIds: string[];
}

export interface IncomingEvidenceValidationResult {
  valid: boolean;
  acceptedDocuments: EvidenceDocument[];
  rejectedDocuments: Array<{ documentId: string; reason: string }>;
  summary: string;
}

/** Deterministic compliance screening boundary (Lane A — packages/optimizer/src/compliance). */
export interface ComplianceEnginePort {
  getCatalogMetadata(): RegulatoryCatalogMetadata;
  evaluateOffers(input: {
    offers: OfferDto[];
    request: RequestConfig;
    supplierProfiles?: SupplierProfile[];
    evidenceByOfferId?: Record<string, EvidenceDocument[]>;
    activeUpdates?: RegulatoryUpdateEvent[];
    nowIso?: string;
  }): ComplianceEvaluationOutcome;
  validateIncomingEvidence(input: {
    offer: OfferDto;
    response: PeerComplianceEvidenceResponse;
    nowIso?: string;
  }): IncomingEvidenceValidationResult;
  applyRegulatoryUpdate(input: {
    update: RegulatoryUpdateEvent;
    offers: OfferDto[];
    request: RequestConfig;
    supplierProfiles?: SupplierProfile[];
    evidenceByOfferId?: Record<string, EvidenceDocument[]>;
    priorActiveUpdates?: RegulatoryUpdateEvent[];
    nowIso?: string;
  }): ComplianceEvaluationOutcome & {
    affectedOfferIds: string[];
    affectedSupplierIds: SupplierId[];
  };
}

/** Read-only supplier qualification & history store boundary. */
export interface SupplierProfileStorePort {
  listProfiles(): SupplierProfile[];
  getProfile(supplierId: SupplierId): SupplierProfile | undefined;
}

export interface OptimizerEvaluateOptions {
  nowIso?: string;
  complianceByOfferId?: Record<string, OfferComplianceSummary>;
  supplierProfiles?: SupplierProfile[];
  preferences?: BuyerPreferences;
}

/** Deterministic plan optimizer boundary (Lane A — packages/optimizer). */
export interface OptimizerPort {
  evaluateAll(
    offers: OfferDto[],
    request: RequestConfig,
    benchmarkA?: BenchmarkOffer | null,
    nowIso?: string,
    options?: OptimizerEvaluateOptions,
  ): OptimizerResult;
  computeInternalBargainTargets(result: OptimizerResult, request: RequestConfig): BargainTarget[];
}

/** Deterministic A2A v1.0 PolicyGateway boundary (Lane A — apps/api/src/gateway/policy-gateway.ts). */
export interface PolicyGatewayPort {
  discoverAll(
    input: TrustedDiscoveryRequest,
    peerUrls: Record<SupplierId, string>,
  ): Promise<DiscoveryOutcome>;
  sendCounteroffer(cmd: GatewayCounterofferCommand): Promise<PeerQuoteResponse>;
  confirmOffer(cmd: GatewayConfirmCommand): Promise<PeerQuoteResponse>;
  requestComplianceEvidence?(
    cmd: GatewayEvidenceRequestCommand,
  ): Promise<PeerComplianceEvidenceResponse>;
  registerTrustedOffers(runId: string, offers: OfferDto[]): void;
  getRedactedAuditTranscript(runId: string): RedactedA2aAuditEntry[];
}

export interface ComplianceScreeningResult {
  responses: PeerComplianceEvidenceResponse[];
  llmCallsUsed: number;
  mode: 'LIVE' | 'REPLAY';
  requestedOfferIds: string[];
  summary: string;
}

/** Agentic runtime boundary (Lane A — packages/agents). */
export interface AgentRuntimePort {
  diagnoseIncident(input: {
    rawNotice: string;
    order: OrderDto;
    request: RequestConfig;
  }): Promise<DiagnosisOutcome>;

  runComplianceScreening?(input: {
    runId: string;
    rfqId: string;
    request: RequestConfig;
    offers: OfferDto[];
    complianceByOfferId: Record<string, OfferComplianceSummary>;
    gateway: PolicyGatewayPort;
  }): Promise<ComplianceScreeningResult>;

  runBargaining(input: {
    runId: string;
    rfqId: string;
    indicativeOffers: OfferDto[];
    overBudgetTargets: BargainTarget[];
    peerUrls: Record<SupplierId, string>;
    gateway: PolicyGatewayPort;
  }): Promise<{
    responses: PeerQuoteResponse[];
    llmCallsUsed: number;
    mode: 'LIVE' | 'REPLAY';
  }>;
}

/**
 * Event sink implemented by Claude 1 Pro's AG-UI SSE transport (apps/api/src/routes/agui.ts)
 * and invoked by Gemini 4 Neon Ultra's core workflow orchestration (apps/api/src/orchestrator/recovery-workflow.ts).
 */
export interface WorkflowEventSink {
  onStepStarted(step: RecoveryWorkflowState, detail?: string): void;
  onStepFinished(step: RecoveryWorkflowState, detail?: string): void;
  onToolCall(event: {
    toolName: string;
    args: Record<string, unknown>;
    result?: Record<string, unknown>;
  }): void;
  onTimelineEntry(entry: AgentTimelineItem): void;
  onStateSnapshot(snapshot: CarbonClearUiState): void;
}

export interface PersistedComplianceState {
  complianceByOfferId: Record<string, OfferComplianceSummary>;
  regulatoryAlerts: RegulatoryAlertDto[];
  catalogMeta: RegulatoryCatalogMetadata | null;
  complianceSnapshotHash: string | null;
  activeRegulatoryUpdateIds?: string[];
  scenarioId?: DemoScenarioId;
}

/**
 * Persistence boundary (Lane B — apps/api/src/db/repository.ts)
 * consumed by the shared workflow orchestrator (Lane A) without direct SQLite coupling.
 */
export interface PersistencePort {
  getActiveRequest(requestId?: string): RequestConfig;
  getOriginalOrder(orderCode: string): OrderDto;
  markOrderStatus(orderId: string, status: OrderDto['status'], actorId: string): void;
  saveOffers(offers: OfferDto[]): void;
  listOffersForRun(runId: string): OfferDto[];
  upsertRecoveryPlan(plan: {
    id: string;
    runId: string;
    threadId: string;
    requestId: string;
    workflowMode?: WorkflowMode;
    parentOrderId: string | null;
    rawNotice: string;
    diagnosis: DiagnosisOutcome | null;
    state: RecoveryWorkflowState;
    revision: number;
    planHash: string | null;
    offerTermsFingerprint?: string | null;
    pendingInterruptId: string | null;
    winningPlan: EvaluatedPlan | null;
    alternatives: EvaluatedPlan[];
    decisionSet?: DecisionSetDto | null;
    selectedCandidateId?: string | null;
    complianceState?: PersistedComplianceState | null;
    metrics: Record<string, unknown> | null;
    expiresAt: string | null;
  }): void;
  getBuyerPreferences?(requestId?: string): BuyerPreferences;
  saveBuyerPreferences?(preferences: BuyerPreferences, requestId?: string): void;
  selectDecisionCandidate?(input: {
    threadId: string;
    decisionSetId: string;
    candidateId: string;
    expectedRevision: number;
    actorId: string;
  }): CarbonClearUiState;
  appendAuditLog(entry: {
    runId: string;
    planId?: string | null;
    actorType: 'user' | 'agent' | 'system' | 'peer';
    actorId: string;
    eventType: string;
    summary: string;
    redactedPayload?: Record<string, unknown> | null;
  }): void;
  buildUiStateSnapshot(threadId: string): CarbonClearUiState;
}

export interface WorkflowRunInput {
  mode: WorkflowMode;
  threadId: string;
  runId: string;
  requestId?: string;
  rawNotice?: string;
  actorRole: DemoRole;
  scenarioId?: DemoScenarioId;
  preferences?: BuyerPreferences;
  clarification?: ClarificationResumePayload;
  peerUrls: Record<SupplierId, string>;
  sink: WorkflowEventSink;
}

export interface WorkflowConfirmCandidateInput {
  threadId: string;
  candidateId: string;
  expectedRevision: number;
  actorId: string;
  actorRole: DemoRole;
  peerUrls: Record<SupplierId, string>;
  sink?: WorkflowEventSink;
}

export interface WorkflowRegulatoryReplayInput {
  threadId: string;
  updateId?: string;
  actorId: string;
  peerUrls: Record<SupplierId, string>;
  sink?: WorkflowEventSink;
}

export interface WorkflowRunResult {
  state: CarbonClearUiState;
  interrupt: PendingInterruptDto | null;
}

export interface WorkflowActionResult {
  state: CarbonClearUiState;
  interrupt: PendingInterruptDto | null;
  status: 'UPDATED' | 'NO_CHANGE' | 'REJECTED';
  summary: string;
  complianceStatus?: ComplianceStatus;
}

/**
 * Core shared recovery & sourcing workflow orchestration boundary (Lane A — apps/api/src/orchestrator/recovery-workflow.ts)
 * called by Express/AG-UI routes (Lane B).
 */
export interface RecoveryWorkflowPort {
  runWorkflow?(input: WorkflowRunInput): Promise<WorkflowRunResult>;
  confirmCandidate?(input: WorkflowConfirmCandidateInput): Promise<WorkflowActionResult>;
  replayRegulatoryUpdate?(input: WorkflowRegulatoryReplayInput): Promise<WorkflowActionResult>;
  runRecovery(input: {
    threadId: string;
    runId: string;
    rawNotice: string;
    actorRole: DemoRole;
    clarification?: ClarificationResumePayload;
    peerUrls: Record<SupplierId, string>;
    sink: WorkflowEventSink;
  }): Promise<WorkflowRunResult>;
}

/**
 * Strictly read-only contextual Q&A assistant port grounded in authorized CarbonClearUiState.
 * Owned by Gemini 4 Neon Ultra (packages/agents/src/contextual-assistant.ts).
 */
export interface ContextualAssistantPort {
  ask(input: {
    request: AssistantAskRequest;
    state: CarbonClearUiState;
  }): Promise<AssistantAskResponse>;
}

export interface SourcingTriggerInput {
  cnCode: string;
  materialSpec?: string;
  requiredQtyT: number;
  budgetCents: MoneyCents;
  deliveryDeadlineDay: number;
  initialStockT?: number;
  dailyConsumptionT?: number;
  horizonDays?: number;
  destinationRegion?: string;
}

/** Owned by Claude 1 Pro (apps/web/src/state/useCarbonClearRun.ts). */
export interface UseCarbonClearRunReturn {
  state: CarbonClearUiState | null;
  isStreaming: boolean;
  error: string | null;
  pendingInterrupt: PendingInterruptDto | null;
  triggerRecovery: (rawNotice: string, actorRole: DemoRole) => Promise<void>;
  triggerSourcing?: (input: SourcingTriggerInput, actorRole: DemoRole) => Promise<void>;
  submitApproval: (decision: 'APPROVED' | 'REJECTED', reason?: string) => Promise<void>;
  submitClarification: (clarificationText: string) => Promise<void>;
  refreshState: () => Promise<void>;
}
