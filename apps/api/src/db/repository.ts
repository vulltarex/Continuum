import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  assertConfirmedOfferAllocation,
  assertOfferNotExpired,
  type DemoRole,
  type EvaluatedPlan,
  type OfferConditions,
  type OfferDto,
  type ReleaseEvidence,
  type SupplierId,
} from '@carbonclear/shared';
import { assertRoleCanApprove } from '../orchestrator/rbac.js';

/**
 * Transactional SQLite repository for PO #1042, offers, recovery plans, idempotent HITL approvals & audit_log.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */
export interface ApprovalCommitResult {
  alreadyCommitted: boolean;
  createdOrderIds: string[];
  planId: string;
  revision: number;
  decision: 'APPROVED' | 'REJECTED';
}

export interface HitlApprovalInput {
  planId: string;
  interruptId: string;
  expectedRevision: number;
  expectedPlanHash: string;
  decision: 'APPROVED' | 'REJECTED';
  actorId: string;
  actorRole: DemoRole;
  idempotencyKey: string;
  reason?: string;
  nowMs?: number;
}

interface PlanRow {
  id: string;
  run_id: string;
  request_id: string;
  parent_order_id: string;
  state: string;
  revision: number;
  plan_hash: string | null;
  pending_interrupt_id: string | null;
  winning_plan_json: string | null;
  expires_at: string | null;
}

interface RequestRow {
  id: string;
  required_qty_t: number;
  budget_cents: number;
  max_suppliers: number;
}

interface OrderRow {
  id: string;
  order_code: string;
  request_id: string;
  qty_t: number;
  status: string;
  parent_order_id: string | null;
  release_evidence_json: string | null;
}

interface OfferRow {
  id: string;
  run_id: string;
  rfq_id: string;
  supplier_id: SupplierId;
  lot_id: string;
  lot_max_t: number;
  route_id: string;
  revision: number;
  min_t: number;
  max_t: number;
  confirmed_qty_t: number | null;
  eta_day: number;
  delivered_price_cents_per_t: number;
  estimated_cbam_cents_per_t: number;
  cbam_evidence_status: OfferDto['cbamEvidenceStatus'];
  cbam_evidence_json: string;
  commercial_terms_text: string;
  conditions_json: string;
  status: OfferDto['status'];
  issued_at: string;
  expires_at: string;
  source_peer_url: string;
}

interface ApprovalRow {
  plan_id: string;
  revision: number;
  decision: 'APPROVED' | 'REJECTED';
  operation_fingerprint: string;
  created_order_ids_json: string;
}

/**
 * Computes a deterministic operation fingerprint binding an idempotency key to the exact approval operation.
 * Reusing the same idempotency key for a different plan/revision/hash/decision/role is rejected.
 */
export function computeApprovalOperationFingerprint(input: {
  planId: string;
  interruptId: string;
  expectedRevision: number;
  expectedPlanHash: string;
  decision: 'APPROVED' | 'REJECTED';
  actorRole: DemoRole;
}): string {
  const canonical = JSON.stringify({
    planId: input.planId,
    interruptId: input.interruptId,
    expectedRevision: input.expectedRevision,
    expectedPlanHash: input.expectedPlanHash,
    decision: input.decision,
    actorRole: input.actorRole,
  });
  return createHash('sha256').update(canonical).digest('hex');
}

function mapOfferRow(row: OfferRow): OfferDto {
  return {
    id: row.id,
    runId: row.run_id,
    rfqId: row.rfq_id,
    supplierId: row.supplier_id,
    lotId: row.lot_id,
    lotMaxT: row.lot_max_t,
    routeId: row.route_id,
    revision: row.revision,
    minT: row.min_t,
    maxT: row.max_t,
    stepT: 50,
    confirmedQtyT: row.confirmed_qty_t,
    etaDay: row.eta_day,
    deliveredPriceCentsPerT: row.delivered_price_cents_per_t,
    estimatedCbamCentsPerT: row.estimated_cbam_cents_per_t,
    cbamEvidenceStatus: row.cbam_evidence_status,
    cbamEvidence: JSON.parse(row.cbam_evidence_json) as Record<string, unknown>,
    commercialTermsText: row.commercial_terms_text,
    conditions: JSON.parse(row.conditions_json) as OfferConditions,
    status: row.status,
    issuedAt: row.issued_at,
    expiresAt: row.expires_at,
    sourcePeerUrl: row.source_peer_url,
  };
}

