import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Additive columns introduced after the frozen V4 DDL. `CREATE TABLE IF NOT EXISTS` never alters an
 * existing table, so older local databases are upgraded column-by-column (idempotent, zero data loss).
 * Every entry is nullable or has a DEFAULT, as SQLite requires for ALTER TABLE ... ADD COLUMN.
 */
export const SCHEMA_MIGRATIONS: ReadonlyArray<{ table: string; column: string; ddl: string }> = [
  { table: 'requests', column: 'workflow_mode', ddl: "TEXT NOT NULL DEFAULT 'RECOVERY'" },
  { table: 'requests', column: 'destination_region', ddl: "TEXT NOT NULL DEFAULT 'EU-RO-Pitesti'" },
  { table: 'requests', column: 'quote_ttl_seconds', ddl: 'INTEGER NOT NULL DEFAULT 900' },
  { table: 'requests', column: 'achizitor_approval_limit_cents', ddl: 'INTEGER NOT NULL DEFAULT 20000000' },
  { table: 'requests', column: 'preferences_json', ddl: "TEXT NOT NULL DEFAULT '{}'" },
  { table: 'offers', column: 'step_t', ddl: 'INTEGER NOT NULL DEFAULT 50' },
  { table: 'offers', column: 'metadata_json', ddl: "TEXT NOT NULL DEFAULT '{}'" },
  { table: 'recovery_plans', column: 'workflow_mode', ddl: "TEXT NOT NULL DEFAULT 'RECOVERY'" },
  { table: 'recovery_plans', column: 'offer_terms_fingerprint', ddl: 'TEXT' },
  { table: 'recovery_plans', column: 'decision_set_json', ddl: 'TEXT' },
  { table: 'recovery_plans', column: 'selected_candidate_id', ddl: 'TEXT' },
  { table: 'recovery_plans', column: 'compliance_json', ddl: 'TEXT' },
  { table: 'approvals', column: 'selected_candidate_id', ddl: 'TEXT' },
];

/** Adds any missing post-V4 columns. Safe to run on every boot; returns the columns it added. */
export function migrateSchema(db: DatabaseSync): string[] {
  const added: string[] = [];
  const columnsByTable = new Map<string, Set<string>>();
  for (const m of SCHEMA_MIGRATIONS) {
    let columns = columnsByTable.get(m.table);
    if (!columns) {
      const rows = db.prepare(`PRAGMA table_info(${m.table})`).all() as Array<{ name: string }>;
      columns = new Set(rows.map((r) => r.name));
      columnsByTable.set(m.table, columns);
    }
    if (!columns.has(m.column)) {
      db.exec(`ALTER TABLE ${m.table} ADD COLUMN ${m.column} ${m.ddl}`);
      columns.add(m.column);
      added.push(`${m.table}.${m.column}`);
    }
  }
  return added;
}

/**
 * Opens Node 24 built-in SQLite (DatabaseSync), applies the frozen 6-table schema and the additive
 * column migrations. Creates the parent folder for file databases (data/ is not in git after a fresh clone).
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */
export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:' && !dbPath.startsWith('file:')) {
    mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  // Wait up to 5s for a competing writer (BEGIN IMMEDIATE) instead of failing with SQLITE_BUSY.
  db.exec('PRAGMA busy_timeout = 5000;');
  const schemaSql = readFileSync(resolve(__dirname, 'schema.sql'), 'utf-8');
  db.exec(schemaSql);
  migrateSchema(db);
  return db;
}
