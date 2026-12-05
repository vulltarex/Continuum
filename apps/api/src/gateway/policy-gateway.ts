import { randomUUID } from 'node:crypto';
import {
  Role,
  type Message,
  type Part,
  type SendMessageRequest,
  type SendMessageResult,
} from '@a2a-js/sdk';
import { ClientFactory, type Client } from '@a2a-js/sdk/client';
import {
  buildOutboundConfirmPayload,
  buildOutboundCounterofferPayload,
  buildOutboundEvidenceRequestPayload,
  buildOutboundRfqDiscoveryPayload,
  ComplianceEvidenceResponsePayloadSchema,
  InboundDiscoveryResponseSchema,
  QuoteResponsePayloadSchema,
  type ComplianceEvidenceRequest,
  type ComplianceEvidenceRequestInput,
  type ConfirmOfferInput,
  type ConfirmOfferRequest,
  type CounterofferInput,
  type CounterofferRequest,
  type DiscoveryOutcome,
  type GatewayConfirmCommand,
  type GatewayCounterofferCommand,
  type GatewayEvidenceRequestCommand,
  type OfferDto,
  type PeerComplianceEvidenceResponse,
  type PeerDiscoveryError,
  type PeerQuoteResponse,
  type PolicyGatewayPort,
  type QuoteNoOfferPayload,
  type RedactedA2aAuditEntry,
  type RfqDiscoveryInput,
  type SupplierId,
  type TrustedDiscoveryRequest,
} from '@carbonclear/shared';
import { mapIndicativePayloadToOffers, TrustedOfferRegistry } from './offer-registry.js';

export interface PolicyGatewayOptions {
  /** Per-peer A2A HTTP timeout in milliseconds. Default: 8000 ms. */
  timeoutMs?: number;
  /** Optional custom ClientFactory (defaults to standard @a2a-js/sdk/client ClientFactory). */
  clientFactory?: ClientFactory;
}

const DEFAULT_A2A_TIMEOUT_MS = 8_000;

function extractDataPartFromParts(parts: Part[] | undefined): unknown {
  if (!parts) return undefined;
  for (const part of parts) {
    if (part.content?.$case === 'data') {
      return part.content.value;
    }
    if (part.content?.$case === 'text') {
      try {
        return JSON.parse(part.content.value);
      } catch {
        // ignore non-JSON text
      }
    }
  }
  return undefined;
}

function extractA2aResponseData(result: SendMessageResult): unknown {
  if ('parts' in result && Array.isArray(result.parts)) {
    const data = extractDataPartFromParts((result as Message).parts);
    if (data !== undefined) return data;
  }
  if ('status' in result && result.status?.message) {
    const data = extractDataPartFromParts(result.status.message.parts);
    if (data !== undefined) return data;
  }
  if ('artifacts' in result && Array.isArray(result.artifacts)) {
    for (const artifact of result.artifacts) {
      const data = extractDataPartFromParts(artifact.parts);
      if (data !== undefined) return data;
    }
  }
  throw new Error('A2A_INVALID_RESPONSE: peer reply contained no structured JSON data part');
}

function buildA2aSendMessageRequest(contextId: string, wirePayload: Record<string, unknown>): SendMessageRequest {
  return {
    tenant: '',
    message: {
      messageId: randomUUID(),
      contextId,
      taskId: '',
      role: Role.ROLE_USER,
      parts: [
        {
          content: { $case: 'data', value: wirePayload },
          mediaType: 'application/json',
          filename: '',
          metadata: undefined,
        },
      ],
      metadata: undefined,
      extensions: [],
      referenceTaskIds: [],
    },
    configuration: {
      acceptedOutputModes: ['application/json'],
      taskPushNotificationConfig: undefined,
      returnImmediately: false,
    },
    metadata: undefined,
  };
}

