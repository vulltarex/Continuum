import { describe, it, expect } from 'vitest';
import type { EvaluatedPlan } from '@carbonclear/shared';
import { openDatabase } from '../../apps/api/src/db/connection.js';
import { executeHitlApprovalTransaction } from '../../apps/api/src/db/repository.js';
import {
  assertOfferNotExpired,
  computeExpiryIso,
  isOfferExpired,
  parseExpiryTimestampMs,
  QUOTE_TTL_MS,
  simulateQuoteExpiryInDb,
} from '../../apps/api/src/orchestrator/expiry.js';

const BASE_TIME = new Date('2026-12-05T12:00:00.000Z');
const BASE_MS = BASE_TIME.getTime();
const VALID_NOW_MS = BASE_MS + 5 * 60 * 1000; // +5 minutes (inside 15m TTL)
const EXPIRED_NOW_MS = BASE_MS + QUOTE_TTL_MS + 1000; // +15m 1s (real TTL expiry)

function buildWinningPlan(offerBId: string, offerC2Id: string, bPriceCents = 82000): EvaluatedPlan {
  const bLineTotal = 200 * bPriceCents;
  const c2ExCbam = 300 * 68500;
  const c2Cbam = 300 * 2500;
  const c2LineTotal = c2ExCbam + c2Cbam;
  const landed = bLineTotal + c2LineTotal;
  return {
    planKey: 'B1+C2',
    label: 'B1 (200t D1) + C2 (300t D5)',
    isBenchmark: false,
    lines: [
      {
        lineId: 'line-1',
        offerId: offerBId,
        offerRevision: 2,
        supplierId: 'B',
        lotId: 'B-LOT-2026',
        routeId: 'B1',
        qtyT: 200,
        etaDay: 1,
        deliveredPriceCentsPerT: bPriceCents,
        estimatedCbamCentsPerT: 0,
        lineExCbamCents: bLineTotal,
        lineCbamCents: 0,
        lineLandedCents: bLineTotal,
      },
      {
        lineId: 'line-2',
        offerId: offerC2Id,
        offerRevision: 2,
        supplierId: 'C',
        lotId: 'C-LOT-EAF-2026',
        routeId: 'C2',
        qtyT: 300,
        etaDay: 5,
        deliveredPriceCentsPerT: 68500,
        estimatedCbamCentsPerT: 2500,
        lineExCbamCents: c2ExCbam,
        lineCbamCents: c2Cbam,
        lineLandedCents: c2LineTotal,
      },
    ],
    exCbamCents: bLineTotal + c2ExCbam,
    cbamCents: c2Cbam,
    landedCostCents: landed,
    downtimeDays: 0,
    downtimeDayIndices: [],
    downtimeCostCents: 0,
    economicCostCents: landed,
    netBenefitVsBenchmarkCents: 66500000 - landed,
    minPreArrivalBufferT: 50,
    withinBudget: landed <= 38000000,
    continuity: true,
    confirmed: true,
    verdictTag: 'WINNER',
    dailyTimeline: [],
  };
}

function seedBaseDb(opts?: { budgetCents?: number }) {
  const db = openDatabase(':memory:');
  const nowIso = BASE_TIME.toISOString();

  db.prepare(
    `INSERT INTO requests (
      id, cn_code, material_spec, required_qty_t, initial_stock_t, daily_consumption_t,
      horizon_days, budget_cents, downtime_cost_cents_per_day, max_suppliers, lot_step_t,
      delivery_deadline_day, created_at, updated_at
    ) VALUES (?, '72083800', 'Hot-Rolled Steel Coil', 500, 100, 50, 12, ?, 8000000, 2, 50, 8, ?, ?)`,
  ).run('req-po-1042', opts?.budgetCents ?? 38000000, nowIso, nowIso);

  db.prepare(
    `INSERT INTO orders (
      id, order_code, request_id, supplier_id, route_id, qty_t, unit_price_cents,
      cbam_cents_per_t, total_landed_cents, eta_day, status, parent_order_id,
      recovery_plan_id, line_id, release_evidence_json, created_by, created_at
    ) VALUES (
      'ord-po-1042', 'PO-1042', 'req-po-1042', 'UA_INITIAL', 'UA-RAIL-STD', 500, 65000,
      2500, 33750000, 2, 'AT_RISK', NULL, NULL, NULL, ?, 'seed', ?
    )`,
  ).run(
    JSON.stringify({
      verified: true,
      releasedQtyT: 500,
      reference: 'REL-UA-1042-SIGNED',
      penaltyCents: 0,
      note: 'Synthetic release confirmation',
    }),
    nowIso,
  );

  return db;
}

