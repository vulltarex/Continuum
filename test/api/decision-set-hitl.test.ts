import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  computeComplianceSnapshotHash,
  computeDecisionCandidateHash,
  computeExpiryIso,
  computeOfferTermsFingerprint,
  type DecisionCandidateDto,
  type DecisionSetDto,
  type EvaluatedPlan,
  type OfferComplianceSummary,
  type OfferDto,
  type PlanLine,
  type SupplierId,
} from '@carbonclear/shared';
import { migrateSchema, openDatabase } from '../../apps/api/src/db/connection.js';
import {
  applyBuyerPreferencesToThread,
  createRepository,
  executeHitlApprovalTransaction,
  invalidateDecisionSetForRegulatoryUpdate,
  rerankDecisionSetForPreferences,
  selectDecisionCandidate,
} from '../../apps/api/src/db/repository.js';
import { seedRecoveryBaseline } from '../../apps/api/src/db/seed.js';
import { simulateQuoteExpiryInDb } from '../../apps/api/src/orchestrator/expiry.js';

/**
 * #46 Continuum decision sets: safe migration, selected-candidate-only HITL commit, concurrency,
 * idempotency, fail-closed gates, rejection, regulatory invalidation, preferences & F5 hydration.
 * Owned by Claude 1 Pro (Lane B — Decision Integrity & Application).
 */

const BASE = new Date('2026-12-05T12:00:00.000Z');
const NOW_MS = BASE.getTime() + 5 * 60 * 1000;
const PLAN_ID = 'plan-ds-1';
const RUN_ID = 'run-ds-1';
const THREAD_ID = 'thread-ds-1';
const DS_ID = 'ds-run-ds-1-r1';

type Db = ReturnType<typeof openDatabase>;
const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});
function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'continuum-ds-'));
  tempDirs.push(dir);
  return join(dir, 'carbonclear.db');
}

function offer(supplierId: SupplierId, routeId: string, priceCents: number, cbamCents: number, etaDay: number, qtyT: number, confirmed: boolean, lotId: string): OfferDto {
  const expiresAt = computeExpiryIso(BASE);
  const conditions = supplierId === 'B' ? { requiresFullLotT: 200, dispatchAfterApproval: true } : { firmQuote: true, dispatchAfterApproval: true };
  return {
    id: `offer-${RUN_ID}-${supplierId}-${routeId}`,
    runId: RUN_ID,
    rfqId: `rfq-${RUN_ID}`,
    supplierId,
    supplierName: `Peer ${supplierId}`,
    lotId,
    lotMaxT: supplierId === 'B' ? 200 : 300,
    routeId,
    revision: 2,
    minT: 50,
    maxT: supplierId === 'B' ? 200 : 300,
    stepT: 50,
    confirmedQtyT: confirmed ? qtyT : null,
    etaDay,
    deliveredPriceCentsPerT: priceCents,
    estimatedCbamCentsPerT: cbamCents,
    cbamEvidenceStatus: cbamCents === 0 ? 'EU_FREE_CIRCULATION' : 'VERIFIED_SIMULATED',
    cbamEvidence: {},
    commercialTermsText: `${confirmed ? 'Firm confirmation' : 'Indicative'} ${qtyT} t via ${routeId}`,
    conditions: confirmed ? conditions : { validityMinutes: 15 },
    status: confirmed ? 'CONFIRMED' : 'INDICATIVE',
    issuedAt: BASE.toISOString(),
    expiresAt,
    sourcePeerUrl: `http://localhost:410${supplierId === 'B' ? 1 : supplierId === 'C' ? 2 : 3}`,
  };
}

const OFFERS = {
  B1: offer('B', 'B1', 82000, 0, 1, 200, true, 'B-LOT-2026'),
  C2: offer('C', 'C2', 68500, 2500, 5, 300, true, 'C-LOT-EAF-2026'),
  D1: offer('D', 'D1', 69000, 2500, 5, 300, true, 'D-LOT-2026'),
  C1: offer('C', 'C1', 66000, 2500, 8, 300, false, 'C-LOT-EAF-2026'),
};

