import type { DatabaseSync } from 'node:sqlite';
import {
  assertOfferNotExpired,
  computeExpiryIso,
  computeSimulatedExpiredIso,
  isOfferExpired,
  parseExpiryTimestampMs,
  QUOTE_TTL_MS,
} from '@carbonclear/shared';

/**
 * Single expiry mechanism: real 15-minute TTL (900_000 ms) + Simulate Quote Expiry trigger.
 * Invalid expiration timestamps are strictly rejected (never treated as unexpired).
 * Simulated expiration writes a real past ISO timestamp so approval exercises the exact same
 * single-clock validation path as natural 15-minute expiration.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */
export {
  QUOTE_TTL_MS,
  parseExpiryTimestampMs,
  computeExpiryIso,
  computeSimulatedExpiredIso,
  isOfferExpired,
  assertOfferNotExpired,
};

/**
 * Updates persisted offer & pending plan timestamps to a real past ISO timestamp using the
 * single-clock mechanism (used by POST /api/dev/expire-offers).
 */
export function simulateQuoteExpiryInDb(
  db: DatabaseSync,
  runId: string,
  nowMs: number = Date.now(),
): { expiredAtIso: string; updatedOffers: number } {
  const expiredAtIso = computeSimulatedExpiredIso(nowMs);
  const nowIso = new Date(nowMs).toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const offerResult = db
      .prepare(
        `UPDATE offers
         SET expires_at = ?
         WHERE run_id = ? AND status IN ('INDICATIVE', 'COUNTERED', 'CONFIRMED')`,
      )
      .run(expiredAtIso, runId);

    db.prepare(
      `UPDATE recovery_plans
       SET expires_at = ?, updated_at = ?
       WHERE run_id = ? AND state = 'AWAITING_APPROVAL'`,
    ).run(expiredAtIso, nowIso, runId);

    db.exec('COMMIT');
    return {
      expiredAtIso,
      updatedOffers: Number(offerResult.changes),
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