function seedPlanWithConfirmedOffers(
  db: ReturnType<typeof openDatabase>,
  params: {
    planId: string;
    runId: string;
    interruptId: string;
    planHash: string;
    expiresAt?: string;
    bPriceCents?: number;
    bStatus?: 'CONFIRMED' | 'INDICATIVE';
    bConfirmedQtyT?: number | null;
  },
) {
  const issuedIso = BASE_TIME.toISOString();
  const expiresAt = params.expiresAt ?? computeExpiryIso(BASE_TIME);
  const bPriceCents = params.bPriceCents ?? 82000;
  const offerBId = `offer-${params.runId}-B-B1`;
  const offerC2Id = `offer-${params.runId}-C-C2`;
  const bStatus = params.bStatus ?? 'CONFIRMED';
  const bConfirmedQtyT = params.bConfirmedQtyT === undefined ? (bStatus === 'CONFIRMED' ? 200 : null) : params.bConfirmedQtyT;

  const insertOffer = db.prepare(
    `INSERT INTO offers (
      id, run_id, rfq_id, supplier_id, lot_id, lot_max_t, route_id, revision,
      min_t, max_t, confirmed_qty_t, eta_day, delivered_price_cents_per_t,
      estimated_cbam_cents_per_t, cbam_evidence_status, cbam_evidence_json,
      commercial_terms_text, conditions_json, status, issued_at, expires_at, source_peer_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 2, 50, ?, ?, ?, ?, ?, ?, '{}', 'Confirmed', ?, ?, ?, ?, ?)`,
  );

  insertOffer.run(
    offerBId,
    params.runId,
    `rfq-${params.runId}`,
    'B',
    'B-LOT-2026',
    200,
    'B1',
    200,
    bConfirmedQtyT,
    1,
    bPriceCents,
    0,
    'EU_FREE_CIRCULATION',
    JSON.stringify({ requiresFullLotT: 200, dispatchAfterApproval: true }),
    bStatus,
    issuedIso,
    expiresAt,
    'http://localhost:4101',
  );

  insertOffer.run(
    offerC2Id,
    params.runId,
    `rfq-${params.runId}`,
    'C',
    'C-LOT-EAF-2026',
    300,
    'C2',
    300,
    300,
    5,
    68500,
    2500,
    'VERIFIED_SIMULATED',
    JSON.stringify({ firmQuote: true, dispatchAfterApproval: true }),
    'CONFIRMED',
    issuedIso,
    expiresAt,
    'http://localhost:4102',
  );

  const winningPlan = buildWinningPlan(offerBId, offerC2Id, bPriceCents);

  db.prepare(
    `INSERT INTO recovery_plans (
      id, run_id, thread_id, request_id, parent_order_id, raw_notice, diagnosis_json,
      state, revision, plan_hash, pending_interrupt_id, winning_plan_json,
      alternatives_json, metrics_json, expires_at, created_at, updated_at
    ) VALUES (?, ?, 'thread-1', 'req-po-1042', 'ord-po-1042', 'Mill shutdown', '{}',
      'AWAITING_APPROVAL', 1, ?, ?, ?, '[]', '{}', ?, ?, ?)`,
  ).run(
    params.planId,
    params.runId,
    params.planHash,
    params.interruptId,
    JSON.stringify(winningPlan),
    expiresAt,
    issuedIso,
    issuedIso,
  );
}

