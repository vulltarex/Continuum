import type {
  ConfirmOfferInput,
  CounterofferInput,
  PeerQuoteResponse,
  RfqDiscoveryInput,
} from './a2a-contracts.js';
import type { CarbonClearUiState, PendingInterruptDto } from './agui-contracts.js';
import type {
  BargainTarget,
  BenchmarkOffer,
  DemoRole,
  DiagnosisOutcome,
  OfferDto,
  OptimizerResult,
  OrderDto,
  RedactedA2aAuditEntry,
  RequestConfig,
  SupplierId,
} from './types.js';

export interface OptimizerPort {
  evaluateAll(
    offers: OfferDto[],
    request: RequestConfig,
    benchmarkA: BenchmarkOffer,
    nowIso?: string,
  ): OptimizerResult;
  computeInternalBargainTargets(result: OptimizerResult, request: RequestConfig): BargainTarget[];
}

export interface PolicyGatewayPort {
  discoverAll(
    rfq: RfqDiscoveryInput,
    peerUrls: Record<SupplierId, string>,
  ): Promise<OfferDto[]>;
  sendCounteroffer(peerUrl: string, input: CounterofferInput): Promise<PeerQuoteResponse>;
  confirmOffer(peerUrl: string, input: ConfirmOfferInput): Promise<PeerQuoteResponse>;
  getRedactedAuditTranscript(runId: string): RedactedA2aAuditEntry[];
}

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
