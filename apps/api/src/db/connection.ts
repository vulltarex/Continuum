import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Opens Node 24 built-in SQLite (DatabaseSync) and applies the frozen 6-table schema.
 * Creates the parent folder for file databases (data/ is not in git after a fresh clone).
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
  return db;
}
