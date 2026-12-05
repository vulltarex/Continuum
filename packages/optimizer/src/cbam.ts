import type { CbamEvidenceStatus, MoneyCents } from '@carbonclear/shared';
import { multiplyCents } from './money.js';

/** Deterministic 2026 synthetic CBAM lookup (integer EUR cents per tonne of product). Owned by Claude 2 Pro (Optimization & Reliability Engineer). */
export const SYNTHETIC_CBAM_RATES_CENTS_PER_T: Readonly<Record<CbamEvidenceStatus, MoneyCents>> = Object.freeze({
  EU_FREE_CIRCULATION: 0,
  VERIFIED_SIMULATED: 2500,
  DEFAULT_UNVERIFIED: 6500,
});

/** True when the status is a known evidence class and the claimed rate equals the synthetic table rate. */
export function isValidCbamRate(status: CbamEvidenceStatus, claimedCentsPerT: MoneyCents): boolean {
  if (!Object.prototype.hasOwnProperty.call(SYNTHETIC_CBAM_RATES_CENTS_PER_T, status)) return false;
  return Number.isSafeInteger(claimedCentsPerT) && SYNTHETIC_CBAM_RATES_CENTS_PER_T[status] === claimedCentsPerT;
}

/**
 * Returns the trusted table rate for an evidence status. Throws INVALID_CBAM_RATE when the claimed
 * rate differs from the table (a supplier can never lower its own CBAM exposure by spoofing the rate).
 */
export function resolveCbamRateCentsPerT(status: CbamEvidenceStatus, claimedCentsPerT: MoneyCents): MoneyCents {
  if (!isValidCbamRate(status, claimedCentsPerT)) {
    const tableRate = Object.prototype.hasOwnProperty.call(SYNTHETIC_CBAM_RATES_CENTS_PER_T, status)
      ? String(SYNTHETIC_CBAM_RATES_CENTS_PER_T[status])
      : 'unknown status';
    throw new Error(
      `INVALID_CBAM_RATE: claimed ${String(claimedCentsPerT)} cents/t for "${String(status)}" but the synthetic 2026 table rate is ${tableRate}`,
    );
  }
  return SYNTHETIC_CBAM_RATES_CENTS_PER_T[status];
}

export function computeEstimatedCbamCents(qtyT: number, estimatedCbamCentsPerT: MoneyCents): MoneyCents {
  return multiplyCents(qtyT, estimatedCbamCentsPerT, 'estimatedCbam');
}
