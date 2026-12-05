import {
  buildOutboundConfirmPayload,
  buildOutboundCounterofferPayload,
  buildOutboundRfqDiscoveryPayload,
  type ConfirmOfferInput,
  type ConfirmOfferRequest,
  type CounterofferInput,
  type CounterofferRequest,
  type DiscoveryOutcome,
  type GatewayConfirmCommand,
  type GatewayCounterofferCommand,
  type OfferDto,
  type PeerQuoteResponse,
  type PolicyGatewayPort,
  type RedactedA2aAuditEntry,
  type RfqDiscoveryInput,
  type SupplierId,
  type TrustedDiscoveryRequest,
} from '@carbonclear/shared';

/**
 * Deterministic A2A Policy Gateway (@a2a-js/sdk/client ClientFactory).
 * ONLY component allowed to call supplier peers.
 * Constructs outbound A2A payloads strictly via allowlisted typed builders from trusted server state,
 * strips arbitrary internal rationale/justification from wire payloads, and retains reasoning
 * exclusively in internal audit data.
 * Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
 */
export class PolicyGateway implements PolicyGatewayPort {
  private readonly auditByRun = new Map<string, RedactedA2aAuditEntry[]>();
  private readonly trustedOffersByRun = new Map<string, Map<string, OfferDto>>();

  registerTrustedOffers(runId: string, offers: OfferDto[]): void {
    const byId = this.trustedOffersByRun.get(runId) ?? new Map<string, OfferDto>();
    for (const offer of offers) {
      byId.set(offer.id, offer);
    }
    this.trustedOffersByRun.set(runId, byId);
  }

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
    input: TrustedDiscoveryRequest,
    _peerUrls: Record<SupplierId, string>,
  ): Promise<DiscoveryOutcome> {
    buildOutboundRfqDiscoveryPayload({
      type: 'rfq.discovery',
      commandId: `cmd-${input.runId}-discovery`,
      rfqId: input.rfqId ?? `rfq-${input.runId}`,
      cnCode: input.request.cnCode,
      materialSpec: input.request.materialSpec,
      qtyT: input.qtyT ?? input.request.requiredQtyT,
      deliveryWindow: { maxEtaDay: input.request.deliveryDeadlineDay },
      destinationRegion: input.request.destinationRegion,
      nonBinding: true,
    });
    throw new Error('TODO(Gemini 4 Neon Ultra — Issue #8): implement parallel A2A v1.0 discovery via @a2a-js/sdk ClientFactory');
  }

  async sendCounteroffer(cmd: GatewayCounterofferCommand): Promise<PeerQuoteResponse> {
    const trustedOffer = this.trustedOffersByRun.get(cmd.runId)?.get(cmd.offerId);
    if (!trustedOffer) {
      throw new Error(`POLICY_LEAK_BLOCKED: UNREGISTERED_OFFER_ID "${cmd.offerId}" for run "${cmd.runId}"`);
    }
    buildOutboundCounterofferPayload({
      type: 'quote.counteroffer',
      commandId: `cmd-${cmd.runId}-counter-${trustedOffer.revision}`,
      rfqId: trustedOffer.rfqId,
      offerId: trustedOffer.id,
      offerRevision: trustedOffer.revision,
      routeId: trustedOffer.routeId,
      requestedQtyT: cmd.requestedQtyT,
      proposedDeliveredPriceCentsPerT: cmd.proposedDeliveredPriceCentsPerT,
      proposedConditions: cmd.proposedConditions,
      nonBinding: true,
      internalRationale: cmd.internalRationale,
    });
    throw new Error('TODO(Gemini 4 Neon Ultra — Issue #8): implement A2A v1.0 SendMessage counteroffer');
  }

  async confirmOffer(cmd: GatewayConfirmCommand): Promise<PeerQuoteResponse> {
    const trustedOffer = this.trustedOffersByRun.get(cmd.runId)?.get(cmd.offerId);
    if (!trustedOffer) {
      throw new Error(`POLICY_LEAK_BLOCKED: UNREGISTERED_OFFER_ID "${cmd.offerId}" for run "${cmd.runId}"`);
    }
    buildOutboundConfirmPayload({
      type: 'quote.confirm',
      commandId: `cmd-${cmd.runId}-confirm-${trustedOffer.revision}`,
      rfqId: trustedOffer.rfqId,
      offerId: trustedOffer.id,
      offerRevision: trustedOffer.revision,
      routeId: trustedOffer.routeId,
      qtyT: cmd.qtyT,
      expectedPriceCentsPerT: cmd.expectedPriceCentsPerT,
      proposedConditions: cmd.proposedConditions,
      dispatchAfterHumanApproval: true,
      internalRationale: cmd.internalRationale,
    });
    throw new Error('TODO(Gemini 4 Neon Ultra — Issue #8): implement A2A v1.0 SendMessage confirmation');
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
