import {
  computeExpiryIso,
  isOfferExpired,
  QuoteConfirmPayloadSchema,
  QuoteCounterofferPayloadSchema,
  QuoteIndicativePayloadSchema,
  QuoteNoOfferPayloadSchema,
  QuoteResponsePayloadSchema,
  RfqDiscoveryPayloadSchema,
  type CbamEvidenceStatus,
  type ConfirmOfferInput,
  type CounterofferInput,
  type InboundDiscoveryResponse,
  type MoneyCents,
  type OfferConditions,
  type PeerQuoteResponse,
  type RfqDiscoveryInput,
  type SupplierId,
} from '@carbonclear/shared';

export interface PeerRouteFixture {
  routeId: string;
  label: string;
  etaDay: number;
  minT: number;
  maxT: number;
  stepT: number;
  indicativeDeliveredPriceCentsPerT: MoneyCents;
  open: boolean;
}

export interface PeerPrivatePolicy {
  negotiable: boolean;
  minDeliveredPriceCentsPerT?: MoneyCents;
  requiresFullLotT?: number;
  dispatchOnlyAfterHumanApproval?: boolean;
  counterOfferStepCentsPerT?: MoneyCents;
  firmQuoteReason?: string;
}

export interface PeerFixtureConfig {
  _syntheticNotice?: string;
  supplierId: SupplierId;
  supplierName: string;
  port: number;
  cnCode: string;
  lotId: string;
  lotMaxT: number;
  cbamEvidenceStatus: CbamEvidenceStatus;
  estimatedCbamCentsPerT: MoneyCents;
  cbamEvidence: Record<string, unknown>;
  routes: PeerRouteFixture[];
  commercialTermsText: string;
  privatePolicy: PeerPrivatePolicy;
}

export interface NegotiatedQuoteRecord {
  offerId: string;
  offerRevision: number;
  routeId: string;
  qtyT: number;
  deliveredPriceCentsPerT: MoneyCents;
  conditions: OfferConditions;
  expiresAt: string;
  decision: 'CONFIRMED' | 'COUNTER';
}

export interface PeerRuntimeState {
  readonly config: PeerFixtureConfig;
  activeLotMaxT: number;
  readonly issuedRevisions: Map<string, number>;
  readonly negotiatedQuotes: Map<string, NegotiatedQuoteRecord>;
}

export function createPeerRuntimeState(config: PeerFixtureConfig): PeerRuntimeState {
  return {
    config,
    activeLotMaxT: config.lotMaxT,
    issuedRevisions: new Map<string, number>(),
    negotiatedQuotes: new Map<string, NegotiatedQuoteRecord>(),
  };
}

export function applyPeerOverride(
  state: PeerRuntimeState,
  override: { lotMaxT?: number },
): { activeLotMaxT: number } {
  if (override.lotMaxT !== undefined) {
    if (!Number.isInteger(override.lotMaxT) || override.lotMaxT < 0) {
      throw new Error(`INVALID_OVERRIDE: lotMaxT must be a non-negative integer, got ${String(override.lotMaxT)}`);
    }
    state.activeLotMaxT = override.lotMaxT;
    state.negotiatedQuotes.clear();
  }
  return { activeLotMaxT: state.activeLotMaxT };
}

export function resetPeerRuntimeState(state: PeerRuntimeState): { activeLotMaxT: number } {
  state.activeLotMaxT = state.config.lotMaxT;
  state.issuedRevisions.clear();
  state.negotiatedQuotes.clear();
  return { activeLotMaxT: state.activeLotMaxT };
}

/**
 * Evaluates an inbound rfq.discovery message against this isolated peer's fixture and active lot cap.
 * Never fabricates quotes for unsupported CN codes; returns quote.no_offer cleanly.
 */
