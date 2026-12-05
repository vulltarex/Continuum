import { describe, it, expect } from 'vitest';
import { assertNoOutboundPolicyLeak } from '@carbonclear/shared';

describe('PolicyGateway Anti-Leak Guard (Issue #3 · Dev 2)', () => {
  it('allows clean rfq.discovery payload', () => {
    expect(() =>
      assertNoOutboundPolicyLeak({
        type: 'rfq.discovery',
        commandId: 'cmd-1',
        rfqId: 'rfq-1042',
        cnCode: '72083800',
        materialSpec: 'Hot-Rolled Steel Coil',
        qtyT: 500,
        deliveryWindow: { maxEtaDay: 8 },
        destinationRegion: 'EU-RO-Pitesti',
        nonBinding: true,
      }),
    ).not.toThrow();
  });

  it('blocks outbound payload leaking plant budget (€380k), downtime (€80k) or internal ceiling (€835/t)', () => {
    expect(() => assertNoOutboundPolicyLeak({ note: 'Our budget is 380000 EUR' })).toThrow(/POLICY_LEAK_BLOCKED/);
    expect(() => assertNoOutboundPolicyLeak({ downtimeCost: 8000000 })).toThrow(/POLICY_LEAK_BLOCKED/);
    expect(() => assertNoOutboundPolicyLeak({ internalCeiling: 83500 })).toThrow(/POLICY_LEAK_BLOCKED/);
  });
});
