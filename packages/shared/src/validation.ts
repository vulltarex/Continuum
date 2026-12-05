import type { MoneyCents, OfferConfirmationBinding, OfferDto, SupplierId } from './types.js';

/** Frozen V4 single-clock quote TTL: 15 minutes (900,000 ms). */
export const QUOTE_TTL_MS = 15 * 60 * 1000;

/** Strict ISO-8601 timestamp with explicit timezone offset or UTC 'Z'. */
const STRICT_ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Parses and validates an ISO-8601 expiration timestamp strictly.
 * Rejects empty, malformed, non-ISO, or unparseable timestamps rather than evaluating NaN as unexpired.
 */
export function parseExpiryTimestampMs(expiresAtIso: string): number {
  if (typeof expiresAtIso !== 'string' || !STRICT_ISO_TIMESTAMP_REGEX.test(expiresAtIso)) {
    throw new Error(`INVALID_EXPIRY_TIMESTAMP: "${String(expiresAtIso)}" is not a valid ISO-8601 timestamp`);
  }
  const [datePart] = expiresAtIso.split('T');
  const [yearStr, monthStr, dayStr] = (datePart ?? '').split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  const ms = Date.parse(expiresAtIso);
  if (!Number.isFinite(ms)) {
    throw new Error(`INVALID_EXPIRY_TIMESTAMP: "${expiresAtIso}" could not be parsed`);
  }

  // Guard against calendar rollovers such as 2026-02-31 silently normalizing to March.
  const checkUtc = new Date(Date.UTC(year, month - 1, day));
  if (
    checkUtc.getUTCFullYear() !== year ||
    checkUtc.getUTCMonth() !== month - 1 ||
    checkUtc.getUTCDate() !== day
  ) {
    throw new Error(`INVALID_EXPIRY_TIMESTAMP: "${expiresAtIso}" is not a valid calendar date`);
  }

  return ms;
}

/** Computes real 15-minute TTL expiration timestamp from issuedAt. */
export function computeExpiryIso(issuedAt: Date = new Date()): string {
  const issuedMs = issuedAt.getTime();
  if (!Number.isFinite(issuedMs)) {
    throw new Error('INVALID_EXPIRY_TIMESTAMP: issuedAt must be a valid Date');
  }
  return new Date(issuedMs + QUOTE_TTL_MS).toISOString();
}

/**
 * Computes a real past ISO timestamp for Simulate Quote Expiry so simulated expiration
 * exercises the exact same single-clock validation path as real 15-minute TTL expiration.
 */
export function computeSimulatedExpiredIso(nowMs: number = Date.now()): string {
  if (!Number.isFinite(nowMs)) {
    throw new Error('INVALID_EXPIRY_TIMESTAMP: nowMs must be a finite number');
  }
  return new Date(nowMs - 1_000).toISOString();
}

/**
 * Single-clock expiration check. Rejects invalid timestamps by throwing INVALID_EXPIRY_TIMESTAMP.
 */
export function isOfferExpired(expiresAtIso: string, nowMs: number = Date.now()): boolean {
  if (!Number.isFinite(nowMs)) {
    throw new Error('INVALID_EXPIRY_TIMESTAMP: nowMs must be a finite number');
  }
  const expiryMs = parseExpiryTimestampMs(expiresAtIso);
  return expiryMs <= nowMs;
}

/** Asserts that an ISO expiration timestamp is valid and strictly in the future relative to nowMs. */
export function assertOfferNotExpired(expiresAtIso: string, nowMs: number = Date.now()): void {
  if (isOfferExpired(expiresAtIso, nowMs)) {
    throw new Error(`QUOTE_EXPIRED: expiration timestamp "${expiresAtIso}" is at or before current clock`);
  }
}

export interface ExpectedOfferAllocation {
  supplierId: SupplierId;
  offerId: string;
  offerRevision: number;
  routeId: string;
  qtyT: number;
  expectedPriceCentsPerT?: MoneyCents;
}

/**
 * Validates that an offer carries a valid, unexpired, route- and quantity-bound confirmation
 * covering the exact requested allocation. Indicative availability never satisfies this check.
 */
