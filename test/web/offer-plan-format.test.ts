import { describe, expect, it } from 'vitest';
import {
  describeConditions,
  formatEur,
  formatTtl,
  formValuesFromRequest,
  netBenefitDisplay,
  toSourcingLaunchInput,
  transportLabel,
  validateSourcingForm,
} from '../../apps/web/src/components/offer-plan-format.js';

/** #16 procurement workspace & offer/plan drawer helpers. Owned by Claude 1 Pro (Full-Stack Engineer). */

const REQUEST = {
  id: 'req-src-hrc-500',
  cnCode: '72083800',
  materialSpec: 'Hot-Rolled Steel Coil (EN 10025 / CN 72083800)',
  requiredQtyT: 500,
  initialStockT: 100,
  dailyConsumptionT: 50,
  horizonDays: 12,
  budgetCents: 38_000_000,
  downtimeCostCentsPerDay: 8_000_000,
  maxSuppliers: 2,
  lotStepT: 50,
  deliveryDeadlineDay: 8,
  destinationRegion: 'EU-RO-Pitesti',
  quoteTtlSeconds: 900,
  achizitorApprovalLimitCents: 20_000_000,
};

describe('#16 money, TTL and wording helpers', () => {
  it('formats integer cents as euros without floating-point drift', () => {
    expect(formatEur(37_700_000)).toBe('€377,000');
    expect(formatEur(-800_000)).toBe('−€8,000');
    expect(formatEur(28_800_000, { signed: true })).toBe('+€288,000');
    expect(formatEur(82_050)).toBe('€820.5');
    expect(formatEur(null)).toBe('—');
  });

  it('counts down the 15-minute quote TTL and flags expiry and invalid timestamps', () => {
    const now = Date.parse('2026-12-05T12:00:00.000Z');
    expect(formatTtl('2026-12-05T12:15:00.000Z', now)).toEqual({ label: '15:00 left', expired: false, urgent: false });
    expect(formatTtl('2026-12-05T12:02:05.000Z', now)).toEqual({ label: '2:05 left', expired: false, urgent: true });
    expect(formatTtl('2026-12-05T12:00:00.000Z', now)).toMatchObject({ label: 'Expired', expired: true });
    expect(formatTtl('not-a-date', now)).toMatchObject({ expired: true });
    expect(formatTtl(null, now).label).toBe('—');
  });

  it('never fabricates a freight split: shows separate transport only when the supplier quoted it', () => {
    expect(transportLabel({ priceIncludesTransport: true })).toBe('Transport included (unbundled freight not separately quoted)');
    expect(transportLabel({})).toBe('Transport included (unbundled freight not separately quoted)');
    expect(
      transportLabel({
        originMetadata: { supplierName: 'X', originSummary: 'x', priceIncludesTransport: false, independentTransportCentsPerT: 3_500, pricingBasisLabel: 'EXW' },
      }),
    ).toBe('Transport quoted separately: €35/t');
  });

  it('describes structured conditions in plain language', () => {
    expect(describeConditions({ requiresFullLotT: 200, dispatchAfterApproval: true })).toEqual([
      'Requires full lot of 200 t',
      'Dispatch only after buyer approval',
    ]);
    expect(describeConditions(undefined)).toEqual([]);
  });

  it('shows net benefit vs benchmark only in RECOVERY mode with a real benchmark', () => {
    const plan = { netBenefitVsBenchmarkCents: 28_800_000, isBenchmark: false };
    expect(netBenefitDisplay(plan, 'RECOVERY')).toBe('+€288,000');
    expect(netBenefitDisplay(plan, 'SOURCING')).toBeNull();
    expect(netBenefitDisplay({ netBenefitVsBenchmarkCents: null, isBenchmark: false }, 'RECOVERY')).toBeNull();
    expect(netBenefitDisplay({ netBenefitVsBenchmarkCents: 0, isBenchmark: true }, 'RECOVERY')).toBeNull();
  });
});

describe('#16 procurement form validation & launch payload', () => {
  it('prefills from the fixture request and converts euros back to integer cents', () => {
    const values = formValuesFromRequest(REQUEST);
    expect(values).toMatchObject({ requiredQtyT: 500, budgetEur: 380_000, downtimeCostEurPerDay: 80_000 });
    expect(validateSourcingForm(values)).toEqual({});
    expect(toSourcingLaunchInput(values, REQUEST.materialSpec)).toEqual({
      cnCode: '72083800',
      materialSpec: REQUEST.materialSpec,
      requiredQtyT: 500,
      budgetCents: 38_000_000,
      deliveryDeadlineDay: 8,
      initialStockT: 100,
      dailyConsumptionT: 50,
      destinationRegion: 'EU-RO-Pitesti',
      maxSuppliers: 2,
      lotStepT: 50,
      downtimeCostCentsPerDay: 8_000_000,
    });
  });

  it('rejects quantities off the lot step, non-positive budgets and impossible deadlines', () => {
    const values = formValuesFromRequest(REQUEST);
    expect(validateSourcingForm({ ...values, requiredQtyT: 230 }).requiredQtyT).toMatch(/multiple of 50/);
    expect(validateSourcingForm({ ...values, budgetEur: 0 }).budgetEur).toBeDefined();
    expect(validateSourcingForm({ ...values, deliveryDeadlineDay: -1 }).deliveryDeadlineDay).toBeDefined();
    expect(validateSourcingForm({ ...values, maxSuppliers: 0 }).maxSuppliers).toBeDefined();
    expect(validateSourcingForm({ ...values, lotStepT: 0 }).lotStepT).toBeDefined();
  });
});