describe('SQLite 6-Table Ledger, RBAC, Expiry & Cross-Run HITL Idempotency (Claude 1 Pro)', () => {
  it('creates exactly the 6 frozen SQLite tables without extra tables', () => {
    const db = openDatabase(':memory:');
    const tables = db
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
         ORDER BY name`,
      )
      .all() as Array<{ name: string }>;

    expect(tables.map((t) => t.name)).toEqual([
      'approvals',
      'audit_log',
      'offers',
      'orders',
      'recovery_plans',
      'requests',
    ]);
  });

  it('blocks Achizitor (ROLE_LIMIT_EXCEEDED) on €377,000 plan and commits atomically for Aprobator financiar without cancelling PO-1042', () => {
    const db = seedBaseDb();
    seedPlanWithConfirmedOffers(db, {
      planId: 'plan-1',
      runId: 'run-1',
      interruptId: 'int-1',
      planHash: 'hash-1',
    });

    // Achizitor cannot approve €377,000 (> €200,000 cap)
    expect(() =>
      executeHitlApprovalTransaction(db, {
        planId: 'plan-1',
        interruptId: 'int-1',
        expectedRevision: 1,
        expectedPlanHash: 'hash-1',
        decision: 'APPROVED',
        actorId: 'buyer-1',
        actorRole: 'Achizitor',
        idempotencyKey: 'idem-achizitor-1',
        nowMs: VALID_NOW_MS,
      }),
    ).toThrow(/ROLE_LIMIT_EXCEEDED/);

    // Aprobator financiar commits exactly 2 local POs atomically
    const first = executeHitlApprovalTransaction(db, {
      planId: 'plan-1',
      interruptId: 'int-1',
      expectedRevision: 1,
      expectedPlanHash: 'hash-1',
      decision: 'APPROVED',
      actorId: 'cfo-1',
      actorRole: 'Aprobator financiar',
      idempotencyKey: 'idem-approve-1',
      nowMs: VALID_NOW_MS,
    });

    expect(first.alreadyCommitted).toBe(false);
    expect(first.createdOrderIds).toHaveLength(2);

    // Original PO #1042 is preserved in RECOVERY_AUTHORIZED_LOCAL (never cancelled/deleted)
    const po1042 = db.prepare(`SELECT status FROM orders WHERE id = 'ord-po-1042'`).get() as {
      status: string;
    };
    expect(po1042.status).toBe('RECOVERY_AUTHORIZED_LOCAL');

    // Identical retry returns exact original result with zero duplicate orders
    const retry = executeHitlApprovalTransaction(db, {
      planId: 'plan-1',
      interruptId: 'int-1',
      expectedRevision: 1,
      expectedPlanHash: 'hash-1',
      decision: 'APPROVED',
      actorId: 'cfo-1',
      actorRole: 'Aprobator financiar',
      idempotencyKey: 'idem-approve-1',
      nowMs: VALID_NOW_MS + 10_000,
    });

    expect(retry.alreadyCommitted).toBe(true);
    expect(retry.createdOrderIds).toEqual(first.createdOrderIds);

    const localCount = db
      .prepare(`SELECT COUNT(*) AS cnt FROM orders WHERE status = 'CREATED_LOCAL'`)
      .get() as { cnt: number };
    expect(localCount.cnt).toBe(2);
  });

  it('rejects reusing an idempotency key for a different operation (IDEMPOTENCY_KEY_CONFLICT)', () => {
    const db = seedBaseDb();
    seedPlanWithConfirmedOffers(db, {
      planId: 'plan-1',
      runId: 'run-1',
      interruptId: 'int-1',
      planHash: 'hash-1',
    });

    executeHitlApprovalTransaction(db, {
      planId: 'plan-1',
      interruptId: 'int-1',
      expectedRevision: 1,
      expectedPlanHash: 'hash-1',
      decision: 'APPROVED',
      actorId: 'cfo-1',
      actorRole: 'Aprobator financiar',
      idempotencyKey: 'idem-shared-key',
      nowMs: VALID_NOW_MS,
    });

    // Reusing the same idempotency key for a different decision or plan MUST fail
    expect(() =>
      executeHitlApprovalTransaction(db, {
        planId: 'plan-1',
        interruptId: 'int-1',
        expectedRevision: 1,
        expectedPlanHash: 'hash-1',
        decision: 'REJECTED',
        actorId: 'cfo-1',
        actorRole: 'Aprobator financiar',
        idempotencyKey: 'idem-shared-key',
        nowMs: VALID_NOW_MS,
      }),
    ).toThrow(/IDEMPOTENCY_KEY_CONFLICT/);

    expect(() =>
      executeHitlApprovalTransaction(db, {
        planId: 'plan-2',
        interruptId: 'int-2',
        expectedRevision: 1,
        expectedPlanHash: 'hash-2',
        decision: 'APPROVED',
        actorId: 'cfo-1',
        actorRole: 'Aprobator financiar',
        idempotencyKey: 'idem-shared-key',
        nowMs: VALID_NOW_MS,
      }),
    ).toThrow(/IDEMPOTENCY_KEY_CONFLICT/);
  });

  it('blocks duplicate replacement orders across different recovery runs (cross-run idempotency + DB trigger)', () => {
    const db = seedBaseDb();
    seedPlanWithConfirmedOffers(db, {
      planId: 'plan-run-1',
      runId: 'run-1',
      interruptId: 'int-1',
      planHash: 'hash-1',
    });
    seedPlanWithConfirmedOffers(db, {
      planId: 'plan-run-2',
      runId: 'run-2',
      interruptId: 'int-2',
      planHash: 'hash-2',
    });

    // Run 1 commits 500t replacement for PO-1042
    executeHitlApprovalTransaction(db, {
      planId: 'plan-run-1',
      interruptId: 'int-1',
      expectedRevision: 1,
      expectedPlanHash: 'hash-1',
      decision: 'APPROVED',
      actorId: 'cfo-1',
      actorRole: 'Aprobator financiar',
      idempotencyKey: 'idem-run-1',
      nowMs: VALID_NOW_MS,
    });

    // Run 2 has a DIFFERENT recovery_plan_id and DIFFERENT idempotency_key, but remaining authorized qty is 0t
    expect(() =>
      executeHitlApprovalTransaction(db, {
        planId: 'plan-run-2',
        interruptId: 'int-2',
        expectedRevision: 1,
        expectedPlanHash: 'hash-2',
        decision: 'APPROVED',
        actorId: 'cfo-1',
        actorRole: 'Aprobator financiar',
        idempotencyKey: 'idem-run-2',
        nowMs: VALID_NOW_MS,
      }),
    ).toThrow(/REPLACEMENT_QTY_EXCEEDED/);

    // Even a raw SQL insert bypassing application code is blocked by the SQLite trigger
    expect(() =>
      db
        .prepare(
          `INSERT INTO orders (
            id, order_code, request_id, supplier_id, route_id, qty_t, unit_price_cents,
            cbam_cents_per_t, total_landed_cents, eta_day, status, parent_order_id,
            recovery_plan_id, line_id, release_evidence_json, created_by, created_at
          ) VALUES (
            'ord-rogue', 'PO-1042-ROGUE', 'req-po-1042', 'B', 'B1', 50, 82000,
            0, 4100000, 1, 'CREATED_LOCAL', 'ord-po-1042', 'plan-run-2', 'line-rogue', NULL, 'rogue', ?
          )`,
        )
        .run(BASE_TIME.toISOString()),
    ).toThrow(/CROSS_RUN_OVER_ALLOCATION/);
  });

  it('rejects stale revision, unconfirmed offer, and over-budget plan transactionally', () => {
    const db = seedBaseDb();
    seedPlanWithConfirmedOffers(db, {
      planId: 'plan-indicative',
      runId: 'run-ind',
      interruptId: 'int-ind',
      planHash: 'hash-ind',
      bStatus: 'INDICATIVE',
      bConfirmedQtyT: null,
    });

    // Stale revision rejected
    expect(() =>
      executeHitlApprovalTransaction(db, {
        planId: 'plan-indicative',
        interruptId: 'int-ind',
        expectedRevision: 2,
        expectedPlanHash: 'hash-ind',
        decision: 'APPROVED',
        actorId: 'cfo-1',
        actorRole: 'Aprobator financiar',
        idempotencyKey: 'idem-stale',
        nowMs: VALID_NOW_MS,
      }),
    ).toThrow(/PLAN_REVISION_STALE/);

    // Indicative (unconfirmed) offer rejected
    expect(() =>
      executeHitlApprovalTransaction(db, {
        planId: 'plan-indicative',
        interruptId: 'int-ind',
        expectedRevision: 1,
        expectedPlanHash: 'hash-ind',
        decision: 'APPROVED',
        actorId: 'cfo-1',
        actorRole: 'Aprobator financiar',
        idempotencyKey: 'idem-ind',
        nowMs: VALID_NOW_MS,
      }),
    ).toThrow(/UNCONFIRMED_OFFER/);

    // Over-budget (€385,000 > €380,000) rejected
    seedPlanWithConfirmedOffers(db, {
      planId: 'plan-overbudget',
      runId: 'run-over',
      interruptId: 'int-over',
      planHash: 'hash-over',
      bPriceCents: 86000,
    });
    expect(() =>
      executeHitlApprovalTransaction(db, {
        planId: 'plan-overbudget',
        interruptId: 'int-over',
        expectedRevision: 1,
        expectedPlanHash: 'hash-over',
        decision: 'APPROVED',
        actorId: 'cfo-1',
        actorRole: 'Aprobator financiar',
        idempotencyKey: 'idem-over',
        nowMs: VALID_NOW_MS,
      }),
    ).toThrow(/BUDGET_EXCEEDED/);
  });

  it('rejects invalid expiration timestamps and enforces the same single-clock 15-min TTL for real and simulated expiry', () => {
    expect(QUOTE_TTL_MS).toBe(15 * 60 * 1000);
    expect(() => parseExpiryTimestampMs('')).toThrow(/INVALID_EXPIRY_TIMESTAMP/);
    expect(() => parseExpiryTimestampMs('not-a-timestamp')).toThrow(/INVALID_EXPIRY_TIMESTAMP/);
    expect(() => parseExpiryTimestampMs('2026-02-31T12:00:00.000Z')).toThrow(/INVALID_EXPIRY_TIMESTAMP/);
    expect(() => isOfferExpired('corrupted-date', VALID_NOW_MS)).toThrow(/INVALID_EXPIRY_TIMESTAMP/);
    expect(() => assertOfferNotExpired('2026-12-05 12:15:00', VALID_NOW_MS)).toThrow(/INVALID_EXPIRY_TIMESTAMP/);

    const validExpiry = computeExpiryIso(BASE_TIME);
    expect(isOfferExpired(validExpiry, VALID_NOW_MS)).toBe(false);
    expect(isOfferExpired(validExpiry, EXPIRED_NOW_MS)).toBe(true);

    // Real 15-min expiration blocks approval
    const dbReal = seedBaseDb();
    seedPlanWithConfirmedOffers(dbReal, {
      planId: 'plan-real-exp',
      runId: 'run-real-exp',
      interruptId: 'int-real-exp',
      planHash: 'hash-real-exp',
    });
    expect(() =>
      executeHitlApprovalTransaction(dbReal, {
        planId: 'plan-real-exp',
        interruptId: 'int-real-exp',
        expectedRevision: 1,
        expectedPlanHash: 'hash-real-exp',
        decision: 'APPROVED',
        actorId: 'cfo-1',
        actorRole: 'Aprobator financiar',
        idempotencyKey: 'idem-real-exp',
        nowMs: EXPIRED_NOW_MS,
      }),
    ).toThrow(/QUOTE_EXPIRED/);

    // Simulated expiration writes a real past ISO timestamp and hits the exact same validation path
    const dbSim = seedBaseDb();
    seedPlanWithConfirmedOffers(dbSim, {
      planId: 'plan-sim-exp',
      runId: 'run-sim-exp',
      interruptId: 'int-sim-exp',
      planHash: 'hash-sim-exp',
    });
    const simResult = simulateQuoteExpiryInDb(dbSim, 'run-sim-exp', VALID_NOW_MS);
    expect(simResult.updatedOffers).toBe(2);
    expect(isOfferExpired(simResult.expiredAtIso, VALID_NOW_MS)).toBe(true);

    expect(() =>
      executeHitlApprovalTransaction(dbSim, {
        planId: 'plan-sim-exp',
        interruptId: 'int-sim-exp',
        expectedRevision: 1,
        expectedPlanHash: 'hash-sim-exp',
        decision: 'APPROVED',
        actorId: 'cfo-1',
        actorRole: 'Aprobator financiar',
        idempotencyKey: 'idem-sim-exp',
        nowMs: VALID_NOW_MS,
      }),
    ).toThrow(/QUOTE_EXPIRED/);

    // Corrupted expires_at persisted in DB is rejected cleanly (never treated as unexpired)
    const dbBadTs = seedBaseDb();
    seedPlanWithConfirmedOffers(dbBadTs, {
      planId: 'plan-bad-ts',
      runId: 'run-bad-ts',
      interruptId: 'int-bad-ts',
      planHash: 'hash-bad-ts',
      expiresAt: 'invalid-iso-timestamp',
    });
    expect(() =>
      executeHitlApprovalTransaction(dbBadTs, {
        planId: 'plan-bad-ts',
        interruptId: 'int-bad-ts',
        expectedRevision: 1,
        expectedPlanHash: 'hash-bad-ts',
        decision: 'APPROVED',
        actorId: 'cfo-1',
        actorRole: 'Aprobator financiar',
        idempotencyKey: 'idem-bad-ts',
        nowMs: VALID_NOW_MS,
      }),
    ).toThrow(/INVALID_EXPIRY_TIMESTAMP/);
  });

  it.todo('streams AG-UI 1.0 RUN_STARTED -> STATE_SNAPSHOT -> RUN_FINISHED(interrupt) -> resume');
});