export function evaluatePeerDiscovery(
  state: PeerRuntimeState,
  rawInput: RfqDiscoveryInput,
  now: Date = new Date(),
): InboundDiscoveryResponse {
  const input = RfqDiscoveryPayloadSchema.parse(rawInput);
  const { config } = state;

  if (input.cnCode !== config.cnCode) {
    return QuoteNoOfferPayloadSchema.parse({
      type: 'quote.no_offer',
      commandId: input.commandId,
      rfqId: input.rfqId,
      supplierId: config.supplierId,
      supplierName: config.supplierName,
      reasonCode: 'UNSUPPORTED_CN_CODE',
      reasonText: `${config.supplierName} only quotes CN ${config.cnCode}; no offer for CN ${input.cnCode}.`,
      supportedCnCodes: [config.cnCode],
    });
  }

  const openRoutes = config.routes.filter((route) => route.open);
  if (openRoutes.length === 0) {
    return QuoteNoOfferPayloadSchema.parse({
      type: 'quote.no_offer',
      commandId: input.commandId,
      rfqId: input.rfqId,
      supplierId: config.supplierId,
      supplierName: config.supplierName,
      reasonCode: 'NO_OPEN_ROUTES',
      reasonText: `${config.supplierName} currently has no open transport routes.`,
      supportedCnCodes: [config.cnCode],
    });
  }

  const feasibleRoutes = openRoutes.filter((route) => Math.min(route.maxT, state.activeLotMaxT) >= route.minT);
  if (feasibleRoutes.length === 0) {
    return QuoteNoOfferPayloadSchema.parse({
      type: 'quote.no_offer',
      commandId: input.commandId,
      rfqId: input.rfqId,
      supplierId: config.supplierId,
      supplierName: config.supplierName,
      reasonCode: 'INSUFFICIENT_CAPACITY',
      reasonText: `${config.supplierName} active lot capacity (${state.activeLotMaxT} t) is below minimum dispatch lot.`,
      supportedCnCodes: [config.cnCode],
    });
  }

  const expiresAt = computeExpiryIso(now);
  const options = feasibleRoutes.map((route) => {
    const offerId = `offer-${input.rfqId}-${config.supplierId}-${route.routeId}`;
    state.issuedRevisions.set(offerId, 1);
    return {
      offerId,
      offerRevision: 1,
      routeId: route.routeId,
      routeLabel: route.label,
      etaDay: route.etaDay,
      minT: route.minT,
      maxT: Math.min(route.maxT, state.activeLotMaxT),
      stepT: route.stepT,
      deliveredPriceCentsPerT: route.indicativeDeliveredPriceCentsPerT,
      estimatedCbamCentsPerT: config.estimatedCbamCentsPerT,
      priceIncludesTransport: true,
      cbamEvidenceStatus: config.cbamEvidenceStatus,
      cbamEvidenceRef: config.cbamEvidence,
    };
  });

  return QuoteIndicativePayloadSchema.parse({
    type: 'quote.indicative',
    commandId: input.commandId,
    rfqId: input.rfqId,
    supplierId: config.supplierId,
    supplierName: config.supplierName,
    lotId: config.lotId,
    lotMaxT: state.activeLotMaxT,
    options,
    commercialTermsText: config.commercialTermsText,
    expiresAt,
  });
}

function nextRevisionFor(state: PeerRuntimeState, offerId: string, clientRevision: number): number {
  const prev = state.issuedRevisions.get(offerId) ?? clientRevision;
  const next = Math.max(prev, clientRevision) + 1;
  state.issuedRevisions.set(offerId, next);
  return next;
}

/**
 * Private commercial policy evaluator for an isolated supplier peer process.
 * - Peer B (negotiable: true): accepts >= €820/t ONLY if requestedQtyT === activeLotMaxT AND
 *   requestedQtyT === requiresFullLotT (200 t) AND dispatchAfterHumanApproval === true;
 *   counters at €820/t if < €820/t for the valid full 200 t lot; rejects partial qty or when
 *   activeLotMaxT < requiresFullLotT.
 * - Peers C & D (negotiable: false): reply FIRM_QUOTE on discount counteroffers.
 */
