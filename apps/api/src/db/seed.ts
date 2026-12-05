import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import type {
  BuyerPreferences,
  RegulatoryCatalog,
  RegulatoryCatalogMetadata,
  RegulatoryUpdateEvent,
  ReleaseEvidence,
  RequestConfig,
  SupplierProfile,
} from '@carbonclear/shared';

/**
 * Idempotent startup seeding of the frozen V4 recovery scenario (req-po-1042 + PO-1042)
 * from fixtures/buyer_fixture.json, plus demo reset and initial-sourcing request upsert.
 * Reads the frozen fixture only; never writes to it.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const BUYER_FIXTURE_PATH = resolve(__dirname, '../../../../fixtures/buyer_fixture.json');
const SOURCING_FIXTURE_PATH = resolve(__dirname, '../../../../fixtures/sourcing_fixture.json');
const COMPLIANCE_FIXTURES_DIR = resolve(__dirname, '../../../../fixtures/compliance');

// ---------------------------------------------------------------------------
// Continuum compliance fixtures (#44) — synthetic, read-only, never written back.
// ---------------------------------------------------------------------------

let supplierProfilesCache: SupplierProfile[] | null = null;
let regulatoryCatalogCache: RegulatoryCatalog | null = null;
let regulatoryUpdatesCache: RegulatoryUpdateEvent[] | null = null;

/** Synthetic supplier qualification & history profiles (fixtures/compliance/supplier_profiles.json). */
export function loadSupplierProfiles(): SupplierProfile[] {
  supplierProfilesCache ??= (
    JSON.parse(readFileSync(resolve(COMPLIANCE_FIXTURES_DIR, 'supplier_profiles.json'), 'utf-8')) as { profiles: SupplierProfile[] }
  ).profiles;
  return supplierProfilesCache;
}

/** Local regulatory rules catalog (dev stub until verified against primary sources). */
export function loadRegulatoryCatalog(): RegulatoryCatalog {
  regulatoryCatalogCache ??= JSON.parse(
    readFileSync(resolve(COMPLIANCE_FIXTURES_DIR, 'rules_catalog.json'), 'utf-8'),
  ) as RegulatoryCatalog;
  return regulatoryCatalogCache;
}

/** Explicitly simulated mid-flight regulatory updates used by the replay demo control. */
export function loadRegulatoryReplayUpdates(): RegulatoryUpdateEvent[] {
  regulatoryUpdatesCache ??= (
    JSON.parse(readFileSync(resolve(COMPLIANCE_FIXTURES_DIR, 'regulatory_replay_updates.json'), 'utf-8')) as { updates: RegulatoryUpdateEvent[] }
  ).updates;
  return regulatoryUpdatesCache;
}

export function catalogMetadata(sourceMode: RegulatoryCatalogMetadata['sourceMode'] = 'LOCAL_CATALOG_STUB'): RegulatoryCatalogMetadata {
  const catalog = loadRegulatoryCatalog();
  const verified = catalog.rules.filter((r) => r.verificationStatus === 'VERIFIED_PRIMARY_SOURCE').length;
  return {
    catalogVersion: catalog.catalogVersion,
    verificationStatus: catalog.verificationStatus,
    lastUpdated: catalog.lastUpdated,
    unverifiedRuleCount: catalog.rules.length - verified,
    verifiedRuleCount: verified,
    sourceMode,
    legalDisclaimer: catalog.legalDisclaimer,
    officialSourceUrls: [...new Set(catalog.rules.map((r) => r.sourceUrl))],
  };
}

/** Default buyer preferences: suppliers flagged `defaultFavorite` in the synthetic profiles. */
export function defaultBuyerPreferences(): BuyerPreferences {
  return { favoriteSupplierIds: loadSupplierProfiles().filter((p) => p.defaultFavorite).map((p) => p.supplierId), trustedOnly: false };
}

export const SEEDED_REQUEST_ID = 'req-po-1042';
export const SEEDED_ORDER_ID = 'ord-po-1042';

/**
 * Sourcing request IDs must use one of these prefixes so they can never collide with the seeded
 * recovery request: `req-src-` (sourcing_fixture.json presets, #7) and `req-sourcing-` (UI-created, #16).
 */
export const SOURCING_REQUEST_ID_PREFIXES = ['req-src-', 'req-sourcing-'] as const;

export interface CatalogMaterial {
  cnCode: string;
  materialSpec: string;
  category?: string;
  supported: boolean;
  defaultUnit?: string;
  defaultLotStepT?: number;
  defaultRequiredQtyT?: number;
  defaultBudgetCents?: number;
  [extra: string]: unknown;
}

