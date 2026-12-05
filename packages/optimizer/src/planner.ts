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
 * Enforces confirmed offer quantity/route bindings via isConfirmedOfferAllocationValid.
 * Full implementation owned by Claude 2 Pro (Optimization & Reliability Engineer).
 */
export const deterministicOptimizer: OptimizerPort = {
  evaluateAll(
    _offers: OfferDto[],
    _request: RequestConfig,
    _benchmarkA: BenchmarkOffer,
    _nowIso?: string,
  ): OptimizerResult {
    throw new Error('TODO(Claude 2 Pro): implement enumerateCandidatePlans, confirmed allocation checks & 3-flag ranking');
  },
  computeInternalBargainTargets,
};
