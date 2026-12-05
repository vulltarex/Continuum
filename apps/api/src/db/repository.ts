import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  assertOfferNotExpired,
  assertPlanLineMatchesConfirmedOffer,
  computeOfferTermsFingerprint,
  type AgentTimelineItem,
  type CarbonClearUiState,
  type BuyerPreferences,
  type CbamComparisonSummary,
  type DecisionCandidateDto,
  type DecisionSetDto,
  type DemoScenarioId,
  type OfferComplianceSummary,
  type PersistedComplianceState,
  type RegulatoryAlertDto,
  type RegulatoryCatalogMetadata,
  type DemoRole,
  type DiagnosisOutcome,
  type EvaluatedPlan,
  type OfferConditions,
  type OfferDto,
  type OfferEvaluation,
  type OrderDto,
  type PendingInterruptDto,
  type PersistencePort,
  type RecoveryWorkflowState,
  type RedactedA2aAuditEntry,
  type ReleaseEvidence,
  type RequestConfig,
  type SupplierId,
  type WorkflowMode,
} from '@carbonclear/shared';
import { assertRoleCanApprove, requiredRoleForAmount } from '../orchestrator/rbac.js';
import { catalogMetadata, defaultBuyerPreferences, loadSupplierProfiles, SEEDED_REQUEST_ID } from './seed.js';

/**
 * Transactional SQLite repository (6 frozen tables) for PO #1042 recovery AND initial sourcing:
 * offers, recovery plans, idempotent HITL approvals, local POs & append-only audit_log.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */

export const SYNTHETIC_DATA_BANNER =
  'SYNTHETIC DEMO DATA — suppliers, prices, routes, ETAs and CBAM rates are illustrative fixtures, not real market quotes.';

/** audit_log event type used by the AG-UI sink (#14) to persist timeline items for F5 reload hydration. */
export const TIMELINE_AUDIT_EVENT_TYPE = 'AGENT_TIMELINE';

export interface ApprovalCommitResult {
  alreadyCommitted: boolean;
  createdOrderIds: string[];
  planId: string;
  revision: number;
  decision: 'APPROVED' | 'REJECTED';
  /** Decision-set mode: the candidate that was approved/rejected. */
  selectedCandidateId?: string | null;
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
  /** Continuum decision-set binding (#46). Omitted → legacy V4 single-plan mode on winning_plan_json. */
  decisionSetId?: string;
  selectedCandidateId?: string;
  expectedComplianceSnapshotHash?: string;
}

// ---------------------------------------------------------------------------
// Row shapes & mappers
// ---------------------------------------------------------------------------

interface PlanRow {
  id: string;
  run_id: string;
  thread_id: string;
  request_id: string;
  parent_order_id: string | null;
  workflow_mode: WorkflowMode;
  raw_notice: string;
  diagnosis_json: string | null;
  state: RecoveryWorkflowState;
  revision: number;
  plan_hash: string | null;
  pending_interrupt_id: string | null;
  winning_plan_json: string | null;
  alternatives_json: string | null;
  metrics_json: string | null;
  offer_terms_fingerprint: string | null;
  decision_set_json: string | null;
  selected_candidate_id: string | null;
  compliance_json: string | null;
  expires_at: string | null;
}

interface RequestRow {
  id: string;
  cn_code: string;
  material_spec: string;
  required_qty_t: number;
  initial_stock_t: number;
  daily_consumption_t: number;
  horizon_days: number;
  budget_cents: number;
  downtime_cost_cents_per_day: number;
  max_suppliers: number;
  lot_step_t: number;
  delivery_deadline_day: number;
  workflow_mode: WorkflowMode;
  destination_region: string;
  quote_ttl_seconds: number;
  achizitor_approval_limit_cents: number;
}

interface OrderRow {
  id: string;
  order_code: string;
  request_id: string;
  supplier_id: string;
  route_id: string | null;
  qty_t: number;
  unit_price_cents: number;
  cbam_cents_per_t: number;
  total_landed_cents: number;
  eta_day: number;
  status: OrderDto['status'];
  parent_order_id: string | null;
  recovery_plan_id: string | null;
  line_id: string | null;
  release_evidence_json: string | null;
  created_by: string;
  created_at: string;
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
  step_t: number;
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
  metadata_json: string;
}

interface ApprovalRow {
  plan_id: string;
  revision: number;
  decision: 'APPROVED' | 'REJECTED';
  operation_fingerprint: string;
  created_order_ids_json: string;
  selected_candidate_id: string | null;
}

interface AuditRow {
  id: number;
  run_id: string;
  plan_id: string | null;
  actor_type: 'user' | 'agent' | 'system' | 'peer';
  actor_id: string;
  event_type: string;
  summary: string;
  redacted_payload_json: string | null;
  created_at: string;
}

/** Offer fields with no dedicated column, persisted in offers.metadata_json (no extra tables). */
type OfferMetadata = Pick<
  OfferDto,
  | 'supplierName'
  | 'routeLabel'
  | 'priceIncludesTransport'
  | 'originMetadata'
  | 'negotiationHistory'
  | 'confirmation'
  | 'compliance'
  | 'evidenceDocuments'
>;

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (raw === null || raw === undefined || raw === '') return fallback;
  return JSON.parse(raw) as T;
}

function mapRequestRow(row: RequestRow): RequestConfig {
  return {
    id: row.id,
    cnCode: row.cn_code,
    materialSpec: row.material_spec,
    requiredQtyT: row.required_qty_t,
    initialStockT: row.initial_stock_t,
    dailyConsumptionT: row.daily_consumption_t,
    horizonDays: row.horizon_days,
    budgetCents: row.budget_cents,
    downtimeCostCentsPerDay: row.downtime_cost_cents_per_day,
    maxSuppliers: row.max_suppliers,
    lotStepT: row.lot_step_t,
    deliveryDeadlineDay: row.delivery_deadline_day,
    destinationRegion: row.destination_region,
    quoteTtlSeconds: row.quote_ttl_seconds,
    achizitorApprovalLimitCents: row.achizitor_approval_limit_cents,
  };
}