function line(lineId: string, o: OfferDto, qtyT: number): PlanLine {
  const ex = qtyT * o.deliveredPriceCentsPerT;
  const cbam = qtyT * o.estimatedCbamCentsPerT;
  const confirmed = o.status === 'CONFIRMED';
  return {
    lineId, offerId: o.id, offerRevision: o.revision, supplierId: o.supplierId, lotId: o.lotId, routeId: o.routeId, qtyT,
    etaDay: o.etaDay, deliveredPriceCentsPerT: o.deliveredPriceCentsPerT, estimatedCbamCentsPerT: o.estimatedCbamCentsPerT,
    lineExCbamCents: ex, lineCbamCents: cbam, lineLandedCents: ex + cbam, cbamEvidenceStatus: o.cbamEvidenceStatus,
    conditions: o.conditions, expiresAt: o.expiresAt, confirmed, confirmedQtyT: confirmed ? qtyT : null,
  };
}

function plan(planKey: string, lines: PlanLine[], downtimeDays = 0): EvaluatedPlan {
  const ex = lines.reduce((s, l) => s + l.lineExCbamCents, 0);
  const cbam = lines.reduce((s, l) => s + l.lineCbamCents, 0);
  const landed = ex + cbam;
  return {
    planKey, label: planKey, mode: 'RECOVERY', isBenchmark: false, lines, exCbamCents: ex, cbamCents: cbam, landedCostCents: landed,
    downtimeDays, downtimeDayIndices: [], downtimeCostCents: downtimeDays * 8000000, economicCostCents: landed + downtimeDays * 8000000,
    netBenefitVsBenchmarkCents: 66500000 - (landed + downtimeDays * 8000000), minPreArrivalBufferT: 50, withinBudget: landed <= 38000000,
    continuity: downtimeDays === 0, confirmed: lines.every((l) => l.confirmed), verdictTag: 'ALTERNATIVE', dailyTimeline: [],
  };
}

function compliance(o: OfferDto, status: OfferComplianceSummary['overallStatus'] = 'PASS'): OfferComplianceSummary {
  return {
    offerId: o.id, offerRevision: o.revision, supplierId: o.supplierId, lotId: o.lotId, overallStatus: status, approvable: status === 'PASS',
    summary: `${o.routeId}: ${status}`, missingEvidence: [], checks: [], documents: [], evaluatedAt: BASE.toISOString(),
    catalogVersion: '2026.12.05-dev-stub.1', verificationStatus: 'UNVERIFIED_DEV_STUB', caveat: 'PASS is not legal certification.',
  };
}

function buildDecisionSet(opts: { revision?: number; dStatus?: OfferComplianceSummary['overallStatus'] } = {}): { decisionSet: DecisionSetDto; complianceByOfferId: Record<string, OfferComplianceSummary> } {
  const revision = opts.revision ?? 1;
  const complianceByOfferId = {
    [OFFERS.B1.id]: compliance(OFFERS.B1),
    [OFFERS.C2.id]: compliance(OFFERS.C2),
    [OFFERS.D1.id]: compliance(OFFERS.D1, opts.dStatus ?? 'PASS'),
    [OFFERS.C1.id]: compliance(OFFERS.C1),
  };
  const complianceSnapshotHash = computeComplianceSnapshotHash({ catalogVersion: '2026.12.05-dev-stub.1', complianceByOfferId });
  const decisionSetId = revision === 1 ? DS_ID : `ds-${RUN_ID}-r${revision}`;
  const make = (id: string, p: EvaluatedPlan, offers: OfferDto[], executable: boolean, categories: DecisionCandidateDto['categories'], status: DecisionCandidateDto['complianceStatus'] = 'PASS'): DecisionCandidateDto => {
    const offerTermsFingerprint = computeOfferTermsFingerprint(offers);
    return {
      candidateId: id, decisionSetId, revision, planKey: p.planKey, categories, plan: p, confirmationBindings: [], offerTermsFingerprint,
      planHash: computeDecisionCandidateHash({ decisionSetId, candidateId: id, revision, mode: 'RECOVERY', requestId: 'req-po-1042', parentOrderId: 'ord-po-1042', planKey: p.planKey, landedCostCents: p.landedCostCents, offerTermsFingerprint, complianceSnapshotHash, complianceStatus: status, lines: p.lines }),
      complianceSnapshotHash, complianceStatus: status, requiredRole: 'Aprobator financiar', expiresAt: computeExpiryIso(BASE), executable,
      nonExecutableReason: executable ? null : 'Indicative quote — needs firm confirmation',
    };
  };
  const dStatus = opts.dStatus ?? 'PASS';
  const candidates = [
    make('cand-b1c2', plan('B1+C2', [line('line-1', OFFERS.B1, 200), line('line-2', OFFERS.C2, 300)]), [OFFERS.B1, OFFERS.C2], true, ['RECOMMENDED', 'LOWEST_PURCHASE_COST']),
    make('cand-b1d1', plan('B1+D1', [line('line-1', OFFERS.B1, 200), line('line-2', OFFERS.D1, 300)]), [OFFERS.B1, OFFERS.D1], dStatus === 'PASS', ['FASTEST_RECOVERY'], dStatus),
    make('cand-b1c1', plan('B1+C1', [line('line-1', OFFERS.B1, 200), line('line-2', OFFERS.C1, 300)], 2), [OFFERS.B1, OFFERS.C1], false, []),
  ];
  return {
    complianceByOfferId,
    decisionSet: {
      decisionSetId, runId: RUN_ID, revision, status: 'OPEN', selectedCandidateId: 'cand-b1c2', recommendedCandidateId: 'cand-b1c2',
      committedCandidateId: null, complianceCatalogVersion: '2026.12.05-dev-stub.1', complianceSnapshotHash, favoriteSupplierIds: ['D'],
      candidates, updatedAt: BASE.toISOString(),
    },
  };
}

