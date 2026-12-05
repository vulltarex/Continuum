import type {
  BuyerPreferences,
  DecisionCandidateDto,
  EvaluatedPlan,
  OptimizerResult,
  PlanCategoryTag,
  SupplierId,
  SupplierProfile,
} from '@carbonclear/shared';

export interface PlanTrustSignals {
  supplierIds: SupplierId[];
  favoriteSuppliersMatched: SupplierId[];
  qualifiedPreviouslyUsedSuppliers: SupplierId[];
  previouslyUsedSuppliers: SupplierId[];
  allSuppliersTrusted: boolean;
  totalCompletedOrders: number;
}

export interface ClassifiedPlanCandidate {
  plan: EvaluatedPlan;
  categories: PlanCategoryTag[];
  trustSignals: PlanTrustSignals;
}

export interface CandidateClassificationInput {
  result: OptimizerResult;
  supplierProfiles?: SupplierProfile[];
  preferences?: BuyerPreferences;
  maxDecisionCandidates?: number;
}

export interface CandidateClassificationResult {
  categoriesByPlanKey: Record<string, PlanCategoryTag[]>;
  trustSignalsByPlanKey: Record<string, PlanTrustSignals>;
  decisionCandidates: EvaluatedPlan[];
  classifiedCandidates: ClassifiedPlanCandidate[];
  recommendedPlan: EvaluatedPlan | null;
  fastestRecoveryPlan: EvaluatedPlan | null;
  lowestPurchaseCostPlan: EvaluatedPlan | null;
  trustedAlternativePlan: EvaluatedPlan | null;
  unconfirmedFavoriteAlternative: EvaluatedPlan | null;
}

export interface RerankDecisionCandidatesInput {
  candidates: DecisionCandidateDto[];
  allPlans: EvaluatedPlan[];
  recommendedPlan?: EvaluatedPlan | null;
  supplierProfiles?: SupplierProfile[];
  preferences: BuyerPreferences;
  maxDecisionCandidates?: number;
}

