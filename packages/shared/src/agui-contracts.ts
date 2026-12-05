import type {
  DemoRole,
  DiagnosisOutcome,
  EvaluatedPlan,
  MoneyCents,
  OfferDto,
  OrderDto,
  RecoveryWorkflowState,
  RedactedA2aAuditEntry,
  RequestConfig,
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
  threadId: string;
  runId: string | null;
  planId: string | null;
  revision: number;
  planHash: string | null;
  workflowState: RecoveryWorkflowState;
  activeRole: DemoRole;
  request: RequestConfig;
  initialOrder: OrderDto;
  createdLocalOrders: OrderDto[];
  diagnosis: DiagnosisOutcome | null;
  offers: OfferDto[];
  benchmarkA: EvaluatedPlan | null;
  evaluatedPlans: EvaluatedPlan[];
  winningPlan: EvaluatedPlan | null;
  negotiatedSavingsCents: MoneyCents;
  netEconomicBenefitVsACents: MoneyCents;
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
