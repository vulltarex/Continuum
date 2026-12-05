import {
  assertNoOutboundPolicyLeak,
  ConfirmOfferInput,
  CounterofferInput,
  OfferDto,
  PeerQuoteResponse,
  PolicyGatewayPort,
  RedactedA2aAuditEntry,
  RfqDiscoveryInput,
  SupplierId,
} from '@carbonclear/shared';

/**
 * Deterministic A2A Policy Gateway (@a2a-js/sdk/client ClientFactory).
 * ONLY component allowed to call supplier peers; enforces strict Zod allowlists & anti-leak assertions.
 * Owned by Dev 2 (Issue #3).
 */
export class PolicyGateway implements PolicyGatewayPort {
  async discoverAll(
    rfq: RfqDiscoveryInput,
    _peerUrls: Record<SupplierId, string>,
  ): Promise<OfferDto[]> {
    assertNoOutboundPolicyLeak(rfq);
    throw new Error('TODO(Issue #3 · Dev 2): implement parallel A2A v1.0 discovery via ClientFactory');
  }

  async sendCounteroffer(_peerUrl: string, input: CounterofferInput): Promise<PeerQuoteResponse> {
    assertNoOutboundPolicyLeak(input);
    throw new Error('TODO(Issue #3 · Dev 2): implement A2A v1.0 SendMessage counteroffer');
  }

  async confirmOffer(_peerUrl: string, input: ConfirmOfferInput): Promise<PeerQuoteResponse> {
    assertNoOutboundPolicyLeak(input);
    throw new Error('TODO(Issue #3 · Dev 2): implement A2A v1.0 SendMessage confirmation');
  }

  getRedactedAuditTranscript(_runId: string): RedactedA2aAuditEntry[] {
    return [];
  }
}
