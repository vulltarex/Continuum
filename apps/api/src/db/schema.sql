PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- 1. Active procurement crisis configuration & economic constraints
CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  cn_code TEXT NOT NULL,
  material_spec TEXT NOT NULL,
  required_qty_t INTEGER NOT NULL,
  initial_stock_t INTEGER NOT NULL,
  daily_consumption_t INTEGER NOT NULL,
  horizon_days INTEGER NOT NULL,
  budget_cents INTEGER NOT NULL,
  downtime_cost_cents_per_day INTEGER NOT NULL,
  max_suppliers INTEGER NOT NULL DEFAULT 2,
  lot_step_t INTEGER NOT NULL DEFAULT 50,
  delivery_deadline_day INTEGER NOT NULL DEFAULT 8,
  workflow_mode TEXT NOT NULL DEFAULT 'RECOVERY' CHECK (workflow_mode IN ('SOURCING', 'RECOVERY')),
  destination_region TEXT NOT NULL DEFAULT 'EU-RO-Pitesti',
  quote_ttl_seconds INTEGER NOT NULL DEFAULT 900,
  achizitor_approval_limit_cents INTEGER NOT NULL DEFAULT 20000000,
  -- Buyer preferences (favorite suppliers, trusted-only) as JSON (#46)
  preferences_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 2. Original PO #1042 + transactionally created local replacement POs
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_code TEXT NOT NULL UNIQUE,
  request_id TEXT NOT NULL REFERENCES requests(id),
  supplier_id TEXT NOT NULL,
  route_id TEXT,
  qty_t INTEGER NOT NULL CHECK (qty_t > 0),
  unit_price_cents INTEGER NOT NULL,
  cbam_cents_per_t INTEGER NOT NULL DEFAULT 0,
  total_landed_cents INTEGER NOT NULL,
  eta_day INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('CONFIRMED', 'AT_RISK', 'RECOVERY_AUTHORIZED_LOCAL', 'STILL_AT_RISK', 'CREATED_LOCAL')
  ),
  parent_order_id TEXT REFERENCES orders(id),
  recovery_plan_id TEXT,
  line_id TEXT,
  release_evidence_json TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(recovery_plan_id, line_id)
);

-- 3. Indicative, countered, confirmed, rejected & expired peer quotes
CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  rfq_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  lot_id TEXT NOT NULL,
  lot_max_t INTEGER NOT NULL,
  route_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  min_t INTEGER NOT NULL,
  max_t INTEGER NOT NULL,
  step_t INTEGER NOT NULL DEFAULT 50 CHECK (step_t > 0),
  confirmed_qty_t INTEGER,
  eta_day INTEGER NOT NULL,
  delivered_price_cents_per_t INTEGER NOT NULL,
  estimated_cbam_cents_per_t INTEGER NOT NULL,
  cbam_evidence_status TEXT NOT NULL CHECK (
    cbam_evidence_status IN ('EU_FREE_CIRCULATION', 'VERIFIED_SIMULATED', 'DEFAULT_UNVERIFIED')
  ),
  cbam_evidence_json TEXT NOT NULL,
  commercial_terms_text TEXT NOT NULL,
  conditions_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('INDICATIVE', 'COUNTERED', 'CONFIRMED', 'REJECTED', 'EXPIRED')
  ),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  source_peer_url TEXT NOT NULL,
  -- originMetadata & negotiationHistory persisted as JSON (no extra tables)
  metadata_json TEXT NOT NULL DEFAULT '{}',
  CHECK (
    status != 'CONFIRMED' OR (
      confirmed_qty_t IS NOT NULL
      AND confirmed_qty_t > 0
      AND confirmed_qty_t >= min_t
      AND confirmed_qty_t <= max_t
      AND confirmed_qty_t <= lot_max_t
    )
  )
);

