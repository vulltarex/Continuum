import type {
  CbamComparisonSummary,
  DemoRole,
  DiagnosisOutcome,
  EvaluatedPlan,
  MoneyCents,
  OfferDto,
  OfferEvaluation,
  OrderDto,
  RecoveryWorkflowState,
  RedactedA2aAuditEntry,
  RequestConfig,
  WorkflowMode,
} from './types.js';

export interface PendingInterruptDto {
  id: string;
  reason: 'hitl_plan_approval' | 'needs_clarification';
  message: string;
  planId?: string;
  revision?: number;
  planHash?: string;
  requiredRole?: DemoRole;
  landedCostCents?: MoneyCents;
  expiresAt?: string;
  missingFields?: string[];
}

export interface AgentTimelineItem {
  id: string;
  timestamp: string;
  step: RecoveryWorkflowState;
  actor: string;
  title: string;
  detail: string;
  status: 'running' | 'done' | 'warn' | 'error';
}

export interface CarbonClearUiState {
  syntheticDataBanner: string;
  llmMode: 'LIVE' | 'REPLAY';
  workflowMode?: WorkflowMode;
  threadId: string;
  runId: string | null;
  planId: string | null;
  revision: number;
  planHash: string | null;
  workflowState: RecoveryWorkflowState;
  activeRole: DemoRole;
  request: RequestConfig;
  initialOrder: OrderDto | null;
  createdLocalOrders: OrderDto[];
  diagnosis: DiagnosisOutcome | null;
  offers: OfferDto[];
  offerEvaluations?: OfferEvaluation[];
  benchmarkA: EvaluatedPlan | null;
  evaluatedPlans: EvaluatedPlan[];
  winningPlan: EvaluatedPlan | null;
  cbamComparison?: CbamComparisonSummary | null;
  noFeasibleReason?: string | null;
  negotiatedSavingsCents: MoneyCents;
  netEconomicBenefitVsACents: MoneyCents | null;
  expiresAt: string | null;
  pendingInterrupt: PendingInterruptDto | null;
  timeline: AgentTimelineItem[];
  a2aTranscript: RedactedA2aAuditEntry[];
}

export interface HitlResumePayload {
  decision: 'APPROVED' | 'REJECTED';
  idempotencyKey: string;
  actorId: string;
  actorRole: DemoRole;
  expectedRevision: number;
  expectedPlanHash: string;
  reason?: string;
}

export interface ClarificationResumePayload {
  clarificationText: string;
  confirmedReleasedQtyT: number;
  releaseReference: string;
}

export interface AssistantMessageTurn {
  role: 'user' | 'assistant';
  content: string;
  timestamp?: string;
}

export interface AssistantAskRequest {
  threadId: string;
  question: string;
  history?: AssistantMessageTurn[];
  focusedOfferId?: string | null;
  focusedPlanKey?: string | null;
}

export interface AssistantCitation {
  kind: 'order' | 'offer' | 'plan' | 'audit' | 'request';
  id: string;
  label: string;
}

export interface AssistantAskResponse {
  answer: string;
  citations: AssistantCitation[];
  readOnly: true;
  mode: 'LIVE' | 'REPLAY' | 'DEGRADED_FALLBACK';
  generatedAt: string;
  unavailableFacts?: string[];
}