export function evaluatePeerCounteroffer(
  stateOrConfig: PeerRuntimeState | PeerFixtureConfig,
  rawInput: CounterofferInput,
  now: Date = new Date(),
): PeerQuoteResponse {
  const state = 'config' in stateOrConfig ? stateOrConfig : createPeerRuntimeState(stateOrConfig);
  const input = QuoteCounterofferPayloadSchema.parse(rawInput);
  const { config } = state;
  const route = config.routes.find((r) => r.routeId === input.routeId && r.open);
  const nextRev = nextRevisionFor(state, input.offerId, input.offerRevision);
  const expiresAt = computeExpiryIso(now);

  if (!route) {
    return QuoteResponsePayloadSchema.parse({
      type: 'quote.response',
      commandId: input.commandId,
      rfqId: input.rfqId,
      offerId: input.offerId,
      offerRevision: nextRev,
      supplierId: config.supplierId,
      routeId: input.routeId,
      decision: 'REJECTED',
      qtyT: input.requestedQtyT,
      etaDay: 0,
      deliveredPriceCentsPerT: input.proposedDeliveredPriceCentsPerT,
      estimatedCbamCentsPerT: config.estimatedCbamCentsPerT,
      conditions: { dispatchAfterApproval: true, validityMinutes: 15 },
      commercialTermsText: `Route ${input.routeId} is unavailable or closed.`,
      expiresAt,
    });
  }

  const effectiveMaxT = Math.min(route.maxT, state.activeLotMaxT);
  const policy = config.privatePolicy;

  // Non-negotiable peers (C, D)
  if (!policy.negotiable) {
    if (input.proposedDeliveredPriceCentsPerT < route.indicativeDeliveredPriceCentsPerT) {
      return QuoteResponsePayloadSchema.parse({
        type: 'quote.response',
        commandId: input.commandId,
        rfqId: input.rfqId,
        offerId: input.offerId,
        offerRevision: nextRev,
        supplierId: config.supplierId,
        routeId: route.routeId,
        decision: 'FIRM_QUOTE',
        qtyT: input.requestedQtyT,
        etaDay: route.etaDay,
        deliveredPriceCentsPerT: route.indicativeDeliveredPriceCentsPerT,
        estimatedCbamCentsPerT: config.estimatedCbamCentsPerT,
        conditions: {
          firmQuote: true,
          dispatchAfterApproval: true,
          validityMinutes: 15,
        },
        commercialTermsText:
          policy.firmQuoteReason ??
          `FIRM_QUOTE: published rate €${(route.indicativeDeliveredPriceCentsPerT / 100).toFixed(2)}/t is non-negotiable.`,
        expiresAt,
      });
    }

    const validQty =
      input.requestedQtyT >= route.minT &&
      input.requestedQtyT <= effectiveMaxT &&
      input.requestedQtyT % route.stepT === 0;

    return QuoteResponsePayloadSchema.parse({
      type: 'quote.response',
      commandId: input.commandId,
      rfqId: input.rfqId,
      offerId: input.offerId,
      offerRevision: nextRev,
      supplierId: config.supplierId,
      routeId: route.routeId,
      decision: validQty ? 'CONFIRMED' : 'REJECTED',
      qtyT: input.requestedQtyT,
      etaDay: route.etaDay,
      deliveredPriceCentsPerT: route.indicativeDeliveredPriceCentsPerT,
      estimatedCbamCentsPerT: config.estimatedCbamCentsPerT,
      conditions: {
        firmQuote: true,
        dispatchAfterApproval: true,
        validityMinutes: 15,
      },
      commercialTermsText: validQty
        ? `Confirmed firm contract rate €${(route.indicativeDeliveredPriceCentsPerT / 100).toFixed(2)}/t for ${input.requestedQtyT} t on route ${route.routeId}.`
        : `Requested quantity ${input.requestedQtyT} t is outside feasible range [${route.minT}..${effectiveMaxT}] t (step ${route.stepT} t).`,
      expiresAt,
    });
  }

  // Negotiable peer (Peer B)
  const minPrice = policy.minDeliveredPriceCentsPerT ?? route.indicativeDeliveredPriceCentsPerT;
  const requiredFullLotT = policy.requiresFullLotT;
  const requiresApprovalDispatch = policy.dispatchOnlyAfterHumanApproval ?? false;

  const fullLotSatisfied =
    requiredFullLotT === undefined ||
    (state.activeLotMaxT >= requiredFullLotT &&
      input.requestedQtyT === state.activeLotMaxT &&
      input.requestedQtyT === requiredFullLotT &&
      input.requestedQtyT <= effectiveMaxT &&
      (input.proposedConditions.commitFullLotT === undefined ||
        input.proposedConditions.commitFullLotT === requiredFullLotT));

  const dispatchConditionSatisfied =
    !requiresApprovalDispatch || input.proposedConditions.dispatchAfterHumanApproval === true;

  const qtyBoundsValid =
    input.requestedQtyT >= route.minT &&
    input.requestedQtyT <= effectiveMaxT &&
    input.requestedQtyT % route.stepT === 0;

  if (!fullLotSatisfied || !dispatchConditionSatisfied || !qtyBoundsValid) {
    return QuoteResponsePayloadSchema.parse({
      type: 'quote.response',
      commandId: input.commandId,
      rfqId: input.rfqId,
      offerId: input.offerId,
      offerRevision: nextRev,
      supplierId: config.supplierId,
      routeId: route.routeId,
      decision: 'REJECTED',
      qtyT: input.requestedQtyT,
      etaDay: route.etaDay,
      deliveredPriceCentsPerT: route.indicativeDeliveredPriceCentsPerT,
      estimatedCbamCentsPerT: config.estimatedCbamCentsPerT,
      conditions: {
        ...(requiredFullLotT !== undefined ? { requiresFullLotT: requiredFullLotT } : {}),
        dispatchAfterApproval: true,
        validityMinutes: 15,
      },
      commercialTermsText: !fullLotSatisfied
        ? `Counteroffer rejected: spot discount requires full ${requiredFullLotT ?? state.activeLotMaxT} t lot commitment (active lot cap: ${state.activeLotMaxT} t).`
        : !dispatchConditionSatisfied
          ? 'Counteroffer rejected: dispatchAfterHumanApproval condition is required.'
          : `Counteroffer rejected: quantity ${input.requestedQtyT} t is outside feasible range [${route.minT}..${effectiveMaxT}] t.`,
      expiresAt,
    });
  }

  const acceptedConditions: OfferConditions = {
    ...(requiredFullLotT !== undefined ? { requiresFullLotT: requiredFullLotT } : {}),
    commitFullLotT: input.requestedQtyT,
    dispatchAfterApproval: true,
    validityMinutes: 15,
  };

  if (input.proposedDeliveredPriceCentsPerT >= minPrice) {
    const confirmedPrice = Math.min(
      input.proposedDeliveredPriceCentsPerT,
      route.indicativeDeliveredPriceCentsPerT,
    );
    state.negotiatedQuotes.set(input.offerId, {
      offerId: input.offerId,
      offerRevision: nextRev,
      routeId: route.routeId,
      qtyT: input.requestedQtyT,
      deliveredPriceCentsPerT: confirmedPrice,
      conditions: acceptedConditions,
      expiresAt,
      decision: 'CONFIRMED',
    });

    return QuoteResponsePayloadSchema.parse({
      type: 'quote.response',
      commandId: input.commandId,
      rfqId: input.rfqId,
      offerId: input.offerId,
      offerRevision: nextRev,
      supplierId: config.supplierId,
      routeId: route.routeId,
      decision: 'CONFIRMED',
      qtyT: input.requestedQtyT,
      etaDay: route.etaDay,
      deliveredPriceCentsPerT: confirmedPrice,
      estimatedCbamCentsPerT: config.estimatedCbamCentsPerT,
      conditions: acceptedConditions,
      commercialTermsText: `Confirmed negotiated rate €${(confirmedPrice / 100).toFixed(2)}/t for full ${input.requestedQtyT} t lot on ${route.routeId} (dispatch after human approval; 15-minute validity).`,
      expiresAt,
    });
  }

  // Below floor for valid full lot -> counter at minimum acceptable price
  state.negotiatedQuotes.set(input.offerId, {
    offerId: input.offerId,
    offerRevision: nextRev,
    routeId: route.routeId,
    qtyT: input.requestedQtyT,
    deliveredPriceCentsPerT: minPrice,
    conditions: acceptedConditions,
    expiresAt,
    decision: 'COUNTER',
  });

  return QuoteResponsePayloadSchema.parse({
    type: 'quote.response',
    commandId: input.commandId,
    rfqId: input.rfqId,
    offerId: input.offerId,
    offerRevision: nextRev,
    supplierId: config.supplierId,
    routeId: route.routeId,
    decision: 'COUNTER',
    qtyT: input.requestedQtyT,
    etaDay: route.etaDay,
    deliveredPriceCentsPerT: minPrice,
    estimatedCbamCentsPerT: config.estimatedCbamCentsPerT,
    conditions: acceptedConditions,
    commercialTermsText: `Counteroffer: lowest available rate for full ${input.requestedQtyT} t lot on ${route.routeId} is €${(minPrice / 100).toFixed(2)}/t with dispatch after buyer approval (15-minute validity).`,
    expiresAt,
  });
}

