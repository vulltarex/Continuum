import { afterAll, beforeAll, beforeEach, describe, it, expect } from 'vitest';
import {
  assertConfirmedOfferAllocation,
  assertPlanLineMatchesConfirmedOffer,
  type RequestConfig,
  type SupplierId,
} from '@carbonclear/shared';
import { PolicyGateway } from '../../apps/api/src/gateway/policy-gateway.js';
import { startPeerServer, type RunningPeerServer } from '../../apps/peers/src/server.js';

const NOMINAL_REQUEST: RequestConfig = {
  id: 'req-po-1042',
  cnCode: '72083800',
  materialSpec: 'Hot-Rolled Steel Coil (EN 10025 / CN 72083800)',
  requiredQtyT: 500,
  initialStockT: 100,
  dailyConsumptionT: 50,
  horizonDays: 12,
  budgetCents: 38000000,
  downtimeCostCentsPerDay: 8000000,
  maxSuppliers: 2,
  lotStepT: 50,
  deliveryDeadlineDay: 8,
  destinationRegion: 'EU-RO-Pitesti',
  quoteTtlSeconds: 900,
  achizitorApprovalLimitCents: 20000000,
};

describe('A2A v1.0 Protocol Compliance (Gemini 4 Neon Ultra)', () => {
  let peerB: RunningPeerServer;
  let peerC: RunningPeerServer;
  let peerD: RunningPeerServer;
  let peerUrls: Record<SupplierId, string>;

  beforeAll(async () => {
    // Ephemeral port 0 avoids colliding with running dev servers on 4101-4103.
    [peerB, peerC, peerD] = await Promise.all([
      startPeerServer('B', { port: 0 }),
      startPeerServer('C', { port: 0 }),
      startPeerServer('D', { port: 0 }),
    ]);
    peerUrls = {
      B: peerB.baseUrl,
      C: peerC.baseUrl,
      D: peerD.baseUrl,
    };
  });

  afterAll(async () => {
    await Promise.all([peerB?.close(), peerC?.close(), peerD?.close()]);
  });

  beforeEach(async () => {
    await Promise.all([
      fetch(`${peerB.baseUrl}/dev/reset`, { method: 'POST' }),
      fetch(`${peerC.baseUrl}/dev/reset`, { method: 'POST' }),
      fetch(`${peerD.baseUrl}/dev/reset`, { method: 'POST' }),
    ]);
  });

  it('resolves /.well-known/agent-card.json for peer_B, peer_C and peer_D with v1.0 JSONRPC supportedInterfaces', async () => {
    for (const peer of [peerB, peerC, peerD]) {
      const cardRes = await fetch(peer.agentCardUrl);
      expect(cardRes.status).toBe(200);
      const card = (await cardRes.json()) as {
        name: string;
        supportedInterfaces: Array<{ url: string; protocolBinding: string; protocolVersion: string }>;
      };

      expect(card.name).toBeTruthy();
      expect(card.supportedInterfaces).toEqual([
        {
          url: peer.jsonRpcUrl,
          protocolBinding: 'JSONRPC',
          protocolVersion: '1.0',
          tenant: '',
        },
      ]);
      // Never leak privatePolicy on AgentCard or /health
      expect(JSON.stringify(card)).not.toContain('privatePolicy');
      expect(JSON.stringify(card)).not.toContain('minDeliveredPriceCentsPerT');

      const healthRes = await fetch(`${peer.baseUrl}/health`);
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as Record<string, unknown>;
      expect(health.status).toBe('ok');
      expect(health.peerId).toBe(peer.peerId);
      expect('privatePolicy' in health).toBe(false);
    }
  });

  it('executes real @a2a-js/sdk JSON-RPC SendMessage discovery in parallel and returns validated indicative quotes', async () => {
    const gateway = new PolicyGateway();
    const outcome = await gateway.discoverAll(
      { runId: 'run-disc-1', request: NOMINAL_REQUEST },
      peerUrls,
    );

    expect(outcome.errors).toEqual([]);
    expect(outcome.noOfferResponses).toEqual([]);
    expect(outcome.rfqId).toBe('rfq-run-disc-1');
    // B1 (1 route) + C1, C2 (2 routes) + D1 (1 route) = 4 indicative offers
    expect(outcome.offers).toHaveLength(4);
    expect(outcome.offers.map((o) => o.routeId)).toEqual(['B1', 'C1', 'C2', 'D1']);

    for (const offer of outcome.offers) {
      expect(offer.status).toBe('INDICATIVE');
      expect(offer.confirmedQtyT).toBeNull();
      expect(offer.confirmation).toBeNull();
      expect(offer.supplierName).toBeTruthy();
      expect(offer.routeLabel).toBeTruthy();
      expect(offer.priceIncludesTransport).toBe(true);
      expect(offer.originMetadata?.independentTransportCentsPerT).toBeNull();
      expect(offer.negotiationHistory).toHaveLength(1);
      expect(offer.negotiationHistory?.[0]?.eventType).toBe('INDICATIVE_QUOTE');
    }

    const offerC2 = outcome.offers.find((o) => o.routeId === 'C2');
    expect(offerC2).toMatchObject({
      supplierId: 'C',
      lotId: 'C-LOT-EAF-2026',
      lotMaxT: 300,
      etaDay: 5,
      deliveredPriceCentsPerT: 68500,
      estimatedCbamCentsPerT: 2500,
      cbamEvidenceStatus: 'VERIFIED_SIMULATED',
    });

    const audit = gateway.getRedactedAuditTranscript('run-disc-1');
    // 3 outbound + 3 inbound
    expect(audit).toHaveLength(6);
    expect(audit.every((entry) => entry.leakCheckPassed)).toBe(true);
  });

  it('returns quote.no_offer (UNSUPPORTED_CN_CODE) with 0 fabricated offers for unsupported CN 76061220', async () => {
    const gateway = new PolicyGateway();
    const unsupportedRequest: RequestConfig = {
      ...NOMINAL_REQUEST,
      id: 'req-alu-1',
      cnCode: '76061220',
      materialSpec: 'Aluminum Alloy Sheet (EN AW-5754 / CN 76061220)',
      requiredQtyT: 200,
    };

    const outcome = await gateway.discoverAll(
      { runId: 'run-alu-1', request: unsupportedRequest },
      peerUrls,
    );

    expect(outcome.errors).toEqual([]);
    expect(outcome.offers).toEqual([]);
    expect(outcome.noOfferResponses).toHaveLength(3);
    for (const resp of outcome.noOfferResponses) {
      expect(resp.type).toBe('quote.no_offer');
      expect(resp.reasonCode).toBe('UNSUPPORTED_CN_CODE');
      expect(resp.supportedCnCodes).toEqual(['72083800']);
    }
  });

  it('verifies Peer C and Peer D reply FIRM_QUOTE on discount counteroffers', async () => {
    const gateway = new PolicyGateway();
    const { offers } = await gateway.discoverAll(
      { runId: 'run-firm-1', request: NOMINAL_REQUEST },
      peerUrls,
    );

    const offerC2 = offers.find((o) => o.routeId === 'C2')!;
    const offerD1 = offers.find((o) => o.routeId === 'D1')!;

    const cResp = await gateway.sendCounteroffer({
      runId: 'run-firm-1',
      offerId: offerC2.id,
      requestedQtyT: 300,
      proposedDeliveredPriceCentsPerT: 65000,
      proposedConditions: { dispatchAfterHumanApproval: true, validityMinutes: 15 },
      internalRationale: 'Internal ceiling probe against C2 — must stay internal only',
    });
    expect(cResp.decision).toBe('FIRM_QUOTE');
    expect(cResp.deliveredPriceCentsPerT).toBe(68500);
    expect(cResp.etaDay).toBe(5);
    expect(cResp.conditions.firmQuote).toBe(true);

    const dResp = await gateway.sendCounteroffer({
      runId: 'run-firm-1',
      offerId: offerD1.id,
      requestedQtyT: 300,
      proposedDeliveredPriceCentsPerT: 64000,
      proposedConditions: { dispatchAfterHumanApproval: true, validityMinutes: 15 },
    });
    expect(dResp.decision).toBe('FIRM_QUOTE');
    expect(dResp.deliveredPriceCentsPerT).toBe(66500);
    expect(dResp.etaDay).toBe(5);
    expect(dResp.estimatedCbamCentsPerT).toBe(6500);

    // Ensure registry kept C2/D1 unconfirmed after FIRM_QUOTE
    expect(gateway.getTrustedOffer('run-firm-1', offerC2.id)?.status).toBe('INDICATIVE');
    expect(gateway.getTrustedOffer('run-firm-1', offerC2.id)?.confirmedQtyT).toBeNull();
  });

  it('verifies Peer B accepts €820/t for full 200 t lot, counters < €820/t, and rejects partial qty or lotMaxT=150 override', async () => {
    const gateway = new PolicyGateway();

    // 1. Partial qty (150 t < requiresFullLotT 200 t) -> REJECTED
    const disc1 = await gateway.discoverAll({ runId: 'run-b-partial', request: NOMINAL_REQUEST }, peerUrls);
    const offerBPartial = disc1.offers.find((o) => o.routeId === 'B1')!;
    const partialResp = await gateway.sendCounteroffer({
      runId: 'run-b-partial',
      offerId: offerBPartial.id,
      requestedQtyT: 150,
      proposedDeliveredPriceCentsPerT: 82000,
      proposedConditions: { dispatchAfterHumanApproval: true, validityMinutes: 15 },
    });
    expect(partialResp.decision).toBe('REJECTED');

    // 2. Below floor (€800/t for full 200 t lot) -> COUNTER at €820/t
    const disc2 = await gateway.discoverAll({ runId: 'run-b-counter', request: NOMINAL_REQUEST }, peerUrls);
    const offerBCounter = disc2.offers.find((o) => o.routeId === 'B1')!;
    const counterResp = await gateway.sendCounteroffer({
      runId: 'run-b-counter',
      offerId: offerBCounter.id,
      requestedQtyT: 200,
      proposedDeliveredPriceCentsPerT: 80000,
      proposedConditions: { commitFullLotT: 200, dispatchAfterHumanApproval: true, validityMinutes: 15 },
    });
    expect(counterResp.decision).toBe('COUNTER');
    expect(counterResp.deliveredPriceCentsPerT).toBe(82000);
    expect(counterResp.etaDay).toBe(1);
    expect(gateway.getTrustedOffer('run-b-counter', offerBCounter.id)?.status).toBe('COUNTERED');

    // Buyer can confirm Peer B's €820/t counteroffer via quote.confirm
    const confirmCounter = await gateway.confirmOffer({
      runId: 'run-b-counter',
      offerId: offerBCounter.id,
      qtyT: 200,
      expectedPriceCentsPerT: 82000,
      proposedConditions: { commitFullLotT: 200, dispatchAfterHumanApproval: true, validityMinutes: 15 },
    });
    expect(confirmCounter.decision).toBe('CONFIRMED');
    expect(confirmCounter.deliveredPriceCentsPerT).toBe(82000);
    expect(confirmCounter.qtyT).toBe(200);

    // 3. Direct acceptance at €820/t for full 200 t lot + dispatchAfterHumanApproval -> CONFIRMED
    const disc3 = await gateway.discoverAll({ runId: 'run-b-accept', request: NOMINAL_REQUEST }, peerUrls);
    const offerBAccept = disc3.offers.find((o) => o.routeId === 'B1')!;
    const acceptResp = await gateway.sendCounteroffer({
      runId: 'run-b-accept',
      offerId: offerBAccept.id,
      requestedQtyT: 200,
      proposedDeliveredPriceCentsPerT: 82000,
      proposedConditions: { commitFullLotT: 200, dispatchAfterHumanApproval: true, validityMinutes: 15 },
    });
    expect(acceptResp.decision).toBe('CONFIRMED');
    expect(acceptResp.deliveredPriceCentsPerT).toBe(82000);
    expect(acceptResp.offerRevision).toBe(2);
    expect(acceptResp.etaDay).toBe(1);

    const updatedB = gateway.getTrustedOffer('run-b-accept', offerBAccept.id)!;
    expect(updatedB.status).toBe('CONFIRMED');
    expect(updatedB.confirmedQtyT).toBe(200);
    expect(updatedB.confirmation).toMatchObject({
      supplierId: 'B',
      offerId: offerBAccept.id,
      offerRevision: 2,
      routeId: 'B1',
      confirmedQtyT: 200,
      confirmedPriceCentsPerT: 82000,
      estimatedCbamCentsPerT: 0,
      etaDay: 1,
    });
    expect(updatedB.negotiationHistory?.map((e) => e.eventType)).toEqual([
      'INDICATIVE_QUOTE',
      'COUNTEROFFER_SENT',
      'CONFIRMED',
    ]);

    // 4. Q&A override POST /dev/override { lotMaxT: 150 } -> discovery caps B1 at 150 t and rejects full-lot discount
    const overrideRes = await fetch(`${peerB.baseUrl}/dev/override`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lotMaxT: 150 }),
    });
    expect(overrideRes.status).toBe(200);
    const overrideJson = (await overrideRes.json()) as Record<string, unknown>;
    expect(overrideJson.activeLotMaxT).toBe(150);
    expect('privatePolicy' in overrideJson).toBe(false);

    const disc4 = await gateway.discoverAll({ runId: 'run-b-override', request: NOMINAL_REQUEST }, peerUrls);
    const offerB150 = disc4.offers.find((o) => o.routeId === 'B1')!;
    expect(offerB150.lotMaxT).toBe(150);
    expect(offerB150.maxT).toBe(150);

    const overrideCounter = await gateway.sendCounteroffer({
      runId: 'run-b-override',
      offerId: offerB150.id,
      requestedQtyT: 150,
      proposedDeliveredPriceCentsPerT: 82000,
      proposedConditions: { dispatchAfterHumanApproval: true, validityMinutes: 15 },
    });
    expect(overrideCounter.decision).toBe('REJECTED');
  });

  it('binds complete 10-term OfferConfirmationBinding via quote.confirm and rejects spoofed prices', async () => {
    const gateway = new PolicyGateway();
    const { offers } = await gateway.discoverAll(
      { runId: 'run-confirm-1', request: NOMINAL_REQUEST },
      peerUrls,
    );

    const offerC2 = offers.find((o) => o.routeId === 'C2')!;

    // Spoofed discounted price on C2 without peer acceptance MUST be rejected
    const spoofedResp = await gateway.confirmOffer({
      runId: 'run-confirm-1',
      offerId: offerC2.id,
      qtyT: 300,
      expectedPriceCentsPerT: 60000,
    });
    expect(spoofedResp.decision).toBe('REJECTED');

    // Valid confirmation at C2 published rate (€685/t) returns full 10-term binding
    const validResp = await gateway.confirmOffer({
      runId: 'run-confirm-1',
      offerId: offerC2.id,
      qtyT: 300,
      expectedPriceCentsPerT: 68500,
    });
    expect(validResp.decision).toBe('CONFIRMED');
    expect(validResp.routeId).toBe('C2');
    expect(validResp.qtyT).toBe(300);
    expect(validResp.etaDay).toBe(5);
    expect(validResp.deliveredPriceCentsPerT).toBe(68500);
    expect(validResp.estimatedCbamCentsPerT).toBe(2500);

    const confirmedOffer = gateway.getTrustedOffer('run-confirm-1', offerC2.id)!;
    const binding = assertConfirmedOfferAllocation(confirmedOffer, {
      supplierId: 'C',
      offerId: confirmedOffer.id,
      offerRevision: confirmedOffer.revision,
      routeId: 'C2',
      qtyT: 300,
      expectedPriceCentsPerT: 68500,
      expectedCbamCentsPerT: 2500,
      expectedEtaDay: 5,
      expectedConditions: confirmedOffer.conditions,
      expectedExpiresAt: confirmedOffer.expiresAt,
    });
    expect(binding.etaDay).toBe(5);
    expect(binding.estimatedCbamCentsPerT).toBe(2500);

    const planLineBinding = assertPlanLineMatchesConfirmedOffer(confirmedOffer, {
      lineId: 'line-c2',
      offerId: confirmedOffer.id,
      offerRevision: confirmedOffer.revision,
      supplierId: 'C',
      lotId: confirmedOffer.lotId,
      routeId: 'C2',
      qtyT: 300,
      etaDay: 5,
      deliveredPriceCentsPerT: 68500,
      estimatedCbamCentsPerT: 2500,
      lineExCbamCents: 300 * 68500,
      lineCbamCents: 300 * 2500,
      lineLandedCents: 300 * 71000,
      cbamEvidenceStatus: 'VERIFIED_SIMULATED',
      conditions: confirmedOffer.conditions,
      expiresAt: confirmedOffer.expiresAt,
      confirmed: true,
      confirmedQtyT: 300,
    });
    expect(planLineBinding.confirmedQtyT).toBe(300);
  });
});
