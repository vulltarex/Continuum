import type { RecoveryWorkflowState } from '@carbonclear/shared';

/**
 * Deterministic workflow state machine transitions (V4 Section 10).
 * Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
 */
export const ALLOWED_TRANSITIONS: Record<RecoveryWorkflowState, RecoveryWorkflowState[]> = {
  DETECTED: ['DIAGNOSING'],
  DIAGNOSING: ['DISCOVERY', 'NEEDS_CLARIFICATION'],
  DISCOVERY: ['OPTIMIZING', 'TIMED_OUT'],
  OPTIMIZING: ['BARGAINING', 'AWAITING_APPROVAL', 'NO_FEASIBLE_PLAN'],
  BARGAINING: ['REVALIDATING', 'TIMED_OUT'],
  REVALIDATING: ['AWAITING_APPROVAL', 'NO_FEASIBLE_PLAN'],
  AWAITING_APPROVAL: ['COMMITTED_LOCAL', 'REJECTED', 'DISCOVERY'],
  COMMITTED_LOCAL: [],
  NEEDS_CLARIFICATION: ['DIAGNOSING', 'REJECTED'],
  NO_FEASIBLE_PLAN: ['DISCOVERY'],
  TIMED_OUT: ['DISCOVERY'],
  REJECTED: ['DISCOVERY'],
};

export function assertValidTransition(
  from: RecoveryWorkflowState,
  to: RecoveryWorkflowState,
): void {
  if (!ALLOWED_TRANSITIONS[from].includes(to)) {
    throw new Error(`INVALID_STATE_TRANSITION: ${from} -> ${to}`);
  }
}