export interface RerankDecisionCandidatesResult {
  candidates: DecisionCandidateDto[];
  recommendedCandidateId: string | null;
  categoriesByPlanKey: Record<string, PlanCategoryTag[]>;
  unconfirmedFavoritePlans: EvaluatedPlan[];
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isSupplierId(id: string): id is SupplierId {
  return id === 'B' || id === 'C' || id === 'D';
}

function maxEtaDay(plan: EvaluatedPlan): number {
  if (plan.lines.length === 0) return Number.POSITIVE_INFINITY;
  let maxEta = 0;
  for (const line of plan.lines) {
    if (line.etaDay > maxEta) maxEta = line.etaDay;
  }
  return maxEta;
}

function buildProfileMap(profiles?: SupplierProfile[]): Map<SupplierId, SupplierProfile> {
  const map = new Map<SupplierId, SupplierProfile>();
  if (!profiles) return map;
  for (const profile of profiles) {
    map.set(profile.supplierId, profile);
  }
  return map;
}

export function computePlanTrustSignals(
  plan: EvaluatedPlan,
  profileMap: Map<SupplierId, SupplierProfile>,
  favoriteSet: Set<SupplierId>,
): PlanTrustSignals {
  const supplierSet = new Set<SupplierId>();
  for (const line of plan.lines) {
    if (isSupplierId(line.supplierId)) {
      supplierSet.add(line.supplierId);
    }
  }
  const supplierIds = [...supplierSet].sort(cmpStr);
  const favoriteSuppliersMatched: SupplierId[] = [];
  const qualifiedPreviouslyUsedSuppliers: SupplierId[] = [];
  const previouslyUsedSuppliers: SupplierId[] = [];
  let totalCompletedOrders = 0;

  for (const supplierId of supplierIds) {
    const profile = profileMap.get(supplierId);
    if (favoriteSet.has(supplierId)) {
      favoriteSuppliersMatched.push(supplierId);
    }
    if (profile?.previouslyUsed) {
      previouslyUsedSuppliers.push(supplierId);
      if (profile.qualificationStatus === 'QUALIFIED') {
        qualifiedPreviouslyUsedSuppliers.push(supplierId);
      }
    }
    if (profile) {
      totalCompletedOrders += profile.completedOrdersCount;
    }
  }

  const allSuppliersTrusted =
    supplierIds.length > 0 &&
    supplierIds.every((supplierId) => {
      if (favoriteSet.has(supplierId)) return true;
      const profile = profileMap.get(supplierId);
      return Boolean(profile && profile.previouslyUsed && profile.qualificationStatus === 'QUALIFIED');
    });

  return {
    supplierIds,
    favoriteSuppliersMatched,
    qualifiedPreviouslyUsedSuppliers,
    previouslyUsedSuppliers,
    allSuppliersTrusted,
    totalCompletedOrders,
  };
}

function compareFastestRecovery(a: EvaluatedPlan, b: EvaluatedPlan): number {
  return (
    a.downtimeDays - b.downtimeDays ||
    maxEtaDay(a) - maxEtaDay(b) ||
    b.minPreArrivalBufferT - a.minPreArrivalBufferT ||
    a.economicCostCents - b.economicCostCents ||
    a.landedCostCents - b.landedCostCents ||
    cmpStr(a.planKey, b.planKey)
  );
}

function compareLowestPurchaseCost(a: EvaluatedPlan, b: EvaluatedPlan): number {
  return (
    a.landedCostCents - b.landedCostCents ||
    a.downtimeDays - b.downtimeDays ||
    a.economicCostCents - b.economicCostCents ||
    cmpStr(a.planKey, b.planKey)
  );
}

function compareTrustedAlternative(
  a: EvaluatedPlan,
  b: EvaluatedPlan,
  signalsByKey: Map<string, PlanTrustSignals>,
): number {
  const sa = signalsByKey.get(a.planKey)!;
  const sb = signalsByKey.get(b.planKey)!;
  return (
    sb.favoriteSuppliersMatched.length - sa.favoriteSuppliersMatched.length ||
    sb.qualifiedPreviouslyUsedSuppliers.length - sa.qualifiedPreviouslyUsedSuppliers.length ||
    sb.previouslyUsedSuppliers.length - sa.previouslyUsedSuppliers.length ||
    a.downtimeDays - b.downtimeDays ||
    a.economicCostCents - b.economicCostCents ||
    a.landedCostCents - b.landedCostCents ||
    sb.totalCompletedOrders - sa.totalCompletedOrders ||
    cmpStr(a.planKey, b.planKey)
  );
}

function addCategory(map: Map<string, PlanCategoryTag[]>, planKey: string, tag: PlanCategoryTag): void {
  const existing = map.get(planKey) ?? [];
  if (!existing.includes(tag)) {
    existing.push(tag);
    map.set(planKey, existing);
  }
}

/**
 * Classifies eligible within-budget plans into transparent decision categories:
 * - RECOMMENDED
 * - FASTEST_RECOVERY
 * - LOWEST_PURCHASE_COST
 * - TRUSTED_ALTERNATIVE
 *
 * Rules:
 * - Never admits non-PASS or over-budget plans into decision candidates.
 * - Never fabricates 3 distinct plans when fewer distinct valid plans exist.
 * - One plan may carry multiple category tags.
 * - Favorites act as preference/tie-breaker unless `preferences.trustedOnly === true`.
 * - Zero arbitrary weighted trust scores: uses explicit favorite match, qualification status,
 *   and prior usage signals with recovery-first tie-breaking.
 */
export function classifyCandidatePlans(
  input: CandidateClassificationInput,
): CandidateClassificationResult {
  const maxCandidates = Math.max(1, input.maxDecisionCandidates ?? 3);
  const profileMap = buildProfileMap(input.supplierProfiles);
  const favoriteSet = new Set<SupplierId>(input.preferences?.favoriteSupplierIds ?? []);
  const trustedOnly = input.preferences?.trustedOnly === true;

  const affordableCompliant = input.result.allPlans.filter(
    (plan) =>
      !plan.isBenchmark &&
      plan.withinBudget &&
      (plan.complianceStatus === undefined || plan.complianceStatus === 'PASS'),
  );

  const trustSignalsMap = new Map<string, PlanTrustSignals>();
  for (const plan of input.result.allPlans) {
    if (plan.isBenchmark) continue;
    trustSignalsMap.set(plan.planKey, computePlanTrustSignals(plan, profileMap, favoriteSet));
  }

  const pool = trustedOnly
    ? affordableCompliant.filter((plan) => trustSignalsMap.get(plan.planKey)?.allSuppliersTrusted === true)
    : affordableCompliant;

  const categoriesMap = new Map<string, PlanCategoryTag[]>();

  if (pool.length === 0) {
    return {
      categoriesByPlanKey: {},
      trustSignalsByPlanKey: Object.fromEntries(trustSignalsMap.entries()),
      decisionCandidates: [],
      classifiedCandidates: [],
      recommendedPlan: null,
      fastestRecoveryPlan: null,
      lowestPurchaseCostPlan: null,
      trustedAlternativePlan: null,
      unconfirmedFavoriteAlternative: null,
    };
  }

  const recommendedInPool =
    input.result.recommendedPlan &&
    pool.some((p) => p.planKey === input.result.recommendedPlan?.planKey)
      ? pool.find((p) => p.planKey === input.result.recommendedPlan?.planKey)!
      : pool[0]!;

  const fastestRecoveryPlan = [...pool].sort(compareFastestRecovery)[0]!;
  const lowestPurchaseCostPlan = [...pool].sort(compareLowestPurchaseCost)[0]!;

  const trustedPool = pool.filter((plan) => {
    const signals = trustSignalsMap.get(plan.planKey)!;
    return signals.favoriteSuppliersMatched.length > 0 || signals.qualifiedPreviouslyUsedSuppliers.length > 0;
  });

  const trustedAlternativePlan =
    trustedPool.length > 0
      ? [...trustedPool].sort((a, b) => compareTrustedAlternative(a, b, trustSignalsMap))[0]!
      : null;

  addCategory(categoriesMap, recommendedInPool.planKey, 'RECOMMENDED');
  addCategory(categoriesMap, fastestRecoveryPlan.planKey, 'FASTEST_RECOVERY');
  addCategory(categoriesMap, lowestPurchaseCostPlan.planKey, 'LOWEST_PURCHASE_COST');
  if (trustedAlternativePlan) {
    addCategory(categoriesMap, trustedAlternativePlan.planKey, 'TRUSTED_ALTERNATIVE');
  }

  // Distinct decision candidates in transparent decision priority order, capped at maxCandidates.
  const priorityOrder: Array<EvaluatedPlan | null> = [
    recommendedInPool,
    trustedAlternativePlan,
    lowestPurchaseCostPlan,
    fastestRecoveryPlan,
  ];
  const seen = new Set<string>();
  const decisionCandidates: EvaluatedPlan[] = [];
  for (const plan of priorityOrder) {
    if (!plan || seen.has(plan.planKey)) continue;
    seen.add(plan.planKey);
    decisionCandidates.push(plan);
    if (decisionCandidates.length >= maxCandidates) break;
  }

  const classifiedCandidates: ClassifiedPlanCandidate[] = decisionCandidates.map((plan) => ({
    plan,
    categories: [...(categoriesMap.get(plan.planKey) ?? [])],
    trustSignals: trustSignalsMap.get(plan.planKey)!,
  }));

  // Best eligible within-budget plan matching a user favorite that still needs confirmation.
  const favoriteUnconfirmedPool = pool.filter((plan) => {
    const signals = trustSignalsMap.get(plan.planKey)!;
    return signals.favoriteSuppliersMatched.length > 0 && !plan.confirmed;
  });
  const unconfirmedFavoriteAlternative =
    favoriteUnconfirmedPool.length > 0
      ? [...favoriteUnconfirmedPool].sort((a, b) => compareTrustedAlternative(a, b, trustSignalsMap))[0]!
      : null;

  return {
    categoriesByPlanKey: Object.fromEntries(categoriesMap.entries()),
    trustSignalsByPlanKey: Object.fromEntries(trustSignalsMap.entries()),
    decisionCandidates,
    classifiedCandidates,
    recommendedPlan: recommendedInPool,
    fastestRecoveryPlan,
    lowestPurchaseCostPlan,
    trustedAlternativePlan,
    unconfirmedFavoriteAlternative,
  };
}

/**
 * Pure deterministic preference re-ranking for PATCH /api/preferences (zero LLM, zero A2A calls).
 * Recomputes category tags and candidate ordering without mutating confirmation bindings or
 * fabricating executable status for unconfirmed plans.
 */
export function rerankDecisionCandidatesForPreferences(
  input: RerankDecisionCandidatesInput,
): RerankDecisionCandidatesResult {
  const classification = classifyCandidatePlans({
    result: {
      benchmarkA: null,
      allPlans: input.allPlans,
      recommendedPlan:
        input.recommendedPlan ??
        input.allPlans.find((p) => !p.isBenchmark && p.withinBudget && p.continuity) ??
        input.allPlans.find((p) => !p.isBenchmark && p.withinBudget) ??
        null,
      diagnosticCode: 'OPTIMAL_CONTINUITY',
    },
    ...(input.supplierProfiles !== undefined ? { supplierProfiles: input.supplierProfiles } : {}),
    preferences: input.preferences,
    ...(input.maxDecisionCandidates !== undefined
      ? { maxDecisionCandidates: input.maxDecisionCandidates }
      : {}),
  });

  const maxCandidates = Math.max(1, input.maxDecisionCandidates ?? 3);
  const trustedOnly = input.preferences.trustedOnly === true;
  const candidateByPlanKey = new Map<string, DecisionCandidateDto>();
  for (const candidate of input.candidates) {
    candidateByPlanKey.set(candidate.planKey, candidate);
  }

  const ordered: DecisionCandidateDto[] = [];
  const seen = new Set<string>();

  const pushCandidate = (candidate: DecisionCandidateDto): void => {
    if (seen.has(candidate.planKey) || ordered.length >= maxCandidates) return;
    const trustSignals = classification.trustSignalsByPlanKey[candidate.planKey];
    if (trustedOnly && trustSignals && !trustSignals.allSuppliersTrusted) return;
    if (candidate.complianceStatus !== 'PASS') return;
    seen.add(candidate.planKey);
    const categories = classification.categoriesByPlanKey[candidate.planKey] ?? [];
    ordered.push({
      ...candidate,
      categories,
      usesFavoriteSupplier: (trustSignals?.favoriteSuppliersMatched.length ?? 0) > 0,
      trustedSuppliersMatched: trustSignals?.favoriteSuppliersMatched ?? [],
      plan: {
        ...candidate.plan,
        categories,
        usesFavoriteSupplier: (trustSignals?.favoriteSuppliersMatched.length ?? 0) > 0,
      },
    });
  };

  for (const plan of classification.decisionCandidates) {
    const existing = candidateByPlanKey.get(plan.planKey);
    if (existing) pushCandidate(existing);
  }

  // Keep any other existing executable/valid candidate up to maxCandidates if pool had fewer matches.
  for (const candidate of input.candidates) {
    pushCandidate(candidate);
  }

  const recommendedCandidate =
    ordered.find((c) => c.categories.includes('RECOMMENDED')) ?? ordered[0] ?? null;

  const favoriteSet = new Set<SupplierId>(input.preferences.favoriteSupplierIds);
  const unconfirmedFavoritePlans = input.allPlans.filter((plan) => {
    if (plan.isBenchmark || !plan.withinBudget) return false;
    if (plan.complianceStatus !== undefined && plan.complianceStatus !== 'PASS') return false;
    const signals = classification.trustSignalsByPlanKey[plan.planKey];
    const matchesFavorite =
      signals !== undefined
        ? signals.favoriteSuppliersMatched.length > 0
        : plan.lines.some((l) => isSupplierId(l.supplierId) && favoriteSet.has(l.supplierId));
    if (!matchesFavorite) return false;
    const existing = candidateByPlanKey.get(plan.planKey);
    return !plan.confirmed || !existing?.executable;
  });

  return {
    candidates: ordered,
    recommendedCandidateId: recommendedCandidate?.candidateId ?? null,
    categoriesByPlanKey: classification.categoriesByPlanKey,
    unconfirmedFavoritePlans,
  };
}
