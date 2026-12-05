import type {
  ConfirmOfferRequest,
  CounterofferRequest,
  PeerQuoteResponse,
  RfqDiscoveryInput,
} from './a2a-contracts.js';
import type {
  AgentTimelineItem,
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
  OfferDto,
  OptimizerResult,
  OrderDto,
  RecoveryWorkflowState,
  RedactedA2aAuditEntry,
  RequestConfig,
  SupplierId,
} from './types.js';

/** Owned by Claude 2 Pro (packages/optimizer). Shared contract governed by Gemini 4 Neon Ultra. */
export interface OptimizerPort {
  evaluateAll(
    offers: OfferDto[],
    request: RequestConfig,
    benchmarkA: BenchmarkOffer,
    nowIso?: string,
  ): OptimizerResult;
  computeInternalBargainTargets(result: OptimizerResult, request: RequestConfig): BargainTarget[];
}

/** Owned by Gemini 4 Neon Ultra (apps/api/src/gateway/policy-gateway.ts). */
export interface PolicyGatewayPort {
  discoverAll(
    rfq: RfqDiscoveryInput,
    peerUrls: Record<SupplierId, string>,
  ): Promise<OfferDto[]>;
  sendCounteroffer(peerUrl: string, input: CounterofferRequest): Promise<PeerQuoteResponse>;
  confirmOffer(peerUrl: string, input: ConfirmOfferRequest): Promise<PeerQuoteResponse>;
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
  getActiveRequest(): RequestConfig;
  getOriginalOrder(orderCode: string): OrderDto;
  markOrderStatus(orderId: string, status: OrderDto['status'], actorId: string): void;
  saveOffers(offers: OfferDto[]): void;
  listOffersForRun(runId: string): OfferDto[];
  upsertRecoveryPlan(plan: {
    id: string;
    runId: string;
    threadId: string;
    requestId: string;
    parentOrderId: string;
    rawNotice: string;
    diagnosis: DiagnosisOutcome | null;
    state: RecoveryWorkflowState;
    revision: number;
    planHash: string | null;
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

/**
 * Core recovery workflow orchestration boundary owned by Gemini 4 Neon Ultra
 * (apps/api/src/orchestrator/recovery-workflow.ts) and called by Claude 1 Pro's AG-UI route.
 */
export interface RecoveryWorkflowPort {
  runRecovery(input: {
    threadId: string;
    runId: string;
    rawNotice: string;
    actorRole: DemoRole;
    clarification?: ClarificationResumePayload;
    peerUrls: Record<SupplierId, string>;
    sink: WorkflowEventSink;
  }): Promise<{
    state: CarbonClearUiState;
    interrupt: PendingInterruptDto | null;
  }>;
}

/** Owned by Claude 1 Pro (apps/web/src/state/useCarbonClearRun.ts). */
export interface UseCarbonClearRunReturn {
  state: CarbonClearUiState | null;
  isStreaming: boolean;
  error: string | null;
  pendingInterrupt: PendingInterruptDto | null;
  triggerRecovery: (rawNotice: string, actorRole: DemoRole) => Promise<void>;
  submitApproval: (decision: 'APPROVED' | 'REJECTED', reason?: string) => Promise<void>;
  submitClarification: (clarificationText: string) => Promise<void>;
  refreshState: () => Promise<void>;
}
