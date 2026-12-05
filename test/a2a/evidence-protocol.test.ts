import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildOutboundEvidenceRequestPayload,
  type RequestConfig,
  type SupplierId,
} from '@carbonclear/shared';
import {
  createComplianceEngine,
  loadSupplierProfiles,
} from '../../packages/optimizer/src/index.js';
import { PolicyGateway } from '../../apps/api/src/gateway/policy-gateway.js';
import { startPeerServer, type RunningPeerServer } from '../../apps/peers/src/server.js';

const FIXED_NOW_ISO = '2026-12-05T12:05:00.000Z';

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

async function overridePeer(
  peer: RunningPeerServer,
  body: Record<string, unknown>,
): Promise<Response> {
  return fetch(`${peer.baseUrl}/dev/override`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('A2A v1.0 Compliance Evidence Protocol & Isolated Peer Scenarios (#47)', () => {
  let peerB: RunningPeerServer;
  let peerC: RunningPeerServer;
  let peerD: RunningPeerServer;
  let peerUrls: Record<SupplierId, string>;
  const complianceEngine = createComplianceEngine();
  const profiles = loadSupplierProfiles();

  beforeAll(async () => {
    const fixedClock = () => new Date(FIXED_NOW_ISO);
    [peerB, peerC, peerD] = await Promise.all([
      startPeerServer('B', { port: 0, now: fixedClock }),
      startPeerServer('C', { port: 0, now: fixedClock }),
      startPeerServer('D', { port: 0, now: fixedClock }),
    ]);
    peerUrls = { B: peerB.baseUrl, C: peerC.baseUrl, D: peerD.baseUrl };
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

  it('advertises compliance.evidence_request in AgentCard and rejects unallowlisted scenarioId traversal', async () => {
    const cardRes = await fetch(peerD.agentCardUrl);
    expect(cardRes.status).toBe(200);
    const card = (await cardRes.json()) as {
      skills: Array<{ description: string; examples: string[] }>;
    };
    expect(card.skills[0]?.examples).toContain('compliance.evidence_request');
    expect(card.skills[0]?.description).toContain('compliance.evidence_request');

    // Reject path traversal / arbitrary scenario IDs
    const badRes = await overridePeer(peerD, { scenarioId: '../../buyer_fixture' });
    expect(badRes.status).toBe(400);
    const badJson = (await badRes.json()) as { ok: boolean; error: string };
    expect(badJson.ok).toBe(false);
    expect(badJson.error).toContain('INVALID_SCENARIO');

    // Default startup & reset always restore v4_frozen
    const healthRes = await fetch(`${peerD.baseUrl}/health`);
    const health = (await healthRes.json()) as Record<string, unknown>;
    expect(health.activeScenarioId).toBe('v4_frozen');
    expect(health.evidenceBehavior).toBe('provide_valid');
    expect('privatePolicy' in health).toBe(false);
  });

  it('Acceptance Tests #3 & #4: executes real A2A compliance.evidence_request -> response and unblocks Peer D deterministically', async () => {
    // Switch all 3 peers to isolated demo_recovery_compliance fixtures
    for (const peer of [peerB, peerC, peerD]) {
      const res = await overridePeer(peer, { scenarioId: 'demo_recovery_compliance' });
      expect(res.status).toBe(200);
    }

    const gateway = new PolicyGateway();
    const runId = 'run-a2a-ev-valid';
    const discovery = await gateway.discoverAll(
      { runId, request: NOMINAL_REQUEST, rfqId: 'rfq-ev-valid' },
      peerUrls,
    );
    expect(discovery.errors).toEqual([]);
    const offerD = discovery.offers.find((o) => o.supplierId === 'D')!;
    expect(offerD).toBeDefined();
    expect(offerD.lotId).toBe('D-LOT-COMP-2026');

    // Initial deterministic screening: D requires lot-bound melt-and-pour + origin declaration
    const initial = complianceEngine.evaluateOffers({
      offers: discovery.offers,
      request: NOMINAL_REQUEST,
      supplierProfiles: profiles,
      nowIso: FIXED_NOW_ISO,
    });
    expect(initial.complianceByOfferId[offerD.id]?.overallStatus).toBe('EVIDENCE_REQUESTED');

    // Real @a2a-js/sdk compliance.evidence_request via PolicyGateway
    const evidenceResponse = await gateway.requestComplianceEvidence({
      runId,
      offerId: offerD.id,
      cnCode: NOMINAL_REQUEST.cnCode,
      requestedEvidenceTypes: ['MELT_AND_POUR_CERT', 'ORIGIN_DECLARATION'],
      internalRationale: 'Internal ceiling €380,000 budget check — must NEVER leave on A2A wire.',
    });

    expect(evidenceResponse.type).toBe('compliance.evidence_response');
    expect(evidenceResponse.supplierId).toBe('D');
    expect(evidenceResponse.offerId).toBe(offerD.id);
    expect(evidenceResponse.lotId).toBe('D-LOT-COMP-2026');
    expect(evidenceResponse.decision).toBe('PROVIDED');
    expect(evidenceResponse.evidenceBundle).toHaveLength(2);
    expect(evidenceResponse.evidenceBundle.every((d) => d.synthetic === true)).toBe(true);

    // Deterministic validation + re-evaluation flips D to PASS
    const validation = complianceEngine.validateIncomingEvidence({
      offer: offerD,
      response: evidenceResponse,
      nowIso: FIXED_NOW_ISO,
    });
    expect(validation.valid).toBe(true);
    expect(validation.acceptedDocuments).toHaveLength(2);

    const updatedOfferD = gateway.getTrustedOffer(runId, offerD.id)!;
    expect(updatedOfferD.revision).toBe(offerD.revision); // revision unchanged by evidence attachment
    expect(updatedOfferD.evidenceDocuments).toHaveLength(2);

    const after = complianceEngine.evaluateOffers({
      offers: gateway.getTrustedOffers(runId),
      request: NOMINAL_REQUEST,
      supplierProfiles: profiles,
      nowIso: FIXED_NOW_ISO,
    });
    expect(after.complianceByOfferId[offerD.id]?.overallStatus).toBe('PASS');
    expect(after.complianceByOfferId[offerD.id]?.approvable).toBe(true);

    // Verify redacted A2A audit recorded both OUTBOUND and INBOUND without leaking internalRationale on wire
    const transcript = gateway.getRedactedAuditTranscript(runId);
    const outboundEv = transcript.find(
      (e) => e.direction === 'OUTBOUND' && e.messageType === 'compliance.evidence_request',
    );
    expect(outboundEv).toBeDefined();
    expect(outboundEv?.leakCheckPassed).toBe(true);
    expect(JSON.stringify(outboundEv?.redactedPayload)).not.toContain('380,000');
    expect(JSON.stringify(outboundEv?.redactedPayload)).not.toContain('internalRationale');
    expect(outboundEv?.internalRationale).toContain('must NEVER leave on A2A wire');
  });

  it('Acceptance Tests #5 & #6: mismatched-lot, stale, invalid, and refused peer responses NEVER unblock Peer D', async () => {
    const faultModes: Array<{
      behavior: 'provide_mismatched_lot' | 'provide_stale' | 'provide_invalid' | 'refuse';
      expectedDecision: 'PROVIDED' | 'REFUSED';
    }> = [
      { behavior: 'provide_mismatched_lot', expectedDecision: 'PROVIDED' },
      { behavior: 'provide_stale', expectedDecision: 'PROVIDED' },
      { behavior: 'provide_invalid', expectedDecision: 'PROVIDED' },
      { behavior: 'refuse', expectedDecision: 'REFUSED' },
    ];

    for (const mode of faultModes) {
      await overridePeer(peerD, {
        scenarioId: 'demo_recovery_compliance',
        evidenceBehavior: mode.behavior,
      });

      const gateway = new PolicyGateway();
      const runId = `run-fault-${mode.behavior}`;
      const discovery = await gateway.discoverAll(
        { runId, request: NOMINAL_REQUEST, rfqId: `rfq-${mode.behavior}` },
        { B: peerB.baseUrl, C: peerC.baseUrl, D: peerD.baseUrl },
      );
      const offerD = discovery.offers.find((o) => o.supplierId === 'D')!;

      const resp = await gateway.requestComplianceEvidence({
        runId,
        offerId: offerD.id,
        cnCode: NOMINAL_REQUEST.cnCode,
        requestedEvidenceTypes: ['MELT_AND_POUR_CERT', 'ORIGIN_DECLARATION'],
      });
      expect(resp.decision).toBe(mode.expectedDecision);

      const validation = complianceEngine.validateIncomingEvidence({
        offer: offerD,
        response: resp,
        nowIso: FIXED_NOW_ISO,
      });
      expect(validation.valid).toBe(false);
      expect(validation.acceptedDocuments).toHaveLength(0);

      // Even after attaching untrusted docs to registry, deterministic re-evaluation refuses to unblock D
      const reeval = complianceEngine.evaluateOffers({
        offers: gateway.getTrustedOffers(runId),
        request: NOMINAL_REQUEST,
        supplierProfiles: profiles,
        nowIso: FIXED_NOW_ISO,
      });
      expect(reeval.complianceByOfferId[offerD.id]?.overallStatus).not.toBe('PASS');
      expect(reeval.complianceByOfferId[offerD.id]?.approvable).toBe(false);
    }
  });

  it('Acceptance Test #17: PolicyGateway blocks unregistered offerIds, extra fields, and policy leaks on evidence requests', async () => {
    const gateway = new PolicyGateway();
    await expect(
      gateway.requestComplianceEvidence({
        runId: 'run-leak-test',
        offerId: 'offer-hallucinated-999',
        cnCode: '72083800',
        requestedEvidenceTypes: ['MELT_AND_POUR_CERT'],
      }),
    ).rejects.toThrow(/POLICY_LEAK_BLOCKED: UNREGISTERED_OFFER_ID/);

    // Direct outbound builder rejects forbidden budget/downtime/rival strings in any string field
    expect(() =>
      buildOutboundEvidenceRequestPayload({
        type: 'compliance.evidence_request',
        commandId: 'cmd-leak-budget-380000',
        rfqId: 'rfq-1',
        offerId: 'offer-1',
        offerRevision: 1,
        lotId: 'D-LOT-COMP-2026',
        cnCode: '72083800',
        requestedEvidenceTypes: ['MELT_AND_POUR_CERT'],
        nonBinding: true,
      }),
    ).toThrow(/POLICY_LEAK_BLOCKED/);
  });
});