/**
 * Deterministic A2A v1.0 Policy Gateway (@a2a-js/sdk/client ClientFactory).
 * ONLY component allowed to call supplier peers.
 *
 * Security guarantees:
 * 1. Outbound discovery payloads are constructed exclusively from server-trusted RequestConfig.
 * 2. Outbound counteroffer & confirm payloads resolve supplierId, rfqId, offerId, offerRevision,
 *    routeId, and sourcePeerUrl exclusively from TrustedOfferRegistry — arbitrary LLM-crafted
 *    offer IDs/text are rejected with POLICY_LEAK_BLOCKED.
 * 3. Every outbound wire payload passes strict allowlisted Zod validation + semantic leak checks;
 *    internalRationale is retained strictly inside internal audit entries and NEVER leaves on the wire.
 *
 * Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
 */
export class PolicyGateway implements PolicyGatewayPort {
  private readonly auditByRun = new Map<string, RedactedA2aAuditEntry[]>();
  private readonly offerRegistry = new TrustedOfferRegistry();
  private readonly clientCache = new Map<string, Promise<Client>>();
  private readonly clientFactory: ClientFactory;
  private readonly timeoutMs: number;

  constructor(options: PolicyGatewayOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_A2A_TIMEOUT_MS;
    this.clientFactory = options.clientFactory ?? new ClientFactory();
  }

  registerTrustedOffers(runId: string, offers: OfferDto[]): void {
    this.offerRegistry.register(runId, offers);
  }

  getTrustedOffers(runId: string): OfferDto[] {
    return this.offerRegistry.list(runId);
  }

