import { describe, it } from 'vitest';

describe('SQLite 6-Table Ledger, RBAC & AG-UI HITL Idempotency (Issue #2 · Dev 1)', () => {
  it.todo('seeds PO-1042 into 6 SQLite tables without cancelling it on recovery');
  it.todo('blocks Achizitor (403 ROLE_LIMIT_EXCEEDED) on €377,000 plan and allows Aprobator financiar');
  it.todo('commits exactly 2 local POs atomically and returns identical IDs on retry & refresh');
  it.todo('invalidates pending approval on Simulate Quote Expiry (15m TTL) or stale revision');
  it.todo('streams AG-UI 1.0 RUN_STARTED -> STATE_SNAPSHOT -> RUN_FINISHED(interrupt) -> resume');
});