-- 4. Recovery workflow state, revision hash, winning & fallback plans
CREATE TABLE IF NOT EXISTS recovery_plans (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL UNIQUE,
  thread_id TEXT NOT NULL,
  request_id TEXT NOT NULL REFERENCES requests(id),
  -- NULL for initial SOURCING runs; original PO id for disrupted-order RECOVERY runs
  parent_order_id TEXT REFERENCES orders(id),
  workflow_mode TEXT NOT NULL DEFAULT 'RECOVERY' CHECK (workflow_mode IN ('SOURCING', 'RECOVERY')),
  raw_notice TEXT NOT NULL,
  diagnosis_json TEXT,
  state TEXT NOT NULL CHECK (
    state IN (
      'DETECTED', 'DIAGNOSING', 'DISCOVERY', 'OPTIMIZING', 'BARGAINING',
      'REVALIDATING', 'AWAITING_APPROVAL', 'COMMITTED_LOCAL',
      'NEEDS_CLARIFICATION', 'NO_FEASIBLE_PLAN', 'TIMED_OUT', 'REJECTED'
    )
  ),
  revision INTEGER NOT NULL DEFAULT 1,
  plan_hash TEXT,
  pending_interrupt_id TEXT,
  winning_plan_json TEXT,
  alternatives_json TEXT,
  metrics_json TEXT,
  -- Canonical SHA-256 of the confirmed offer terms the winning plan was built on
  offer_terms_fingerprint TEXT,
  -- Continuum decision set (multi-candidate), human-selected candidate & compliance snapshot (#46)
  decision_set_json TEXT,
  selected_candidate_id TEXT,
  compliance_json TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (workflow_mode = 'RECOVERY' AND parent_order_id IS NOT NULL)
    OR (workflow_mode = 'SOURCING' AND parent_order_id IS NULL)
  )
);

-- 5. Revision-bound HITL approval decisions with idempotency lock & operation fingerprint
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES recovery_plans(id),
  revision INTEGER NOT NULL,
  plan_hash TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('Achizitor', 'Aprobator financiar')),
  decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
  reason TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  operation_fingerprint TEXT NOT NULL,
  created_order_ids_json TEXT NOT NULL,
  selected_candidate_id TEXT,
  decided_at TEXT NOT NULL
);

-- 6. Append-only audit log with redacted outbound payloads
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  plan_id TEXT,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'agent', 'system', 'peer')),
  actor_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  summary TEXT NOT NULL,
  redacted_payload_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_parent_status ON orders(parent_order_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_request_sourcing ON orders(request_id, status) WHERE parent_order_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_offers_run_supplier ON offers(run_id, supplier_id, status);
CREATE INDEX IF NOT EXISTS idx_plans_thread ON recovery_plans(thread_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_run ON audit_log(run_id, id ASC);

-- Cross-run database guard preventing cumulative replacement orders from exceeding original PO quantity.
CREATE TRIGGER IF NOT EXISTS trg_orders_prevent_cross_run_over_allocation
BEFORE INSERT ON orders
WHEN NEW.status = 'CREATED_LOCAL' AND NEW.parent_order_id IS NOT NULL
BEGIN
  SELECT CASE
    WHEN (
      SELECT COALESCE(SUM(qty_t), 0)
      FROM orders
      WHERE parent_order_id = NEW.parent_order_id
        AND status = 'CREATED_LOCAL'
    ) + NEW.qty_t > (
      SELECT qty_t
      FROM orders
      WHERE id = NEW.parent_order_id
    )
    THEN RAISE(ABORT, 'CROSS_RUN_OVER_ALLOCATION: replacement orders exceed original PO quantity')
  END;
END;

-- Cross-run database guard for initial SOURCING: cumulative local POs (parent_order_id IS NULL)
-- for one request can never exceed requests.required_qty_t.
CREATE TRIGGER IF NOT EXISTS trg_orders_prevent_sourcing_over_allocation
BEFORE INSERT ON orders
WHEN NEW.status = 'CREATED_LOCAL' AND NEW.parent_order_id IS NULL
BEGIN
  SELECT CASE
    WHEN (
      SELECT COALESCE(SUM(qty_t), 0)
      FROM orders
      WHERE request_id = NEW.request_id
        AND parent_order_id IS NULL
        AND status = 'CREATED_LOCAL'
    ) + NEW.qty_t > (
      SELECT required_qty_t
      FROM requests
      WHERE id = NEW.request_id
    )
    THEN RAISE(ABORT, 'SOURCING_OVER_ALLOCATION: local sourcing orders exceed requested quantity')
  END;
END;
