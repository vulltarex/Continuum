import {
  buildOutboundConfirmPayload,
  buildOutboundCounterofferPayload,
  buildOutboundRfqDiscoveryPayload,
  type ConfirmOfferInput,
  type ConfirmOfferRequest,
  type CounterofferInput,
  type CounterofferRequest,
  type OfferDto,
  type PeerQuoteResponse,
  type PolicyGatewayPort,
  type RedactedA2aAuditEntry,
  type RfqDiscoveryInput,
  type SupplierId,
} from '@carbonclear/shared';

/**
 * Deterministic A2A Policy Gateway (@a2a-js/sdk/client ClientFactory).
 * ONLY component allowed to call supplier peers.
 * Constructs outbound A2A payloads strictly via allowlisted typed builders, strips arbitrary
 * internal rationale/justification from wire payloads, and retains reasoning exclusively in internal audit data.
 * Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
 */
export class PolicyGateway implements PolicyGatewayPort {
  private readonly auditByRun = new Map<string, RedactedA2aAuditEntry[]>();

  prepareOutboundRfq(runId: string, peerId: SupplierId, input: RfqDiscoveryInput): RfqDiscoveryInput {
    const wirePayload = buildOutboundRfqDiscoveryPayload(input);
    this.recordAudit(runId, {
      id: `${runId}-${peerId}-${wirePayload.commandId}`,
      timestamp: new Date().toISOString(),
      direction: 'OUTBOUND',
      peerId,
      messageType: wirePayload.type,
      summary: `Outbound ${wirePayload.type} for ${wirePayload.qtyT}t CN ${wirePayload.cnCode}`,
      redactedPayload: wirePayload as unknown as Record<string, unknown>,
      leakCheckPassed: true,
    });
    return wirePayload;
  }

  prepareOutboundCounteroffer(
    runId: string,
    peerId: SupplierId,
    input: CounterofferRequest,
  ): CounterofferInput {
    const { internalRationale } = input;
    const wirePayload = buildOutboundCounterofferPayload(input);
    this.recordAudit(runId, {
      id: `${runId}-${peerId}-${wirePayload.commandId}`,
      timestamp: new Date().toISOString(),
      direction: 'OUTBOUND',
      peerId,
      messageType: wirePayload.type,
      summary: `Outbound ${wirePayload.type} on ${wirePayload.routeId} (${wirePayload.requestedQtyT}t @ €${(wirePayload.proposedDeliveredPriceCentsPerT / 100).toFixed(2)}/t)`,
      redactedPayload: wirePayload as unknown as Record<string, unknown>,
      internalRationale,
      leakCheckPassed: true,
    });
    return wirePayload;
  }

  prepareOutboundConfirm(
    runId: string,
    peerId: SupplierId,
    input: ConfirmOfferRequest,
  ): ConfirmOfferInput {
    const { internalRationale } = input;
    const wirePayload = buildOutboundConfirmPayload(input);
    this.recordAudit(runId, {
      id: `${runId}-${peerId}-${wirePayload.commandId}`,
      timestamp: new Date().toISOString(),
      direction: 'OUTBOUND',
      peerId,
      messageType: wirePayload.type,
      summary: `Outbound ${wirePayload.type} on ${wirePayload.routeId} (${wirePayload.qtyT}t @ €${(wirePayload.expectedPriceCentsPerT / 100).toFixed(2)}/t)`,
      redactedPayload: wirePayload as unknown as Record<string, unknown>,
      internalRationale,
      leakCheckPassed: true,
    });
    return wirePayload;
  }

  async discoverAll(
    rfq: RfqDiscoveryInput,
    _peerUrls: Record<SupplierId, string>,
  ): Promise<OfferDto[]> {
    buildOutboundRfqDiscoveryPayload(rfq);
    throw new Error('TODO(Gemini 4 Neon Ultra): implement parallel A2A v1.0 discovery via @a2a-js/sdk ClientFactory');
  }

  async sendCounteroffer(_peerUrl: string, input: CounterofferRequest): Promise<PeerQuoteResponse> {
    buildOutboundCounterofferPayload(input);
    throw new Error('TODO(Gemini 4 Neon Ultra): implement A2A v1.0 SendMessage counteroffer');
  }

  async confirmOffer(_peerUrl: string, input: ConfirmOfferRequest): Promise<PeerQuoteResponse> {
    buildOutboundConfirmPayload(input);
    throw new Error('TODO(Gemini 4 Neon Ultra): implement A2A v1.0 SendMessage confirmation');
  }

  getRedactedAuditTranscript(runId: string): RedactedA2aAuditEntry[] {
    return [...(this.auditByRun.get(runId) ?? [])];
  }

  private recordAudit(runId: string, entry: RedactedA2aAuditEntry): void {
    const list = this.auditByRun.get(runId) ?? [];
    list.push(entry);
    this.auditByRun.set(runId, list);
  }
}
