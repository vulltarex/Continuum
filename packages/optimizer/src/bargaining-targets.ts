import type { BargainTarget, OptimizerResult, RequestConfig } from '@carbonclear/shared';

/**
 * Computes internal per-line max allowable prices (e.g. €835/t for B in B1+C2) to fit budget.
 * Result stays strictly internal to NegotiationAgent — NEVER sent in outbound A2A payloads.
 * Owned by Claude 2 Pro (Optimization & Reliability Engineer).
 */
export function computeInternalBargainTargets(
  _result: OptimizerResult,
  _request: RequestConfig,
): BargainTarget[] {
  return [];
}
