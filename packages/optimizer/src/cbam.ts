import type { CbamEvidenceStatus, MoneyCents } from '@carbonclear/shared';

/** Deterministic 2026 synthetic CBAM lookup (integer EUR cents per tonne of product). Owned by Claude 2 Pro (Optimization & Reliability Engineer). */
export const SYNTHETIC_CBAM_RATES_CENTS_PER_T: Record<CbamEvidenceStatus, MoneyCents> = {
  EU_FREE_CIRCULATION: 0,
  VERIFIED_SIMULATED: 2500,
  DEFAULT_UNVERIFIED: 6500,
};

export function computeEstimatedCbamCents(qtyT: number, estimatedCbamCentsPerT: MoneyCents): MoneyCents {
  return qtyT * estimatedCbamCentsPerT;
}
