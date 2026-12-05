/**
 * Transactional SQLite repository for PO #1042, offers, recovery plans, idempotent HITL approvals & audit_log.
 * Owned by Dev 1 (Issue #2).
 */
export interface ApprovalCommitResult {
  alreadyCommitted: boolean;
  createdOrderIds: string[];
  planId: string;
  revision: number;
}

export function createRepository(): never {
  throw new Error('TODO(Issue #2 · Dev 1): implement SQLite repository + BEGIN IMMEDIATE HITL transaction');
}
