import type {
  BenchmarkOffer,
  OfferDto,
  OptimizerPort,
  OptimizerResult,
  RequestConfig,
} from '@carbonclear/shared';
import { computeInternalBargainTargets } from './bargaining-targets.js';

/**
 * Deterministic 2-supplier, single-route-per-supplier, shared-lot-enforcing plan enumerator.
 * Full implementation owned by Dev 3 (Issue #4).
 */
export const deterministicOptimizer: OptimizerPort = {
  evaluateAll(
    _offers: OfferDto[],
    _request: RequestConfig,
    _benchmarkA: BenchmarkOffer,
    _nowIso?: string,
  ): OptimizerResult {
    throw new Error('TODO(Issue #4 · Dev 3): implement enumerateCandidatePlans & 3-flag ranking');
  },
  computeInternalBargainTargets,
};