/**
 * Executes HITL approval or rejection inside a single SQLite BEGIN IMMEDIATE transaction.
 * Atomically validates:
 *  1. Idempotency-key identity and operation fingerprint (replay returns original result; conflict rejects).
 *  2. Current recovery plan, pending interrupt, revision, plan hash, and plan expiration.
 *  3. Original PO existence, verified release evidence, and remaining authorized replacement quantity across runs.
 *  4. Live confirmed offer bindings (supplier, offer ID & revision, route, exact quantity, price, conditions, expiry).
 *  5. Commercial budget cap and exact required quantity.
 *  6. Server-side acting role RBAC enforcement (Achizitor <= €200,000; Aprobator financiar > €200,000).
 *  7. Atomic local PO creation without ever cancelling the original PO, plus approvals & audit_log persistence.
 */
export function executeHitlApprovalTransaction(
  db: DatabaseSync,
  input: HitlApprovalInput,
): ApprovalCommitResult {
  const nowMs = input.nowMs ?? Date.now();
  if (!Number.isFinite(nowMs)) {
    throw new Error('INVALID_EXPIRY_TIMESTAMP: nowMs must be finite');
  }
  const nowIso = new Date(nowMs).toISOString();

  if (!input.idempotencyKey || input.idempotencyKey.trim().length === 0) {
    throw new Error('INVALID_IDEMPOTENCY_KEY: idempotencyKey must be non-empty');
  }

  const operationFingerprint = computeApprovalOperationFingerprint({
    planId: input.planId,
    interruptId: input.interruptId,
    expectedRevision: input.expectedRevision,
    expectedPlanHash: input.expectedPlanHash,
    decision: input.decision,
    actorRole: input.actorRole,
  });

  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Idempotency-key identity & operation fingerprint check
    const existingApproval = db
      .prepare(
        `SELECT plan_id, revision, decision, operation_fingerprint, created_order_ids_json
         FROM approvals
         WHERE idempotency_key = ?`,
      )
      .get(input.idempotencyKey) as ApprovalRow | undefined;

    if (existingApproval) {
      if (existingApproval.operation_fingerprint !== operationFingerprint) {
        throw new Error(
          `IDEMPOTENCY_KEY_CONFLICT: idempotencyKey "${input.idempotencyKey}" was already used for a different operation`,
        );
      }
      db.exec('COMMIT');
      return {
        alreadyCommitted: true,
        createdOrderIds: JSON.parse(existingApproval.created_order_ids_json) as string[],
        planId: existingApproval.plan_id,
        revision: existingApproval.revision,
        decision: existingApproval.decision,
      };
    }

    // 2. Plan, interrupt, revision, plan hash & expiration validation
    const plan = db
      .prepare(
        `SELECT id, run_id, request_id, parent_order_id, state, revision, plan_hash,
                pending_interrupt_id, winning_plan_json, expires_at
         FROM recovery_plans
         WHERE id = ?`,
      )
      .get(input.planId) as PlanRow | undefined;

    if (!plan) {
      throw new Error(`PLAN_NOT_FOUND: recovery plan "${input.planId}" does not exist`);
    }
    if (plan.state !== 'AWAITING_APPROVAL') {
      throw new Error(
        `PLAN_STATE_INVALID: recovery plan "${plan.id}" is in state "${plan.state}", expected "AWAITING_APPROVAL"`,
      );
    }
    if (plan.pending_interrupt_id !== input.interruptId) {
      throw new Error('PLAN_INTERRUPT_MISMATCH: interruptId does not match pending_interrupt_id');
    }
    if (plan.revision !== input.expectedRevision || plan.plan_hash !== input.expectedPlanHash) {
      throw new Error('PLAN_REVISION_STALE: revision or planHash no longer matches current plan');
    }

    // 3. Original PO & request validation
    const request = db
      .prepare(
        `SELECT id, required_qty_t, budget_cents, max_suppliers
         FROM requests
         WHERE id = ?`,
      )
      .get(plan.request_id) as RequestRow | undefined;

    if (!request) {
      throw new Error(`REQUEST_NOT_FOUND: request "${plan.request_id}" does not exist`);
    }

    const originalOrder = db
      .prepare(
        `SELECT id, order_code, request_id, qty_t, status, parent_order_id, release_evidence_json
         FROM orders
         WHERE id = ?`,
      )
      .get(plan.parent_order_id) as OrderRow | undefined;

    if (!originalOrder || originalOrder.parent_order_id !== null) {
      throw new Error(`ORIGINAL_PO_INVALID: original order "${plan.parent_order_id}" not found`);
    }

    if (input.decision === 'REJECTED') {
      db.prepare(
        `UPDATE recovery_plans
         SET state = 'REJECTED', pending_interrupt_id = NULL, updated_at = ?
         WHERE id = ?`,
      ).run(nowIso, plan.id);

      db.prepare(
        `UPDATE orders
         SET status = 'STILL_AT_RISK'
         WHERE id = ? AND status != 'RECOVERY_AUTHORIZED_LOCAL'`,
      ).run(originalOrder.id);

      db.prepare(
        `INSERT INTO approvals (
          id, plan_id, revision, plan_hash, actor_id, actor_role, decision, reason,
          idempotency_key, operation_fingerprint, created_order_ids_json, decided_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'REJECTED', ?, ?, ?, '[]', ?)`,
      ).run(
        `apr-${randomUUID()}`,
        plan.id,
        plan.revision,
        plan.plan_hash,
        input.actorId,
        input.actorRole,
        input.reason ?? null,
        input.idempotencyKey,
        operationFingerprint,
        nowIso,
      );

      db.prepare(
        `INSERT INTO audit_log (run_id, plan_id, actor_type, actor_id, event_type, summary, redacted_payload_json, created_at)
         VALUES (?, ?, 'user', ?, 'HITL_REJECTED', ?, ?, ?)`,
      ).run(
        plan.run_id,
        plan.id,
        input.actorId,
        `Plan ${plan.id} rev ${plan.revision} rejected by ${input.actorRole}`,
        JSON.stringify({ planId: plan.id, revision: plan.revision, actorRole: input.actorRole }),
        nowIso,
      );

      db.exec('COMMIT');
      return {
        alreadyCommitted: false,
        createdOrderIds: [],
        planId: plan.id,
        revision: plan.revision,
        decision: 'REJECTED',
      };
    }

    // 4. Plan-level expiration validation (strict single-clock)
    if (!plan.expires_at) {
      throw new Error('INVALID_EXPIRY_TIMESTAMP: recovery plan has no expires_at timestamp');
    }
    assertOfferNotExpired(plan.expires_at, nowMs);

    // 5. Original PO release evidence validation
    if (!originalOrder.release_evidence_json) {
      throw new Error(`RELEASE_EVIDENCE_MISSING: original PO "${originalOrder.order_code}" lacks release evidence`);
    }
    const releaseEvidence = JSON.parse(originalOrder.release_evidence_json) as ReleaseEvidence;
    if (!releaseEvidence.verified || releaseEvidence.releasedQtyT <= 0) {
      throw new Error(`RELEASE_EVIDENCE_UNVERIFIED: original PO "${originalOrder.order_code}" release is not verified`);
    }

    // 6. Validate winning plan lines against live CONFIRMED offers in DB
    if (!plan.winning_plan_json) {
      throw new Error(`WINNING_PLAN_MISSING: recovery plan "${plan.id}" has no winning plan`);
    }
    const winningPlan = JSON.parse(plan.winning_plan_json) as EvaluatedPlan;
    if (!Array.isArray(winningPlan.lines) || winningPlan.lines.length === 0) {
      throw new Error('WINNING_PLAN_EMPTY: winning plan must contain at least one allocation line');
    }
    if (winningPlan.lines.length > request.max_suppliers) {
      throw new Error(
        `MAX_SUPPLIERS_EXCEEDED: winning plan has ${winningPlan.lines.length} lines (max ${request.max_suppliers})`,
      );
    }

    const seenSuppliers = new Set<string>();
    const lotAllocated = new Map<string, { allocatedT: number; lotMaxT: number }>();
    let recomputedTotalQtyT = 0;
    let recomputedLandedCostCents = 0;
    const validatedLines: Array<{
      lineId: string;
      offer: OfferDto;
      qtyT: number;
      lineLandedCents: number;
    }> = [];

    for (const line of winningPlan.lines) {
      if (line.supplierId === 'A_MANUAL') {
        throw new Error('INVALID_LINE_SUPPLIER: benchmark A cannot be committed as a replacement order');
      }
      if (seenSuppliers.has(line.supplierId)) {
        throw new Error(`DUPLICATE_SUPPLIER: supplier "${line.supplierId}" appears more than once in plan`);
      }
      seenSuppliers.add(line.supplierId);

      const offerRow = db
        .prepare('SELECT * FROM offers WHERE id = ?')
        .get(line.offerId) as OfferRow | undefined;

      if (!offerRow) {
        throw new Error(`OFFER_NOT_FOUND: offer "${line.offerId}" does not exist`);
      }
      if (offerRow.run_id !== plan.run_id) {
        throw new Error(`OFFER_RUN_MISMATCH: offer "${offerRow.id}" does not belong to run "${plan.run_id}"`);
      }

      const offer = mapOfferRow(offerRow);
      assertConfirmedOfferAllocation(
        offer,
        {
          supplierId: line.supplierId,
          offerId: line.offerId,
          offerRevision: line.offerRevision,
          routeId: line.routeId,
          qtyT: line.qtyT,
          expectedPriceCentsPerT: line.deliveredPriceCentsPerT,
        },
        nowMs,
      );

      const lotUsage = lotAllocated.get(offer.lotId) ?? { allocatedT: 0, lotMaxT: offer.lotMaxT };
      lotUsage.allocatedT += line.qtyT;
      if (lotUsage.allocatedT > lotUsage.lotMaxT) {
        throw new Error(`LOT_CAPACITY_EXCEEDED: lot "${offer.lotId}" allocation exceeds ${lotUsage.lotMaxT}t`);
      }
      lotAllocated.set(offer.lotId, lotUsage);

      const lineLandedCents =
        line.qtyT * (offer.deliveredPriceCentsPerT + offer.estimatedCbamCentsPerT);
      recomputedTotalQtyT += line.qtyT;
      recomputedLandedCostCents += lineLandedCents;
      validatedLines.push({ lineId: line.lineId, offer, qtyT: line.qtyT, lineLandedCents });
    }

    if (recomputedTotalQtyT !== request.required_qty_t) {
      throw new Error(
        `QUANTITY_MISMATCH: plan allocates ${recomputedTotalQtyT}t, required ${request.required_qty_t}t`,
      );
    }

    // 7. Commercial budget check
    if (recomputedLandedCostCents > request.budget_cents) {
      throw new Error(
        `BUDGET_EXCEEDED: plan landed cost ${recomputedLandedCostCents} exceeds commercial budget ${request.budget_cents}`,
      );
    }

    // 8. Cross-run remaining authorized replacement quantity check (across ALL recovery_plan_ids)
    const committedRow = db
      .prepare(
        `SELECT COALESCE(SUM(qty_t), 0) AS committed_qty_t
         FROM orders
         WHERE parent_order_id = ? AND status = 'CREATED_LOCAL'`,
      )
      .get(originalOrder.id) as { committed_qty_t: number };

    const authorizedReplacementCapT = Math.min(
      originalOrder.qty_t,
      releaseEvidence.releasedQtyT,
      request.required_qty_t,
    );
    const remainingAuthorizedQtyT = authorizedReplacementCapT - Number(committedRow.committed_qty_t);

    if (recomputedTotalQtyT > remainingAuthorizedQtyT) {
      throw new Error(
        `REPLACEMENT_QTY_EXCEEDED: requested ${recomputedTotalQtyT}t exceeds remaining authorized replacement quantity ${remainingAuthorizedQtyT}t for ${originalOrder.order_code}`,
      );
    }

    // 9. Acting role RBAC enforcement (server-side)
    assertRoleCanApprove(input.actorRole, recomputedLandedCostCents);

    // 10. Atomic local replacement PO creation + original PO transition (never auto-cancelled)
    const createdOrderIds: string[] = [];
    const insertOrder = db.prepare(
      `INSERT INTO orders (
        id, order_code, request_id, supplier_id, route_id, qty_t, unit_price_cents,
        cbam_cents_per_t, total_landed_cents, eta_day, status, parent_order_id,
        recovery_plan_id, line_id, release_evidence_json, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CREATED_LOCAL', ?, ?, ?, NULL, ?, ?)`,
    );

    validatedLines.forEach(({ lineId, offer, qtyT, lineLandedCents }, idx) => {
      const orderId = `ord-${plan.id}-${idx + 1}`;
      const orderCode = `${originalOrder.order_code}-R${plan.revision}-${idx + 1}`;
      insertOrder.run(
        orderId,
        orderCode,
        plan.request_id,
        offer.supplierId,
        offer.routeId,
        qtyT,
        offer.deliveredPriceCentsPerT,
        offer.estimatedCbamCentsPerT,
        lineLandedCents,
        offer.etaDay,
        originalOrder.id,
        plan.id,
        lineId,
        `user:${input.actorId}`,
        nowIso,
      );
      createdOrderIds.push(orderId);
    });

    db.prepare(
      `UPDATE orders
       SET status = 'RECOVERY_AUTHORIZED_LOCAL'
       WHERE id = ?`,
    ).run(originalOrder.id);

    db.prepare(
      `UPDATE recovery_plans
       SET state = 'COMMITTED_LOCAL', pending_interrupt_id = NULL, updated_at = ?
       WHERE id = ?`,
    ).run(nowIso, plan.id);

    db.prepare(
      `INSERT INTO approvals (
        id, plan_id, revision, plan_hash, actor_id, actor_role, decision, reason,
        idempotency_key, operation_fingerprint, created_order_ids_json, decided_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', ?, ?, ?, ?, ?)`,
    ).run(
      `apr-${randomUUID()}`,
      plan.id,
      plan.revision,
      plan.plan_hash,
      input.actorId,
      input.actorRole,
      input.reason ?? null,
      input.idempotencyKey,
      operationFingerprint,
      JSON.stringify(createdOrderIds),
      nowIso,
    );

    db.prepare(
      `INSERT INTO audit_log (run_id, plan_id, actor_type, actor_id, event_type, summary, redacted_payload_json, created_at)
       VALUES (?, ?, 'user', ?, 'HITL_APPROVED', ?, ?, ?)`,
    ).run(
      plan.run_id,
      plan.id,
      input.actorId,
      `Approved plan ${plan.id} rev ${plan.revision}; created ${createdOrderIds.length} local replacement POs`,
      JSON.stringify({
        planId: plan.id,
        revision: plan.revision,
        actorRole: input.actorRole,
        landedCostCents: recomputedLandedCostCents,
        createdOrderIds,
      }),
      nowIso,
    );

    db.exec('COMMIT');
    return {
      alreadyCommitted: false,
      createdOrderIds,
      planId: plan.id,
      revision: plan.revision,
      decision: 'APPROVED',
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function createRepository(): never {
  throw new Error('TODO(Claude 1 Pro): implement full PersistencePort repository over SQLite 6 tables');
}
