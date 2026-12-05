import type { RecoveryWorkflowState, WorkflowMode } from '@carbonclear/shared';

/**
 * Deterministic workflow state machine transitions (V4 Section 10 — RECOVERY mode default).
 * Preserves the exact 12 RecoveryWorkflowState values matching SQLite CHECK constraints.
 * Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
 */
export const ALLOWED_TRANSITIONS: Record<RecoveryWorkflowState, RecoveryWorkflowState[]> = {
  DETECTED: ['DIAGNOSING'],
  DIAGNOSING: ['DISCOVERY', 'NEEDS_CLARIFICATION'],
  DISCOVERY: ['OPTIMIZING', 'NO_FEASIBLE_PLAN', 'TIMED_OUT'],
  OPTIMIZING: ['BARGAINING', 'REVALIDATING', 'AWAITING_APPROVAL', 'NO_FEASIBLE_PLAN'],
  BARGAINING: ['REVALIDATING', 'NO_FEASIBLE_PLAN', 'TIMED_OUT'],
  REVALIDATING: ['AWAITING_APPROVAL', 'NO_FEASIBLE_PLAN'],
  AWAITING_APPROVAL: ['COMMITTED_LOCAL', 'REJECTED', 'DISCOVERY', 'REVALIDATING'],
  COMMITTED_LOCAL: [],
  NEEDS_CLARIFICATION: ['DIAGNOSING', 'REJECTED'],
  NO_FEASIBLE_PLAN: ['DISCOVERY'],
  TIMED_OUT: ['DISCOVERY'],
  REJECTED: ['DISCOVERY'],
};

/**
 * Mode-specific entry transitions:
 * - RECOVERY requires DETECTED -> DIAGNOSING (cannot bypass RecoveryAgent / release proof).
 * - SOURCING transitions DETECTED -> DISCOVERY directly (zero RecoveryAgent calls).
 */
export function getAllowedTransitions(
  from: RecoveryWorkflowState,
  mode: WorkflowMode = 'RECOVERY',
): RecoveryWorkflowState[] {
  if (mode === 'SOURCING' && from === 'DETECTED') {
    return ['DISCOVERY'];
  }
  if (mode === 'SOURCING' && from === 'DIAGNOSING') {
    return [];
  }
  return ALLOWED_TRANSITIONS[from];
}

export function assertValidTransition(
  from: RecoveryWorkflowState,
  to: RecoveryWorkflowState,
  mode: WorkflowMode = 'RECOVERY',
): void {
  const allowed = getAllowedTransitions(from, mode);
  if (!allowed.includes(to)) {
    throw new Error(`INVALID_STATE_TRANSITION (${mode}): ${from} -> ${to}`);
  }
}
