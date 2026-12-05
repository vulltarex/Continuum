/**
 * Single expiry mechanism: real 15-minute TTL (900_000 ms) + Simulate Quote Expiry trigger.
 * Owned by Dev 1 (Issue #2).
 */
export const QUOTE_TTL_MS = 15 * 60 * 1000;

export function computeExpiryIso(issuedAt: Date = new Date()): string {
  return new Date(issuedAt.getTime() + QUOTE_TTL_MS).toISOString();
}

export function isOfferExpired(expiresAtIso: string, nowMs: number = Date.now()): boolean {
  return new Date(expiresAtIso).getTime() <= nowMs;
}
