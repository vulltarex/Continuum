import type { DatabaseSync } from 'node:sqlite';
import type { DecisionCandidateDto, DecisionSetDto } from '@carbonclear/shared';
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

    // Continuum decision sets (#46): expire every cached candidate timestamp coherently, so the UI
    // and the HITL transaction agree (the transaction also re-checks live offer expiry regardless).
    const plans = db
      .prepare(`SELECT id, decision_set_json FROM recovery_plans WHERE run_id = ? AND decision_set_json IS NOT NULL`)
      .all(runId) as Array<{ id: string; decision_set_json: string }>;
    for (const row of plans) {
      const decisionSet = JSON.parse(row.decision_set_json) as DecisionSetDto;
      const expire = (c: DecisionCandidateDto): DecisionCandidateDto => ({
        ...c,
        expiresAt: expiredAtIso,
        plan: { ...c.plan, lines: c.plan.lines.map((l) => (l.expiresAt ? { ...l, expiresAt: expiredAtIso } : l)) },
      });
      const updated: DecisionSetDto = {
        ...decisionSet,
        candidates: decisionSet.candidates.map(expire),
        indicativeFavorites: (decisionSet.indicativeFavorites ?? []).map(expire),
        updatedAt: nowIso,
      };
      db.prepare('UPDATE recovery_plans SET decision_set_json = ? WHERE id = ?').run(JSON.stringify(updated), row.id);
    }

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