function mapOrderRow(row: OrderRow): OrderDto {
  return {
    id: row.id,
    orderCode: row.order_code,
    requestId: row.request_id,
    supplierId: row.supplier_id,
    routeId: row.route_id,
    qtyT: row.qty_t,
    unitPriceCents: row.unit_price_cents,
    cbamCentsPerT: row.cbam_cents_per_t,
    totalLandedCents: row.total_landed_cents,
    etaDay: row.eta_day,
    status: row.status,
    parentOrderId: row.parent_order_id,
    recoveryPlanId: row.recovery_plan_id,
    lineId: row.line_id,
    releaseEvidence: parseJson<ReleaseEvidence | null>(row.release_evidence_json, null),
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

function mapOfferRow(row: OfferRow): OfferDto {
  const metadata = parseJson<OfferMetadata>(row.metadata_json, {});
  const offer: OfferDto = {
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
    stepT: row.step_t,
    confirmedQtyT: row.confirmed_qty_t,
    etaDay: row.eta_day,
    deliveredPriceCentsPerT: row.delivered_price_cents_per_t,
    estimatedCbamCentsPerT: row.estimated_cbam_cents_per_t,
    cbamEvidenceStatus: row.cbam_evidence_status,
    cbamEvidence: parseJson<Record<string, unknown>>(row.cbam_evidence_json, {}),
    commercialTermsText: row.commercial_terms_text,
    conditions: parseJson<OfferConditions>(row.conditions_json, {}),
    status: row.status,
    issuedAt: row.issued_at,
    expiresAt: row.expires_at,
    sourcePeerUrl: row.source_peer_url,
  };
  // Only attach optional metadata that actually exists (never fabricate absent fields).
  for (const key of Object.keys(metadata) as Array<keyof OfferMetadata>) {
    if (metadata[key] !== undefined) {
      (offer as unknown as Record<string, unknown>)[key] = metadata[key];
    }
  }
  return offer;
}

function actorTypeFromId(actorId: string): AuditRow['actor_type'] {
  if (actorId.startsWith('agent:')) return 'agent';
  if (actorId.startsWith('user:')) return 'user';
  if (actorId.startsWith('peer:')) return 'peer';
  return 'system';
}

/** Runs `fn` inside BEGIN IMMEDIATE unless a transaction is already open (then joins it). */
function inTransaction<T>(db: DatabaseSync, fn: () => T): T {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function insertAuditRow(
  db: DatabaseSync,
  entry: {
    runId: string;
    planId?: string | null;
    actorType: AuditRow['actor_type'];
    actorId: string;
    eventType: string;
    summary: string;
    redactedPayload?: Record<string, unknown> | null;
  },
  nowIso: string,
): void {
  db.prepare(
    `INSERT INTO audit_log (run_id, plan_id, actor_type, actor_id, event_type, summary, redacted_payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.runId,
    entry.planId ?? null,
    entry.actorType,
    entry.actorId,
    entry.eventType,
    entry.summary,
    entry.redactedPayload ? JSON.stringify(entry.redactedPayload) : null,
    nowIso,
  );
}

// ---------------------------------------------------------------------------
// HITL approval transaction
// ---------------------------------------------------------------------------

/**
 * Computes a deterministic operation fingerprint binding an idempotency key to the exact approval operation.
 * Reusing the same idempotency key for a different plan/revision/hash/decision/role/actor is rejected.
 * actorId is part of the identity: two different users holding the same role can never
 * replay or hijack each other's approval through a shared key.
 */
export function computeApprovalOperationFingerprint(input: {
  planId: string;
  interruptId: string;
  expectedRevision: number;
  expectedPlanHash: string;
  decision: 'APPROVED' | 'REJECTED';
  actorId: string;
  actorRole: DemoRole;
  decisionSetId?: string;
  selectedCandidateId?: string;
  expectedComplianceSnapshotHash?: string;
}): string {
  const canonical = JSON.stringify({
    planId: input.planId,
    interruptId: input.interruptId,
    expectedRevision: input.expectedRevision,
    expectedPlanHash: input.expectedPlanHash,
    decision: input.decision,
    actorId: input.actorId,
    actorRole: input.actorRole,
    decisionSetId: input.decisionSetId,
    selectedCandidateId: input.selectedCandidateId,
    expectedComplianceSnapshotHash: input.expectedComplianceSnapshotHash,
  });
  return createHash('sha256').update(canonical).digest('hex');
}

function localOrderCode(mode: WorkflowMode, originalOrderCode: string | null, requestId: string, revision: number, idx: number): string {
  const base =
    mode === 'RECOVERY' && originalOrderCode
      ? originalOrderCode
      : `PO-${requestId.replace(/^req-/, '').toUpperCase()}`;
  return `${base}-R${revision}-${idx}`;
}

/**
 * Executes HITL approval or rejection inside a single SQLite BEGIN IMMEDIATE transaction,
 * for both RECOVERY (PO #1042, parent order) and SOURCING (no parent order) plans.
 * Atomically validates:
 *  1. Idempotency-key identity & operation fingerprint incl. actorId (replay returns original result; conflict rejects).
 *  2. Plan state, pending interrupt, revision, plan hash, workflow mode and plan expiration.
 *  3. RECOVERY only: original PO, verified release evidence, remaining authorized replacement quantity across runs.
 *  4. All 10 confirmed-offer bindings per line (supplier, offerId, revision, route, exact confirmed qty, price,
 *     CBAM, ETA, canonical conditions, unexpired expiresAt) + delivery deadline + lot step (request & offer).
 *  5. Canonical SHA-256 offer-terms fingerprint vs the one bound at plan creation (catches ANY term mutation).
 *  6. Exact required quantity, recomputed landed cost === displayed plan cost, commercial budget cap.
 *  7. SOURCING only: cumulative local POs for the request never exceed required quantity across runs.
 *  8. Server-side RBAC against the request's own achizitor approval limit.
 *  9. Atomic local PO creation (original PO never cancelled), approvals & audit_log persistence.
 * Rejection never authorizes an alternate plan.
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
  if (!input.actorId || input.actorId.trim().length === 0) {
    throw new Error('INVALID_ACTOR: actorId must be non-empty');
  }

  const operationFingerprint = computeApprovalOperationFingerprint({
    planId: input.planId,
    interruptId: input.interruptId,
    expectedRevision: input.expectedRevision,
    expectedPlanHash: input.expectedPlanHash,
    decision: input.decision,
    actorId: input.actorId,
    actorRole: input.actorRole,
    decisionSetId: input.decisionSetId,
    selectedCandidateId: input.selectedCandidateId,
    expectedComplianceSnapshotHash: input.expectedComplianceSnapshotHash,
  });

  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Idempotency-key identity & operation fingerprint check
    const existingApproval = db
      .prepare(
        `SELECT plan_id, revision, decision, operation_fingerprint, created_order_ids_json, selected_candidate_id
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
        ...(existingApproval.selected_candidate_id !== null
          ? { selectedCandidateId: existingApproval.selected_candidate_id }
          : {}),
      };
    }

    // 2. Plan, interrupt, revision, plan hash & mode validation
    const plan = db
      .prepare('SELECT * FROM recovery_plans WHERE id = ?')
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
    if (plan.revision !== input.expectedRevision) {
      throw new Error('PLAN_REVISION_STALE: revision or planHash no longer matches current plan');
    }
    const mode = plan.workflow_mode;
    const decisionSet = plan.decision_set_json ? (JSON.parse(plan.decision_set_json) as DecisionSetDto) : null;
    if (!decisionSet && plan.plan_hash !== input.expectedPlanHash) {
      // Legacy V4 single-plan mode binds to the plan hash; decision-set mode binds to the candidate hash below.
      throw new Error('PLAN_REVISION_STALE: revision or planHash no longer matches current plan');
    }
    if (decisionSet) {
      if (decisionSet.status !== 'OPEN') {
        throw new Error(`DECISION_SET_CLOSED: decision set "${decisionSet.decisionSetId}" is ${decisionSet.status}`);
      }
      if (input.decisionSetId && input.decisionSetId !== decisionSet.decisionSetId) {
        throw new Error(`DECISION_SET_MISMATCH: decision set "${input.decisionSetId}" is not the open decision set for plan "${plan.id}"`);
      }
    }

    const requestRow = db
      .prepare('SELECT * FROM requests WHERE id = ?')
      .get(plan.request_id) as RequestRow | undefined;
    if (!requestRow) {
      throw new Error(`REQUEST_NOT_FOUND: request "${plan.request_id}" does not exist`);
    }

    // 3. RECOVERY: original PO must exist and be a top-level order. SOURCING: no parent order allowed.
    let originalOrder: OrderRow | null = null;
    if (mode === 'RECOVERY') {
      originalOrder =
        (db.prepare('SELECT * FROM orders WHERE id = ?').get(plan.parent_order_id) as OrderRow | undefined) ?? null;
      if (!originalOrder || originalOrder.parent_order_id !== null) {
        throw new Error(`ORIGINAL_PO_INVALID: original order "${String(plan.parent_order_id)}" not found`);
      }
    } else if (plan.parent_order_id !== null) {
      throw new Error(`PLAN_MODE_INVALID: SOURCING plan "${plan.id}" must not reference a parent order`);
    }

    if (input.decision === 'REJECTED') {
      const rejectedCandidateId = decisionSet
        ? (input.selectedCandidateId ?? plan.selected_candidate_id ?? decisionSet.selectedCandidateId ?? null)
        : null;
      db.prepare(
        `UPDATE recovery_plans
         SET state = 'REJECTED', pending_interrupt_id = NULL, updated_at = ?,
             decision_set_json = COALESCE(?, decision_set_json)
         WHERE id = ?`,
      ).run(
        nowIso,
        decisionSet ? JSON.stringify({ ...decisionSet, status: 'REJECTED', updatedAt: nowIso } satisfies DecisionSetDto) : null,
        plan.id,
      );

      if (originalOrder) {
        db.prepare(
          `UPDATE orders
           SET status = 'STILL_AT_RISK'
           WHERE id = ? AND status != 'RECOVERY_AUTHORIZED_LOCAL'`,
        ).run(originalOrder.id);
      }

      db.prepare(
        `INSERT INTO approvals (
          id, plan_id, revision, plan_hash, actor_id, actor_role, decision, reason,
          idempotency_key, operation_fingerprint, created_order_ids_json, selected_candidate_id, decided_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'REJECTED', ?, ?, ?, '[]', ?, ?)`,
      ).run(
        `apr-${randomUUID()}`,
        plan.id,
        plan.revision,
        input.expectedPlanHash,
        input.actorId,
        input.actorRole,
        input.reason ?? null,
        input.idempotencyKey,
        operationFingerprint,
        rejectedCandidateId,
        nowIso,
      );

      insertAuditRow(
        db,
        {
          runId: plan.run_id,
          planId: plan.id,
          actorType: 'user',
          actorId: input.actorId,
          eventType: 'HITL_REJECTED',
          summary: `Plan ${plan.id} rev ${plan.revision} rejected by ${input.actorRole}; no alternate plan authorized`,
          redactedPayload: {
            planId: plan.id,
            revision: plan.revision,
            actorRole: input.actorRole,
            workflowMode: mode,
            ...(decisionSet ? { decisionSetId: decisionSet.decisionSetId, selectedCandidateId: rejectedCandidateId } : {}),
          },
        },
        nowIso,
      );

      db.exec('COMMIT');
      return {
        alreadyCommitted: false,
        createdOrderIds: [],
        planId: plan.id,
        revision: plan.revision,
        decision: 'REJECTED',
        ...(decisionSet ? { selectedCandidateId: rejectedCandidateId } : {}),
      };
    }

    // 3b. Decision-set mode: resolve and gate the human-selected executable candidate.
    let candidate: DecisionCandidateDto | null = null;
    if (decisionSet) {
      const targetId = input.selectedCandidateId ?? plan.selected_candidate_id ?? decisionSet.selectedCandidateId;
      if (!targetId) {
        throw new Error(`CANDIDATE_NOT_IN_DECISION_SET: no candidate selected in decision set "${decisionSet.decisionSetId}"`);
      }
      candidate = decisionSet.candidates.find((c) => c.candidateId === targetId) ?? null;
      if (!candidate) {
        const indicative = (decisionSet.indicativeFavorites ?? []).some((c) => c.candidateId === targetId);
        throw new Error(
          indicative
            ? `CANDIDATE_NOT_EXECUTABLE: candidate "${targetId}" is an indicative alternative and must be confirmed first`
            : `CANDIDATE_NOT_IN_DECISION_SET: candidate "${targetId}" is not part of decision set "${decisionSet.decisionSetId}"`,
        );
      }
      if (!candidate.executable || !candidate.plan.confirmed || candidate.plan.isBenchmark) {
        throw new Error(
          `CANDIDATE_NOT_EXECUTABLE: candidate "${candidate.candidateId}" (${candidate.planKey}) is not executable${candidate.nonExecutableReason ? `: ${candidate.nonExecutableReason}` : ''}`,
        );
      }
      if (candidate.revision !== plan.revision || candidate.planHash !== input.expectedPlanHash) {
        throw new Error('PLAN_REVISION_STALE: revision or planHash no longer matches current plan');
      }
      if (candidate.complianceStatus !== 'PASS') {
        throw new Error(
          `COMPLIANCE_BLOCKED: candidate "${candidate.candidateId}" (${candidate.planKey}) has compliance status "${candidate.complianceStatus}"`,
        );
      }
      if (
        candidate.complianceSnapshotHash !== decisionSet.complianceSnapshotHash ||
        (input.expectedComplianceSnapshotHash !== undefined && input.expectedComplianceSnapshotHash !== decisionSet.complianceSnapshotHash)
      ) {
        throw new Error(`COMPLIANCE_STALE: compliance snapshot changed after candidate "${candidate.candidateId}" was evaluated`);
      }
      assertOfferNotExpired(candidate.expiresAt, nowMs);
    }

    // 4. Plan-level expiration validation (strict single-clock)
    if (!plan.expires_at && !candidate) {
      throw new Error('INVALID_EXPIRY_TIMESTAMP: recovery plan has no expires_at timestamp');
    }
    if (plan.expires_at) assertOfferNotExpired(plan.expires_at, nowMs);

    // 5. RECOVERY: original PO release evidence validation
    let releaseEvidence: ReleaseEvidence | null = null;
    if (originalOrder) {
      if (!originalOrder.release_evidence_json) {
        throw new Error(`RELEASE_EVIDENCE_MISSING: original PO "${originalOrder.order_code}" lacks release evidence`);
      }
      releaseEvidence = JSON.parse(originalOrder.release_evidence_json) as ReleaseEvidence;
      if (!releaseEvidence.verified || releaseEvidence.releasedQtyT <= 0) {
        throw new Error(`RELEASE_EVIDENCE_UNVERIFIED: original PO "${originalOrder.order_code}" release is not verified`);
      }
    }

    // 6. Revalidate every winning plan line against live CONFIRMED offers in DB
    if (!candidate && !plan.winning_plan_json) {
      throw new Error(`WINNING_PLAN_MISSING: recovery plan "${plan.id}" has no winning plan`);
    }
    // Decision-set mode commits ONLY the selected candidate; legacy mode commits winning_plan_json.
    const winningPlan = candidate ? candidate.plan : (JSON.parse(plan.winning_plan_json!) as EvaluatedPlan);
    const boundFingerprint = candidate ? candidate.offerTermsFingerprint : plan.offer_terms_fingerprint;
    if (winningPlan.isBenchmark) {
      throw new Error('INVALID_LINE_SUPPLIER: benchmark A cannot be committed as a replacement order');
    }
    if (!Array.isArray(winningPlan.lines) || winningPlan.lines.length === 0) {
      throw new Error('WINNING_PLAN_EMPTY: winning plan must contain at least one allocation line');
    }
    if (winningPlan.lines.length > requestRow.max_suppliers) {
      throw new Error(
        `MAX_SUPPLIERS_EXCEEDED: winning plan has ${winningPlan.lines.length} lines (max ${requestRow.max_suppliers})`,
      );
    }

    const seenSuppliers = new Set<string>();
    const lotAllocated = new Map<string, { allocatedT: number; lotMaxT: number }>();
    const boundOffers: OfferDto[] = [];
    let recomputedTotalQtyT = 0;
    let recomputedLandedCostCents = 0;
    const validatedLines: Array<{ lineId: string; offer: OfferDto; qtyT: number; lineLandedCents: number }> = [];

    for (const line of winningPlan.lines) {
      if (line.supplierId === 'A_MANUAL') {
        throw new Error('INVALID_LINE_SUPPLIER: benchmark A cannot be committed as a replacement order');
      }
      if (seenSuppliers.has(line.supplierId)) {
        throw new Error(`DUPLICATE_SUPPLIER: supplier "${line.supplierId}" appears more than once in plan`);
      }
      seenSuppliers.add(line.supplierId);

      const offerRow = db.prepare('SELECT * FROM offers WHERE id = ?').get(line.offerId) as OfferRow | undefined;
      if (!offerRow) {
        throw new Error(`OFFER_NOT_FOUND: offer "${line.offerId}" does not exist`);
      }
      if (offerRow.run_id !== plan.run_id) {
        throw new Error(`OFFER_RUN_MISMATCH: offer "${offerRow.id}" does not belong to run "${plan.run_id}"`);
      }
      const offer = mapOfferRow(offerRow);

      // All 10 commercial bindings (shared with the orchestrator's REVALIDATING step).
      assertPlanLineMatchesConfirmedOffer(offer, line, nowMs);

      if (offer.etaDay > requestRow.delivery_deadline_day) {
        throw new Error(
          `DEADLINE_EXCEEDED: offer "${offer.id}" ETA day ${offer.etaDay} is after delivery deadline day ${requestRow.delivery_deadline_day}`,
        );
      }
      if (line.qtyT % requestRow.lot_step_t !== 0 || line.qtyT % offer.stepT !== 0) {
        throw new Error(
          `LOT_STEP_VIOLATION: line "${line.lineId}" qty ${line.qtyT}t is not a multiple of request step ${requestRow.lot_step_t}t and offer step ${offer.stepT}t`,
        );
      }

      const lotUsage = lotAllocated.get(offer.lotId) ?? { allocatedT: 0, lotMaxT: offer.lotMaxT };
      lotUsage.allocatedT += line.qtyT;
      if (lotUsage.allocatedT > lotUsage.lotMaxT) {
        throw new Error(`LOT_CAPACITY_EXCEEDED: lot "${offer.lotId}" allocation exceeds ${lotUsage.lotMaxT}t`);
      }
      lotAllocated.set(offer.lotId, lotUsage);

      const lineLandedCents = line.qtyT * (offer.deliveredPriceCentsPerT + offer.estimatedCbamCentsPerT);
      if (line.lineLandedCents !== lineLandedCents) {
        throw new Error(
          `PLAN_COST_MISMATCH: line "${line.lineId}" shows ${line.lineLandedCents} cents but confirmed terms give ${lineLandedCents} cents`,
        );
      }
      recomputedTotalQtyT += line.qtyT;
      recomputedLandedCostCents += lineLandedCents;
      boundOffers.push(offer);
      validatedLines.push({ lineId: line.lineId, offer, qtyT: line.qtyT, lineLandedCents });
    }

    if (recomputedTotalQtyT !== requestRow.required_qty_t) {
      throw new Error(
        `QUANTITY_MISMATCH: plan allocates ${recomputedTotalQtyT}t, required ${requestRow.required_qty_t}t`,
      );
    }

    // 7. The approver must be approving exactly the cost shown on screen.
    if (recomputedLandedCostCents !== winningPlan.landedCostCents) {
      throw new Error(
        `PLAN_COST_MISMATCH: plan shows ${winningPlan.landedCostCents} cents but confirmed offers recompute to ${recomputedLandedCostCents} cents`,
      );
    }

    // 8. Commercial budget check
    if (recomputedLandedCostCents > requestRow.budget_cents) {
      throw new Error(
        `BUDGET_EXCEEDED: plan landed cost ${recomputedLandedCostCents} exceeds commercial budget ${requestRow.budget_cents}`,
      );
    }

    // 9. Offer-terms fingerprint bound at plan creation must still match the live DB terms.
    if (!boundFingerprint) {
      throw new Error(`OFFER_TERMS_FINGERPRINT_MISSING: plan "${plan.id}" has no bound offer-terms fingerprint`);
    }
    if (computeOfferTermsFingerprint(boundOffers) !== boundFingerprint) {
      throw new Error(
        `OFFER_TERMS_CHANGED: confirmed offer terms changed after plan "${plan.id}" rev ${plan.revision} was created`,
      );
    }

    // 10. Cross-run remaining quantity checks
    if (originalOrder && releaseEvidence) {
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
        requestRow.required_qty_t,
      );
      const remainingAuthorizedQtyT = authorizedReplacementCapT - Number(committedRow.committed_qty_t);
      if (recomputedTotalQtyT > remainingAuthorizedQtyT) {
        throw new Error(
          `REPLACEMENT_QTY_EXCEEDED: requested ${recomputedTotalQtyT}t exceeds remaining authorized replacement quantity ${remainingAuthorizedQtyT}t for ${originalOrder.order_code}`,
        );
      }
    } else {
      const committedRow = db
        .prepare(
          `SELECT COALESCE(SUM(qty_t), 0) AS committed_qty_t
           FROM orders
           WHERE request_id = ? AND parent_order_id IS NULL AND status = 'CREATED_LOCAL'`,
        )
        .get(requestRow.id) as { committed_qty_t: number };
      const remainingSourcingQtyT = requestRow.required_qty_t - Number(committedRow.committed_qty_t);
      if (recomputedTotalQtyT > remainingSourcingQtyT) {
        throw new Error(
          `SOURCING_QTY_EXCEEDED: requested ${recomputedTotalQtyT}t exceeds remaining ${remainingSourcingQtyT}t for request ${requestRow.id}`,
        );
      }
    }

    // 11. Acting role RBAC enforcement against the request's own limit (server-side)
    assertRoleCanApprove(input.actorRole, recomputedLandedCostCents, requestRow.achizitor_approval_limit_cents);

    // 12. Atomic local PO creation (+ RECOVERY original PO transition; never auto-cancelled)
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
      insertOrder.run(
        orderId,
        localOrderCode(mode, originalOrder?.order_code ?? null, requestRow.id, plan.revision, idx + 1),
        plan.request_id,
        offer.supplierId,
        offer.routeId,
        qtyT,
        offer.deliveredPriceCentsPerT,
        offer.estimatedCbamCentsPerT,
        lineLandedCents,
        offer.etaDay,
        originalOrder?.id ?? null,
        plan.id,
        lineId,
        `user:${input.actorId}`,
        nowIso,
      );
      createdOrderIds.push(orderId);
    });

    if (originalOrder) {
      db.prepare(`UPDATE orders SET status = 'RECOVERY_AUTHORIZED_LOCAL' WHERE id = ?`).run(originalOrder.id);
    }

    db.prepare(
      `UPDATE recovery_plans
       SET state = 'COMMITTED_LOCAL', pending_interrupt_id = NULL, updated_at = ?,
           selected_candidate_id = COALESCE(?, selected_candidate_id),
           decision_set_json = COALESCE(?, decision_set_json)
       WHERE id = ?`,
    ).run(
      nowIso,
      candidate?.candidateId ?? null,
      decisionSet && candidate
        ? JSON.stringify({
            ...decisionSet,
            status: 'COMMITTED',
            selectedCandidateId: candidate.candidateId,
            committedCandidateId: candidate.candidateId,
            updatedAt: nowIso,
          } satisfies DecisionSetDto)
        : null,
      plan.id,
    );

    db.prepare(
      `INSERT INTO approvals (
        id, plan_id, revision, plan_hash, actor_id, actor_role, decision, reason,
        idempotency_key, operation_fingerprint, created_order_ids_json, selected_candidate_id, decided_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', ?, ?, ?, ?, ?, ?)`,
    ).run(
      `apr-${randomUUID()}`,
      plan.id,
      plan.revision,
      input.expectedPlanHash,
      input.actorId,
      input.actorRole,
      input.reason ?? null,
      input.idempotencyKey,
      operationFingerprint,
      JSON.stringify(createdOrderIds),
      candidate?.candidateId ?? null,
      nowIso,
    );

    insertAuditRow(
      db,
      {
        runId: plan.run_id,
        planId: plan.id,
        actorType: 'user',
        actorId: input.actorId,
        eventType: 'HITL_APPROVED',
        summary: `Approved plan ${plan.id} rev ${plan.revision}; created ${createdOrderIds.length} local ${mode === 'RECOVERY' ? 'replacement' : 'sourcing'} POs`,
        redactedPayload: {
          planId: plan.id,
          revision: plan.revision,
          workflowMode: mode,
          actorRole: input.actorRole,
          landedCostCents: recomputedLandedCostCents,
          createdOrderIds,
          ...(candidate && decisionSet
            ? { decisionSetId: decisionSet.decisionSetId, selectedCandidateId: candidate.candidateId, planKey: candidate.planKey }
            : {}),
        },
      },
      nowIso,
    );

    db.exec('COMMIT');
    return {
      alreadyCommitted: false,
      createdOrderIds,
      planId: plan.id,
      revision: plan.revision,
      decision: 'APPROVED',
      ...(candidate ? { selectedCandidateId: candidate.candidateId } : {}),
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Continuum decision sets, buyer preferences & regulatory invalidation (#46)
// ---------------------------------------------------------------------------

const SUPPLIER_IDS: ReadonlySet<string> = new Set(['B', 'C', 'D']);

function normalizePreferences(raw: unknown): BuyerPreferences | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as { favoriteSupplierIds?: unknown; trustedOnly?: unknown };
  if (!Array.isArray(value.favoriteSupplierIds)) return null;
  const favorites = [...new Set(value.favoriteSupplierIds.filter((id): id is SupplierId => typeof id === 'string' && SUPPLIER_IDS.has(id)))].sort();
  return { favoriteSupplierIds: favorites, trustedOnly: value.trustedOnly === true };
}

/** Persisted buyer preferences for a request, falling back to the synthetic profile defaults. */
export function readBuyerPreferences(db: DatabaseSync, requestId: string = SEEDED_REQUEST_ID): BuyerPreferences {
  const row = db.prepare('SELECT preferences_json FROM requests WHERE id = ?').get(requestId) as { preferences_json: string } | undefined;
  return normalizePreferences(parseJson<unknown>(row?.preferences_json, null)) ?? defaultBuyerPreferences();
}

export function saveBuyerPreferences(
  db: DatabaseSync,
  input: { requestId: string; preferences: BuyerPreferences; nowIso?: string },
): BuyerPreferences {
  const preferences = normalizePreferences(input.preferences);
  if (!preferences) throw new Error('INVALID_PREFERENCES: favoriteSupplierIds must be an array of B, C or D');
  const result = db
    .prepare('UPDATE requests SET preferences_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(preferences), input.nowIso ?? new Date().toISOString(), input.requestId);
  if (Number(result.changes) === 0) throw new Error(`REQUEST_NOT_FOUND: request "${input.requestId}" does not exist`);
  return preferences;
}

function latestPlanForThread(db: DatabaseSync, threadId: string): PlanRow | undefined {
  return db
    .prepare('SELECT * FROM recovery_plans WHERE thread_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT 1')
    .get(threadId) as PlanRow | undefined;
}

/**
 * Deterministic preference re-ranking (zero LLM, zero A2A): flags candidates that use favorite suppliers,
 * tags the best favorite-using executable candidate as TRUSTED_ALTERNATIVE and orders favorites first among
 * equals. It never changes executability, prices, hashes or the optimizer's recommendation.
 */
export function rerankDecisionSetForPreferences(decisionSet: DecisionSetDto, preferences: BuyerPreferences, nowIso: string): DecisionSetDto {
  const favorites = new Set(preferences.favoriteSupplierIds);
  const tag = (c: DecisionCandidateDto): DecisionCandidateDto => {
    const matched = [...new Set(c.plan.lines.map((l) => l.supplierId).filter((id): id is SupplierId => id !== 'A_MANUAL' && favorites.has(id)))];
    return {
      ...c,
      usesFavoriteSupplier: matched.length > 0,
      trustedSuppliersMatched: matched,
      categories: c.categories.filter((cat) => cat !== 'TRUSTED_ALTERNATIVE'),
      plan: { ...c.plan, usesFavoriteSupplier: matched.length > 0 },
    };
  };
  const candidates = decisionSet.candidates.map(tag);
  const trusted = candidates
    .filter((c) => c.usesFavoriteSupplier && c.executable)
    .sort((a, b) => a.plan.economicCostCents - b.plan.economicCostCents)[0];
  if (trusted) trusted.categories = [...trusted.categories, 'TRUSTED_ALTERNATIVE'];
  const rank = (c: DecisionCandidateDto) =>
    (c.candidateId === decisionSet.recommendedCandidateId ? 0 : 2) + (c.usesFavoriteSupplier ? 0 : 1) + (preferences.trustedOnly && !c.usesFavoriteSupplier ? 10 : 0);
  candidates.sort((a, b) => rank(a) - rank(b) || a.plan.economicCostCents - b.plan.economicCostCents);
  return {
    ...decisionSet,
    candidates,
    indicativeFavorites: (decisionSet.indicativeFavorites ?? []).map(tag),
    favoriteSupplierIds: [...favorites].sort() as SupplierId[],
    trustedOnly: preferences.trustedOnly === true,
    updatedAt: nowIso,
  };
}

/** Saves preferences and re-ranks the thread's open decision set in place. Returns the stored preferences. */
export function applyBuyerPreferencesToThread(
  db: DatabaseSync,
  input: { threadId?: string; requestId?: string; preferences: BuyerPreferences; nowIso?: string },
): BuyerPreferences {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const plan = input.threadId ? latestPlanForThread(db, input.threadId) : undefined;
  const requestId = plan?.request_id ?? input.requestId ?? SEEDED_REQUEST_ID;
  return inTransaction(db, () => {
    const saved = saveBuyerPreferences(db, { requestId, preferences: input.preferences, nowIso });
    if (plan?.decision_set_json) {
      const reranked = rerankDecisionSetForPreferences(JSON.parse(plan.decision_set_json) as DecisionSetDto, saved, nowIso);
      db.prepare('UPDATE recovery_plans SET decision_set_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(reranked), nowIso, plan.id);
    }
    insertAuditRow(
      db,
      {
        runId: plan?.run_id ?? 'preferences',
        planId: plan?.id ?? null,
        actorType: 'user',
        actorId: 'buyer',
        eventType: 'BUYER_PREFERENCES_UPDATED',
        summary: `Favorite suppliers: ${saved.favoriteSupplierIds.join(', ') || 'none'}${saved.trustedOnly ? ' · trusted only' : ''}`,
        redactedPayload: { ...saved },
      },
      nowIso,
    );
    return saved;
  });
}

/**
 * Human selection of a decision-set candidate (executable for approval, or inspect-only). Validates the
 * decision set is OPEN, the revision matches and the candidate belongs to the set; audits the selection.
 */
export function selectDecisionCandidate(
  db: DatabaseSync,
  input: { planId: string; decisionSetId: string; candidateId: string; expectedRevision: number; actorId: string; nowMs?: number },
): { selectedCandidateId: string; executable: boolean } {
  const nowIso = new Date(input.nowMs ?? Date.now()).toISOString();
  return inTransaction(db, () => {
    const plan = db.prepare('SELECT * FROM recovery_plans WHERE id = ?').get(input.planId) as PlanRow | undefined;
    if (!plan) throw new Error(`PLAN_NOT_FOUND: recovery plan "${input.planId}" does not exist`);
    if (!plan.decision_set_json) throw new Error(`DECISION_SET_MISSING: plan "${plan.id}" has no decision set`);
    const decisionSet = JSON.parse(plan.decision_set_json) as DecisionSetDto;
    if (decisionSet.status !== 'OPEN') throw new Error(`DECISION_SET_CLOSED: decision set "${decisionSet.decisionSetId}" is ${decisionSet.status}`);
    if (decisionSet.decisionSetId !== input.decisionSetId) {
      throw new Error(`DECISION_SET_MISMATCH: decision set "${input.decisionSetId}" is not the open decision set for plan "${plan.id}"`);
    }
    if (plan.revision !== input.expectedRevision || decisionSet.revision !== input.expectedRevision) {
      throw new Error('PLAN_REVISION_STALE: revision or planHash no longer matches current plan');
    }
    const candidate = [...decisionSet.candidates, ...(decisionSet.indicativeFavorites ?? [])].find((c) => c.candidateId === input.candidateId);
    if (!candidate) {
      throw new Error(`CANDIDATE_NOT_IN_DECISION_SET: candidate "${input.candidateId}" is not part of decision set "${decisionSet.decisionSetId}"`);
    }
    const updated: DecisionSetDto = { ...decisionSet, selectedCandidateId: candidate.candidateId, updatedAt: nowIso };
    db.prepare('UPDATE recovery_plans SET selected_candidate_id = ?, decision_set_json = ?, updated_at = ? WHERE id = ?').run(
      candidate.candidateId,
      JSON.stringify(updated),
      nowIso,
      plan.id,
    );
    insertAuditRow(
      db,
      {
        runId: plan.run_id,
        planId: plan.id,
        actorType: 'user',
        actorId: input.actorId,
        eventType: 'HUMAN_SELECTED_CANDIDATE',
        summary: `Selected ${candidate.planKey} (${candidate.executable ? 'approvable' : 'inspection only'})`,
        redactedPayload: { decisionSetId: decisionSet.decisionSetId, candidateId: candidate.candidateId, planKey: candidate.planKey, executable: candidate.executable },
      },
      nowIso,
    );
    return { selectedCandidateId: candidate.candidateId, executable: candidate.executable };
  });
}

/**
 * Mid-flight regulatory update: atomically bumps the plan revision, supersedes the old interrupt (so any
 * pending approval for the old revision fails closed), persists the revised compliance & decision set and audits it.
 */
export function invalidateDecisionSetForRegulatoryUpdate(
  db: DatabaseSync,
  input: {
    planId: string;
    reason: string;
    newRevision: number;
    newComplianceJson: PersistedComplianceState;
    newDecisionSetJson: DecisionSetDto;
    newInterruptId: string | null;
    newPlanHash: string | null;
    newOfferTermsFingerprint: string | null;
    newExpiresAt: string | null;
    nowIso?: string;
  },
): void {
  const nowIso = input.nowIso ?? new Date().toISOString();
  inTransaction(db, () => {
    const plan = db.prepare('SELECT * FROM recovery_plans WHERE id = ?').get(input.planId) as PlanRow | undefined;
    if (!plan) throw new Error(`PLAN_NOT_FOUND: recovery plan "${input.planId}" does not exist`);
    if (plan.state === 'COMMITTED_LOCAL' || plan.state === 'REJECTED') {
      throw new Error(`PLAN_STATE_INVALID: plan "${plan.id}" is already ${plan.state}`);
    }
    if (input.newRevision <= plan.revision) {
      throw new Error(`PLAN_REVISION_STALE: new revision ${input.newRevision} must be greater than ${plan.revision}`);
    }
    const selected = input.newDecisionSetJson.selectedCandidateId ?? input.newDecisionSetJson.recommendedCandidateId ?? null;
    db.prepare(
      `UPDATE recovery_plans
       SET revision = ?, compliance_json = ?, decision_set_json = ?, pending_interrupt_id = ?, plan_hash = ?,
           offer_terms_fingerprint = ?, expires_at = ?, selected_candidate_id = ?,
           state = CASE WHEN ? IS NULL THEN state ELSE 'AWAITING_APPROVAL' END, updated_at = ?
       WHERE id = ?`,
    ).run(
      input.newRevision,
      JSON.stringify(input.newComplianceJson),
      JSON.stringify(input.newDecisionSetJson),
      input.newInterruptId,
      input.newPlanHash,
      input.newOfferTermsFingerprint,
      input.newExpiresAt,
      selected,
      input.newInterruptId,
      nowIso,
      plan.id,
    );
    insertAuditRow(
      db,
      {
        runId: plan.run_id,
        planId: plan.id,
        actorType: 'system',
        actorId: 'compliance-engine',
        eventType: 'REGULATORY_UPDATE_INVALIDATION',
        summary: `Revision ${plan.revision} → ${input.newRevision}: ${input.reason}`,
        redactedPayload: {
          previousRevision: plan.revision,
          newRevision: input.newRevision,
          supersededInterruptId: plan.pending_interrupt_id,
          complianceSnapshotHash: input.newComplianceJson.complianceSnapshotHash,
          activeRegulatoryUpdateIds: input.newComplianceJson.activeRegulatoryUpdateIds ?? [],
        },
      },
      nowIso,
    );
  });
}

// ---------------------------------------------------------------------------
// UI snapshot reconstruction (F5 reload hydration)
// ---------------------------------------------------------------------------

interface PlanMetrics {
  llmMode?: 'LIVE' | 'REPLAY';
  negotiatedSavingsCents?: number;
  netEconomicBenefitVsACents?: number | null;
  offerEvaluations?: OfferEvaluation[];
  cbamComparison?: CbamComparisonSummary | null;
  noFeasibleReason?: string | null;
  requiredRole?: DemoRole;
}

const AUDIT_EVENT_STEP: Record<string, RecoveryWorkflowState> = {
  HITL_APPROVED: 'COMMITTED_LOCAL',
  HITL_REJECTED: 'REJECTED',
};

/** The executable candidate an approval would bind to: the human selection, else the recommendation. */
export function activeApprovalCandidate(decisionSet: DecisionSetDto | null, selectedCandidateId: string | null): DecisionCandidateDto | null {
  if (!decisionSet) return null;
  const executable = decisionSet.candidates.filter((c) => c.executable);
  return (
    executable.find((c) => c.candidateId === (selectedCandidateId ?? decisionSet.selectedCandidateId)) ??
    executable.find((c) => c.candidateId === decisionSet.recommendedCandidateId) ??
    null
  );
}

function rebuildPendingInterrupt(
  plan: PlanRow,
  winningPlan: EvaluatedPlan | null,
  diagnosis: DiagnosisOutcome | null,
  metrics: PlanMetrics,
  request: RequestConfig,
  initialOrderCode: string | null,
  decisionSet: DecisionSetDto | null = null,
): PendingInterruptDto | null {
  if (!plan.pending_interrupt_id) return null;

  if (plan.state === 'AWAITING_APPROVAL' && decisionSet) {
    const selected = activeApprovalCandidate(decisionSet, plan.selected_candidate_id);
    const target = selected?.plan ?? winningPlan;
    if (target) {
      const requiredRole = selected?.requiredRole ?? requiredRoleForAmount(target.landedCostCents, request.achizitorApprovalLimitCents);
      return {
        id: plan.pending_interrupt_id,
        reason: 'hitl_plan_approval',
        message: `Approve ${target.planKey} (€${(target.landedCostCents / 100).toLocaleString('en-US')}) — requires ${requiredRole}.`,
        planId: plan.id,
        revision: plan.revision,
        planHash: selected?.planHash ?? plan.plan_hash ?? undefined,
        requiredRole,
        landedCostCents: target.landedCostCents,
        expiresAt: selected?.expiresAt ?? plan.expires_at ?? undefined,
        decisionSetId: decisionSet.decisionSetId,
        selectedCandidateId: selected?.candidateId ?? null,
        executableCandidateIds: decisionSet.candidates.filter((c) => c.executable).map((c) => c.candidateId),
        complianceSnapshotHash: decisionSet.complianceSnapshotHash,
      };
    }
  }

  if (plan.state === 'AWAITING_APPROVAL' && winningPlan) {
    const requiredRole =
      metrics.requiredRole ?? requiredRoleForAmount(winningPlan.landedCostCents, request.achizitorApprovalLimitCents);
    return {
      id: plan.pending_interrupt_id,
      reason: 'hitl_plan_approval',
      message: `Approve ${winningPlan.planKey} (€${(winningPlan.landedCostCents / 100).toLocaleString('en-US')}) — requires ${requiredRole}.`,
      planId: plan.id,
      revision: plan.revision,
      planHash: plan.plan_hash ?? undefined,
      requiredRole,
      landedCostCents: winningPlan.landedCostCents,
      expiresAt: plan.expires_at ?? undefined,
    };
  }

  if (plan.state === 'NEEDS_CLARIFICATION') {
    return {
      id: plan.pending_interrupt_id,
      reason: 'needs_clarification',
      message:
        diagnosis?.clarificationQuestion ??
        `Clarification required for ${initialOrderCode ?? 'the affected order'} before contacting external suppliers.`,
      planId: plan.id,
      revision: plan.revision,
      missingFields: diagnosis?.missingFields ?? ['verified_release_evidence'],
    };
  }

  return null;
}

function auditRowToTranscriptEntry(row: AuditRow): RedactedA2aAuditEntry | null {
  const payload = parseJson<Record<string, unknown>>(row.redacted_payload_json, {});
  const direction = payload.direction;
  const peerId = payload.peerId;
  if ((direction !== 'OUTBOUND' && direction !== 'INBOUND') || (peerId !== 'B' && peerId !== 'C' && peerId !== 'D')) {
    return null;
  }
  const prefix = `A2A_${direction}_`;
  return {
    id: `audit-${row.id}`,
    timestamp: row.created_at,
    direction,
    peerId,
    messageType: row.event_type.startsWith(prefix) ? row.event_type.slice(prefix.length) : row.event_type,
    summary: row.summary,
    redactedPayload: (payload.wirePayload as Record<string, unknown> | undefined) ?? {},
    ...(typeof payload.internalRationale === 'string' ? { internalRationale: payload.internalRationale } : {}),
    leakCheckPassed: payload.leakCheckPassed === true,
  };
}

function buildTimelineFromAudit(rows: AuditRow[]): AgentTimelineItem[] {
  const items: AgentTimelineItem[] = [];
  for (const row of rows) {
    if (row.event_type === TIMELINE_AUDIT_EVENT_TYPE) {
      const item = parseJson<AgentTimelineItem | null>(row.redacted_payload_json, null);
      if (item) items.push(item);
      continue;
    }
    const step = AUDIT_EVENT_STEP[row.event_type];
    if (step) {
      items.push({
        id: `audit-${row.id}`,
        timestamp: row.created_at,
        step,
        actor: row.actor_id,
        title: row.event_type === 'HITL_APPROVED' ? 'Plan approved by human' : 'Plan rejected by human',
        detail: row.summary,
        status: row.event_type === 'HITL_APPROVED' ? 'done' : 'warn',
      });
    }
  }
  return items;
}

// ---------------------------------------------------------------------------
// PersistencePort implementation
// ---------------------------------------------------------------------------

/**
 * Full SQLite-backed PersistencePort consumed by the shared workflow orchestrator (#10)
 * and the AG-UI / REST layer (#14). All writes are synchronous (node:sqlite DatabaseSync).
 */
export function createRepository(db: DatabaseSync, clock: () => Date = () => new Date()): PersistencePort {
  const nowIso = () => clock().toISOString();

  function getRequestRow(requestId: string): RequestRow {
    const row = db.prepare('SELECT * FROM requests WHERE id = ?').get(requestId) as RequestRow | undefined;
    if (!row) throw new Error(`REQUEST_NOT_FOUND: request "${requestId}" does not exist`);
    return row;
  }

  function listOffersForRun(runId: string): OfferDto[] {
    const rows = db
      .prepare('SELECT * FROM offers WHERE run_id = ? ORDER BY supplier_id ASC, route_id ASC, id ASC')
      .all(runId) as unknown as OfferRow[];
    return rows.map(mapOfferRow);
  }

  function seededInitialOrder(): OrderDto | null {
    const row = db
      .prepare(
        `SELECT o.* FROM orders o
         JOIN requests r ON r.id = o.request_id
         WHERE o.parent_order_id IS NULL AND r.workflow_mode = 'RECOVERY'
         ORDER BY o.created_at ASC LIMIT 1`,
      )
      .get() as OrderRow | undefined;
    return row ? mapOrderRow(row) : null;
  }

  return {
    getActiveRequest(requestId?: string): RequestConfig {
      return mapRequestRow(getRequestRow(requestId ?? SEEDED_REQUEST_ID));
    },

    getOriginalOrder(orderCode: string): OrderDto {
      const row = db
        .prepare('SELECT * FROM orders WHERE order_code = ? AND parent_order_id IS NULL')
        .get(orderCode) as OrderRow | undefined;
      if (!row) throw new Error(`ORDER_NOT_FOUND: original order "${orderCode}" does not exist`);
      return mapOrderRow(row);
    },

    markOrderStatus(orderId: string, status: OrderDto['status'], actorId: string): void {
      const actorType = actorTypeFromId(actorId);
      // Agents may only flag risk; authorizing or creating orders is HITL-only (AGENTS.md rule 2).
      if (actorType === 'agent' && status !== 'AT_RISK' && status !== 'STILL_AT_RISK') {
        throw new Error(`AGENT_STATUS_FORBIDDEN: agent "${actorId}" cannot set order status "${status}"`);
      }
      inTransaction(db, () => {
        const row = db.prepare('SELECT id, status FROM orders WHERE id = ?').get(orderId) as
          | { id: string; status: string }
          | undefined;
        if (!row) throw new Error(`ORDER_NOT_FOUND: order "${orderId}" does not exist`);
        db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, orderId);
        insertAuditRow(
          db,
          {
            runId: 'orders',
            planId: null,
            actorType,
            actorId,
            eventType: 'ORDER_STATUS_CHANGED',
            summary: `Order ${orderId} status ${row.status} -> ${status}`,
            redactedPayload: { orderId, from: row.status, to: status },
          },
          nowIso(),
        );
      });
    },

    saveOffers(offers: OfferDto[]): void {
      if (offers.length === 0) return;
      const upsert = db.prepare(
        `INSERT INTO offers (
          id, run_id, rfq_id, supplier_id, lot_id, lot_max_t, route_id, revision, min_t, max_t, step_t,
          confirmed_qty_t, eta_day, delivered_price_cents_per_t, estimated_cbam_cents_per_t,
          cbam_evidence_status, cbam_evidence_json, commercial_terms_text, conditions_json, status,
          issued_at, expires_at, source_peer_url, metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          revision = excluded.revision,
          min_t = excluded.min_t,
          max_t = excluded.max_t,
          step_t = excluded.step_t,
          confirmed_qty_t = excluded.confirmed_qty_t,
          eta_day = excluded.eta_day,
          delivered_price_cents_per_t = excluded.delivered_price_cents_per_t,
          estimated_cbam_cents_per_t = excluded.estimated_cbam_cents_per_t,
          cbam_evidence_status = excluded.cbam_evidence_status,
          cbam_evidence_json = excluded.cbam_evidence_json,
          commercial_terms_text = excluded.commercial_terms_text,
          conditions_json = excluded.conditions_json,
          status = excluded.status,
          issued_at = excluded.issued_at,
          expires_at = excluded.expires_at,
          metadata_json = excluded.metadata_json`,
      );
      inTransaction(db, () => {
        for (const offer of offers) {
          const metadata: OfferMetadata = {
            supplierName: offer.supplierName,
            routeLabel: offer.routeLabel,
            priceIncludesTransport: offer.priceIncludesTransport,
            originMetadata: offer.originMetadata,
            negotiationHistory: offer.negotiationHistory,
            confirmation: offer.confirmation,
            compliance: offer.compliance,
            evidenceDocuments: offer.evidenceDocuments,
          };
          upsert.run(
            offer.id,
            offer.runId,
            offer.rfqId,
            offer.supplierId,
            offer.lotId,
            offer.lotMaxT,
            offer.routeId,
            offer.revision,
            offer.minT,
            offer.maxT,
            offer.stepT,
            offer.confirmedQtyT,
            offer.etaDay,
            offer.deliveredPriceCentsPerT,
            offer.estimatedCbamCentsPerT,
            offer.cbamEvidenceStatus,
            JSON.stringify(offer.cbamEvidence ?? {}),
            offer.commercialTermsText,
            JSON.stringify(offer.conditions ?? {}),
            offer.status,
            offer.issuedAt,
            offer.expiresAt,
            offer.sourcePeerUrl,
            JSON.stringify(metadata),
          );
        }
      });
    },

    listOffersForRun,

    upsertRecoveryPlan(plan): void {
      const workflowMode: WorkflowMode = plan.workflowMode ?? 'RECOVERY';
      const ts = nowIso();
      db.prepare(
        `INSERT INTO recovery_plans (
          id, run_id, thread_id, request_id, parent_order_id, workflow_mode, raw_notice, diagnosis_json,
          state, revision, plan_hash, pending_interrupt_id, winning_plan_json, alternatives_json,
          metrics_json, offer_terms_fingerprint, decision_set_json, selected_candidate_id, compliance_json,
          expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          decision_set_json = CASE WHEN ? = 1 THEN excluded.decision_set_json ELSE recovery_plans.decision_set_json END,
          selected_candidate_id = CASE WHEN ? = 1 THEN excluded.selected_candidate_id ELSE recovery_plans.selected_candidate_id END,
          compliance_json = CASE WHEN ? = 1 THEN excluded.compliance_json ELSE recovery_plans.compliance_json END,
          diagnosis_json = excluded.diagnosis_json,
          state = excluded.state,
          revision = excluded.revision,
          plan_hash = excluded.plan_hash,
          pending_interrupt_id = excluded.pending_interrupt_id,
          winning_plan_json = excluded.winning_plan_json,
          alternatives_json = excluded.alternatives_json,
          metrics_json = excluded.metrics_json,
          offer_terms_fingerprint = excluded.offer_terms_fingerprint,
          expires_at = excluded.expires_at,
          updated_at = excluded.updated_at`,
      ).run(
        plan.id,
        plan.runId,
        plan.threadId,
        plan.requestId,
        plan.parentOrderId,
        workflowMode,
        plan.rawNotice,
        plan.diagnosis ? JSON.stringify(plan.diagnosis) : null,
        plan.state,
        plan.revision,
        plan.planHash,
        plan.pendingInterruptId,
        plan.winningPlan ? JSON.stringify(plan.winningPlan) : null,
        JSON.stringify(plan.alternatives ?? []),
        plan.metrics ? JSON.stringify(plan.metrics) : null,
        plan.offerTermsFingerprint ?? null,
        plan.decisionSet ? JSON.stringify(plan.decisionSet) : null,
        plan.selectedCandidateId ?? plan.decisionSet?.selectedCandidateId ?? null,
        plan.complianceState ? JSON.stringify(plan.complianceState) : null,
        plan.expiresAt,
        ts,
        ts,
        plan.decisionSet !== undefined ? 1 : 0,
        plan.selectedCandidateId !== undefined || plan.decisionSet !== undefined ? 1 : 0,
        plan.complianceState !== undefined ? 1 : 0,
      );
    },

    getBuyerPreferences(requestId?: string): BuyerPreferences {
      return readBuyerPreferences(db, requestId ?? SEEDED_REQUEST_ID);
    },

    saveBuyerPreferences(preferences: BuyerPreferences, requestId?: string): void {
      saveBuyerPreferences(db, { requestId: requestId ?? SEEDED_REQUEST_ID, preferences, nowIso: nowIso() });
    },

    selectDecisionCandidate(input): CarbonClearUiState {
      const planRow = latestPlanForThread(db, input.threadId);
      if (!planRow) throw new Error(`PLAN_NOT_FOUND: thread "${input.threadId}" has no recovery plan`);
      selectDecisionCandidate(db, {
        planId: planRow.id,
        decisionSetId: input.decisionSetId,
        candidateId: input.candidateId,
        expectedRevision: input.expectedRevision,
        actorId: input.actorId,
        nowMs: clock().getTime(),
      });
      return this.buildUiStateSnapshot(input.threadId);
    },

    appendAuditLog(entry): void {
      insertAuditRow(db, entry, nowIso());
    },

    buildUiStateSnapshot(threadId: string): CarbonClearUiState {
      const plan = db
        .prepare(
          `SELECT * FROM recovery_plans WHERE thread_id = ?
           ORDER BY updated_at DESC, rowid DESC LIMIT 1`,
        )
        .get(threadId) as PlanRow | undefined;

      if (!plan) {
        const request = mapRequestRow(getRequestRow(SEEDED_REQUEST_ID));
        return {
          syntheticDataBanner: SYNTHETIC_DATA_BANNER,
          llmMode: 'REPLAY',
          workflowMode: 'RECOVERY',
          threadId,
          runId: null,
          planId: null,
          revision: 0,
          planHash: null,
          workflowState: 'DETECTED',
          activeRole: 'Achizitor',
          request,
          initialOrder: seededInitialOrder(),
          createdLocalOrders: [],
          diagnosis: null,
          offers: [],
          offerEvaluations: [],
          benchmarkA: null,
          evaluatedPlans: [],
          winningPlan: null,
          cbamComparison: null,
          noFeasibleReason: null,
          negotiatedSavingsCents: 0,
          netEconomicBenefitVsACents: null,
          expiresAt: null,
          pendingInterrupt: null,
          timeline: [],
          a2aTranscript: [],
          scenarioId: 'v4_frozen',
          decisionSet: null,
          selectedCandidateId: null,
          supplierProfiles: loadSupplierProfiles(),
          preferences: readBuyerPreferences(db, request.id),
          complianceByOfferId: {},
          regulatoryAlerts: [],
          catalogMeta: catalogMetadata(),
        };
      }

      const request = mapRequestRow(getRequestRow(plan.request_id));
      const diagnosis = parseJson<DiagnosisOutcome | null>(plan.diagnosis_json, null);
      const winningPlan = parseJson<EvaluatedPlan | null>(plan.winning_plan_json, null);
      const alternatives = parseJson<EvaluatedPlan[]>(plan.alternatives_json, []);
      const metrics = parseJson<PlanMetrics>(plan.metrics_json, {});
      const decisionSet = parseJson<DecisionSetDto | null>(plan.decision_set_json, null);
      const compliance = parseJson<PersistedComplianceState | null>(plan.compliance_json, null);

      const initialOrderRow = plan.parent_order_id
        ? (db.prepare('SELECT * FROM orders WHERE id = ?').get(plan.parent_order_id) as OrderRow | undefined)
        : undefined;
      const initialOrder = initialOrderRow ? mapOrderRow(initialOrderRow) : null;

      const localOrders = (
        db
          .prepare(`SELECT * FROM orders WHERE recovery_plan_id = ? AND status = 'CREATED_LOCAL' ORDER BY id ASC`)
          .all(plan.id) as unknown as OrderRow[]
      ).map(mapOrderRow);

      const auditRows = db
        .prepare('SELECT * FROM audit_log WHERE run_id = ? ORDER BY id ASC')
        .all(plan.run_id) as unknown as AuditRow[];

      const a2aTranscript = auditRows
        .filter((row) => row.event_type.startsWith('A2A_'))
        .map(auditRowToTranscriptEntry)
        .filter((entry): entry is RedactedA2aAuditEntry => entry !== null);

      return {
        syntheticDataBanner: SYNTHETIC_DATA_BANNER,
        llmMode: metrics.llmMode ?? 'REPLAY',
        workflowMode: plan.workflow_mode,
        threadId,
        runId: plan.run_id,
        planId: plan.id,
        revision: plan.revision,
        planHash: plan.plan_hash,
        workflowState: plan.state,
        activeRole:
          metrics.requiredRole ??
          (winningPlan
            ? requiredRoleForAmount(winningPlan.landedCostCents, request.achizitorApprovalLimitCents)
            : 'Achizitor'),
        request,
        initialOrder,
        createdLocalOrders: localOrders,
        diagnosis,
        offers: listOffersForRun(plan.run_id),
        offerEvaluations: metrics.offerEvaluations ?? [],
        benchmarkA: alternatives.find((p) => p.isBenchmark) ?? null,
        evaluatedPlans: alternatives,
        winningPlan,
        cbamComparison: metrics.cbamComparison ?? null,
        noFeasibleReason: metrics.noFeasibleReason ?? null,
        negotiatedSavingsCents: metrics.negotiatedSavingsCents ?? 0,
        netEconomicBenefitVsACents:
          plan.workflow_mode === 'SOURCING' ? null : (metrics.netEconomicBenefitVsACents ?? null),
        expiresAt: plan.expires_at,
        pendingInterrupt: rebuildPendingInterrupt(
          plan,
          winningPlan,
          diagnosis,
          metrics,
          request,
          initialOrder?.orderCode ?? null,
          decisionSet,
        ),
        timeline: buildTimelineFromAudit(auditRows),
        a2aTranscript,
        scenarioId: compliance?.scenarioId ?? 'v4_frozen',
        decisionSet,
        selectedCandidateId: plan.selected_candidate_id ?? decisionSet?.selectedCandidateId ?? null,
        supplierProfiles: loadSupplierProfiles(),
        preferences: readBuyerPreferences(db, plan.request_id),
        complianceByOfferId: compliance?.complianceByOfferId ?? {},
        regulatoryAlerts: compliance?.regulatoryAlerts ?? [],
        catalogMeta: compliance?.catalogMeta ?? catalogMetadata(),
      };
    },
  };
}
