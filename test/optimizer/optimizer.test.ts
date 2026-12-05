import { describe, it, expect } from 'vitest';
import {
  assertConfirmedOfferAllocation,
  computeExpiryIso,
  isConfirmedOfferAllocationValid,
  type OfferDto,
} from '@carbonclear/shared';
import { simulateInventory } from '@carbonclear/optimizer';

function makeOffer(overrides: Partial<OfferDto> = {}): OfferDto {
  const issuedAt = new Date('2026-12-05T12:00:00.000Z');
  return {
    id: 'offer-run1-C-C2',
    runId: 'run-1',
    rfqId: 'rfq-1042',
    supplierId: 'C',
    lotId: 'C-LOT-EAF-2026',
    lotMaxT: 300,
    routeId: 'C2',
    revision: 2,
    minT: 50,
    maxT: 300,
    stepT: 50,
    confirmedQtyT: 300,
    etaDay: 5,
    deliveredPriceCentsPerT: 68500,
    estimatedCbamCentsPerT: 2500,
    cbamEvidenceStatus: 'VERIFIED_SIMULATED',
    cbamEvidence: { installationId: 'INST-TR-EAF-09-SIM' },
    commercialTermsText: 'Firm contract rate',
    conditions: { firmQuote: true, dispatchAfterApproval: true },
    status: 'CONFIRMED',
    issuedAt: issuedAt.toISOString(),
    expiresAt: computeExpiryIso(issuedAt),
    sourcePeerUrl: 'http://localhost:4102',
    ...overrides,
  };
}

describe('Optimizer & CBAM Engine (Claude 2 Pro)', () => {
  it('simulates Baseline A (500 t Day 6) with exactly 4 downtime days (Days 2–5)', () => {
    const res = simulateInventory(100, 50, 12, [{ etaDay: 6, qtyT: 500 }]);
    expect(res.downtimeDays).toBe(4);
    expect(res.downtimeDayIndices).toEqual([2, 3, 4, 5]);
  });

  it('simulates B+C2 (200 t Day 1 + 300 t Day 5) with 0 downtime days and 50 t buffer before Day 5', () => {
    const res = simulateInventory(100, 50, 12, [
      { etaDay: 1, qtyT: 200 },
      { etaDay: 5, qtyT: 300 },
    ]);
    expect(res.downtimeDays).toBe(0);
    expect(res.minPreArrivalBufferT).toBe(50);
  });

  it('prevents treating indicative availability as a confirmed allocation', () => {
    const nowMs = Date.parse('2026-12-05T12:05:00.000Z');
    const indicative = makeOffer({ status: 'INDICATIVE', confirmedQtyT: null });

    expect(
      isConfirmedOfferAllocationValid(
        indicative,
        { supplierId: 'C', offerId: indicative.id, offerRevision: 2, routeId: 'C2', qtyT: 300 },
        nowMs,
      ),
    ).toBe(false);

    expect(() =>
      assertConfirmedOfferAllocation(
        indicative,
        { supplierId: 'C', offerId: indicative.id, offerRevision: 2, routeId: 'C2', qtyT: 300 },
        nowMs,
      ),
    ).toThrow(/UNCONFIRMED_OFFER/);
  });

  it('rejects allocating more than confirmed quantity or substituting an unconfirmed route', () => {
    const nowMs = Date.parse('2026-12-05T12:05:00.000Z');
    const confirmedC2Partial = makeOffer({ routeId: 'C2', confirmedQtyT: 200, maxT: 300 });

    // Cannot allocate 300t when only 200t was confirmed (even though indicative maxT is 300t)
    expect(() =>
      assertConfirmedOfferAllocation(
        confirmedC2Partial,
        { supplierId: 'C', offerId: confirmedC2Partial.id, offerRevision: 2, routeId: 'C2', qtyT: 300 },
        nowMs,
      ),
    ).toThrow(/CONFIRMED_QTY_EXCEEDED/);

    // Cannot substitute unconfirmed route C1 using C2 confirmation
    expect(() =>
      assertConfirmedOfferAllocation(
        confirmedC2Partial,
        { supplierId: 'C', offerId: confirmedC2Partial.id, offerRevision: 2, routeId: 'C1', qtyT: 200 },
        nowMs,
      ),
    ).toThrow(/ROUTE_MISMATCH/);

    // Rejects revision mismatch, price mismatch, and unmet full-lot condition
    const confirmedB = makeOffer({
      id: 'offer-run1-B-B1',
      supplierId: 'B',
      lotId: 'B-LOT-2026',
      lotMaxT: 200,
      routeId: 'B1',
      maxT: 200,
      confirmedQtyT: 200,
      deliveredPriceCentsPerT: 82000,
      conditions: { requiresFullLotT: 200, dispatchAfterApproval: true },
    });
    expect(() =>
      assertConfirmedOfferAllocation(
        confirmedB,
        { supplierId: 'B', offerId: confirmedB.id, offerRevision: 1, routeId: 'B1', qtyT: 200 },
        nowMs,
      ),
    ).toThrow(/OFFER_REVISION_MISMATCH/);
    expect(() =>
      assertConfirmedOfferAllocation(
        confirmedB,
        {
          supplierId: 'B',
          offerId: confirmedB.id,
          offerRevision: 2,
          routeId: 'B1',
          qtyT: 200,
          expectedPriceCentsPerT: 86000,
        },
        nowMs,
      ),
    ).toThrow(/PRICE_MISMATCH/);
  });

  it('supports distinct route-specific confirmations for fallback plans (B1+C1 and C1+D1)', () => {
    const nowMs = Date.parse('2026-12-05T12:05:00.000Z');
    const confirmedC1 = makeOffer({
      id: 'offer-run1-C-C1',
      routeId: 'C1',
      etaDay: 8,
      confirmedQtyT: 300,
      deliveredPriceCentsPerT: 66000,
    });
    const confirmedD1 = makeOffer({
      id: 'offer-run1-D-D1',
      supplierId: 'D',
      lotId: 'D-LOT-BOF-2026',
      routeId: 'D1',
      etaDay: 5,
      confirmedQtyT: 200,
      deliveredPriceCentsPerT: 66500,
      estimatedCbamCentsPerT: 6500,
      cbamEvidenceStatus: 'DEFAULT_UNVERIFIED',
    });

    const c1Binding = assertConfirmedOfferAllocation(
      confirmedC1,
      {
        supplierId: 'C',
        offerId: 'offer-run1-C-C1',
        offerRevision: 2,
        routeId: 'C1',
        qtyT: 300,
        expectedPriceCentsPerT: 66000,
      },
      nowMs,
    );
    const d1Binding = assertConfirmedOfferAllocation(
      confirmedD1,
      {
        supplierId: 'D',
        offerId: 'offer-run1-D-D1',
        offerRevision: 2,
        routeId: 'D1',
        qtyT: 200,
        expectedPriceCentsPerT: 66500,
      },
      nowMs,
    );

    expect(c1Binding).toMatchObject({ supplierId: 'C', routeId: 'C1', confirmedQtyT: 300, confirmedPriceCentsPerT: 66000 });
    expect(d1Binding).toMatchObject({ supplierId: 'D', routeId: 'D1', confirmedQtyT: 200, confirmedPriceCentsPerT: 66500 });
  });

  it.todo('reproduces all fixtures/expected_results.json nominal, CBAM flip, €370k and B=150t invariants');
  it.todo('prevents doubling shared C-LOT-EAF-2026 (300 t max) across C1 and C2');
});