function seedDecisionSetDb(dbPath = ':memory:'): { db: Db; decisionSet: DecisionSetDto } {
  const db = openDatabase(dbPath);
  seedRecoveryBaseline(db, BASE.toISOString());
  const repo = createRepository(db, () => BASE);
  repo.saveOffers(Object.values(OFFERS));
  const { decisionSet, complianceByOfferId } = buildDecisionSet();
  const recommended = decisionSet.candidates[0]!;
  repo.upsertRecoveryPlan({
    id: PLAN_ID, runId: RUN_ID, threadId: THREAD_ID, requestId: 'req-po-1042', workflowMode: 'RECOVERY', parentOrderId: 'ord-po-1042',
    rawNotice: 'PO-1042 mill shutdown, REL-UA-1042-SIGNED', diagnosis: null, state: 'AWAITING_APPROVAL', revision: 1,
    planHash: recommended.planHash, offerTermsFingerprint: recommended.offerTermsFingerprint, pendingInterruptId: 'int-1',
    winningPlan: recommended.plan, alternatives: decisionSet.candidates.map((c) => c.plan), metrics: { llmMode: 'REPLAY' },
    expiresAt: computeExpiryIso(BASE), decisionSet, selectedCandidateId: 'cand-b1c2',
    complianceState: {
      complianceByOfferId, regulatoryAlerts: [], catalogMeta: null, complianceSnapshotHash: decisionSet.complianceSnapshotHash,
      activeRegulatoryUpdateIds: [], scenarioId: 'demo_recovery_compliance',
    },
  });
  return { db, decisionSet };
}

function approve(db: Db, candidate: DecisionCandidateDto, decisionSet: DecisionSetDto, extra: Partial<Parameters<typeof executeHitlApprovalTransaction>[1]> = {}) {
  return executeHitlApprovalTransaction(db, {
    planId: PLAN_ID, interruptId: 'int-1', expectedRevision: 1, expectedPlanHash: candidate.planHash, decision: 'APPROVED',
    actorId: 'cfo-1', actorRole: 'Aprobator financiar', idempotencyKey: `key-${candidate.candidateId}`, nowMs: NOW_MS,
    decisionSetId: decisionSet.decisionSetId, selectedCandidateId: candidate.candidateId,
    expectedComplianceSnapshotHash: decisionSet.complianceSnapshotHash, ...extra,
  });
}

const localOrders = (db: Db) =>
  db.prepare(`SELECT supplier_id, route_id, qty_t FROM orders WHERE status = 'CREATED_LOCAL' ORDER BY supplier_id`).all() as Array<{ supplier_id: string; route_id: string; qty_t: number }>;
