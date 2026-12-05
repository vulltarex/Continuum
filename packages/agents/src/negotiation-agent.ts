import type {
  BargainTarget,
  OfferDto,
  PeerQuoteResponse,
  PolicyGatewayPort,
  SupplierId,
} from '@carbonclear/shared';
import type { LlmClient, LlmMode } from './llm-client.js';

/**
 * LLM Role 2: NegotiationAgent (3 narrow tools: send_counteroffer, request_firm_confirmation, conclude_negotiation).
 * Strictly non-hardcoded across peers B/C/D; max 1 follow-up round in P0.
 * Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
 */
export async function runNegotiationAgent(
  _llm: LlmClient,
  _input: {
    runId: string;
    rfqId: string;
    indicativeOffers: OfferDto[];
    overBudgetTargets: BargainTarget[];
    peerUrls: Record<SupplierId, string>;
    gateway: PolicyGatewayPort;
  },
): Promise<{ responses: PeerQuoteResponse[]; llmCallsUsed: number; mode: LlmMode }> {
  throw new Error('TODO(Gemini 4 Neon Ultra): implement non-hardcoded NegotiationAgent over PolicyGateway');
}
