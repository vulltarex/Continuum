import type {
  DiscoveryOutcome,
  GatewayConfirmCommand,
  GatewayCounterofferCommand,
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
  DemoRole,
  DiagnosisOutcome,
  EvaluatedPlan,
  MoneyCents,
  OfferDto,
  OptimizerResult,
  OrderDto,
  RecoveryWorkflowState,
  RedactedA2aAuditEntry,
  RequestConfig,
  SupplierId,
  WorkflowMode,
} from './types.js';

/** Owned by Claude 2 Pro (packages/optimizer). Shared contract governed by Gemini 4 Neon Ultra. */
export interface OptimizerPort {
  evaluateAll(
    offers: OfferDto[],
    request: RequestConfig,
    benchmarkA?: BenchmarkOffer | null,
    nowIso?: string,
  ): OptimizerResult;
  computeInternalBargainTargets(result: OptimizerResult, request: RequestConfig): BargainTarget[];
}

/** Owned by Gemini 4 Neon Ultra (apps/api/src/gateway/policy-gateway.ts). */
export interface PolicyGatewayPort {
  discoverAll(
    input: TrustedDiscoveryRequest,
    peerUrls: Record<SupplierId, string>,
  ): Promise<DiscoveryOutcome>;
  sendCounteroffer(cmd: GatewayCounterofferCommand): Promise<PeerQuoteResponse>;
  confirmOffer(cmd: GatewayConfirmCommand): Promise<PeerQuoteResponse>;
  registerTrustedOffers(runId: string, offers: OfferDto[]): void;
  getRedactedAuditTranscript(runId: string): RedactedA2aAuditEntry[];
}

/** Owned by Gemini 4 Neon Ultra (packages/agents). */
export interface AgentRuntimePort {
  diagnoseIncident(input: {
    rawNotice: string;
    order: OrderDto;
    request: RequestConfig;
  }): Promise<DiagnosisOutcome>;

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

/**
 * Persistence boundary implemented by Claude 1 Pro (apps/api/src/db/repository.ts)
 * and consumed by Gemini 4 Neon Ultra's workflow orchestrator without direct SQLite coupling.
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
    metrics: Record<string, unknown> | null;
    expiresAt: string | null;
  }): void;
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
  clarification?: ClarificationResumePayload;
  peerUrls: Record<SupplierId, string>;
  sink: WorkflowEventSink;
}

export interface WorkflowRunResult {
  state: CarbonClearUiState;
  interrupt: PendingInterruptDto | null;
}

/**
 * Core shared recovery & sourcing workflow orchestration boundary owned by Gemini 4 Neon Ultra
 * (apps/api/src/orchestrator/recovery-workflow.ts) and called by Claude 1 Pro's AG-UI route.
 */
export interface RecoveryWorkflowPort {
  runWorkflow?(input: WorkflowRunInput): Promise<WorkflowRunResult>;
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
