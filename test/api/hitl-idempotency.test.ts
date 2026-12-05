import { describe, it, expect } from 'vitest';
import { computeOfferTermsFingerprint, type EvaluatedPlan } from '@carbonclear/shared';
import { openDatabase } from '../../apps/api/src/db/connection.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { HttpAgent } from '@ag-ui/client';
import { createApiApp } from '../../apps/api/src/index.js';
import { createMockRecoveryWorkflow } from '../../apps/api/src/routes/mock-ports.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createRepository,
  executeHitlApprovalTransaction,
  TIMELINE_AUDIT_EVENT_TYPE,
} from '../../apps/api/src/db/repository.js';
import {
  buildSourcingRequest,
  resetToSeededRecoveryState,
  seedRecoveryBaseline,
  SEEDED_ORDER_ID,
  SEEDED_REQUEST_ID,
  upsertSourcingRequest,
} from '../../apps/api/src/db/seed.js';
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

function buildWinningPlan(
  offerBId: string,
  offerC2Id: string,
  bPriceCents = 82000,
  expiresAt: string = computeExpiryIso(BASE_TIME),
): EvaluatedPlan {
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
        cbamEvidenceStatus: 'EU_FREE_CIRCULATION',
        conditions: { requiresFullLotT: 200, dispatchAfterApproval: true },
        expiresAt,
        confirmed: true,
        confirmedQtyT: 200,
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
        cbamEvidenceStatus: 'VERIFIED_SIMULATED',
        conditions: { firmQuote: true, dispatchAfterApproval: true },
        expiresAt,
        confirmed: true,
        confirmedQtyT: 300,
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

function seedBaseDb(opts?: { budgetCents?: number; dbPath?: string }) {
  const db = openDatabase(opts?.dbPath ?? ':memory:');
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
    mode?: 'RECOVERY' | 'SOURCING';
    requestId?: string;
    threadId?: string;
  },
) {
  const mode = params.mode ?? 'RECOVERY';
  const requestId = params.requestId ?? (mode === 'RECOVERY' ? 'req-po-1042' : 'req-sourcing-001');
  const parentOrderId = mode === 'RECOVERY' ? 'ord-po-1042' : null;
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

  const winningPlan = buildWinningPlan(offerBId, offerC2Id, bPriceCents, expiresAt);
  // Bind the plan to the exact confirmed offer terms, exactly like the orchestrator's REVALIDATING step.
  const offerTermsFingerprint = computeOfferTermsFingerprint(
    createRepository(db).listOffersForRun(params.runId).filter((o) => o.id === offerBId || o.id === offerC2Id),
  );

  db.prepare(
    `INSERT INTO recovery_plans (
      id, run_id, thread_id, request_id, parent_order_id, workflow_mode, raw_notice, diagnosis_json,
      state, revision, plan_hash, pending_interrupt_id, winning_plan_json,
      alternatives_json, metrics_json, offer_terms_fingerprint, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'Mill shutdown', '{}',
      'AWAITING_APPROVAL', 1, ?, ?, ?, '[]', '{}', ?, ?, ?, ?)`,
  ).run(
    params.planId,
    params.runId,
    params.threadId ?? 'thread-1',
    requestId,
    parentOrderId,
    mode,
    params.planHash,
    params.interruptId,
    JSON.stringify(winningPlan),
    offerTermsFingerprint,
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

  it('binds the idempotency key to the acting user: a different actorId with the same role conflicts, the same actor replays', () => {
    const db = seedBaseDb();
    seedPlanWithConfirmedOffers(db, {
      planId: 'plan-1',
      runId: 'run-1',
      interruptId: 'int-1',
      planHash: 'hash-1',
    });
    const approval = {
      planId: 'plan-1',
      interruptId: 'int-1',
      expectedRevision: 1,
      expectedPlanHash: 'hash-1',
      decision: 'APPROVED' as const,
      actorRole: 'Aprobator financiar' as const,
      idempotencyKey: 'idem-actor-bound',
      nowMs: VALID_NOW_MS,
    };

    const first = executeHitlApprovalTransaction(db, { ...approval, actorId: 'cfo-ana' });
    expect(first.alreadyCommitted).toBe(false);
    expect(first.createdOrderIds).toHaveLength(2);

    // Same role, same key, different person: must NOT be treated as a replay of Ana's approval.
    expect(() =>
      executeHitlApprovalTransaction(db, { ...approval, actorId: 'cfo-mihai' }),
    ).toThrow(/IDEMPOTENCY_KEY_CONFLICT/);

    // Same person retrying (e.g. network retry after F5): safe replay, no new POs.
    const replay = executeHitlApprovalTransaction(db, { ...approval, actorId: 'cfo-ana' });
    expect(replay.alreadyCommitted).toBe(true);
    expect(replay.createdOrderIds).toEqual(first.createdOrderIds);

    const { n } = db
      .prepare(`SELECT COUNT(*) AS n FROM orders WHERE status = 'CREATED_LOCAL'`)
      .get() as { n: number };
    expect(n).toBe(2);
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

  it('streams AG-UI 1.0 RUN_STARTED -> STATE_SNAPSHOT -> RUN_FINISHED(interrupt) -> resume', async () => {
    // Full transport coverage lives in test/api/agui-stream.test.ts; this proves the HITL ledger end-to-end over SSE.
    const db = openDatabase(':memory:');
    seedRecoveryBaseline(db);
    const repository = createRepository(db);
    const app = createApiApp({
      db,
      repository,
      workflow: createMockRecoveryWorkflow({ persistence: repository }),
      workflowProvider: 'mock',
      llmMode: 'REPLAY',
      assistant: null,
      peerUrls: { B: 'http://127.0.0.1:9', C: 'http://127.0.0.1:9', D: 'http://127.0.0.1:9' },
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ag-ui/run`;
    try {
      const types: string[] = [];
      let pending: { id: string; planId?: string; revision?: number; planHash?: string } | null = null;
      const agent = new HttpAgent({ url, threadId: 'thread-sse', headers: { Accept: 'text/event-stream' } });
      await agent.runAgent(
        { runId: 'run-sse-1', forwardedProps: { rawNotice: 'PO #1042 oprit. REL-UA-1042-SIGNED', actorRole: 'Achizitor' } },
        {
          onEvent: ({ event }) => {
            types.push(event.type);
            const outcome = (event as { outcome?: { type: string; interrupts: Array<{ metadata: { carbonclear: typeof pending } }> } }).outcome;
            if (event.type === 'RUN_FINISHED' && outcome?.type === 'interrupt') pending = outcome.interrupts[0]!.metadata.carbonclear;
          },
        },
      );
      expect(types[0]).toBe('RUN_STARTED');
      expect(types).toContain('STATE_SNAPSHOT');
      expect(types.at(-1)).toBe('RUN_FINISHED');
      expect(pending).not.toBeNull();

      const p = pending as unknown as { id: string; planId: string; revision: number; planHash: string };
      const resume = new HttpAgent({ url, threadId: 'thread-sse', headers: { Accept: 'text/event-stream' } });
      await resume.runAgent({
        runId: 'run-sse-2',
        resume: [{
          interruptId: p.id,
          status: 'resolved',
          payload: { decision: 'APPROVED', idempotencyKey: 'idem-sse', actorId: 'cfo-sse', actorRole: 'Aprobator financiar', expectedRevision: p.revision, expectedPlanHash: p.planHash },
        }],
      });
      const { n } = db.prepare(`SELECT COUNT(*) AS n FROM orders WHERE status = 'CREATED_LOCAL'`).get() as { n: number };
      expect(n).toBe(2);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('Idempotent startup seed, demo reset & SOURCING request guard (Claude 1 Pro)', () => {
  const SEED_ISO = '2026-12-05T12:00:00.000Z';

  it('seeds req-po-1042 + PO-1042 (CONFIRMED, verified release) exactly once across repeated boots', () => {
    const db = openDatabase(':memory:');
    expect(seedRecoveryBaseline(db, SEED_ISO)).toBe(true);
    expect(seedRecoveryBaseline(db, SEED_ISO)).toBe(false);
    expect(seedRecoveryBaseline(db, SEED_ISO)).toBe(false);

    const orders = db.prepare('SELECT * FROM orders').all() as Array<Record<string, unknown>>;
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      id: SEEDED_ORDER_ID,
      order_code: 'PO-1042',
      qty_t: 500,
      status: 'CONFIRMED',
      parent_order_id: null,
    });
    expect(JSON.parse(String(orders[0].release_evidence_json))).toMatchObject({ verified: true, releasedQtyT: 500 });

    const request = db.prepare('SELECT * FROM requests WHERE id = ?').get(SEEDED_REQUEST_ID) as Record<string, unknown>;
    expect(request).toMatchObject({
      workflow_mode: 'RECOVERY',
      required_qty_t: 500,
      budget_cents: 38000000,
      delivery_deadline_day: 8,
      lot_step_t: 50,
      destination_region: 'EU-RO-Pitesti',
      quote_ttl_seconds: 900,
      achizitor_approval_limit_cents: 20000000,
    });
  });

  it('resets all runs, local POs and sourcing requests back to the pristine PO-1042 state', () => {
    const db = openDatabase(':memory:');
    seedRecoveryBaseline(db, SEED_ISO);
    db.prepare(`UPDATE orders SET status = 'STILL_AT_RISK' WHERE id = ?`).run(SEEDED_ORDER_ID);
    upsertSourcingRequest(db, {
      id: 'req-sourcing-001',
      cnCode: '72083800',
      materialSpec: 'Hot-Rolled Steel Coil',
      requiredQtyT: 200,
      initialStockT: 0,
      dailyConsumptionT: 20,
      horizonDays: 12,
      budgetCents: 16000000,
      downtimeCostCentsPerDay: 0,
      maxSuppliers: 2,
      lotStepT: 50,
      deliveryDeadlineDay: 10,
      destinationRegion: 'EU-DE-Munich',
      quoteTtlSeconds: 900,
      achizitorApprovalLimitCents: 20000000,
    }, SEED_ISO);

    resetToSeededRecoveryState(db, SEED_ISO);

    const requests = db.prepare('SELECT id FROM requests').all() as Array<{ id: string }>;
    expect(requests.map((r) => r.id)).toEqual([SEEDED_REQUEST_ID]);
    const order = db.prepare('SELECT status FROM orders WHERE id = ?').get(SEEDED_ORDER_ID) as { status: string };
    expect(order.status).toBe('CONFIRMED');
    for (const table of ['offers', 'recovery_plans', 'approvals']) {
      const { n } = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
      expect(n).toBe(0);
    }
  });

  it('refuses SOURCING upserts that could overwrite the seeded PO-1042 recovery request', () => {
    const db = openDatabase(':memory:');
    seedRecoveryBaseline(db, SEED_ISO);
    const fixtureRequest = db.prepare('SELECT budget_cents FROM requests WHERE id = ?').get(SEEDED_REQUEST_ID) as { budget_cents: number };

    expect(() =>
      upsertSourcingRequest(db, {
        id: SEEDED_REQUEST_ID,
        cnCode: '72083800',
        materialSpec: 'tampered',
        requiredQtyT: 1,
        initialStockT: 0,
        dailyConsumptionT: 1,
        horizonDays: 1,
        budgetCents: 1,
        downtimeCostCentsPerDay: 0,
        maxSuppliers: 1,
        lotStepT: 50,
        deliveryDeadlineDay: 1,
        destinationRegion: 'EU-RO-Pitesti',
        quoteTtlSeconds: 900,
        achizitorApprovalLimitCents: 20000000,
      }),
    ).toThrow(/INVALID_SOURCING_REQUEST_ID/);

    const after = db.prepare('SELECT budget_cents FROM requests WHERE id = ?').get(SEEDED_REQUEST_ID) as { budget_cents: number };
    expect(after.budget_cents).toBe(fixtureRequest.budget_cents);
  });
});

// ---------------------------------------------------------------------------
// #13 acceptance: full HITL commercial-term revalidation, SOURCING mode, PersistencePort & F5 hydration
// ---------------------------------------------------------------------------

const CFO = { actorId: 'cfo-1', actorRole: 'Aprobator financiar' as const };

function approve(db: ReturnType<typeof openDatabase>, planId: string, key: string, extra?: Partial<Parameters<typeof executeHitlApprovalTransaction>[1]>) {
  const n = planId.replace('plan-', '');
  return executeHitlApprovalTransaction(db, {
    planId,
    interruptId: `int-${n}`,
    expectedRevision: 1,
    expectedPlanHash: `hash-${n}`,
    decision: 'APPROVED',
    ...CFO,
    idempotencyKey: key,
    nowMs: VALID_NOW_MS,
    ...extra,
  });
}

function countLocalOrders(db: ReturnType<typeof openDatabase>): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM orders WHERE status = 'CREATED_LOCAL'`).get() as { n: number }).n;
}

function planState(db: ReturnType<typeof openDatabase>, planId: string): string {
  return (db.prepare('SELECT state FROM recovery_plans WHERE id = ?').get(planId) as { state: string }).state;
}

function seedSourcingRequest(db: ReturnType<typeof openDatabase>, id = 'req-sourcing-001') {
  upsertSourcingRequest(db, {
    id,
    cnCode: '72083800',
    materialSpec: 'Hot-Rolled Steel Coil (EN 10025 / CN 72083800)',
    requiredQtyT: 500,
    initialStockT: 0,
    dailyConsumptionT: 40,
    horizonDays: 12,
    budgetCents: 38000000,
    downtimeCostCentsPerDay: 0,
    maxSuppliers: 2,
    lotStepT: 50,
    deliveryDeadlineDay: 8,
    destinationRegion: 'EU-DE-Munich',
    quoteTtlSeconds: 900,
    achizitorApprovalLimitCents: 20000000,
  }, BASE_TIME.toISOString());
}

describe('#13 HITL commercial-term integrity, deadline/lot revalidation & role limit from DB (Claude 1 Pro)', () => {
  it('keeps strictly 6 tables plus both cross-run over-allocation triggers', () => {
    const db = openDatabase(':memory:');
    const triggers = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name`)
      .all() as Array<{ name: string }>;
    expect(triggers.map((t) => t.name)).toEqual([
      'trg_orders_prevent_cross_run_over_allocation',
      'trg_orders_prevent_sourcing_over_allocation',
    ]);
  });

  const tamperCases: Array<{ name: string; sql: string; error: RegExp }> = [
    { name: 'ETA', sql: `UPDATE offers SET eta_day = 6 WHERE route_id = 'C2'`, error: /ETA_MISMATCH|OFFER_TERMS_CHANGED/ },
    { name: 'CBAM cost', sql: `UPDATE offers SET estimated_cbam_cents_per_t = 3000 WHERE route_id = 'C2'`, error: /CBAM_MISMATCH|OFFER_TERMS_CHANGED/ },
    { name: 'commercial conditions', sql: `UPDATE offers SET conditions_json = '{"firmQuote":false,"dispatchAfterApproval":true}' WHERE route_id = 'C2'`, error: /CONDITIONS_MISMATCH|OFFER_TERMS_CHANGED/ },
    { name: 'commercial terms text', sql: `UPDATE offers SET commercial_terms_text = 'Confirmed; payment 120 days, penalty clause removed' WHERE route_id = 'C2'`, error: /OFFER_TERMS_CHANGED/ },
    { name: 'delivered price', sql: `UPDATE offers SET delivered_price_cents_per_t = 69000 WHERE route_id = 'C2'`, error: /PRICE_MISMATCH|OFFER_TERMS_CHANGED/ },
    { name: 'confirmed quantity', sql: `UPDATE offers SET confirmed_qty_t = 250 WHERE route_id = 'C2'`, error: /QTY|OFFER_TERMS_CHANGED/ },
    { name: 'expiry', sql: `UPDATE offers SET expires_at = '2026-12-05T13:00:00.000Z' WHERE route_id = 'C2'`, error: /EXPIR|OFFER_TERMS_CHANGED/ },
  ];

  for (const tc of tamperCases) {
    it(`rejects approval with 0 local POs when the confirmed ${tc.name} is mutated after plan creation`, () => {
      const db = seedBaseDb();
      seedPlanWithConfirmedOffers(db, { planId: 'plan-1', runId: 'run-1', interruptId: 'int-1', planHash: 'hash-1' });
      db.exec(tc.sql);

      expect(() => approve(db, 'plan-1', `idem-tamper-${tc.name}`)).toThrow(tc.error);
      expect(countLocalOrders(db)).toBe(0);
      expect(planState(db, 'plan-1')).toBe('AWAITING_APPROVAL');
      const po = db.prepare(`SELECT status FROM orders WHERE id = 'ord-po-1042'`).get() as { status: string };
      expect(po.status).toBe('AT_RISK');
    });
  }

  it('rejects a plan whose displayed landed cost differs from the confirmed terms (PLAN_COST_MISMATCH)', () => {
    const db = seedBaseDb();
    seedPlanWithConfirmedOffers(db, { planId: 'plan-1', runId: 'run-1', interruptId: 'int-1', planHash: 'hash-1' });
    const row = db.prepare(`SELECT winning_plan_json FROM recovery_plans WHERE id = 'plan-1'`).get() as { winning_plan_json: string };
    const plan = JSON.parse(row.winning_plan_json) as EvaluatedPlan;
    plan.landedCostCents -= 1_000_000; // UI would show €367k while suppliers confirmed €377k
    db.prepare(`UPDATE recovery_plans SET winning_plan_json = ? WHERE id = 'plan-1'`).run(JSON.stringify(plan));

    expect(() => approve(db, 'plan-1', 'idem-cost')).toThrow(/PLAN_COST_MISMATCH/);
    expect(countLocalOrders(db)).toBe(0);
  });

  it('rejects transactionally when an offer ETA misses request.delivery_deadline_day (DEADLINE_EXCEEDED)', () => {
    const db = seedBaseDb();
    seedPlanWithConfirmedOffers(db, { planId: 'plan-1', runId: 'run-1', interruptId: 'int-1', planHash: 'hash-1' });
    db.exec(`UPDATE requests SET delivery_deadline_day = 4 WHERE id = 'req-po-1042'`); // C2 arrives day 5

    expect(() => approve(db, 'plan-1', 'idem-deadline')).toThrow(/DEADLINE_EXCEEDED/);
    expect(countLocalOrders(db)).toBe(0);
  });

  it('rejects transactionally when a line violates the request or offer lot step (LOT_STEP_VIOLATION)', () => {
    const db = seedBaseDb();
    seedPlanWithConfirmedOffers(db, { planId: 'plan-1', runId: 'run-1', interruptId: 'int-1', planHash: 'hash-1' });
    db.exec(`UPDATE offers SET step_t = 150 WHERE route_id = 'B1'`); // 200 t is not a multiple of 150 t
    expect(() => approve(db, 'plan-1', 'idem-lot-offer')).toThrow(/LOT_STEP_VIOLATION/);

    db.exec(`UPDATE offers SET step_t = 50 WHERE route_id = 'B1'`);
    db.exec(`UPDATE requests SET lot_step_t = 300 WHERE id = 'req-po-1042'`); // 200 t is not a multiple of 300 t
    expect(() => approve(db, 'plan-1', 'idem-lot-request')).toThrow(/LOT_STEP_VIOLATION/);
    expect(countLocalOrders(db)).toBe(0);
  });

  it('enforces RBAC against the request\'s own achizitor_approval_limit_cents', () => {
    const db = seedBaseDb();
    seedPlanWithConfirmedOffers(db, { planId: 'plan-1', runId: 'run-1', interruptId: 'int-1', planHash: 'hash-1' });
    const buyer = { actorId: 'buyer-1', actorRole: 'Achizitor' as const };

    expect(() => approve(db, 'plan-1', 'idem-rbac-1', buyer)).toThrow(/ROLE_LIMIT_EXCEEDED/);

    db.exec(`UPDATE requests SET achizitor_approval_limit_cents = 40000000 WHERE id = 'req-po-1042'`); // €400k
    const result = approve(db, 'plan-1', 'idem-rbac-2', buyer);
    expect(result.createdOrderIds).toHaveLength(2);
  });
});

describe('#13 SOURCING mode commit, cross-run cap & rejection (Claude 1 Pro)', () => {
  it('commits a SOURCING plan atomically with parent_order_id = NULL and leaves PO-1042 untouched', () => {
    const db = seedBaseDb();
    seedSourcingRequest(db);
    seedPlanWithConfirmedOffers(db, { planId: 'plan-1', runId: 'run-1', interruptId: 'int-1', planHash: 'hash-1', mode: 'SOURCING' });

    const result = approve(db, 'plan-1', 'idem-sourcing-1');
    expect(result.createdOrderIds).toHaveLength(2);

    const orders = db
      .prepare(`SELECT order_code, parent_order_id, request_id FROM orders WHERE status = 'CREATED_LOCAL' ORDER BY order_code`)
      .all() as Array<{ order_code: string; parent_order_id: string | null; request_id: string }>;
    expect(orders).toEqual([
      { order_code: 'PO-SOURCING-001-R1-1', parent_order_id: null, request_id: 'req-sourcing-001' },
      { order_code: 'PO-SOURCING-001-R1-2', parent_order_id: null, request_id: 'req-sourcing-001' },
    ]);
    const po = db.prepare(`SELECT status FROM orders WHERE id = 'ord-po-1042'`).get() as { status: string };
    expect(po.status).toBe('AT_RISK');
    expect(planState(db, 'plan-1')).toBe('COMMITTED_LOCAL');
  });

  it('prevents cross-run double ordering for the same SOURCING request', () => {
    const db = seedBaseDb();
    seedSourcingRequest(db);
    seedPlanWithConfirmedOffers(db, { planId: 'plan-1', runId: 'run-1', interruptId: 'int-1', planHash: 'hash-1', mode: 'SOURCING' });
    seedPlanWithConfirmedOffers(db, { planId: 'plan-2', runId: 'run-2', interruptId: 'int-2', planHash: 'hash-2', mode: 'SOURCING', threadId: 'thread-2' });

    approve(db, 'plan-1', 'idem-s-run-1');
    expect(() => approve(db, 'plan-2', 'idem-s-run-2')).toThrow(/SOURCING_QTY_EXCEEDED/);
    expect(countLocalOrders(db)).toBe(2);
    expect(planState(db, 'plan-2')).toBe('AWAITING_APPROVAL');
  });

  it('rejecting a SOURCING plan creates no POs and never authorizes another pending plan', () => {
    const db = seedBaseDb();
    seedSourcingRequest(db);
    seedPlanWithConfirmedOffers(db, { planId: 'plan-1', runId: 'run-1', interruptId: 'int-1', planHash: 'hash-1', mode: 'SOURCING' });
    seedPlanWithConfirmedOffers(db, { planId: 'plan-2', runId: 'run-2', interruptId: 'int-2', planHash: 'hash-2', mode: 'SOURCING', threadId: 'thread-2' });

    const result = approve(db, 'plan-1', 'idem-s-reject', { decision: 'REJECTED', reason: 'Prefer EU-only supply' });
    expect(result.decision).toBe('REJECTED');
    expect(countLocalOrders(db)).toBe(0);
    expect(planState(db, 'plan-1')).toBe('REJECTED');
    expect(planState(db, 'plan-2')).toBe('AWAITING_APPROVAL');
  });

  it('rejects a RECOVERY plan without a parent order at the schema level', () => {
    const db = seedBaseDb();
    const repo = createRepository(db, () => BASE_TIME);
    expect(() =>
      repo.upsertRecoveryPlan({
        id: 'plan-x', runId: 'run-x', threadId: 't', requestId: 'req-po-1042', workflowMode: 'RECOVERY',
        parentOrderId: null, rawNotice: 'x', diagnosis: null, state: 'DETECTED', revision: 1, planHash: null,
        pendingInterruptId: null, winningPlan: null, alternatives: [], metrics: null, expiresAt: null,
      }),
    ).toThrow(/CHECK constraint failed/);
  });
});

describe('#13 PersistencePort repository & F5 reload hydration (Claude 1 Pro)', () => {
  it('round-trips offers with stepT and origin/negotiation metadata without fabricating absent fields', () => {
    const db = seedBaseDb();
    const repo = createRepository(db, () => BASE_TIME);
    const issuedAt = BASE_TIME.toISOString();
    const expiresAt = computeExpiryIso(BASE_TIME);
    repo.saveOffers([
      {
        id: 'offer-r1-D-D1', runId: 'r1', rfqId: 'rfq-r1', supplierId: 'D', lotId: 'D-LOT', lotMaxT: 300, routeId: 'D1',
        revision: 1, minT: 100, maxT: 300, stepT: 100, confirmedQtyT: null, etaDay: 3, deliveredPriceCentsPerT: 66000,
        estimatedCbamCentsPerT: 6500, cbamEvidenceStatus: 'DEFAULT_UNVERIFIED', cbamEvidence: {},
        commercialTermsText: 'Indicative only', conditions: { validityMinutes: 15 }, status: 'INDICATIVE',
        issuedAt, expiresAt, sourcePeerUrl: 'http://localhost:4103',
        originMetadata: { supplierName: 'Peer D (synthetic)', originSummary: 'Non-EU BF-BOF', priceIncludesTransport: true, pricingBasisLabel: 'Delivered' },
        negotiationHistory: [{ timestamp: issuedAt, revision: 1, eventType: 'INDICATIVE_QUOTE', actor: 'peer', routeId: 'D1', deliveredPriceCentsPerT: 66000 }],
      },
    ]);

    const [offer] = repo.listOffersForRun('r1');
    expect(offer.stepT).toBe(100);
    expect(offer.originMetadata?.supplierName).toBe('Peer D (synthetic)');
    expect(offer.negotiationHistory).toHaveLength(1);
    expect(offer).not.toHaveProperty('supplierName');
    expect(offer.originMetadata?.independentTransportCentsPerT).toBeUndefined();
  });

  it('lets agents flag AT_RISK but never authorize orders (AGENT_STATUS_FORBIDDEN), auditing each change', () => {
    const db = seedBaseDb();
    const repo = createRepository(db, () => BASE_TIME);
    repo.markOrderStatus('ord-po-1042', 'AT_RISK', 'agent:recovery-agent');
    expect(() => repo.markOrderStatus('ord-po-1042', 'RECOVERY_AUTHORIZED_LOCAL', 'agent:recovery-agent')).toThrow(/AGENT_STATUS_FORBIDDEN/);
    const audit = db.prepare(`SELECT actor_type, event_type FROM audit_log WHERE event_type = 'ORDER_STATUS_CHANGED'`).all();
    expect(audit).toEqual([{ actor_type: 'agent', event_type: 'ORDER_STATUS_CHANGED' }]);
    expect(repo.getActiveRequest().id).toBe('req-po-1042');
    expect(repo.getOriginalOrder('PO-1042').id).toBe('ord-po-1042');
  });

  it('restores full state + pendingInterrupt on a fresh DB handle, then reflects the commit after reload', () => {
    const dir = mkdtempSync(join(tmpdir(), 'carbonclear-f5-'));
    const dbPath = join(dir, 'carbonclear.db');
    try {
      const db1 = seedBaseDb({ dbPath });
      seedPlanWithConfirmedOffers(db1, { planId: 'plan-1', runId: 'run-1', interruptId: 'int-1', planHash: 'hash-1' });
      const repo1 = createRepository(db1, () => BASE_TIME);
      repo1.appendAuditLog({
        runId: 'run-1', planId: 'plan-1', actorType: 'agent', actorId: 'workflow-orchestrator', eventType: TIMELINE_AUDIT_EVENT_TYPE,
        summary: 'Awaiting human HITL approval',
        redactedPayload: { id: 'run-1-tl-1', timestamp: BASE_TIME.toISOString(), step: 'AWAITING_APPROVAL', actor: 'workflow-orchestrator', title: 'Awaiting human HITL approval', detail: 'Approve B1+C2', status: 'running' },
      });
      repo1.appendAuditLog({
        runId: 'run-1', planId: 'plan-1', actorType: 'agent', actorId: 'policy-gateway', eventType: 'A2A_OUTBOUND_SEND_RFQ',
        summary: 'RFQ sent to peer B', redactedPayload: { peerId: 'B', direction: 'OUTBOUND', leakCheckPassed: true, wirePayload: { qtyT: 200 } },
      });
      db1.close();

      // Simulated browser F5: brand-new DB handle, nothing kept in memory.
      const db2 = openDatabase(dbPath);
      const before = createRepository(db2, () => BASE_TIME).buildUiStateSnapshot('thread-1');
      expect(before.workflowState).toBe('AWAITING_APPROVAL');
      expect(before.pendingInterrupt).toMatchObject({
        id: 'int-1', reason: 'hitl_plan_approval', planId: 'plan-1', revision: 1, planHash: 'hash-1',
        requiredRole: 'Aprobator financiar', landedCostCents: 37700000,
      });
      expect(before.winningPlan?.planKey).toBe('B1+C2');
      expect(before.offers).toHaveLength(2);
      expect(before.initialOrder?.orderCode).toBe('PO-1042');
      expect(before.timeline.map((t) => t.id)).toEqual(['run-1-tl-1']);
      expect(before.a2aTranscript).toEqual([
        expect.objectContaining({ direction: 'OUTBOUND', peerId: 'B', messageType: 'SEND_RFQ', redactedPayload: { qtyT: 200 }, leakCheckPassed: true }),
      ]);

      approve(db2, 'plan-1', 'idem-f5');
      db2.close();

      const db3 = openDatabase(dbPath);
      const after = createRepository(db3, () => BASE_TIME).buildUiStateSnapshot('thread-1');
      expect(after.workflowState).toBe('COMMITTED_LOCAL');
      expect(after.pendingInterrupt).toBeNull();
      expect(after.createdLocalOrders.map((o) => o.orderCode)).toEqual(['PO-1042-R1-1', 'PO-1042-R1-2']);
      expect(after.initialOrder?.status).toBe('RECOVERY_AUTHORIZED_LOCAL');
      expect(after.timeline.at(-1)).toMatchObject({ step: 'COMMITTED_LOCAL', status: 'done' });
      db3.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns the pristine seeded PO-1042 state for a thread with no run yet', () => {
    const db = openDatabase(':memory:');
    seedRecoveryBaseline(db, BASE_TIME.toISOString());
    const snapshot = createRepository(db, () => BASE_TIME).buildUiStateSnapshot('thread-new');
    expect(snapshot).toMatchObject({
      workflowState: 'DETECTED', runId: null, planId: null, pendingInterrupt: null, llmMode: 'REPLAY',
    });
    expect(snapshot.initialOrder?.orderCode).toBe('PO-1042');
    expect(snapshot.request.budgetCents).toBe(38000000);
    expect(snapshot.syntheticDataBanner).toMatch(/SYNTHETIC/);
  });
});

describe('#13 SOURCING request defaults & catalog guard from sourcing_fixture.json (Claude 1 Pro)', () => {
  it('builds sourcing requests from fixture defaults/presets and persists them in SOURCING mode', () => {
    const db = openDatabase(':memory:');
    seedRecoveryBaseline(db, BASE_TIME.toISOString());
    const preset = buildSourcingRequest({}, 'hrc-250t-scheduled');
    expect(preset.id).toBe('req-src-hrc-250');
    upsertSourcingRequest(db, preset, BASE_TIME.toISOString());
    upsertSourcingRequest(db, buildSourcingRequest({ id: 'req-sourcing-ui-1', destinationRegion: 'EU-DE-Munich' }), BASE_TIME.toISOString());

    const rows = db.prepare(`SELECT id, workflow_mode, destination_region FROM requests ORDER BY id`).all();
    expect(rows).toEqual([
      { id: 'req-po-1042', workflow_mode: 'RECOVERY', destination_region: 'EU-RO-Pitesti' },
      { id: 'req-sourcing-ui-1', workflow_mode: 'SOURCING', destination_region: 'EU-DE-Munich' },
      { id: 'req-src-hrc-250', workflow_mode: 'SOURCING', destination_region: preset.destinationRegion },
    ]);
  });

  it('rejects unsupported catalog materials and invalid quantities without persisting anything', () => {
    const db = openDatabase(':memory:');
    seedRecoveryBaseline(db, BASE_TIME.toISOString());
    expect(() => upsertSourcingRequest(db, buildSourcingRequest({ id: 'req-sourcing-alu', cnCode: '76061220' })))
      .toThrow(/CATALOG_MATERIAL_UNSUPPORTED/);
    expect(() => upsertSourcingRequest(db, buildSourcingRequest({ id: 'req-sourcing-odd', requiredQtyT: 230 })))
      .toThrow(/LOT_STEP_VIOLATION/);
    const { n } = db.prepare(`SELECT COUNT(*) AS n FROM requests WHERE workflow_mode = 'SOURCING'`).get() as { n: number };
    expect(n).toBe(0);
  });
});