export interface SourcingFixture {
  materialCatalog: CatalogMaterial[];
  defaultSourcingRequest: RequestConfig;
  sourcingPresets: Array<{ presetId: string; label: string; description?: string; request: RequestConfig }>;
}

export function loadSourcingFixture(path: string = SOURCING_FIXTURE_PATH): SourcingFixture {
  return JSON.parse(readFileSync(path, 'utf-8')) as SourcingFixture;
}

/**
 * Builds a SOURCING RequestConfig from sourcing_fixture.json defaults (optionally a named preset),
 * overlaid with user-edited fields from the procurement form.
 */
export function buildSourcingRequest(
  overrides: Partial<RequestConfig> = {},
  presetId?: string,
  fixture: SourcingFixture = loadSourcingFixture(),
): RequestConfig {
  let base = fixture.defaultSourcingRequest;
  if (presetId) {
    const preset = fixture.sourcingPresets.find((p) => p.presetId === presetId);
    if (!preset) throw new Error(`SOURCING_PRESET_NOT_FOUND: preset "${presetId}" does not exist`);
    base = preset.request;
  }
  return { ...base, ...overrides };
}

interface BuyerFixture {
  request: RequestConfig;
  benchmarkA: Record<string, unknown>;
  initialOrder: {
    id: string;
    orderCode: string;
    requestId: string;
    supplierId: string;
    routeId: string | null;
    qtyT: number;
    unitPriceCents: number;
    cbamCentsPerT: number;
    totalLandedCents: number;
    etaDay: number;
    status: 'CONFIRMED';
    releaseEvidence: ReleaseEvidence;
  };
}

export function loadBuyerFixture(path: string = BUYER_FIXTURE_PATH): BuyerFixture {
  return JSON.parse(readFileSync(path, 'utf-8')) as BuyerFixture;
}

function insertRequestRow(
  db: DatabaseSync,
  req: RequestConfig,
  workflowMode: 'RECOVERY' | 'SOURCING',
  nowIso: string,
): void {
  db.prepare(
    `INSERT INTO requests (
      id, cn_code, material_spec, required_qty_t, initial_stock_t, daily_consumption_t,
      horizon_days, budget_cents, downtime_cost_cents_per_day, max_suppliers, lot_step_t,
      delivery_deadline_day, workflow_mode, destination_region, quote_ttl_seconds,
      achizitor_approval_limit_cents, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING`,
  ).run(
    req.id,
    req.cnCode,
    req.materialSpec,
    req.requiredQtyT,
    req.initialStockT,
    req.dailyConsumptionT,
    req.horizonDays,
    req.budgetCents,
    req.downtimeCostCentsPerDay,
    req.maxSuppliers,
    req.lotStepT,
    req.deliveryDeadlineDay,
    workflowMode,
    req.destinationRegion,
    req.quoteTtlSeconds,
    req.achizitorApprovalLimitCents,
    nowIso,
    nowIso,
  );
}

/**
 * Seeds req-po-1042 and PO-1042 (CONFIRMED, with verified release evidence) if absent.
 * Safe to call on every API boot: existing rows are never duplicated or overwritten.
 * Returns true when rows were inserted, false when the seed already existed.
 */
