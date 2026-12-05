import type {
  EvidenceDocument,
  MoneyCents,
  OfferConfirmationBinding,
  OfferDto,
  OfferNegotiationEvent,
  OfferOriginMetadata,
  PeerQuoteResponse,
  QuoteIndicativePayload,
} from '@carbonclear/shared';

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * Derives strictly factual OfferOriginMetadata from supplier A2A responses.
 * Never fabricates missing country names, mill identifiers, or separate transport cost breakdowns.
 */
export function buildOfferOriginMetadata(
  payload: QuoteIndicativePayload,
  option: QuoteIndicativePayload['options'][number],
): OfferOriginMetadata {
  const evidence = option.cbamEvidenceRef ?? {};
  const supplierName = payload.supplierName ?? `Supplier Peer ${payload.supplierId}`;
  const originText =
    readOptionalString(evidence, 'origin') ??
    readOptionalString(evidence, 'note') ??
    (option.cbamEvidenceStatus === 'EU_FREE_CIRCULATION'
      ? 'EU Free Circulation'
      : option.cbamEvidenceStatus === 'VERIFIED_SIMULATED'
        ? 'Non-EU (Verified Simulated CBAM Evidence)'
        : 'Non-EU (Default Unverified CBAM Values)');

  const priceIncludesTransport = option.priceIncludesTransport ?? true;
  const pricingBasisLabel = priceIncludesTransport
    ? 'Delivered price (transport included; separate freight not independently quoted)'
    : 'Ex-works / transport quoted separately';

  const metadata: OfferOriginMetadata = {
    supplierName,
    originSummary: originText,
    priceIncludesTransport,
    independentTransportCentsPerT: null,
    pricingBasisLabel,
  };

  const country = readOptionalString(evidence, 'country');
  if (country) metadata.country = country;
  const supplierRegistrationCountry = readOptionalString(evidence, 'supplierRegistrationCountry');
  if (supplierRegistrationCountry) metadata.supplierRegistrationCountry = supplierRegistrationCountry;
  const shipmentOriginCountry = readOptionalString(evidence, 'shipmentOriginCountry');
  if (shipmentOriginCountry) metadata.shipmentOriginCountry = shipmentOriginCountry;
  const customsOriginCountry = readOptionalString(evidence, 'customsOriginCountry');
  if (customsOriginCountry) metadata.customsOriginCountry = customsOriginCountry;
  const meltAndPourCountry = readOptionalString(evidence, 'meltAndPourCountry');
  if (meltAndPourCountry) metadata.meltAndPourCountry = meltAndPourCountry;
  const steelInputOriginCountry = readOptionalString(evidence, 'steelInputOriginCountry');
  if (steelInputOriginCountry) metadata.steelInputOriginCountry = steelInputOriginCountry;
  if (option.routeLabel) metadata.routeLabel = option.routeLabel;
  const productionRoute = readOptionalString(evidence, 'productionRoute');
  if (productionRoute) metadata.productionRoute = productionRoute;
  const installationId = readOptionalString(evidence, 'installationId');
  if (installationId) metadata.installationId = installationId;
  const reportingPeriod = readOptionalString(evidence, 'reportingPeriod');
  if (reportingPeriod) metadata.reportingPeriod = reportingPeriod;

  return metadata;
}

/**
 * Maps a validated inbound quote.indicative payload into OfferDto records with
 * factual origin metadata and initial INDICATIVE_QUOTE negotiation history.
 */
export function mapIndicativePayloadToOffers(
  runId: string,
  sourcePeerUrl: string,
  payload: QuoteIndicativePayload,
  nowIso: string = new Date().toISOString(),
): OfferDto[] {
  const supplierName = payload.supplierName ?? `Supplier Peer ${payload.supplierId}`;

  return payload.options.map((option) => {
    const originMetadata = buildOfferOriginMetadata(payload, option);
    const initialHistory: OfferNegotiationEvent[] = [
      {
        timestamp: nowIso,
        revision: option.offerRevision,
        eventType: 'INDICATIVE_QUOTE',
        actor: 'peer',
        routeId: option.routeId,
        deliveredPriceCentsPerT: option.deliveredPriceCentsPerT,
        note: `Indicative availability ${option.minT}–${option.maxT} t (step ${option.stepT} t, ETA Day ${option.etaDay})`,
      },
    ];

    return {
      id: option.offerId,
      runId,
      rfqId: payload.rfqId,
      supplierId: payload.supplierId,
      supplierName,
      lotId: payload.lotId,
      lotMaxT: payload.lotMaxT,
      routeId: option.routeId,
      routeLabel: option.routeLabel,
      revision: option.offerRevision,
      minT: option.minT,
      maxT: option.maxT,
      stepT: option.stepT,
      confirmedQtyT: null,
      confirmation: null,
      etaDay: option.etaDay,
      deliveredPriceCentsPerT: option.deliveredPriceCentsPerT,
      estimatedCbamCentsPerT: option.estimatedCbamCentsPerT,
      cbamEvidenceStatus: option.cbamEvidenceStatus,
      cbamEvidence: option.cbamEvidenceRef,
      commercialTermsText: payload.commercialTermsText,
      conditions: {},
      priceIncludesTransport: option.priceIncludesTransport ?? true,
      originMetadata,
      negotiationHistory: initialHistory,
      status: 'INDICATIVE',
      issuedAt: nowIso,
      expiresAt: payload.expiresAt,
      sourcePeerUrl,
    };
  });
}

