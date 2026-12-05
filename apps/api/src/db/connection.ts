import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Opens Node 24 built-in SQLite (DatabaseSync) and applies the frozen 6-table schema.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */
export function openDatabase(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath);
  const schemaSql = readFileSync(resolve(__dirname, 'schema.sql'), 'utf-8');
  db.exec(schemaSql);
  return db;
}