export function assertConfirmedOfferAllocation(
  offer: OfferDto,
  expected: ExpectedOfferAllocation,
  nowMs: number = Date.now(),
): OfferConfirmationBinding {
  if (offer.status !== 'CONFIRMED') {
    throw new Error(
      `UNCONFIRMED_OFFER: offer "${offer.id}" has status "${offer.status}" (expected "CONFIRMED")`,
    );
  }

  // Always validate expiration timestamp strictly before accepting any confirmation.
  assertOfferNotExpired(offer.expiresAt, nowMs);

  if (offer.supplierId !== expected.supplierId) {
    throw new Error(
      `SUPPLIER_MISMATCH: offer "${offer.id}" belongs to "${offer.supplierId}", expected "${expected.supplierId}"`,
    );
  }
  if (offer.id !== expected.offerId || offer.revision !== expected.offerRevision) {
    throw new Error(
      `OFFER_REVISION_MISMATCH: expected "${expected.offerId}@r${expected.offerRevision}", got "${offer.id}@r${offer.revision}"`,
    );
  }
  if (offer.routeId !== expected.routeId) {
    throw new Error(
      `ROUTE_MISMATCH: offer "${offer.id}" is bound to route "${offer.routeId}", cannot substitute "${expected.routeId}"`,
    );
  }

  const maxAllowedQty = Math.min(offer.maxT, offer.lotMaxT);
  if (
    offer.confirmedQtyT === null ||
    !Number.isInteger(offer.confirmedQtyT) ||
    offer.confirmedQtyT <= 0 ||
    offer.confirmedQtyT < offer.minT ||
    offer.confirmedQtyT > maxAllowedQty
  ) {
    throw new Error(
      `INVALID_CONFIRMED_QTY: offer "${offer.id}" has invalid confirmedQtyT=${String(offer.confirmedQtyT)}`,
    );
  }

  if (expected.qtyT > offer.confirmedQtyT) {
    throw new Error(
      `CONFIRMED_QTY_EXCEEDED: requested ${expected.qtyT}t exceeds confirmed allocation ${offer.confirmedQtyT}t for "${offer.id}"`,
    );
  }
  if (expected.qtyT !== offer.confirmedQtyT) {
    throw new Error(
      `CONFIRMED_QTY_MISMATCH: offer "${offer.id}" is confirmed for exact quantity ${offer.confirmedQtyT}t, not ${expected.qtyT}t`,
    );
  }

  if (
    expected.expectedPriceCentsPerT !== undefined &&
    offer.deliveredPriceCentsPerT !== expected.expectedPriceCentsPerT
  ) {
    throw new Error(
      `PRICE_MISMATCH: offer "${offer.id}" confirmed price ${offer.deliveredPriceCentsPerT} != expected ${expected.expectedPriceCentsPerT}`,
    );
  }

  if (
    offer.conditions.requiresFullLotT !== undefined &&
    expected.qtyT !== offer.conditions.requiresFullLotT
  ) {
    throw new Error(
      `CONDITIONS_NOT_MET: offer "${offer.id}" requires full lot ${offer.conditions.requiresFullLotT}t, got ${expected.qtyT}t`,
    );
  }
  if (
    offer.conditions.commitFullLotT !== undefined &&
    expected.qtyT !== offer.conditions.commitFullLotT
  ) {
    throw new Error(
      `CONDITIONS_NOT_MET: offer "${offer.id}" requires committed full lot ${offer.conditions.commitFullLotT}t, got ${expected.qtyT}t`,
    );
  }

  const binding: OfferConfirmationBinding = {
    supplierId: offer.supplierId,
    offerId: offer.id,
    offerRevision: offer.revision,
    routeId: offer.routeId,
    confirmedQtyT: offer.confirmedQtyT,
    confirmedPriceCentsPerT: offer.deliveredPriceCentsPerT,
    conditions: offer.conditions,
    expiresAt: offer.expiresAt,
  };

  if (offer.confirmation) {
    const c = offer.confirmation;
    assertOfferNotExpired(c.expiresAt, nowMs);
    if (
      c.supplierId !== binding.supplierId ||
      c.offerId !== binding.offerId ||
      c.offerRevision !== binding.offerRevision ||
      c.routeId !== binding.routeId ||
      c.confirmedQtyT !== binding.confirmedQtyT ||
      c.confirmedPriceCentsPerT !== binding.confirmedPriceCentsPerT ||
      c.expiresAt !== binding.expiresAt
    ) {
      throw new Error(
        `CONFIRMATION_BINDING_INCONSISTENT: offer "${offer.id}" confirmation binding does not match offer fields`,
      );
    }
  }

  return binding;
}

/**
 * Boolean check for optimizer line evaluation.
 * Still throws INVALID_EXPIRY_TIMESTAMP if an offer carries a corrupted expiration timestamp.
 */
export function isConfirmedOfferAllocationValid(
  offer: OfferDto,
  expected: ExpectedOfferAllocation,
  nowMs: number = Date.now(),
): boolean {
  // Always reject corrupted timestamps immediately.
  parseExpiryTimestampMs(offer.expiresAt);
  try {
    assertConfirmedOfferAllocation(offer, expected, nowMs);
    return true;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('INVALID_EXPIRY_TIMESTAMP')) {
      throw err;
    }
    return false;
  }
}