/**
 * Evaluates a route- and quantity-specific firm quote confirmation request.
 * Validates open route, active capacity & lot step, and verifies expectedPriceCentsPerT
 * matches either the published route rate or an active unexpired negotiated quote for
 * (offerId, offerRevision, qtyT).
 */
export function evaluatePeerConfirmation(
  stateOrConfig: PeerRuntimeState | PeerFixtureConfig,
  rawInput: ConfirmOfferInput,
  now: Date = new Date(),
): PeerQuoteResponse {
  const state = 'config' in stateOrConfig ? stateOrConfig : createPeerRuntimeState(stateOrConfig);
  const input = QuoteConfirmPayloadSchema.parse(rawInput);
  const { config } = state;
  const route = config.routes.find((r) => r.routeId === input.routeId && r.open);
  const nextRev = nextRevisionFor(state, input.offerId, input.offerRevision);
  const expiresAt = computeExpiryIso(now);

  if (!route) {
    return QuoteResponsePayloadSchema.parse({
      type: 'quote.response',
      commandId: input.commandId,
      rfqId: input.rfqId,
      offerId: input.offerId,
      offerRevision: nextRev,
      supplierId: config.supplierId,
      routeId: input.routeId,
      decision: 'REJECTED',
      qtyT: input.qtyT,
      etaDay: 0,
      deliveredPriceCentsPerT: input.expectedPriceCentsPerT,
      estimatedCbamCentsPerT: config.estimatedCbamCentsPerT,
      conditions: { dispatchAfterApproval: true, validityMinutes: 15 },
      commercialTermsText: `Confirmation rejected: route ${input.routeId} is unavailable or closed.`,
      expiresAt,
    });
  }

  const effectiveMaxT = Math.min(route.maxT, state.activeLotMaxT);
  const qtyBoundsValid =
    input.qtyT >= route.minT && input.qtyT <= effectiveMaxT && input.qtyT % route.stepT === 0;

  if (!qtyBoundsValid) {
    return QuoteResponsePayloadSchema.parse({
      type: 'quote.response',
      commandId: input.commandId,
      rfqId: input.rfqId,
      offerId: input.offerId,
      offerRevision: nextRev,
      supplierId: config.supplierId,
      routeId: route.routeId,
      decision: 'REJECTED',
      qtyT: input.qtyT,
      etaDay: route.etaDay,
      deliveredPriceCentsPerT: route.indicativeDeliveredPriceCentsPerT,
      estimatedCbamCentsPerT: config.estimatedCbamCentsPerT,
      conditions: { dispatchAfterApproval: true, validityMinutes: 15 },
      commercialTermsText: `Confirmation rejected: quantity ${input.qtyT} t is outside feasible range [${route.minT}..${effectiveMaxT}] t (step ${route.stepT} t).`,
      expiresAt,
    });
  }

  const matchesPublishedRate = input.expectedPriceCentsPerT === route.indicativeDeliveredPriceCentsPerT;
  const negotiated = state.negotiatedQuotes.get(input.offerId);
  const matchesNegotiatedQuote =
    negotiated !== undefined &&
    negotiated.routeId === route.routeId &&
    negotiated.offerRevision === input.offerRevision &&
    negotiated.qtyT === input.qtyT &&
    negotiated.deliveredPriceCentsPerT === input.expectedPriceCentsPerT &&
    !isOfferExpired(negotiated.expiresAt, now.getTime());

  if (!matchesPublishedRate && !matchesNegotiatedQuote) {
    return QuoteResponsePayloadSchema.parse({
      type: 'quote.response',
      commandId: input.commandId,
      rfqId: input.rfqId,
      offerId: input.offerId,
      offerRevision: nextRev,
      supplierId: config.supplierId,
      routeId: route.routeId,
      decision: 'REJECTED',
      qtyT: input.qtyT,
      etaDay: route.etaDay,
      deliveredPriceCentsPerT: route.indicativeDeliveredPriceCentsPerT,
      estimatedCbamCentsPerT: config.estimatedCbamCentsPerT,
      conditions: {
        ...(config.privatePolicy.negotiable ? {} : { firmQuote: true }),
        dispatchAfterApproval: true,
        validityMinutes: 15,
      },
      commercialTermsText: `Confirmation rejected: expected price €${(input.expectedPriceCentsPerT / 100).toFixed(2)}/t does not match published rate or an active accepted quote for revision ${input.offerRevision}.`,
      expiresAt,
    });
  }

  const confirmedConditions: OfferConditions = matchesNegotiatedQuote
    ? { ...negotiated.conditions, dispatchAfterApproval: true, validityMinutes: 15 }
    : {
        ...(config.privatePolicy.negotiable ? {} : { firmQuote: true }),
        dispatchAfterApproval: true,
        validityMinutes: 15,
      };

  state.negotiatedQuotes.set(input.offerId, {
    offerId: input.offerId,
    offerRevision: nextRev,
    routeId: route.routeId,
    qtyT: input.qtyT,
    deliveredPriceCentsPerT: input.expectedPriceCentsPerT,
    conditions: confirmedConditions,
    expiresAt,
    decision: 'CONFIRMED',
  });

  return QuoteResponsePayloadSchema.parse({
    type: 'quote.response',
    commandId: input.commandId,
    rfqId: input.rfqId,
    offerId: input.offerId,
    offerRevision: nextRev,
    supplierId: config.supplierId,
    routeId: route.routeId,
    decision: 'CONFIRMED',
    qtyT: input.qtyT,
    etaDay: route.etaDay,
    deliveredPriceCentsPerT: input.expectedPriceCentsPerT,
    estimatedCbamCentsPerT: config.estimatedCbamCentsPerT,
    conditions: confirmedConditions,
    commercialTermsText: `Firm confirmation bound for ${input.qtyT} t on ${route.routeId} @ €${(input.expectedPriceCentsPerT / 100).toFixed(2)}/t (ETA Day ${route.etaDay}, 15-minute TTL, dispatch after buyer approval).`,
    expiresAt,
  });
}