/**
 * Server-side trusted registry of offers observed from supplier peers for each runId.
 * PolicyGateway resolves supplierId, rfqId, offerRevision, routeId, and sourcePeerUrl
 * strictly from this registry so LLM-generated strings can never forge A2A wire identifiers.
 */
export class TrustedOfferRegistry {
  private readonly offersByRun = new Map<string, Map<string, OfferDto>>();

  register(runId: string, offers: OfferDto[]): void {
    const byId = this.offersByRun.get(runId) ?? new Map<string, OfferDto>();
    for (const offer of offers) {
      byId.set(offer.id, offer);
    }
    this.offersByRun.set(runId, byId);
  }

  get(runId: string, offerId: string): OfferDto | undefined {
    return this.offersByRun.get(runId)?.get(offerId);
  }

  require(runId: string, offerId: string): OfferDto {
    const found = this.get(runId, offerId);
    if (!found) {
      throw new Error(
        `POLICY_LEAK_BLOCKED: UNREGISTERED_OFFER_ID "${offerId}" is not registered in trusted server state for run "${runId}"`,
      );
    }
    return found;
  }

  list(runId: string): OfferDto[] {
    const byId = this.offersByRun.get(runId);
    if (!byId) return [];
    return [...byId.values()].sort((a, b) => {
      const bySupplier = a.supplierId.localeCompare(b.supplierId);
      if (bySupplier !== 0) return bySupplier;
      const byRoute = a.routeId.localeCompare(b.routeId);
      if (byRoute !== 0) return byRoute;
      return a.id.localeCompare(b.id);
    });
  }

  applyPeerResponse(params: {
    runId: string;
    existing: OfferDto;
    response: PeerQuoteResponse;
    outboundEventType: 'COUNTEROFFER_SENT' | 'CONFIRM_REQUESTED';
    requestedQtyT: number;
    requestedPriceCentsPerT: MoneyCents;
    nowIso?: string;
  }): OfferDto {
    const {
      runId,
      existing,
      response,
      outboundEventType,
      requestedQtyT,
      requestedPriceCentsPerT,
    } = params;
    const timestamp = params.nowIso ?? new Date().toISOString();

    const outboundEvent: OfferNegotiationEvent = {
      timestamp,
      revision: existing.revision,
      eventType: outboundEventType,
      actor: 'buyer',
      routeId: existing.routeId,
      qtyT: requestedQtyT,
      deliveredPriceCentsPerT: requestedPriceCentsPerT,
    };

    const inboundEventType: OfferNegotiationEvent['eventType'] =
      response.decision === 'CONFIRMED'
        ? 'CONFIRMED'
        : response.decision === 'COUNTER'
          ? 'COUNTER_RECEIVED'
          : response.decision === 'FIRM_QUOTE'
            ? 'FIRM_QUOTE'
            : 'REJECTED';

    const inboundEvent: OfferNegotiationEvent = {
      timestamp,
      revision: response.offerRevision,
      eventType: inboundEventType,
      actor: 'peer',
      routeId: response.routeId,
      qtyT: response.qtyT,
      deliveredPriceCentsPerT: response.deliveredPriceCentsPerT,
      conditions: response.conditions,
      note: response.commercialTermsText,
    };

    const nextStatus: OfferDto['status'] =
      response.decision === 'CONFIRMED'
        ? 'CONFIRMED'
        : response.decision === 'COUNTER'
          ? 'COUNTERED'
          : response.decision === 'FIRM_QUOTE'
            ? 'INDICATIVE'
            : 'REJECTED';

    const confirmation: OfferConfirmationBinding | null =
      response.decision === 'CONFIRMED'
        ? {
            supplierId: response.supplierId,
            offerId: response.offerId,
            offerRevision: response.offerRevision,
            routeId: response.routeId,
            confirmedQtyT: response.qtyT,
            confirmedPriceCentsPerT: response.deliveredPriceCentsPerT,
            estimatedCbamCentsPerT: response.estimatedCbamCentsPerT,
            etaDay: response.etaDay,
            conditions: response.conditions,
            expiresAt: response.expiresAt,
            cbamEvidenceStatus: existing.cbamEvidenceStatus,
          }
        : null;

    const updated: OfferDto = {
      ...existing,
      revision: response.offerRevision,
      etaDay: response.etaDay,
      deliveredPriceCentsPerT: response.deliveredPriceCentsPerT,
      estimatedCbamCentsPerT: response.estimatedCbamCentsPerT,
      conditions: response.conditions,
      commercialTermsText: response.commercialTermsText,
      status: nextStatus,
      confirmedQtyT: response.decision === 'CONFIRMED' ? response.qtyT : null,
      confirmation,
      expiresAt: response.expiresAt,
      negotiationHistory: [...(existing.negotiationHistory ?? []), outboundEvent, inboundEvent],
    };

    this.register(runId, [updated]);
    return updated;
  }

  /**
   * Appends received compliance evidence documents onto a registered offer without
   * altering offer revision, confirmation binding, or commercial negotiation history.
   */
  attachComplianceEvidence(
    runId: string,
    offerId: string,
    documents: EvidenceDocument[],
  ): OfferDto {
    const existing = this.require(runId, offerId);
    if (documents.length === 0) return existing;

    const merged = new Map<string, EvidenceDocument>();
    for (const doc of existing.evidenceDocuments ?? []) {
      merged.set(doc.documentId, doc);
    }
    for (const doc of documents) {
      merged.set(doc.documentId, doc);
    }

    const updated: OfferDto = {
      ...existing,
      evidenceDocuments: [...merged.values()],
    };
    this.register(runId, [updated]);
    return updated;
  }
}