const storedDecisionSet = (db: Db) =>
  JSON.parse((db.prepare('SELECT decision_set_json FROM recovery_plans WHERE id = ?').get(PLAN_ID) as { decision_set_json: string }).decision_set_json) as DecisionSetDto;
const cand = (ds: DecisionSetDto, id: string) => ds.candidates.find((c) => c.candidateId === id)!;

describe('#46 safe schema migration', () => {
  it('upgrades a pre-#46 database in place with zero data loss, keeping 6 tables, run_id UNIQUE and both triggers', () => {
    const dbPath = tempDbPath();
    const schema = readFileSync(resolve('apps/api/src/db/schema.sql'), 'utf-8');
    const legacySchema = schema
      .split('\n')
      .filter((l) => !/^\s*(preferences_json|decision_set_json|selected_candidate_id|compliance_json)\b/.test(l))
      .join('\n');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(legacySchema);
    legacy.prepare(
      `INSERT INTO requests (id, cn_code, material_spec, required_qty_t, initial_stock_t, daily_consumption_t, horizon_days, budget_cents, downtime_cost_cents_per_day, created_at, updated_at)
       VALUES ('req-legacy', '72083800', 'HRC', 500, 100, 50, 12, 38000000, 8000000, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
    ).run();
    expect((legacy.prepare('PRAGMA table_info(requests)').all() as Array<{ name: string }>).map((c) => c.name)).not.toContain('preferences_json');
    legacy.close();

    const db = openDatabase(dbPath);
    const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols('requests')).toContain('preferences_json');
    expect(cols('recovery_plans')).toEqual(expect.arrayContaining(['decision_set_json', 'selected_candidate_id', 'compliance_json']));
    expect(cols('approvals')).toContain('selected_candidate_id');
    expect(db.prepare(`SELECT preferences_json FROM requests WHERE id = 'req-legacy'`).get()).toEqual({ preferences_json: '{}' });
    expect(migrateSchema(db)).toEqual([]); // idempotent

    const names = (type: string) => (db.prepare(`SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%' ORDER BY name`).all(type) as Array<{ name: string }>).map((r) => r.name);
    expect(names('table')).toEqual(['approvals', 'audit_log', 'offers', 'orders', 'recovery_plans', 'requests']);
    expect(names('trigger')).toEqual(['trg_orders_prevent_cross_run_over_allocation', 'trg_orders_prevent_sourcing_over_allocation']);
    const now = '2026-12-01T00:00:00.000Z';
    const insertPlan = db.prepare(
      `INSERT INTO recovery_plans (id, run_id, thread_id, request_id, workflow_mode, raw_notice, state, created_at, updated_at) VALUES (?, 'run-x', 't', 'req-legacy', 'SOURCING', 'n', 'DETECTED', ?, ?)`,
    );
    insertPlan.run('p1', now, now);
    expect(() => insertPlan.run('p2', now, now)).toThrow(/UNIQUE/);
    db.close();
  });
});

describe('#46 selected-candidate HITL transaction', () => {
  it('selecting B1+D1 persists the choice and approving it commits ONLY the B1 and D1 local POs', () => {
    const { db, decisionSet } = seedDecisionSetDb();
    const repo = createRepository(db, () => BASE);
    const snapshot = repo.selectDecisionCandidate!({ threadId: THREAD_ID, decisionSetId: DS_ID, candidateId: 'cand-b1d1', expectedRevision: 1, actorId: 'buyer-1' });
    expect(snapshot.selectedCandidateId).toBe('cand-b1d1');
    expect(snapshot.pendingInterrupt).toMatchObject({ planHash: cand(decisionSet, 'cand-b1d1').planHash, selectedCandidateId: 'cand-b1d1', landedCostCents: 37850000 });

    const result = approve(db, cand(decisionSet, 'cand-b1d1'), decisionSet);
    expect(result).toMatchObject({ decision: 'APPROVED', selectedCandidateId: 'cand-b1d1' });
    expect(localOrders(db)).toEqual([
      { supplier_id: 'B', route_id: 'B1', qty_t: 200 },
      { supplier_id: 'D', route_id: 'D1', qty_t: 300 },
    ]);
    expect(storedDecisionSet(db)).toMatchObject({ status: 'COMMITTED', committedCandidateId: 'cand-b1d1' });
    expect(db.prepare('SELECT selected_candidate_id FROM approvals').get()).toEqual({ selected_candidate_id: 'cand-b1d1' });
    expect(db.prepare(`SELECT status FROM orders WHERE id = 'ord-po-1042'`).get()).toEqual({ status: 'RECOVERY_AUTHORIZED_LOCAL' });
  });

  it('two approvals for different candidates from two DB handles produce exactly one commit and 2 POs (never 4)', () => {
    const dbPath = tempDbPath();
    const { db: first, decisionSet } = seedDecisionSetDb(dbPath);
    const second = openDatabase(dbPath);
    approve(first, cand(decisionSet, 'cand-b1c2'), decisionSet);
    expect(() => approve(second, cand(decisionSet, 'cand-b1d1'), decisionSet)).toThrow(/PLAN_STATE_INVALID|DECISION_SET_CLOSED/);
    expect(localOrders(second)).toHaveLength(2);
    expect(localOrders(second).map((o) => o.route_id)).toEqual(['B1', 'C2']);
    first.close();
    second.close();
  });

  it('replays the same approval idempotently and rejects key reuse for another candidate or actor', () => {
    const { db, decisionSet } = seedDecisionSetDb();
    const first = approve(db, cand(decisionSet, 'cand-b1c2'), decisionSet, { idempotencyKey: 'shared' });
    const replay = approve(db, cand(decisionSet, 'cand-b1c2'), decisionSet, { idempotencyKey: 'shared' });
    expect(replay).toMatchObject({ alreadyCommitted: true, createdOrderIds: first.createdOrderIds });
    expect(() => approve(db, cand(decisionSet, 'cand-b1d1'), decisionSet, { idempotencyKey: 'shared' })).toThrow(/IDEMPOTENCY_KEY_CONFLICT/);
    expect(() => approve(db, cand(decisionSet, 'cand-b1c2'), decisionSet, { idempotencyKey: 'shared', actorId: 'cfo-2' })).toThrow(/IDEMPOTENCY_KEY_CONFLICT/);
    expect(localOrders(db)).toHaveLength(2);
  });

  const failClosed: Array<{ name: string; act: (db: Db, ds: DecisionSetDto) => unknown; error: RegExp }> = [
    { name: 'indicative candidate', act: (db, ds) => approve(db, cand(ds, 'cand-b1c1'), ds), error: /CANDIDATE_NOT_EXECUTABLE/ },
    { name: 'unknown candidate', act: (db, ds) => approve(db, cand(ds, 'cand-b1c2'), ds, { selectedCandidateId: 'cand-nope' }), error: /CANDIDATE_NOT_IN_DECISION_SET/ },
    { name: 'stale compliance snapshot', act: (db, ds) => approve(db, cand(ds, 'cand-b1c2'), ds, { expectedComplianceSnapshotHash: 'old-hash' }), error: /COMPLIANCE_STALE/ },
    { name: 'stale revision', act: (db, ds) => approve(db, cand(ds, 'cand-b1c2'), ds, { expectedRevision: 2 }), error: /PLAN_REVISION_STALE/ },
    { name: 'hash of another candidate', act: (db, ds) => approve(db, cand(ds, 'cand-b1c2'), ds, { expectedPlanHash: cand(ds, 'cand-b1d1').planHash }), error: /PLAN_REVISION_STALE/ },
    { name: 'foreign decision set', act: (db, ds) => approve(db, cand(ds, 'cand-b1c2'), ds, { decisionSetId: 'ds-other' }), error: /DECISION_SET_MISMATCH/ },
    {
      name: 'expired quotes',
      act: (db, ds) => {
        simulateQuoteExpiryInDb(db, RUN_ID, NOW_MS);
        return approve(db, cand(ds, 'cand-b1c2'), ds);
      },
      error: /QUOTE_EXPIRED/,
    },
  ];
  for (const tc of failClosed) {
    it(`fails closed with 0 POs for a ${tc.name}`, () => {
      const { db, decisionSet } = seedDecisionSetDb();
      expect(() => tc.act(db, decisionSet)).toThrow(tc.error);
      expect(localOrders(db)).toHaveLength(0);
      expect(storedDecisionSet(db).status).toBe('OPEN');
    });
  }

  it('blocks a candidate whose compliance is not PASS (COMPLIANCE_BLOCKED)', () => {
    const { db } = seedDecisionSetDb();
    const blocked = buildDecisionSet({ dStatus: 'BLOCKED' }).decisionSet;
    const c = cand(blocked, 'cand-b1d1');
    blocked.candidates = blocked.candidates.map((x) => (x.candidateId === 'cand-b1d1' ? { ...x, executable: true } : x));
    db.prepare('UPDATE recovery_plans SET decision_set_json = ? WHERE id = ?').run(JSON.stringify(blocked), PLAN_ID);
    expect(() => approve(db, c, blocked)).toThrow(/COMPLIANCE_BLOCKED/);
    expect(localOrders(db)).toHaveLength(0);
  });

  it('rejection closes the decision set, creates 0 POs and never authorizes a sibling candidate', () => {
    const { db, decisionSet } = seedDecisionSetDb();
    const result = approve(db, cand(decisionSet, 'cand-b1c2'), decisionSet, { decision: 'REJECTED', idempotencyKey: 'reject-1' });
    expect(result).toMatchObject({ decision: 'REJECTED', createdOrderIds: [] });
    expect(storedDecisionSet(db).status).toBe('REJECTED');
    expect(db.prepare(`SELECT status FROM orders WHERE id = 'ord-po-1042'`).get()).toEqual({ status: 'STILL_AT_RISK' });
    expect(() => approve(db, cand(decisionSet, 'cand-b1d1'), decisionSet)).toThrow(/PLAN_STATE_INVALID/);
    expect(localOrders(db)).toHaveLength(0);
  });
});

describe('#46 selection, preferences, regulatory invalidation & F5 hydration', () => {
  it('rejects selection on a stale revision or a closed decision set', () => {
    const { db, decisionSet } = seedDecisionSetDb();
    expect(() => selectDecisionCandidate(db, { planId: PLAN_ID, decisionSetId: DS_ID, candidateId: 'cand-b1d1', expectedRevision: 2, actorId: 'u' })).toThrow(/PLAN_REVISION_STALE/);
    expect(() => selectDecisionCandidate(db, { planId: PLAN_ID, decisionSetId: DS_ID, candidateId: 'cand-zzz', expectedRevision: 1, actorId: 'u' })).toThrow(/CANDIDATE_NOT_IN_DECISION_SET/);
    approve(db, cand(decisionSet, 'cand-b1c2'), decisionSet);
    expect(() => selectDecisionCandidate(db, { planId: PLAN_ID, decisionSetId: DS_ID, candidateId: 'cand-b1d1', expectedRevision: 1, actorId: 'u' })).toThrow(/DECISION_SET_CLOSED/);
  });

  it('preferences re-rank deterministically without touching executability, prices or hashes', () => {
    const { db, decisionSet } = seedDecisionSetDb();
    applyBuyerPreferencesToThread(db, { threadId: THREAD_ID, preferences: { favoriteSupplierIds: ['D'], trustedOnly: false }, nowIso: BASE.toISOString() });
    const ds = storedDecisionSet(db);
    expect(cand(ds, 'cand-b1d1')).toMatchObject({ usesFavoriteSupplier: true, trustedSuppliersMatched: ['D'] });
    expect(cand(ds, 'cand-b1d1').categories).toContain('TRUSTED_ALTERNATIVE');
    expect(cand(ds, 'cand-b1c2').categories).not.toContain('TRUSTED_ALTERNATIVE');
    for (const c of decisionSet.candidates) {
      expect(cand(ds, c.candidateId)).toMatchObject({ planHash: c.planHash, executable: c.executable, plan: { landedCostCents: c.plan.landedCostCents } });
    }
    expect(ds.recommendedCandidateId).toBe('cand-b1c2');
    expect(createRepository(db).getBuyerPreferences!()).toEqual({ favoriteSupplierIds: ['D'], trustedOnly: false });
    expect(rerankDecisionSetForPreferences(ds, { favoriteSupplierIds: [] }, BASE.toISOString()).candidates.some((c) => c.usesFavoriteSupplier)).toBe(false);
  });

  it('a regulatory update bumps the revision so a pending approval for the old revision fails closed', () => {
    const { db, decisionSet } = seedDecisionSetDb();
    const revised = buildDecisionSet({ revision: 2, dStatus: 'BLOCKED' });
    invalidateDecisionSetForRegulatoryUpdate(db, {
      planId: PLAN_ID, reason: 'SIM-UPD-2026-MTC-7208: mill test certificate now mandatory', newRevision: 2,
      newComplianceJson: { complianceByOfferId: revised.complianceByOfferId, regulatoryAlerts: [], catalogMeta: null, complianceSnapshotHash: revised.decisionSet.complianceSnapshotHash, activeRegulatoryUpdateIds: ['SIM-UPD-2026-MTC-7208'] },
      newDecisionSetJson: revised.decisionSet, newInterruptId: 'int-2', newPlanHash: revised.decisionSet.candidates[0]!.planHash,
      newOfferTermsFingerprint: revised.decisionSet.candidates[0]!.offerTermsFingerprint, newExpiresAt: computeExpiryIso(BASE), nowIso: BASE.toISOString(),
    });
    expect(() => approve(db, cand(decisionSet, 'cand-b1c2'), decisionSet)).toThrow(/PLAN_INTERRUPT_MISMATCH|PLAN_REVISION_STALE/);
    expect(localOrders(db)).toHaveLength(0);
    const audit = db.prepare(`SELECT event_type FROM audit_log WHERE event_type = 'REGULATORY_UPDATE_INVALIDATION'`).all();
    expect(audit).toHaveLength(1);
    const snapshot = createRepository(db, () => BASE).buildUiStateSnapshot(THREAD_ID);
    expect(snapshot).toMatchObject({ revision: 2, pendingInterrupt: { id: 'int-2', revision: 2 } });
    expect(snapshot.decisionSet?.candidates.find((c) => c.candidateId === 'cand-b1d1')?.executable).toBe(false);
  });

  it('restores selection, decision set, preferences, compliance and the bound interrupt after reopening the DB, then the commit', () => {
    const dbPath = tempDbPath();
    const { db, decisionSet } = seedDecisionSetDb(dbPath);
    selectDecisionCandidate(db, { planId: PLAN_ID, decisionSetId: DS_ID, candidateId: 'cand-b1d1', expectedRevision: 1, actorId: 'buyer-1' });
    applyBuyerPreferencesToThread(db, { threadId: THREAD_ID, preferences: { favoriteSupplierIds: ['D', 'B'], trustedOnly: true } });
    db.close();

    const reopened = openDatabase(dbPath);
    const before = createRepository(reopened, () => BASE).buildUiStateSnapshot(THREAD_ID);
    expect(before).toMatchObject({
      selectedCandidateId: 'cand-b1d1',
      scenarioId: 'demo_recovery_compliance',
      preferences: { favoriteSupplierIds: ['B', 'D'], trustedOnly: true },
      pendingInterrupt: { selectedCandidateId: 'cand-b1d1', decisionSetId: DS_ID, complianceSnapshotHash: decisionSet.complianceSnapshotHash },
    });
    expect(before.decisionSet?.candidates).toHaveLength(3);
    expect(Object.keys(before.complianceByOfferId ?? {})).toHaveLength(4);
    expect(before.supplierProfiles).toHaveLength(3);
    expect(before.catalogMeta?.verificationStatus).toBe('UNVERIFIED_DEV_STUB');

    approve(reopened, cand(decisionSet, 'cand-b1d1'), decisionSet);
    reopened.close();
    const again = openDatabase(dbPath);
    const after = createRepository(again, () => BASE).buildUiStateSnapshot(THREAD_ID);
    expect(after.workflowState).toBe('COMMITTED_LOCAL');
    expect(after.pendingInterrupt).toBeNull();
    expect(after.createdLocalOrders.map((o) => o.supplierId)).toEqual(['B', 'D']);
    expect(after.decisionSet?.status).toBe('COMMITTED');
    again.close();
  });
});