  getTrustedOffer(runId: string, offerId: string): OfferDto | undefined {
    return this.offerRegistry.get(runId, offerId);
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

  prepareOutboundEvidenceRequest(
    runId: string,
    peerId: SupplierId,
    input: ComplianceEvidenceRequest,
  ): ComplianceEvidenceRequestInput {
    const { internalRationale } = input;
    const wirePayload = buildOutboundEvidenceRequestPayload(input);
    this.recordAudit(runId, {
      id: `${runId}-${peerId}-${wirePayload.commandId}`,
      timestamp: new Date().toISOString(),
      direction: 'OUTBOUND',
      peerId,
      messageType: wirePayload.type,
      summary: `Outbound ${wirePayload.type} for lot ${wirePayload.lotId} (${wirePayload.requestedEvidenceTypes.join(', ')})`,
      redactedPayload: wirePayload as unknown as Record<string, unknown>,
      internalRationale,
      leakCheckPassed: true,
    });
    return wirePayload;
  }

  /**
   * Executes parallel A2A v1.0 discovery across pre-qualified supplier peers (B, C, D)
   * using ONLY server-trusted RequestConfig fields.
   */
  async discoverAll(
    input: TrustedDiscoveryRequest,
    peerUrls: Record<SupplierId, string>,
  ): Promise<DiscoveryOutcome> {
    const rfqId = input.rfqId ?? `rfq-${input.runId}`;
    const qtyT = input.qtyT ?? input.request.requiredQtyT;
    const entries = Object.entries(peerUrls) as Array<[SupplierId, string]>;

    const offers: OfferDto[] = [];
    const noOfferResponses: QuoteNoOfferPayload[] = [];
    const errors: PeerDiscoveryError[] = [];

    const results = await Promise.allSettled(
      entries.map(async ([supplierId, peerUrl]) => {
        const commandId = `cmd-${randomUUID()}`;
        const wirePayload = this.prepareOutboundRfq(input.runId, supplierId, {
          type: 'rfq.discovery',
          commandId,
          rfqId,
          cnCode: input.request.cnCode,
          materialSpec: input.request.materialSpec,
          qtyT,
          deliveryWindow: { maxEtaDay: input.request.deliveryDeadlineDay },
          destinationRegion: input.request.destinationRegion,
          nonBinding: true,
        });

        const rawResponse = await this.sendA2aJsonMessage(
          peerUrl,
          rfqId,
          wirePayload as unknown as Record<string, unknown>,
        );
        const parsed = InboundDiscoveryResponseSchema.parse(rawResponse);

        if (parsed.supplierId !== supplierId) {
          throw new Error(
            `PEER_IDENTITY_MISMATCH: expected supplierId="${supplierId}" from ${peerUrl}, got "${parsed.supplierId}"`,
          );
        }
        if (parsed.rfqId !== rfqId) {
          throw new Error(
            `PEER_RFQ_MISMATCH: expected rfqId="${rfqId}" from ${peerUrl}, got "${parsed.rfqId}"`,
          );
        }

        const nowIso = new Date().toISOString();
        if (parsed.type === 'quote.no_offer') {
          this.recordAudit(input.runId, {
            id: `${input.runId}-${supplierId}-in-${commandId}`,
            timestamp: nowIso,
            direction: 'INBOUND',
            peerId: supplierId,
            messageType: parsed.type,
            summary: `Inbound ${parsed.type} (${parsed.reasonCode}) from Peer ${supplierId}`,
            redactedPayload: parsed as unknown as Record<string, unknown>,
            leakCheckPassed: true,
          });
          return { kind: 'no_offer' as const, supplierId, payload: parsed };
        }

        const mappedOffers = mapIndicativePayloadToOffers(input.runId, peerUrl, parsed, nowIso);
        this.offerRegistry.register(input.runId, mappedOffers);

        this.recordAudit(input.runId, {
          id: `${input.runId}-${supplierId}-in-${commandId}`,
          timestamp: nowIso,
          direction: 'INBOUND',
          peerId: supplierId,
          messageType: parsed.type,
          summary: `Inbound ${parsed.type}: ${mappedOffers.length} route(s) from ${parsed.supplierName ?? `Peer ${supplierId}`}`,
          redactedPayload: parsed as unknown as Record<string, unknown>,
          leakCheckPassed: true,
        });

        return { kind: 'indicative' as const, supplierId, offers: mappedOffers };
      }),
    );

    results.forEach((settled, idx) => {
      const [supplierId, peerUrl] = entries[idx]!;
      if (settled.status === 'fulfilled') {
        if (settled.value.kind === 'no_offer') {
          noOfferResponses.push(settled.value.payload);
        } else {
          offers.push(...settled.value.offers);
        }
      } else {
        const message =
          settled.reason instanceof Error ? settled.reason.message : String(settled.reason);
        errors.push({ supplierId, peerUrl, error: message });
      }
    });

    offers.sort((a, b) => {
      const bySupplier = a.supplierId.localeCompare(b.supplierId);
      if (bySupplier !== 0) return bySupplier;
      const byRoute = a.routeId.localeCompare(b.routeId);
      if (byRoute !== 0) return byRoute;
      return a.id.localeCompare(b.id);
    });

    return { rfqId, offers, noOfferResponses, errors };
  }

  /**
   * Sends a non-binding A2A v1.0 counteroffer to the peer owning cmd.offerId.
   * Resolves supplierId, rfqId, offerRevision, routeId, and sourcePeerUrl exclusively
   * from TrustedOfferRegistry; throws POLICY_LEAK_BLOCKED on unregistered offer IDs.
   */
  async sendCounteroffer(cmd: GatewayCounterofferCommand): Promise<PeerQuoteResponse> {
    const trustedOffer = this.offerRegistry.require(cmd.runId, cmd.offerId);
    const commandId = `cmd-${randomUUID()}`;

    const wirePayload = this.prepareOutboundCounteroffer(cmd.runId, trustedOffer.supplierId, {
      type: 'quote.counteroffer',
      commandId,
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

    const rawResponse = await this.sendA2aJsonMessage(
      trustedOffer.sourcePeerUrl,
      trustedOffer.rfqId,
      wirePayload as unknown as Record<string, unknown>,
    );
    const parsed = QuoteResponsePayloadSchema.parse(rawResponse);
    this.assertInboundQuoteIdentity(trustedOffer, parsed);

    const nowIso = new Date().toISOString();
    this.recordAudit(cmd.runId, {
      id: `${cmd.runId}-${trustedOffer.supplierId}-in-${commandId}`,
      timestamp: nowIso,
      direction: 'INBOUND',
      peerId: trustedOffer.supplierId,
      messageType: parsed.type,
      summary: `Inbound ${parsed.decision} on ${parsed.routeId} (${parsed.qtyT}t @ €${(parsed.deliveredPriceCentsPerT / 100).toFixed(2)}/t, rev ${parsed.offerRevision})`,
      redactedPayload: parsed as unknown as Record<string, unknown>,
      leakCheckPassed: true,
    });

    this.offerRegistry.applyPeerResponse({
      runId: cmd.runId,
      existing: trustedOffer,
      response: parsed,
      outboundEventType: 'COUNTEROFFER_SENT',
      requestedQtyT: cmd.requestedQtyT,
      requestedPriceCentsPerT: cmd.proposedDeliveredPriceCentsPerT,
      nowIso,
    });

    return parsed;
  }

  /**
   * Sends a route- and quantity-specific A2A v1.0 firm confirmation request.
   * Resolves all routing & identity metadata exclusively from TrustedOfferRegistry.
   */
  async confirmOffer(cmd: GatewayConfirmCommand): Promise<PeerQuoteResponse> {
    const trustedOffer = this.offerRegistry.require(cmd.runId, cmd.offerId);
    const commandId = `cmd-${randomUUID()}`;

    const wirePayload = this.prepareOutboundConfirm(cmd.runId, trustedOffer.supplierId, {
      type: 'quote.confirm',
      commandId,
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

    const rawResponse = await this.sendA2aJsonMessage(
      trustedOffer.sourcePeerUrl,
      trustedOffer.rfqId,
      wirePayload as unknown as Record<string, unknown>,
    );
    const parsed = QuoteResponsePayloadSchema.parse(rawResponse);
    this.assertInboundQuoteIdentity(trustedOffer, parsed);

    const nowIso = new Date().toISOString();
    this.recordAudit(cmd.runId, {
      id: `${cmd.runId}-${trustedOffer.supplierId}-in-${commandId}`,
      timestamp: nowIso,
      direction: 'INBOUND',
      peerId: trustedOffer.supplierId,
      messageType: parsed.type,
      summary: `Inbound ${parsed.decision} confirmation on ${parsed.routeId} (${parsed.qtyT}t @ €${(parsed.deliveredPriceCentsPerT / 100).toFixed(2)}/t, rev ${parsed.offerRevision})`,
      redactedPayload: parsed as unknown as Record<string, unknown>,
      leakCheckPassed: true,
    });

    this.offerRegistry.applyPeerResponse({
      runId: cmd.runId,
      existing: trustedOffer,
      response: parsed,
      outboundEventType: 'CONFIRM_REQUESTED',
      requestedQtyT: cmd.qtyT,
      requestedPriceCentsPerT: cmd.expectedPriceCentsPerT,
      nowIso,
    });

    return parsed;
  }

  /**
   * Sends a non-binding A2A v1.0 compliance.evidence_request to the peer owning cmd.offerId.
   * Resolves supplierId, rfqId, offerRevision, lotId, and sourcePeerUrl exclusively from
   * TrustedOfferRegistry; rejects unregistered offer IDs with POLICY_LEAK_BLOCKED.
   */
  async requestComplianceEvidence(
    cmd: GatewayEvidenceRequestCommand,
  ): Promise<PeerComplianceEvidenceResponse> {
    const trustedOffer = this.offerRegistry.require(cmd.runId, cmd.offerId);
    const commandId = `cmd-${randomUUID()}`;

    const wirePayload = this.prepareOutboundEvidenceRequest(cmd.runId, trustedOffer.supplierId, {
      type: 'compliance.evidence_request',
      commandId,
      rfqId: trustedOffer.rfqId,
      offerId: trustedOffer.id,
      offerRevision: trustedOffer.revision,
      lotId: trustedOffer.lotId,
      cnCode: cmd.cnCode,
      requestedEvidenceTypes: cmd.requestedEvidenceTypes,
      nonBinding: true,
      internalRationale: cmd.internalRationale,
    });

    const rawResponse = await this.sendA2aJsonMessage(
      trustedOffer.sourcePeerUrl,
      trustedOffer.rfqId,
      wirePayload as unknown as Record<string, unknown>,
    );
    const parsed = ComplianceEvidenceResponsePayloadSchema.parse(rawResponse);
    this.assertInboundEvidenceIdentity(trustedOffer, parsed);

    const nowIso = new Date().toISOString();
    this.recordAudit(cmd.runId, {
      id: `${cmd.runId}-${trustedOffer.supplierId}-in-${commandId}`,
      timestamp: nowIso,
      direction: 'INBOUND',
      peerId: trustedOffer.supplierId,
      messageType: parsed.type,
      summary: `Inbound ${parsed.type} (${parsed.decision}, ${parsed.evidenceBundle.length} doc(s)) for lot ${parsed.lotId}`,
      redactedPayload: parsed as unknown as Record<string, unknown>,
      leakCheckPassed: true,
    });

    if (parsed.evidenceBundle.length > 0) {
      this.offerRegistry.attachComplianceEvidence(cmd.runId, trustedOffer.id, parsed.evidenceBundle);
    }

    return parsed;
  }

  getRedactedAuditTranscript(runId: string): RedactedA2aAuditEntry[] {
    return [...(this.auditByRun.get(runId) ?? [])];
  }

  private async getOrCreateClient(peerUrl: string): Promise<Client> {
    const normalized = peerUrl.replace(/\/+$/, '');
    let pending = this.clientCache.get(normalized);
    if (!pending) {
      pending = this.clientFactory.createFromUrl(normalized).catch((err) => {
        this.clientCache.delete(normalized);
        throw err;
      });
      this.clientCache.set(normalized, pending);
    }
    return pending;
  }

  private async sendA2aJsonMessage(
    peerUrl: string,
    contextId: string,
    wirePayload: Record<string, unknown>,
  ): Promise<unknown> {
    const client = await this.getOrCreateClient(peerUrl);
    const request = buildA2aSendMessageRequest(contextId, wirePayload);
    const result = await client.sendMessage(request, {
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    return extractA2aResponseData(result);
  }

  private assertInboundQuoteIdentity(expected: OfferDto, response: PeerQuoteResponse): void {
    if (
      response.supplierId !== expected.supplierId ||
      response.rfqId !== expected.rfqId ||
      response.offerId !== expected.id ||
      response.routeId !== expected.routeId
    ) {
      throw new Error(
        `PEER_RESPONSE_MISMATCH: expected (${expected.supplierId}, ${expected.rfqId}, ${expected.id}, ${expected.routeId}), got (${response.supplierId}, ${response.rfqId}, ${response.offerId}, ${response.routeId})`,
      );
    }
  }

  private assertInboundEvidenceIdentity(
    expected: OfferDto,
    response: PeerComplianceEvidenceResponse,
  ): void {
    if (
      response.supplierId !== expected.supplierId ||
      response.rfqId !== expected.rfqId ||
      response.offerId !== expected.id ||
      response.lotId !== expected.lotId
    ) {
      throw new Error(
        `PEER_EVIDENCE_MISMATCH: expected (${expected.supplierId}, ${expected.rfqId}, ${expected.id}, ${expected.lotId}), got (${response.supplierId}, ${response.rfqId}, ${response.offerId}, ${response.lotId})`,
      );
    }
  }

  private recordAudit(runId: string, entry: RedactedA2aAuditEntry): void {
    const list = this.auditByRun.get(runId) ?? [];
    list.push(entry);
    this.auditByRun.set(runId, list);
  }
}
