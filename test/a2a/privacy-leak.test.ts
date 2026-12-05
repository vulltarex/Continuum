import { describe, it, expect } from 'vitest';
import {
  assertNoOutboundPolicyLeak,
  buildOutboundConfirmPayload,
  buildOutboundCounterofferPayload,
  buildOutboundRfqDiscoveryPayload,
} from '@carbonclear/shared';
import { PolicyGateway } from '../../apps/api/src/gateway/policy-gateway.js';

describe('PolicyGateway Outbound Data Protection (Gemini 4 Neon Ultra)', () => {
  it('constructs clean allowlisted rfq.discovery payload and drops unknown internal fields', () => {
    const gateway = new PolicyGateway();
    const dirtyInput = {
      type: 'rfq.discovery' as const,
      commandId: 'cmd-1',
      rfqId: 'rfq-1042',
      cnCode: '72083800',
      materialSpec: 'Hot-Rolled Steel Coil (EN 10025 / CN 72083800)',
      qtyT: 500,
      deliveryWindow: { maxEtaDay: 8 },
      destinationRegion: 'EU-RO-Pitesti',
      nonBinding: true as const,
      budgetCents: 38000000,
      downtimeCostCentsPerDay: 8000000,
      competitorOffers: [{ supplierId: 'C', price: 68500 }],
    };

    const wirePayload = gateway.prepareOutboundRfq('run-1', 'B', dirtyInput);
    expect(wirePayload).toEqual({
      type: 'rfq.discovery',
      commandId: 'cmd-1',
      rfqId: 'rfq-1042',
      cnCode: '72083800',
      materialSpec: 'Hot-Rolled Steel Coil (EN 10025 / CN 72083800)',
      qtyT: 500,
      deliveryWindow: { maxEtaDay: 8 },
      destinationRegion: 'EU-RO-Pitesti',
      nonBinding: true,
    });
    expect('budgetCents' in wirePayload).toBe(false);
    expect('downtimeCostCentsPerDay' in wirePayload).toBe(false);
    expect('competitorOffers' in wirePayload).toBe(false);
  });

  it('strips arbitrary LLM justification text from outbound counteroffers and retains it ONLY in internal audit data', () => {
    const gateway = new PolicyGateway();
    const wirePayload = gateway.prepareOutboundCounteroffer('run-2', 'B', {
      type: 'quote.counteroffer',
      commandId: 'cmd-2',
      rfqId: 'rfq-1042',
      offerId: 'offer-rfq-1042-B-B1',
      offerRevision: 1,
      routeId: 'B1',
      requestedQtyT: 200,
      proposedDeliveredPriceCentsPerT: 82000,
      proposedConditions: {
        commitFullLotT: 200,
        dispatchAfterHumanApproval: true,
        validityMinutes: 15,
      },
      nonBinding: true,
      internalRationale:
        'Internal ceiling is €835/t to fit €380,000 plant budget with C2 (€685/t) and avoid €80,000/day downtime.',
    });

    // Wire payload contains ONLY strict allowlisted typed fields — zero prose/justification.
    expect('justification' in wirePayload).toBe(false);
    expect('internalRationale' in wirePayload).toBe(false);
    expect(wirePayload.proposedConditions).toEqual({
      commitFullLotT: 200,
      dispatchAfterHumanApproval: true,
      validityMinutes: 15,
    });

    // Internal reasoning stays exclusively in internal audit data.
    const audit = gateway.getRedactedAuditTranscript('run-2');
    expect(audit).toHaveLength(1);
    expect(audit[0]?.redactedPayload).toEqual(wirePayload);
    expect(audit[0]?.internalRationale).toContain('Internal ceiling is €835/t');
  });

  it('does NOT falsely reject legitimate commercial prices matching sensitive internal numbers (e.g. 80000 or 83500 cents/t)', () => {
    const counterAt800 = buildOutboundCounterofferPayload({
      type: 'quote.counteroffer',
      commandId: 'cmd-800',
      rfqId: 'rfq-1042',
      offerId: 'offer-B1',
      offerRevision: 1,
      routeId: 'B1',
      requestedQtyT: 200,
      proposedDeliveredPriceCentsPerT: 80000, // €800.00/t (matches €80,000 downtime digits)
      proposedConditions: { commitFullLotT: 200, dispatchAfterHumanApproval: true },
      nonBinding: true,
    });
    expect(counterAt800.proposedDeliveredPriceCentsPerT).toBe(80000);

    const counterAt835 = buildOutboundCounterofferPayload({
      type: 'quote.counteroffer',
      commandId: 'cmd-835',
      rfqId: 'rfq-1042',
      offerId: 'offer-B1',
      offerRevision: 1,
      routeId: 'B1',
      requestedQtyT: 200,
      proposedDeliveredPriceCentsPerT: 83500, // €835.00/t (legitimate commercial price)
      proposedConditions: { commitFullLotT: 200, dispatchAfterHumanApproval: true },
      nonBinding: true,
    });
    expect(counterAt835.proposedDeliveredPriceCentsPerT).toBe(83500);

    const confirmAt800 = buildOutboundConfirmPayload({
      type: 'quote.confirm',
      commandId: 'cmd-c800',
      rfqId: 'rfq-1042',
      offerId: 'offer-B1',
      offerRevision: 2,
      routeId: 'B1',
      qtyT: 200,
      expectedPriceCentsPerT: 80000,
      dispatchAfterHumanApproval: true,
    });
    expect(confirmAt800.expectedPriceCentsPerT).toBe(80000);
  });

  it('rejects arbitrary outbound justification, unallowlisted sensitive keys, free-text conditions, and string leaks', () => {
    // Rejects arbitrary justification field on wire
    expect(() =>
      assertNoOutboundPolicyLeak({
        type: 'quote.counteroffer',
        commandId: 'cmd-3',
        rfqId: 'rfq-1042',
        offerId: 'offer-B1',
        offerRevision: 1,
        routeId: 'B1',
        requestedQtyT: 200,
        proposedDeliveredPriceCentsPerT: 82000,
        proposedConditions: { commitFullLotT: 200 },
        nonBinding: true,
        justification: 'Please reduce price to meet our €380k budget',
      }),
    ).toThrow(/POLICY_LEAK_BLOCKED/);

    // Rejects raw budget, downtime cost, internal ceiling, or competitor offers keys
    expect(() => assertNoOutboundPolicyLeak({ note: 'Our budget is 380000 EUR' })).toThrow(/POLICY_LEAK_BLOCKED/);
    expect(() => assertNoOutboundPolicyLeak({ downtimeCostCentsPerDay: 8000000 })).toThrow(/POLICY_LEAK_BLOCKED/);
    expect(() => assertNoOutboundPolicyLeak({ internalMaxAllowablePriceCentsPerT: 83500 })).toThrow(/POLICY_LEAK_BLOCKED/);
    expect(() => assertNoOutboundPolicyLeak({ competitorQuotes: [{ supplierId: 'C', price: 68500 }] })).toThrow(
      /POLICY_LEAK_BLOCKED/,
    );

    // Rejects free-text array in proposedConditions (must be structured validated fields)
    expect(() =>
      assertNoOutboundPolicyLeak({
        type: 'quote.counteroffer',
        commandId: 'cmd-4',
        rfqId: 'rfq-1042',
        offerId: 'offer-B1',
        offerRevision: 1,
        routeId: 'B1',
        requestedQtyT: 200,
        proposedDeliveredPriceCentsPerT: 82000,
        proposedConditions: ['Peer C quoted 685 EUR/t'],
        nonBinding: true,
      }),
    ).toThrow(/POLICY_LEAK_BLOCKED/);

    // Rejects sensitive text smuggled into materialSpec
    expect(() =>
      buildOutboundRfqDiscoveryPayload({
        type: 'rfq.discovery',
        commandId: 'cmd-5',
        rfqId: 'rfq-1042',
        cnCode: '72083800',
        materialSpec: 'HRC budget 380000 rival Peer C',
        qtyT: 500,
        deliveryWindow: { maxEtaDay: 8 },
        destinationRegion: 'EU-RO-Pitesti',
        nonBinding: true,
      }),
    ).toThrow(/POLICY_LEAK_BLOCKED/);
  });

  it('blocks unregistered or LLM-crafted offerIds in sendCounteroffer and confirmOffer before any network call', async () => {
    const gateway = new PolicyGateway();

    await expect(
      gateway.sendCounteroffer({
        runId: 'run-unreg-1',
        offerId: 'offer-forged-budget-380000',
        requestedQtyT: 200,
        proposedDeliveredPriceCentsPerT: 82000,
        proposedConditions: { commitFullLotT: 200, dispatchAfterHumanApproval: true },
        internalRationale: 'LLM tried to invent an offerId',
      }),
    ).rejects.toThrow(/POLICY_LEAK_BLOCKED: UNREGISTERED_OFFER_ID/);

    await expect(
      gateway.confirmOffer({
        runId: 'run-unreg-1',
        offerId: 'offer-forged-rival-peer-c',
        qtyT: 300,
        expectedPriceCentsPerT: 68500,
      }),
    ).rejects.toThrow(/POLICY_LEAK_BLOCKED: UNREGISTERED_OFFER_ID/);

    // Zero outbound audit records written when blocked by registry check
    expect(gateway.getRedactedAuditTranscript('run-unreg-1')).toEqual([]);
  });
});