export function seedRecoveryBaseline(
  db: DatabaseSync,
  nowIso: string = new Date().toISOString(),
  fixture: BuyerFixture = loadBuyerFixture(),
): boolean {
  const existing = db.prepare('SELECT id FROM orders WHERE id = ?').get(fixture.initialOrder.id);
  if (existing) return false;

  const order = fixture.initialOrder;
  db.exec('BEGIN IMMEDIATE');
  try {
    insertRequestRow(db, fixture.request, 'RECOVERY', nowIso);
    db.prepare(
      `INSERT INTO orders (
        id, order_code, request_id, supplier_id, route_id, qty_t, unit_price_cents,
        cbam_cents_per_t, total_landed_cents, eta_day, status, parent_order_id,
        recovery_plan_id, line_id, release_evidence_json, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 'system:seed', ?)`,
    ).run(
      order.id,
      order.orderCode,
      order.requestId,
      order.supplierId,
      order.routeId,
      order.qtyT,
      order.unitPriceCents,
      order.cbamCentsPerT,
      order.totalLandedCents,
      order.etaDay,
      order.status,
      JSON.stringify(order.releaseEvidence),
      nowIso,
    );
    db.prepare(
      `INSERT INTO audit_log (run_id, plan_id, actor_type, actor_id, event_type, summary, redacted_payload_json, created_at)
       VALUES ('seed', NULL, 'system', 'seed', 'SEED_RECOVERY_BASELINE', ?, NULL, ?)`,
    ).run(`Seeded ${order.orderCode} (${order.qtyT} t, ${order.status}) from buyer_fixture.json`, nowIso);
    db.exec('COMMIT');
    return true;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Demo reset (POST /api/dev/reset): wipes all runs, offers, plans, approvals, local POs,
 * sourcing requests and audit history, then re-seeds the pristine PO-1042 recovery state.
 * Deletes children before parents so foreign keys stay satisfied.
 */
export function resetToSeededRecoveryState(
  db: DatabaseSync,
  nowIso: string = new Date().toISOString(),
  fixture: BuyerFixture = loadBuyerFixture(),
): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('DELETE FROM approvals');
    db.exec('DELETE FROM recovery_plans');
    db.exec('DELETE FROM orders WHERE parent_order_id IS NOT NULL');
    db.exec('DELETE FROM orders');
    db.exec('DELETE FROM offers');
    db.exec('DELETE FROM audit_log');
    db.exec('DELETE FROM requests');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  seedRecoveryBaseline(db, nowIso, fixture);
}

/**
 * Creates or updates an initial SOURCING request (no parent PO). Refuses IDs outside the sourcing
 * namespaces, refuses CN codes the catalog does not support (never fabricates offers for them),
 * and never touches RECOVERY requests, so PO-1042 cannot be overwritten.
 */
export function upsertSourcingRequest(
  db: DatabaseSync,
  req: RequestConfig,
  nowIso: string = new Date().toISOString(),
  catalog: CatalogMaterial[] = loadSourcingFixture().materialCatalog,
): void {
  if (!SOURCING_REQUEST_ID_PREFIXES.some((prefix) => req.id.startsWith(prefix))) {
    throw new Error(
      `INVALID_SOURCING_REQUEST_ID: "${req.id}" must start with one of ${SOURCING_REQUEST_ID_PREFIXES.join(', ')}`,
    );
  }
  const material = catalog.find((m) => m.cnCode === req.cnCode);
  if (!material || !material.supported) {
    throw new Error(
      `CATALOG_MATERIAL_UNSUPPORTED: CN ${req.cnCode} is not supported by the pre-qualified supplier network`,
    );
  }
  for (const [field, value] of [
    ['requiredQtyT', req.requiredQtyT],
    ['budgetCents', req.budgetCents],
    ['lotStepT', req.lotStepT],
    ['maxSuppliers', req.maxSuppliers],
  ] as const) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`INVALID_SOURCING_REQUEST: ${field} must be a positive integer (got ${String(value)})`);
    }
  }
  if (req.requiredQtyT % req.lotStepT !== 0) {
    throw new Error(
      `LOT_STEP_VIOLATION: requiredQtyT ${req.requiredQtyT}t is not a multiple of lotStepT ${req.lotStepT}t`,
    );
  }
  const existing = db
    .prepare('SELECT workflow_mode FROM requests WHERE id = ?')
    .get(req.id) as { workflow_mode: string } | undefined;

  if (!existing) {
    insertRequestRow(db, req, 'SOURCING', nowIso);
    return;
  }
  if (existing.workflow_mode !== 'SOURCING') {
    throw new Error(`REQUEST_MODE_CONFLICT: request "${req.id}" is not a SOURCING request`);
  }
  db.prepare(
    `UPDATE requests SET
      cn_code = ?, material_spec = ?, required_qty_t = ?, initial_stock_t = ?,
      daily_consumption_t = ?, horizon_days = ?, budget_cents = ?, downtime_cost_cents_per_day = ?,
      max_suppliers = ?, lot_step_t = ?, delivery_deadline_day = ?, destination_region = ?,
      quote_ttl_seconds = ?, achizitor_approval_limit_cents = ?, updated_at = ?
     WHERE id = ? AND workflow_mode = 'SOURCING'`,
  ).run(
    req.cnCode,
    req.materialSpec,
    req.requiredQtyT,
    req.initialStockT,
    req.dailyConsumptionT,
    req.horizonDays,
    req.budgetCents,
    req.downtimeCostCentsPerDay,
    req.maxSuppliers,
    req.lotStepT,
    req.deliveryDeadlineDay,
    req.destinationRegion,
    req.quoteTtlSeconds,
    req.achizitorApprovalLimitCents,
    nowIso,
    req.id,
  );
}
