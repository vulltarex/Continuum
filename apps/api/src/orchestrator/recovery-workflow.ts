import {
  assertPlanLineMatchesConfirmedOffer,
  computeComplianceSnapshotHash,
  computeDecisionCandidateHash,
  computeOfferTermsFingerprint,
  isOfferExpired,
  parseExpiryTimestampMs,
  validateDecisionCandidateBindings,
  type AgentRuntimePort,
  type BenchmarkOffer,
  type BuyerPreferences,
  type ComplianceEnginePort,
  type ComplianceEvaluationOutcome,
  type ComplianceStatus,
  type DecisionCandidateDto,
  type DecisionSetDto,
  type DemoRole,
  type DemoScenarioId,
  type DiagnosisOutcome,
  type EvaluatedPlan,
  type EvidenceDocument,
  type OfferComplianceSummary,
  type OfferConfirmationBinding,
  type OfferDto,
  type OfferNegotiationEvent,
  type OptimizerPort,
  type OrderDto,
  type PeerQuoteResponse,
  type PendingInterruptDto,
  type PersistedComplianceState,
  type PersistencePort,
  type PlanCategoryTag,
  type PolicyGatewayPort,
  type RecoveryWorkflowPort,
  type RecoveryWorkflowState,
  type RedactedA2aAuditEntry,
  type RegulatoryUpdateEvent,
  type RequestConfig,
  type SupplierId,
  type SupplierProfile,
  type SupplierProfileStorePort,
  type WorkflowActionResult,
  type WorkflowConfirmCandidateInput,
  type WorkflowEventSink,
  type WorkflowMode,
  type WorkflowRegulatoryReplayInput,
  type WorkflowRunInput,
  type WorkflowRunResult,
} from '@carbonclear/shared';
import {
  classifyCandidatePlans,
  loadRegulatoryReplayUpdates,
} from '@carbonclear/optimizer';
import { assertValidTransition } from './state-machine.js';

export interface RecoveryWorkflowDeps {
  persistence: PersistencePort;
  optimizer: OptimizerPort;
  gateway: PolicyGatewayPort;
  agents: AgentRuntimePort;
  benchmarkA: BenchmarkOffer;
  /** Optional deterministic compliance engine (#45). When omitted, preserves legacy frozen V4 behavior. */
  complianceEngine?: ComplianceEnginePort;
  /** Optional supplier profile store (#45). */
  supplierProfileStore?: SupplierProfileStorePort;
  /** Optional explicit supplier profiles array (used if supplierProfileStore is omitted). */
  supplierProfiles?: SupplierProfile[];
  /** Optional override list of simulated regulatory updates for mid-flight replay. */
  regulatoryUpdates?: RegulatoryUpdateEvent[];
  /** Optional provider for the currently active demo scenario (used by live API server). */
  getActiveScenarioId?: () => DemoScenarioId;
  /** Original disrupted order code for RECOVERY mode (default: 'PO-1042'). */
  defaultOriginalOrderCode?: string;
  /** Default LLM mode label surfaced in metrics when bargaining is skipped. */
  llmMode?: 'LIVE' | 'REPLAY';
  /** Optional deterministic clock for tests. */
  now?: () => Date;
}

interface ActiveThreadContext {
  runId: string;
  planId: string;
  decisionSetId: string;
  rfqId: string;
  mode: WorkflowMode;
  scenarioId: DemoScenarioId;
  requestId: string;
  parentOrderId: string | null;
  rawNotice: string;
  diagnosis: DiagnosisOutcome | null;
  revision: number;
  workflowState: RecoveryWorkflowState;
  activeLlmMode: 'LIVE' | 'REPLAY';
  negotiatedSavingsCents: number;
  phase1Plans: EvaluatedPlan[];
  offersById: Map<string, OfferDto>;
  evidenceByOfferId: Map<string, EvidenceDocument[]>;
  complianceOutcome: ComplianceEvaluationOutcome | null;
  activeUpdates: RegulatoryUpdateEvent[];
  decisionSet: DecisionSetDto | null;
  preferences: BuyerPreferences;
  seenAuditIds: Set<string>;
}

const NOOP_SINK: WorkflowEventSink = {
  onStepStarted() {},
  onStepFinished() {},
  onToolCall() {},
  onTimelineEntry() {},
  onStateSnapshot() {},
};

const EMPTY_COMPLIANCE_HASH = computeComplianceSnapshotHash({
  catalogVersion: 'v4-frozen-unscreened',
  complianceByOfferId: {},
  activeRegulatoryUpdateIds: [],
});

function combineEvaluatedPlans(
  benchmarkA: EvaluatedPlan | null,
  allPlans: EvaluatedPlan[],
): EvaluatedPlan[] {
  if (!benchmarkA) return [...allPlans];
  if (allPlans.some((p) => p.isBenchmark)) return [...allPlans];
  return [benchmarkA, ...allPlans];
}

function requiredRoleForCost(landedCostCents: number, request: RequestConfig): DemoRole {
  return landedCostCents > request.achizitorApprovalLimitCents
    ? 'Aprobator financiar'
    : 'Achizitor';
}

function candidateIdFor(planKey: string): string {
  return `cand-${planKey.replace(/[^A-Za-z0-9._:-]+/g, '_')}`;
}

function lineAllocationSignature(plan: EvaluatedPlan): string {
  return plan.lines
    .map((l) => `${l.offerId}:${l.routeId}:${l.qtyT}`)
    .sort()
    .join('|');
}

function syncValidatedEvidenceRevision(
  docs: EvidenceDocument[] | undefined,
  offerId: string,
  lotId: string,
  newRevision: number,
): EvidenceDocument[] | undefined {
  if (!docs || docs.length === 0) return docs;
  return docs.map((doc) =>
    doc.offerId === offerId && doc.lotId === lotId
      ? { ...doc, offerRevision: newRevision }
      : doc,
  );
}

function applyPeerResponseToOffer(
  existing: OfferDto,
  response: PeerQuoteResponse,
  outboundEventType: 'COUNTEROFFER_SENT' | 'CONFIRM_REQUESTED',
  nowIso: string,
): OfferDto {
  const nextStatus: OfferDto['status'] =
    response.decision === 'CONFIRMED'
      ? 'CONFIRMED'
      : response.decision === 'COUNTER'
        ? 'COUNTERED'
        : response.decision === 'FIRM_QUOTE'
          ? 'INDICATIVE'
          : 'REJECTED';

  const confirmation: OfferConfirmationBinding | null =
    response.decision === 'CONFIRMED'
      ? {
          supplierId: response.supplierId,
          offerId: response.offerId,
          offerRevision: response.offerRevision,
          routeId: response.routeId,
          confirmedQtyT: response.qtyT,
          confirmedPriceCentsPerT: response.deliveredPriceCentsPerT,
          estimatedCbamCentsPerT: response.estimatedCbamCentsPerT,
          etaDay: response.etaDay,
          conditions: response.conditions,
          expiresAt: response.expiresAt,
          cbamEvidenceStatus: existing.cbamEvidenceStatus,
        }
      : null;

  const inboundEventType: OfferNegotiationEvent['eventType'] =
    response.decision === 'CONFIRMED'
      ? 'CONFIRMED'
      : response.decision === 'COUNTER'
        ? 'COUNTER_RECEIVED'
        : response.decision === 'FIRM_QUOTE'
          ? 'FIRM_QUOTE'
          : 'REJECTED';

  const nextHistory: OfferNegotiationEvent[] = [
    ...(existing.negotiationHistory ?? []),
    {
      timestamp: nowIso,
      revision: existing.revision,
      eventType: outboundEventType,
      actor: 'buyer',
      routeId: existing.routeId,
      qtyT: response.qtyT,
      deliveredPriceCentsPerT: response.deliveredPriceCentsPerT,
    },
    {
      timestamp: nowIso,
      revision: response.offerRevision,
      eventType: inboundEventType,
      actor: 'peer',
      routeId: response.routeId,
      qtyT: response.qtyT,
      deliveredPriceCentsPerT: response.deliveredPriceCentsPerT,
      conditions: response.conditions,
      note: response.commercialTermsText,
    },
  ];

  return {
    ...existing,
    revision: response.offerRevision,
    etaDay: response.etaDay,
    deliveredPriceCentsPerT: response.deliveredPriceCentsPerT,
    estimatedCbamCentsPerT: response.estimatedCbamCentsPerT,
    conditions: response.conditions,
    commercialTermsText: response.commercialTermsText,
    status: nextStatus,
    confirmedQtyT: response.decision === 'CONFIRMED' ? response.qtyT : null,
    confirmation,
    expiresAt: response.expiresAt,
    negotiationHistory: nextHistory,
    ...(existing.evidenceDocuments
      ? {
          evidenceDocuments: syncValidatedEvidenceRevision(
            existing.evidenceDocuments,
            existing.id,
            existing.lotId,
            response.offerRevision,
          ),
        }
      : {}),
  };
}

function flushNewGatewayAuditEntries(
  persistence: PersistencePort,
  gateway: PolicyGatewayPort,
  runId: string,
  planId: string,
  seenAuditIds: Set<string>,
): void {
  const entries: RedactedA2aAuditEntry[] = gateway.getRedactedAuditTranscript(runId);
  for (const entry of entries) {
    if (seenAuditIds.has(entry.id)) continue;
    seenAuditIds.add(entry.id);
    persistence.appendAuditLog({
      runId,
      planId,
      actorType: entry.direction === 'OUTBOUND' ? 'agent' : 'peer',
      actorId: entry.direction === 'OUTBOUND' ? 'policy-gateway' : `peer-${entry.peerId}`,
      eventType: `A2A_${entry.direction}_${entry.messageType.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`,
      summary: entry.summary,
      redactedPayload: {
        peerId: entry.peerId,
        direction: entry.direction,
        leakCheckPassed: entry.leakCheckPassed,
        wirePayload: entry.redactedPayload,
        ...(entry.internalRationale ? { internalRationale: entry.internalRationale } : {}),
      },
    });
  }
}

function mergeEvidenceDocs(
  existing: EvidenceDocument[],
  incoming: EvidenceDocument[],
): EvidenceDocument[] {
  const byId = new Map<string, EvidenceDocument>();
  for (const doc of existing) byId.set(doc.documentId, doc);
  for (const doc of incoming) byId.set(doc.documentId, doc);
  return [...byId.values()];
}

function recordEvidenceMapToObject(
  map: Map<string, EvidenceDocument[]>,
): Record<string, EvidenceDocument[]> {
  return Object.fromEntries(map.entries());
}

function toPersistedComplianceState(
  outcome: ComplianceEvaluationOutcome | null,
  scenarioId: DemoScenarioId,
): PersistedComplianceState | null {
  if (!outcome) return null;
  return {
    complianceByOfferId: outcome.complianceByOfferId,
    regulatoryAlerts: outcome.alerts,
    catalogMeta: outcome.catalogMeta,
    complianceSnapshotHash: outcome.complianceSnapshotHash,
    activeRegulatoryUpdateIds: outcome.activeRegulatoryUpdateIds,
    scenarioId,
  };
}

function isAlreadyConfirmedForLine(
  offer: OfferDto,
  line: EvaluatedPlan['lines'][number],
  nowMs: number,
): boolean {
  return (
    offer.status === 'CONFIRMED' &&
    offer.routeId === line.routeId &&
    offer.confirmedQtyT === line.qtyT &&
    offer.deliveredPriceCentsPerT === line.deliveredPriceCentsPerT &&
    !isOfferExpired(offer.expiresAt, nowMs)
  );
}

/**
 * Selects non-conflicting confirmation targets across classified candidate plans while
 * strictly enforcing Confirmation Revision Integrity:
 * - Reuses identical (offerId, routeId, qtyT, expectedPriceCentsPerT) lines across plans.
 * - Never overwrites an already-reserved offerId with conflicting qty or price (protects
 *   higher-priority candidate bindings from peer revision bumps!).
 */
function planNonConflictingConfirmations(params: {
  primaryCandidates: EvaluatedPlan[];
  allPlans: EvaluatedPlan[];
  maxExecutableCandidates: number;
}): {
  selectedForConfirmation: EvaluatedPlan[];
  conflictingCandidates: Array<{ plan: EvaluatedPlan; reason: string }>;
  uniqueLinesToConfirm: Array<{
    planKey: string;
    line: EvaluatedPlan['lines'][number];
  }>;
} {
  const { primaryCandidates, allPlans, maxExecutableCandidates } = params;
  const reservedByOfferId = new Map<
    string,
    { routeId: string; qtyT: number; priceCentsPerT: number; ownerPlanKey: string }
  >();
  const selectedForConfirmation: EvaluatedPlan[] = [];
  const conflictingCandidates: Array<{ plan: EvaluatedPlan; reason: string }> = [];
  const seenPlanKeys = new Set<string>();

  const tryReservePlan = (plan: EvaluatedPlan): { ok: true } | { ok: false; reason: string } => {
    for (const line of plan.lines) {
      if (line.supplierId === 'A_MANUAL') continue;
      const existing = reservedByOfferId.get(line.offerId);
      if (
        existing &&
        (existing.routeId !== line.routeId ||
          existing.qtyT !== line.qtyT ||
          existing.priceCentsPerT !== line.deliveredPriceCentsPerT)
      ) {
        return {
          ok: false,
          reason: `Conflicts with higher-priority confirmation on offer ${line.offerId} (${existing.ownerPlanKey} reserved ${existing.qtyT} t @ €${(existing.priceCentsPerT / 100).toFixed(2)}/t vs ${line.qtyT} t @ €${(line.deliveredPriceCentsPerT / 100).toFixed(2)}/t); remains indicative unless explicitly confirmed.`,
        };
      }
    }
    for (const line of plan.lines) {
      if (line.supplierId === 'A_MANUAL') continue;
      if (!reservedByOfferId.has(line.offerId)) {
        reservedByOfferId.set(line.offerId, {
          routeId: line.routeId,
          qtyT: line.qtyT,
          priceCentsPerT: line.deliveredPriceCentsPerT,
          ownerPlanKey: plan.planKey,
        });
      }
    }
    return { ok: true };
  };

  for (const plan of primaryCandidates) {
    if (seenPlanKeys.has(plan.planKey)) continue;
    seenPlanKeys.add(plan.planKey);
    const check = tryReservePlan(plan);
    if (check.ok) {
      selectedForConfirmation.push(plan);
    } else {
      conflictingCandidates.push({ plan, reason: check.reason });
    }
  }

  // If a primary candidate conflicted on a shared offerId (e.g. C1+D1_300_200 needing D1@200t
  // vs higher-priority B1+D1 reserving D1@300t), fill up to maxExecutableCandidates with the
  // lowest-purchase-cost non-conflicting affordable plan (e.g. B1+C1) so the buyer still gets
  // up to 3 ready-to-approve executable cards without overwriting any higher-priority revision!
  if (
    conflictingCandidates.length > 0 &&
    selectedForConfirmation.length < maxExecutableCandidates
  ) {
    const affordableRemaining = allPlans
      .filter(
        (p) =>
          !p.isBenchmark &&
          p.withinBudget &&
          !seenPlanKeys.has(p.planKey) &&
          (p.complianceStatus === undefined || p.complianceStatus === 'PASS'),
      )
      .sort(
        (a, b) =>
          a.landedCostCents - b.landedCostCents ||
          a.downtimeDays - b.downtimeDays ||
          a.economicCostCents - b.economicCostCents ||
          a.planKey.localeCompare(b.planKey),
      );

    for (const plan of affordableRemaining) {
      if (selectedForConfirmation.length >= maxExecutableCandidates) break;
      const check = tryReservePlan(plan);
      if (check.ok) {
        seenPlanKeys.add(plan.planKey);
        selectedForConfirmation.push(plan);
      }
    }
  }

  // Deduplicate identical confirmation lines across selected plans
  const uniqueLinesToConfirm: Array<{ planKey: string; line: EvaluatedPlan['lines'][number] }> = [];
  const seenOfferLineKeys = new Set<string>();
  for (const plan of selectedForConfirmation) {
    for (const line of plan.lines) {
      if (line.supplierId === 'A_MANUAL') continue;
      const key = `${line.offerId}|${line.routeId}|${line.qtyT}|${line.deliveredPriceCentsPerT}`;
      if (seenOfferLineKeys.has(key)) continue;
      seenOfferLineKeys.add(key);
      uniqueLinesToConfirm.push({ planKey: plan.planKey, line });
    }
  }

  return {
    selectedForConfirmation,
    conflictingCandidates,
    uniqueLinesToConfirm,
  };
}

/**
 * Evaluates a candidate plan against live post-confirmation offers and compliance state,
 * building a server-authoritative DecisionCandidateDto.
 * NEVER marks an indicative, expired, over-budget, or non-PASS plan as executable.
 */
function buildValidatedDecisionCandidate(params: {
  plan: EvaluatedPlan;
  categories: PlanCategoryTag[];
  decisionSetId: string;
  revision: number;
  mode: WorkflowMode;
  request: RequestConfig;
  parentOrderId: string | null;
  offersById: ReadonlyMap<string, OfferDto>;
  complianceByOfferId?: Record<string, OfferComplianceSummary>;
  complianceSnapshotHash: string;
  favoriteSupplierIds: SupplierId[];
  nowMs: number;
  fallbackNonExecutableReason?: string;
}): DecisionCandidateDto {
  const {
    plan,
    categories,
    decisionSetId,
    revision,
    mode,
    request,
    parentOrderId,
    offersById,
    complianceByOfferId,
    complianceSnapshotHash,
    favoriteSupplierIds,
    nowMs,
    fallbackNonExecutableReason,
  } = params;

  const candidateId = candidateIdFor(plan.planKey);
  const favoriteSet = new Set<SupplierId>(favoriteSupplierIds);
  const trustedSuppliersMatched: SupplierId[] = [];
  const supplierSet = new Set<SupplierId>();
  const backingOffers: OfferDto[] = [];
  const confirmationBindings: OfferConfirmationBinding[] = [];
  let complianceStatus: ComplianceStatus = 'PASS';
  let executable = true;
  let nonExecutableReason: string | null = null;
  let earliestExpiryMs = Number.POSITIVE_INFINITY;
  let earliestExpiresAt: string | null = null;

  if (!plan.withinBudget) {
    executable = false;
    nonExecutableReason = `Plan exceeds €${(request.budgetCents / 100).toLocaleString('en-US')} budget after revalidation.`;
  }

  for (const line of plan.lines) {
    if (line.supplierId === 'A_MANUAL') continue;
    if (!supplierSet.has(line.supplierId)) {
      supplierSet.add(line.supplierId);
      if (favoriteSet.has(line.supplierId)) {
        trustedSuppliersMatched.push(line.supplierId);
      }
    }
    const offer = offersById.get(line.offerId);
    if (!offer) {
      executable = false;
      nonExecutableReason = `Backing offer "${line.offerId}" not found.`;
      complianceStatus = 'UNRESOLVED';
      continue;
    }
    backingOffers.push(offer);

    if (complianceByOfferId) {
      const comp = complianceByOfferId[offer.id];
      if (!comp) {
        complianceStatus = 'UNRESOLVED';
        executable = false;
        nonExecutableReason = `Deterministic compliance evaluation missing for offer ${offer.id}.`;
      } else if (comp.overallStatus !== 'PASS') {
        complianceStatus = comp.overallStatus;
        executable = false;
        nonExecutableReason = `Compliance status ${comp.overallStatus}: ${comp.summary}`;
      }
    }

    try {
      const expiryMs = parseExpiryTimestampMs(offer.expiresAt);
      if (expiryMs < earliestExpiryMs) {
        earliestExpiryMs = expiryMs;
        earliestExpiresAt = offer.expiresAt;
      }
    } catch {
      executable = false;
      nonExecutableReason = `Invalid quote expiry timestamp on offer ${offer.id}.`;
    }

    if (executable) {
      try {
        const binding = assertPlanLineMatchesConfirmedOffer(offer, line, nowMs);
        confirmationBindings.push(binding);
      } catch (err) {
        executable = false;
        nonExecutableReason =
          fallbackNonExecutableReason ??
          (err instanceof Error ? err.message : 'Offer requires firm supplier confirmation.');
      }
    }
  }

  const offerTermsFingerprint = computeOfferTermsFingerprint(backingOffers);
  const planHash = computeDecisionCandidateHash({
    decisionSetId,
    candidateId,
    revision,
    mode,
    requestId: request.id,
    parentOrderId,
    planKey: plan.planKey,
    landedCostCents: plan.landedCostCents,
    offerTermsFingerprint,
    complianceSnapshotHash,
    complianceStatus,
    lines: plan.lines,
  });

  const resolvedExpiresAt = earliestExpiresAt ?? new Date(nowMs).toISOString();
  const usesFavoriteSupplier = trustedSuppliersMatched.length > 0;

  return {
    candidateId,
    decisionSetId,
    revision,
    planKey: plan.planKey,
    categories,
    plan: {
      ...plan,
      categories,
      complianceStatus,
      usesFavoriteSupplier,
      confirmed: executable && confirmationBindings.length === plan.lines.length,
    },
    confirmationBindings: executable ? confirmationBindings : [],
    offerTermsFingerprint,
    planHash,
    complianceSnapshotHash,
    complianceStatus,
    requiredRole: requiredRoleForCost(plan.landedCostCents, request),
    expiresAt: resolvedExpiresAt,
    executable,
    usesFavoriteSupplier,
    trustedSuppliersMatched,
    nonExecutableReason: executable ? null : nonExecutableReason,
  };
}

/**
 * Single shared workflow orchestration engine powering BOTH disrupted-order recovery (PO #1042)
 * and minimal initial procurement sourcing (CN 72083800) with deterministic compliance screening,
 * bounded A2A evidence retrieval, bounded multi-candidate pre-confirmation with confirmation
 * revision integrity, explicit favorite confirmation, and P0 mid-flight simulated regulatory replay.
 *
 * Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
 */
export function createRecoveryWorkflow(deps: RecoveryWorkflowDeps): RecoveryWorkflowPort {
  const defaultOrderCode = deps.defaultOriginalOrderCode ?? 'PO-1042';
  const defaultLlmMode = deps.llmMode ?? 'REPLAY';
  const nowFn = deps.now ?? (() => new Date());
  const threads = new Map<string, ActiveThreadContext>();
  const inFlightConfirmations = new Set<string>();

  const resolveSupplierProfiles = (): SupplierProfile[] | undefined => {
    if (deps.supplierProfileStore) return deps.supplierProfileStore.listProfiles();
    return deps.supplierProfiles;
  };

  const resolvePreferences = (
    inputPrefs?: BuyerPreferences,
    requestId?: string,
  ): BuyerPreferences => {
    if (inputPrefs) return inputPrefs;
    if (deps.persistence.getBuyerPreferences) {
      return deps.persistence.getBuyerPreferences(requestId);
    }
    const profiles = resolveSupplierProfiles();
    const defaults = profiles
      ? profiles.filter((p) => p.defaultFavorite).map((p) => p.supplierId)
      : [];
    return { favoriteSupplierIds: defaults, trustedOnly: false };
  };

  /**
   * Synchronizes persisted SQLite state (preferences, selectedCandidateId, workflowState, and
   * decisionSet status) into the active thread context so REST mutations (POST /api/preferences,
   * POST /api/runs/:threadId/select-candidate, or HITL commit/reject) are always authoritative.
   */
  const syncLiveThreadStateFromPersistence = (
    threadId: string,
    ctx: ActiveThreadContext,
  ): void => {
    if (deps.persistence.getBuyerPreferences) {
      ctx.preferences = deps.persistence.getBuyerPreferences(ctx.requestId);
    }
    try {
      const liveSnapshot = deps.persistence.buildUiStateSnapshot(threadId);
      if (liveSnapshot.planId === ctx.planId) {
        ctx.workflowState = liveSnapshot.workflowState;
        if (liveSnapshot.preferences) {
          ctx.preferences = liveSnapshot.preferences;
        }
        if (liveSnapshot.decisionSet && ctx.decisionSet) {
          ctx.decisionSet = {
            ...ctx.decisionSet,
            status: liveSnapshot.decisionSet.status,
            selectedCandidateId:
              liveSnapshot.selectedCandidateId ??
              liveSnapshot.decisionSet.selectedCandidateId ??
              ctx.decisionSet.selectedCandidateId,
            favoriteSupplierIds: liveSnapshot.decisionSet.favoriteSupplierIds,
            trustedOnly: liveSnapshot.decisionSet.trustedOnly,
          };
        } else if (liveSnapshot.selectedCandidateId && ctx.decisionSet) {
          ctx.decisionSet = {
            ...ctx.decisionSet,
            selectedCandidateId: liveSnapshot.selectedCandidateId,
          };
        }
      }
    } catch {
      // Best-effort sync when using minimal test stubs
    }
  };

  function makeTimelineEmitter(
    runId: string,
    sink: WorkflowEventSink,
    seqRef: { seq: number },
  ) {
    return (
      step: RecoveryWorkflowState,
      actor: string,
      title: string,
      detail: string,
      status: 'running' | 'done' | 'warn' | 'error',
    ): void => {
      seqRef.seq += 1;
      sink.onTimelineEntry({
        id: `${runId}-tl-${seqRef.seq}`,
        timestamp: nowFn().toISOString(),
        step,
        actor,
        title,
        detail,
        status,
      });
    };
  }

  /**
   * Executes deterministic compliance screening + optional bounded ComplianceAgent A2A evidence
   * retrieval + deterministic validation & re-evaluation, emitting real timeline sub-events.
   */
  async function executeComplianceScreeningPass(params: {
    step: RecoveryWorkflowState;
    runId: string;
    planId: string;
    rfqId: string;
    request: RequestConfig;
    offersById: Map<string, OfferDto>;
    evidenceByOfferId: Map<string, EvidenceDocument[]>;
    activeUpdates: RegulatoryUpdateEvent[];
    targetOfferIds?: string[];
    seenAuditIds: Set<string>;
    sink: WorkflowEventSink;
    emitTimeline: ReturnType<typeof makeTimelineEmitter>;
    nowIso: string;
  }): Promise<{
    outcome: ComplianceEvaluationOutcome;
    llmModeUsed?: 'LIVE' | 'REPLAY';
  }> {
    const engine = deps.complianceEngine!;
    const supplierProfiles = resolveSupplierProfiles();
    const allOffers = [...params.offersById.values()];

    params.emitTimeline(
      params.step,
      'compliance-engine',
      'Compliance screening started',
      `Evaluating ${allOffers.length} offer(s) against CN ${params.request.cnCode} deterministic compliance rules.`,
      'running',
    );

    const initialOutcome = engine.evaluateOffers({
      offers: allOffers,
      request: params.request,
      ...(supplierProfiles ? { supplierProfiles } : {}),
      evidenceByOfferId: recordEvidenceMapToObject(params.evidenceByOfferId),
      activeUpdates: params.activeUpdates,
      nowIso: params.nowIso,
    });

    const targetSet = params.targetOfferIds ? new Set(params.targetOfferIds) : null;
    const offersToScreen = targetSet
      ? allOffers.filter((o) => targetSet.has(o.id))
      : allOffers;

    const missingEvidenceOffers = offersToScreen.filter((o) => {
      const comp = initialOutcome.complianceByOfferId[o.id];
      return (
        comp &&
        (comp.overallStatus === 'EVIDENCE_REQUESTED' || comp.overallStatus === 'REVIEW_REQUIRED') &&
        comp.missingEvidence.length > 0
      );
    });

    const blockedOffers = offersToScreen.filter(
      (o) => initialOutcome.complianceByOfferId[o.id]?.overallStatus === 'BLOCKED',
    );

    for (const blocked of blockedOffers) {
      const comp = initialOutcome.complianceByOfferId[blocked.id]!;
      params.emitTimeline(
        params.step,
        'compliance-engine',
        'Supplier excluded',
        `${blocked.supplierId}/${blocked.routeId} (${blocked.lotId}) excluded (${comp.overallStatus}): ${comp.summary}`,
        'warn',
      );
    }

    let llmModeUsed: 'LIVE' | 'REPLAY' | undefined;
    let finalOutcome = initialOutcome;

    if (missingEvidenceOffers.length > 0 && deps.agents.runComplianceScreening) {
      params.emitTimeline(
        params.step,
        'compliance-engine',
        'Missing evidence identified',
        missingEvidenceOffers
          .map(
            (o) =>
              `${o.supplierId}/${o.routeId}: ${initialOutcome.complianceByOfferId[o.id]!.missingEvidence.join(', ')}`,
          )
          .join('; '),
        'warn',
      );

      params.emitTimeline(
        params.step,
        'compliance-agent',
        'A2A evidence request dispatched',
        `Requesting structured compliance evidence for ${missingEvidenceOffers.map((o) => `${o.supplierId}/${o.routeId}`).join(', ')} via PolicyGateway.`,
        'running',
      );

      const screeningResult = await deps.agents.runComplianceScreening({
        runId: params.runId,
        rfqId: params.rfqId,
        request: params.request,
        offers: offersToScreen,
        complianceByOfferId: initialOutcome.complianceByOfferId,
        gateway: deps.gateway,
      });

      llmModeUsed = screeningResult.mode;
      flushNewGatewayAuditEntries(
        deps.persistence,
        deps.gateway,
        params.runId,
        params.planId,
        params.seenAuditIds,
      );

      params.sink.onToolCall({
        toolName: 'run_compliance_screening',
        args: {
          requestedOfferIds: screeningResult.requestedOfferIds,
          cnCode: params.request.cnCode,
        },
        result: {
          responsesCount: screeningResult.responses.length,
          llmCallsUsed: screeningResult.llmCallsUsed,
          mode: screeningResult.mode,
        },
      });

      for (const resp of screeningResult.responses) {
        const offer = params.offersById.get(resp.offerId);
        if (!offer) continue;

        params.emitTimeline(
          params.step,
          `peer-${resp.supplierId}`,
          'Supplier evidence received',
          `Peer ${resp.supplierId} replied ${resp.decision} with ${resp.evidenceBundle.length} document(s) for lot ${resp.lotId}.`,
          resp.decision === 'PROVIDED' || resp.decision === 'PARTIAL' ? 'done' : 'warn',
        );

        const validation = engine.validateIncomingEvidence({
          offer,
          response: resp,
          nowIso: params.nowIso,
        });

        if (validation.valid && validation.acceptedDocuments.length > 0) {
          const merged = mergeEvidenceDocs(
            params.evidenceByOfferId.get(offer.id) ?? [],
            validation.acceptedDocuments,
          );
          params.evidenceByOfferId.set(offer.id, merged);

          const updatedOffer: OfferDto = {
            ...offer,
            evidenceDocuments: mergeEvidenceDocs(
              offer.evidenceDocuments ?? [],
              validation.acceptedDocuments,
            ),
          };
          params.offersById.set(offer.id, updatedOffer);

          params.emitTimeline(
            params.step,
            'compliance-engine',
            'Evidence validated',
            validation.summary,
            'done',
          );
        } else {
          params.emitTimeline(
            params.step,
            'compliance-engine',
            'Evidence rejected',
            validation.summary,
            'warn',
          );
        }
      }

      // Deterministic re-evaluation with validated lot-bound documents
      finalOutcome = engine.evaluateOffers({
        offers: [...params.offersById.values()],
        request: params.request,
        ...(supplierProfiles ? { supplierProfiles } : {}),
        evidenceByOfferId: recordEvidenceMapToObject(params.evidenceByOfferId),
        activeUpdates: params.activeUpdates,
        nowIso: params.nowIso,
      });
    }

    // Persist compliance summaries onto OfferDtos without altering revisions/confirmations
    const updatedOffers: OfferDto[] = [];
    for (const offer of params.offersById.values()) {
      const comp = finalOutcome.complianceByOfferId[offer.id] ?? null;
      const updatedOffer: OfferDto = {
        ...offer,
        compliance: comp,
      };
      params.offersById.set(offer.id, updatedOffer);
      updatedOffers.push(updatedOffer);
    }
    deps.gateway.registerTrustedOffers(params.runId, updatedOffers);
    deps.persistence.saveOffers(updatedOffers);

    deps.persistence.appendAuditLog({
      runId: params.runId,
      planId: params.planId,
      actorType: 'system',
      actorId: 'compliance-engine',
      eventType: 'COMPLIANCE_SCREENING_COMPLETED',
      summary: `Evaluated ${updatedOffers.length} offer(s); snapshot ${finalOutcome.complianceSnapshotHash.slice(0, 12)}.`,
      redactedPayload: {
        catalogVersion: finalOutcome.catalogMeta.catalogVersion,
        verificationStatus: finalOutcome.catalogMeta.verificationStatus,
        complianceSnapshotHash: finalOutcome.complianceSnapshotHash,
        statuses: Object.fromEntries(
          Object.entries(finalOutcome.complianceByOfferId).map(([id, c]) => [id, c.overallStatus]),
        ),
        alertsCount: finalOutcome.alerts.length,
      },
    });

    return { outcome: finalOutcome, llmModeUsed };
  }

  /**
   * Assembles a validated server-authoritative DecisionSetDto from live post-confirmation offers.
   */
  function assembleDecisionSet(params: {
    decisionSetId: string;
    runId: string;
    revision: number;
    mode: WorkflowMode;
    request: RequestConfig;
    parentOrderId: string | null;
    finalResult: ReturnType<OptimizerPort['evaluateAll']>;
    offersById: ReadonlyMap<string, OfferDto>;
    complianceOutcome: ComplianceEvaluationOutcome | null;
    preferences: BuyerPreferences;
    supplierProfiles?: SupplierProfile[];
    primaryCandidatePlans: EvaluatedPlan[];
    conflictingReasonsByPlanKey: Map<string, string>;
    categoriesByPlanKey: Record<string, PlanCategoryTag[]>;
    preferredSelectedCandidateId?: string | null;
    nowMs: number;
    nowIso: string;
  }): DecisionSetDto {
    const complianceSnapshotHash =
      params.complianceOutcome?.complianceSnapshotHash ?? EMPTY_COMPLIANCE_HASH;
    const complianceCatalogVersion =
      params.complianceOutcome?.catalogMeta.catalogVersion ?? 'v4-frozen-unscreened';
    const complianceByOfferId = params.complianceOutcome?.complianceByOfferId;

    const finalPlanByKey = new Map(
      params.finalResult.allPlans.filter((p) => !p.isBenchmark).map((p) => [p.planKey, p]),
    );
    const finalPlanBySignature = new Map(
      params.finalResult.allPlans
        .filter((p) => !p.isBenchmark)
        .map((p) => [lineAllocationSignature(p), p]),
    );

    const candidates: DecisionCandidateDto[] = [];
    const seenKeys = new Set<string>();
    const seenSignatures = new Set<string>();

    for (const plan of params.primaryCandidatePlans) {
      const livePlan =
        finalPlanByKey.get(plan.planKey) ??
        finalPlanBySignature.get(lineAllocationSignature(plan)) ??
        plan;
      const sig = lineAllocationSignature(livePlan);
      if (seenKeys.has(livePlan.planKey) || seenSignatures.has(sig)) continue;
      seenKeys.add(livePlan.planKey);
      seenSignatures.add(sig);
      const categories =
        params.categoriesByPlanKey[livePlan.planKey] ??
        params.categoriesByPlanKey[plan.planKey] ??
        livePlan.categories ??
        [];
      candidates.push(
        buildValidatedDecisionCandidate({
          plan: livePlan,
          categories,
          decisionSetId: params.decisionSetId,
          revision: params.revision,
          mode: params.mode,
          request: params.request,
          parentOrderId: params.parentOrderId,
          offersById: params.offersById,
          complianceByOfferId,
          complianceSnapshotHash,
          favoriteSupplierIds: params.preferences.favoriteSupplierIds,
          nowMs: params.nowMs,
          fallbackNonExecutableReason:
            params.conflictingReasonsByPlanKey.get(livePlan.planKey) ??
            params.conflictingReasonsByPlanKey.get(plan.planKey),
        }),
      );
    }

    // Surface any unconfirmed / conflicting favorite plans cleanly in indicativeFavorites
    const favoriteSet = new Set<SupplierId>(params.preferences.favoriteSupplierIds);
    const indicativeFavorites: DecisionCandidateDto[] = [];
    for (const plan of params.finalResult.allPlans) {
      const sig = lineAllocationSignature(plan);
      if (plan.isBenchmark || !plan.withinBudget || seenKeys.has(plan.planKey) || seenSignatures.has(sig)) {
        continue;
      }
      const usesFav = plan.lines.some(
        (l) => l.supplierId !== 'A_MANUAL' && favoriteSet.has(l.supplierId),
      );
      if (!usesFav) continue;
      const cand = buildValidatedDecisionCandidate({
        plan,
        categories: params.categoriesByPlanKey[plan.planKey] ?? plan.categories ?? [],
        decisionSetId: params.decisionSetId,
        revision: params.revision,
        mode: params.mode,
        request: params.request,
        parentOrderId: params.parentOrderId,
        offersById: params.offersById,
        complianceByOfferId,
        complianceSnapshotHash,
        favoriteSupplierIds: params.preferences.favoriteSupplierIds,
        nowMs: params.nowMs,
        fallbackNonExecutableReason:
          params.conflictingReasonsByPlanKey.get(plan.planKey) ??
          'Indicative favorite alternative: click Confirm favorite alternative to obtain supplier confirmation.',
      });
      if (!cand.executable) {
        indicativeFavorites.push(cand);
      }
    }

    const recommendedCandidate =
      candidates.find((c) => c.executable && c.categories.includes('RECOMMENDED')) ??
      candidates.find((c) => c.executable) ??
      null;

    const preferredSelected =
      params.preferredSelectedCandidateId
        ? candidates.find(
            (c) => c.candidateId === params.preferredSelectedCandidateId && c.executable,
          ) ?? null
        : null;

    return {
      decisionSetId: params.decisionSetId,
      runId: params.runId,
      revision: params.revision,
      status: 'OPEN',
      selectedCandidateId:
        preferredSelected?.candidateId ?? recommendedCandidate?.candidateId ?? null,
      recommendedCandidateId: recommendedCandidate?.candidateId ?? null,
      committedCandidateId: null,
      complianceCatalogVersion,
      complianceSnapshotHash,
      favoriteSupplierIds: [...params.preferences.favoriteSupplierIds],
      trustedOnly: params.preferences.trustedOnly === true,
      candidates,
      ...(indicativeFavorites.length > 0 ? { indicativeFavorites } : {}),
      updatedAt: params.nowIso,
    };
  }

  async function runWorkflow(input: WorkflowRunInput): Promise<WorkflowRunResult> {
    const mode: WorkflowMode = input.mode;
    const scenarioId: DemoScenarioId =
      input.scenarioId ?? deps.getActiveScenarioId?.() ?? 'v4_frozen';
    const now = nowFn();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const planId = `plan-${input.runId}`;
    const decisionSetId = `ds-${input.runId}`;
    const revision = 1;
    const seenAuditIds = new Set<string>();
    const timelineSeqRef = { seq: 0 };
    let currentState: RecoveryWorkflowState = 'DETECTED';

    const request = deps.persistence.getActiveRequest(input.requestId);
    const supplierProfiles = resolveSupplierProfiles();
    const preferences = resolvePreferences(input.preferences, request.id);
    const complianceActive =
      Boolean(deps.complianceEngine) &&
      (scenarioId !== 'v4_frozen' ||
        (input.scenarioId === undefined && deps.getActiveScenarioId === undefined));

    const rawNotice =
      input.rawNotice ??
      (mode === 'SOURCING'
        ? `Initial sourcing request for ${request.requiredQtyT} t of ${request.materialSpec} (CN ${request.cnCode}).`
        : '');

    const transitionTo = (next: RecoveryWorkflowState): void => {
      assertValidTransition(currentState, next, mode);
      currentState = next;
    };

    const emitTimeline = makeTimelineEmitter(input.runId, input.sink, timelineSeqRef);

    const finalizeNoFeasiblePlan = (params: {
      parentOrderId: string | null;
      diagnosis: DiagnosisOutcome | null;
      noFeasibleReason: string;
      alternatives?: EvaluatedPlan[];
      complianceOutcome?: ComplianceEvaluationOutcome | null;
      metricsExtra?: Record<string, unknown>;
    }): WorkflowRunResult => {
      transitionTo('NO_FEASIBLE_PLAN');
      deps.persistence.upsertRecoveryPlan({
        id: planId,
        runId: input.runId,
        threadId: input.threadId,
        requestId: request.id,
        workflowMode: mode,
        parentOrderId: params.parentOrderId,
        rawNotice,
        diagnosis: params.diagnosis,
        state: 'NO_FEASIBLE_PLAN',
        revision,
        planHash: null,
        offerTermsFingerprint: null,
        pendingInterruptId: null,
        winningPlan: null,
        alternatives: params.alternatives ?? [],
        decisionSet: null,
        selectedCandidateId: null,
        complianceState: toPersistedComplianceState(params.complianceOutcome ?? null, scenarioId),
        metrics: {
          workflowMode: mode,
          llmMode: defaultLlmMode,
          noFeasibleReason: params.noFeasibleReason,
          ...(params.metricsExtra ?? {}),
        },
        expiresAt: null,
      });
      deps.persistence.appendAuditLog({
        runId: input.runId,
        planId,
        actorType: 'system',
        actorId: 'workflow-orchestrator',
        eventType: 'NO_FEASIBLE_PLAN',
        summary: params.noFeasibleReason,
        redactedPayload: {
          workflowMode: mode,
          cnCode: request.cnCode,
          noFeasibleReason: params.noFeasibleReason,
        },
      });
      emitTimeline(
        'NO_FEASIBLE_PLAN',
        'workflow-orchestrator',
        'No feasible plan available',
        params.noFeasibleReason,
        'warn',
      );
      const snapshot = deps.persistence.buildUiStateSnapshot(input.threadId);
      input.sink.onStateSnapshot(snapshot);
      return { state: snapshot, interrupt: null };
    };

    let parentOrderId: string | null = null;
    let diagnosis: DiagnosisOutcome | null = null;

    // -------------------------------------------------------------------------
    // 1. Mode Entry: RECOVERY (DIAGNOSING + Guardrail) vs SOURCING (Direct DISCOVERY)
    // -------------------------------------------------------------------------
    if (mode === 'RECOVERY') {
      transitionTo('DIAGNOSING');
      input.sink.onStepStarted('DIAGNOSING', `Diagnosing incident notice for ${defaultOrderCode}`);
      emitTimeline(
        'DIAGNOSING',
        'recovery-agent',
        'Diagnosing disruption notice',
        `Evaluating incident notice against ${defaultOrderCode} and signed release evidence.`,
        'running',
      );

      const originalOrder = deps.persistence.getOriginalOrder(defaultOrderCode);
      parentOrderId = originalOrder.id;

      let orderForAgent: OrderDto = originalOrder;
      let noticeForAgent = rawNotice;
      if (
        input.clarification &&
        input.clarification.clarificationText.trim().length > 0 &&
        Number.isInteger(input.clarification.confirmedReleasedQtyT) &&
        input.clarification.confirmedReleasedQtyT > 0 &&
        input.clarification.releaseReference.trim().length > 0
      ) {
        orderForAgent = {
          ...originalOrder,
          releaseEvidence: {
            verified: true,
            releasedQtyT: Math.min(input.clarification.confirmedReleasedQtyT, originalOrder.qtyT),
            reference: input.clarification.releaseReference.trim(),
            penaltyCents: originalOrder.releaseEvidence?.penaltyCents ?? 0,
            note: input.clarification.clarificationText.trim(),
          },
        };
        noticeForAgent = `${input.clarification.clarificationText.trim()} (Human confirmed release ${input.clarification.releaseReference.trim()}, ${input.clarification.confirmedReleasedQtyT} t)`;
      }

      diagnosis = await deps.agents.diagnoseIncident({
        rawNotice: noticeForAgent,
        order: orderForAgent,
        request,
      });

      input.sink.onToolCall({
        toolName:
          diagnosis.status === 'DIAGNOSED'
            ? 'record_incident_diagnosis'
            : 'request_human_clarification',
        args: { orderCode: originalOrder.orderCode },
        result: {
          status: diagnosis.status,
          certainty: diagnosis.certainty,
          releasedQtyT: diagnosis.releasedQtyT ?? 0,
        },
      });

      deps.persistence.appendAuditLog({
        runId: input.runId,
        planId,
        actorType: 'agent',
        actorId: 'recovery-agent',
        eventType:
          diagnosis.status === 'DIAGNOSED' ? 'INCIDENT_DIAGNOSED' : 'CLARIFICATION_REQUESTED',
        summary: diagnosis.summary,
        redactedPayload: {
          orderCode: originalOrder.orderCode,
          status: diagnosis.status,
          certainty: diagnosis.certainty,
          missingFields: diagnosis.missingFields ?? [],
        },
      });

      if (diagnosis.status === 'NEEDS_CLARIFICATION') {
        transitionTo('NEEDS_CLARIFICATION');
        input.sink.onStepFinished('DIAGNOSING', diagnosis.summary);
        const interruptId = `int-${input.runId}-clarify`;
        const interrupt: PendingInterruptDto = {
          id: interruptId,
          reason: 'needs_clarification',
          message:
            diagnosis.clarificationQuestion ??
            `Clarification required for ${originalOrder.orderCode} before contacting external suppliers.`,
          planId,
          revision,
          missingFields: diagnosis.missingFields ?? ['verified_release_evidence'],
        };

        deps.persistence.upsertRecoveryPlan({
          id: planId,
          runId: input.runId,
          threadId: input.threadId,
          requestId: request.id,
          workflowMode: 'RECOVERY',
          parentOrderId,
          rawNotice,
          diagnosis,
          state: 'NEEDS_CLARIFICATION',
          revision,
          planHash: null,
          offerTermsFingerprint: null,
          pendingInterruptId: interruptId,
          winningPlan: null,
          alternatives: [],
          decisionSet: null,
          selectedCandidateId: null,
          complianceState: null,
          metrics: {
            workflowMode: 'RECOVERY',
            llmMode: defaultLlmMode,
          },
          expiresAt: null,
        });

        emitTimeline(
          'NEEDS_CLARIFICATION',
          'recovery-agent',
          'Human clarification required',
          interrupt.message,
          'warn',
        );
        const snapshot = deps.persistence.buildUiStateSnapshot(input.threadId);
        input.sink.onStateSnapshot(snapshot);
        return { state: snapshot, interrupt };
      }

      // Confirmed disruption: mark original PO AT_RISK (NEVER auto-cancel it!)
      deps.persistence.markOrderStatus(originalOrder.id, 'AT_RISK', 'agent:recovery-agent');
      emitTimeline('DIAGNOSING', 'recovery-agent', 'Disruption confirmed', diagnosis.summary, 'done');
      input.sink.onStepFinished('DIAGNOSING', diagnosis.summary);
    }

    // -------------------------------------------------------------------------
    // 2. Shared DISCOVERY + Compliance Screening & Autonomous A2A Evidence Loop
    // -------------------------------------------------------------------------
    transitionTo('DISCOVERY');
    input.sink.onStepStarted(
      'DISCOVERY',
      `Sending parallel A2A RFQs for ${request.requiredQtyT} t CN ${request.cnCode}`,
    );
    emitTimeline(
      'DISCOVERY',
      'policy-gateway',
      'Dispatching parallel A2A RFQs',
      `Querying pre-qualified peers (B, C, D) for ${request.requiredQtyT} t CN ${request.cnCode} (max ETA Day ${request.deliveryDeadlineDay}).`,
      'running',
    );

    const discovery = await deps.gateway.discoverAll(
      {
        runId: input.runId,
        request,
        qtyT: request.requiredQtyT,
      },
      input.peerUrls,
    );

    flushNewGatewayAuditEntries(deps.persistence, deps.gateway, input.runId, planId, seenAuditIds);

    input.sink.onToolCall({
      toolName: 'a2a_discover_all',
      args: {
        cnCode: request.cnCode,
        qtyT: request.requiredQtyT,
        maxEtaDay: request.deliveryDeadlineDay,
      },
      result: {
        rfqId: discovery.rfqId,
        offersCount: discovery.offers.length,
        noOfferCount: discovery.noOfferResponses.length,
        errorCount: discovery.errors.length,
      },
    });

    if (discovery.offers.length === 0) {
      const noOfferDetails = discovery.noOfferResponses
        .map(
          (r) =>
            `Peer ${r.supplierId}: ${r.reasonCode}${r.supportedCnCodes.length > 0 ? ` (supports CN ${r.supportedCnCodes.join(', ')})` : ''}`,
        )
        .join('; ');
      const errorDetails = discovery.errors
        .map((e) => `Peer ${e.supplierId}: ${e.error}`)
        .join('; ');
      const noFeasibleReason =
        noOfferDetails.length > 0
          ? `No supplier quotes available for CN ${request.cnCode}: ${noOfferDetails}.`
          : errorDetails.length > 0
            ? `Discovery failed across peers for CN ${request.cnCode}: ${errorDetails}.`
            : `No supplier offers received for CN ${request.cnCode}.`;

      input.sink.onStepFinished('DISCOVERY', noFeasibleReason);
      return finalizeNoFeasiblePlan({
        parentOrderId,
        diagnosis,
        noFeasibleReason,
        metricsExtra: {
          noOfferResponses: discovery.noOfferResponses,
          discoveryErrors: discovery.errors,
        },
      });
    }

    deps.persistence.saveOffers(discovery.offers);
    deps.gateway.registerTrustedOffers(input.runId, discovery.offers);
    const offersById = new Map<string, OfferDto>(discovery.offers.map((o) => [o.id, o]));
    const evidenceByOfferId = new Map<string, EvidenceDocument[]>();

    emitTimeline(
      'DISCOVERY',
      'policy-gateway',
      'Indicative A2A quotes received',
      `Received ${discovery.offers.length} indicative quote option(s) across pre-qualified peers.`,
      'done',
    );

    let activeLlmMode: 'LIVE' | 'REPLAY' = defaultLlmMode;
    let complianceOutcome: ComplianceEvaluationOutcome | null = null;
    const activeUpdates: RegulatoryUpdateEvent[] = [];

    if (complianceActive) {
      const compPass = await executeComplianceScreeningPass({
        step: 'DISCOVERY',
        runId: input.runId,
        planId,
        rfqId: discovery.rfqId,
        request,
        offersById,
        evidenceByOfferId,
        activeUpdates,
        seenAuditIds,
        sink: input.sink,
        emitTimeline,
        nowIso,
      });
      complianceOutcome = compPass.outcome;
      if (compPass.llmModeUsed) activeLlmMode = compPass.llmModeUsed;
    }

    input.sink.onStepFinished(
      'DISCOVERY',
      `Received ${discovery.offers.length} indicative quote option(s)${complianceOutcome ? ' and completed deterministic compliance screening' : ''}`,
    );

    // -------------------------------------------------------------------------
    // 3. Shared OPTIMIZING (Phase 1 deterministic evaluation)
    // -------------------------------------------------------------------------
    transitionTo('OPTIMIZING');
    input.sink.onStepStarted(
      'OPTIMIZING',
      'Evaluating supplier-route combinations, compliance eligibility, CBAM exposure, and 12-day inventory',
    );
    emitTimeline(
      'OPTIMIZING',
      'optimizer',
      'Running deterministic optimization',
      `Evaluating ${offersById.size} indicative offer(s) against €${(request.budgetCents / 100).toLocaleString('en-US')} budget and ${request.requiredQtyT} t demand.`,
      'running',
    );

    const benchmarkForMode: BenchmarkOffer | null = mode === 'RECOVERY' ? deps.benchmarkA : null;
    const evaluateOpts = complianceActive
      ? {
          nowIso,
          complianceByOfferId: complianceOutcome?.complianceByOfferId,
          ...(supplierProfiles ? { supplierProfiles } : {}),
          preferences,
        }
      : undefined;

    const phase1Result = deps.optimizer.evaluateAll(
      [...offersById.values()],
      request,
      benchmarkForMode,
      nowIso,
      evaluateOpts,
    );
    const overBudgetTargets = deps.optimizer.computeInternalBargainTargets(phase1Result, request);

    input.sink.onToolCall({
      toolName: 'evaluate_plans',
      args: {
        mode,
        offersCount: offersById.size,
      },
      result: {
        evaluatedPlans: phase1Result.allPlans.length,
        diagnosticCode: phase1Result.diagnosticCode,
        overBudgetTargets: overBudgetTargets.length,
      },
    });

    emitTimeline(
      'OPTIMIZING',
      'optimizer',
      'Phase 1 optimization complete',
      `Evaluated ${phase1Result.allPlans.length} plan(s) (${phase1Result.diagnosticCode}); ${overBudgetTargets.length} bargaining target(s) identified.`,
      'done',
    );
    input.sink.onStepFinished('OPTIMIZING', `Phase 1 diagnostic: ${phase1Result.diagnosticCode}`);

    if (phase1Result.allPlans.length === 0) {
      return finalizeNoFeasiblePlan({
        parentOrderId,
        diagnosis,
        noFeasibleReason: `No compliant supplier combination can fulfill ${request.requiredQtyT} t by Day ${request.deliveryDeadlineDay} (${phase1Result.diagnosticCode}).`,
        complianceOutcome,
        metricsExtra: {
          diagnosticCode: phase1Result.diagnosticCode,
          offerEvaluations: phase1Result.offerEvaluations ?? [],
        },
      });
    }

    // -------------------------------------------------------------------------
    // 4. Shared BARGAINING (when over-budget continuity targets exist)
    // -------------------------------------------------------------------------
    const recordPeerResponse = (
      resp: PeerQuoteResponse,
      outboundEventType: 'COUNTEROFFER_SENT' | 'CONFIRM_REQUESTED',
    ): void => {
      const existing = offersById.get(resp.offerId);
      if (!existing) return;
      const updated = applyPeerResponseToOffer(
        existing,
        resp,
        outboundEventType,
        nowFn().toISOString(),
      );
      offersById.set(updated.id, updated);
      const priorEv = evidenceByOfferId.get(updated.id);
      if (priorEv) {
        evidenceByOfferId.set(
          updated.id,
          syncValidatedEvidenceRevision(priorEv, updated.id, updated.lotId, updated.revision) ?? priorEv,
        );
      }
      deps.gateway.registerTrustedOffers(input.runId, [updated]);
      deps.persistence.saveOffers([updated]);
    };

    if (overBudgetTargets.length > 0) {
      transitionTo('BARGAINING');
      input.sink.onStepStarted(
        'BARGAINING',
        `Negotiating over ${overBudgetTargets.length} over-budget target(s)`,
      );
      emitTimeline(
        'BARGAINING',
        'negotiation-agent',
        'Autonomous A2A negotiation started',
        `Negotiating non-binding counteroffers on ${overBudgetTargets.map((t) => t.planKey).join(', ')} under PolicyGateway.`,
        'running',
      );

      // Only pass compliant offers (when compliance is active) to BargainingAgent
      const bargainingOffers = complianceActive
        ? [...offersById.values()].filter(
            (o) => complianceOutcome?.complianceByOfferId[o.id]?.overallStatus === 'PASS',
          )
        : [...offersById.values()];

      const bargainResult = await deps.agents.runBargaining({
        runId: input.runId,
        rfqId: discovery.rfqId,
        indicativeOffers: bargainingOffers,
        overBudgetTargets,
        peerUrls: input.peerUrls,
        gateway: deps.gateway,
      });

      activeLlmMode = bargainResult.mode;
      for (const resp of bargainResult.responses) {
        const existing = offersById.get(resp.offerId);
        const outboundType =
          existing?.status === 'COUNTERED' && resp.decision === 'CONFIRMED'
            ? 'CONFIRM_REQUESTED'
            : 'COUNTEROFFER_SENT';
        recordPeerResponse(resp, outboundType);
      }
      flushNewGatewayAuditEntries(deps.persistence, deps.gateway, input.runId, planId, seenAuditIds);

      input.sink.onToolCall({
        toolName: 'run_bargaining',
        args: { targets: overBudgetTargets.map((t) => t.planKey) },
        result: {
          responsesCount: bargainResult.responses.length,
          llmCallsUsed: bargainResult.llmCallsUsed,
          mode: bargainResult.mode,
        },
      });

      emitTimeline(
        'BARGAINING',
        'negotiation-agent',
        'Negotiation round finished',
        `Received ${bargainResult.responses.length} peer response(s) in ${bargainResult.llmCallsUsed} LLM call(s) (${bargainResult.mode}).`,
        'done',
      );
      input.sink.onStepFinished(
        'BARGAINING',
        `Bargaining complete (${bargainResult.responses.length} peer response(s))`,
      );
    }

    // -------------------------------------------------------------------------
    // 5. Shared REVALIDATING + Bounded Multi-Candidate Pre-Confirmation
    // -------------------------------------------------------------------------
    transitionTo('REVALIDATING');
    input.sink.onStepStarted(
      'REVALIDATING',
      'Obtaining route-specific firm confirmations and revalidating 10-term bindings',
    );

    // Refresh compliance evaluation after bargaining (updates offerRevision in compliance summaries)
    if (complianceActive && deps.complianceEngine) {
      complianceOutcome = deps.complianceEngine.evaluateOffers({
        offers: [...offersById.values()],
        request,
        ...(supplierProfiles ? { supplierProfiles } : {}),
        evidenceByOfferId: recordEvidenceMapToObject(evidenceByOfferId),
        activeUpdates,
        nowIso,
      });
    }

    const preConfirmEvaluateOpts = complianceActive
      ? {
          nowIso,
          complianceByOfferId: complianceOutcome?.complianceByOfferId,
          ...(supplierProfiles ? { supplierProfiles } : {}),
          preferences,
        }
      : undefined;

    const preConfirmResult = deps.optimizer.evaluateAll(
      [...offersById.values()],
      request,
      benchmarkForMode,
      nowIso,
      preConfirmEvaluateOpts,
    );

    const candidatePlan =
      preConfirmResult.recommendedPlan ??
      [...preConfirmResult.allPlans]
        .filter((p) => !p.isBenchmark && p.withinBudget)
        .sort((a, b) => {
          if (a.continuity !== b.continuity) return a.continuity ? -1 : 1;
          if (a.economicCostCents !== b.economicCostCents) {
            return a.economicCostCents - b.economicCostCents;
          }
          return a.landedCostCents - b.landedCostCents;
        })[0] ??
      null;

    if (!candidatePlan || !candidatePlan.withinBudget) {
      input.sink.onStepFinished('REVALIDATING', 'No affordable candidate plan available');
      return finalizeNoFeasiblePlan({
        parentOrderId,
        diagnosis,
        noFeasibleReason: `No evaluated plan fits within budget €${(request.budgetCents / 100).toLocaleString('en-US')} (${preConfirmResult.diagnosticCode}).`,
        alternatives: combineEvaluatedPlans(preConfirmResult.benchmarkA, preConfirmResult.allPlans),
        complianceOutcome,
        metricsExtra: {
          llmMode: activeLlmMode,
          diagnosticCode: preConfirmResult.diagnosticCode,
          offerEvaluations: preConfirmResult.offerEvaluations ?? [],
          cbamComparison: preConfirmResult.cbamComparison ?? null,
        },
      });
    }

    const preClassification = classifyCandidatePlans({
      result: preConfirmResult,
      ...(supplierProfiles ? { supplierProfiles } : {}),
      preferences,
      maxDecisionCandidates: complianceActive ? 3 : 1,
    });

    // In legacy V4 mode (complianceEngine not wired), pre-confirm ONLY the single recommendedPlan
    // to preserve frozen V4 shared-lot invariants (e.g. C1 remains INDICATIVE alongside C2).
    // In compliance-aware mode, pre-confirm up to 3 non-conflicting executable candidates!
    const rawCandidatePlans = complianceActive
      ? preClassification.decisionCandidates
      : [candidatePlan];

    const confirmationPlan = planNonConflictingConfirmations({
      primaryCandidates: rawCandidatePlans,
      allPlans: preConfirmResult.allPlans,
      maxExecutableCandidates: complianceActive ? 3 : 1,
    });

    const conflictingReasonsByPlanKey = new Map<string, string>(
      confirmationPlan.conflictingCandidates.map((c) => [c.plan.planKey, c.reason]),
    );

    for (const { planKey, line } of confirmationPlan.uniqueLinesToConfirm) {
      const currentOffer = offersById.get(line.offerId);
      if (!currentOffer) {
        if (planKey === candidatePlan.planKey) {
          input.sink.onStepFinished('REVALIDATING', `Missing backing offer ${line.offerId}`);
          return finalizeNoFeasiblePlan({
            parentOrderId,
            diagnosis,
            noFeasibleReason: `Backing offer "${line.offerId}" for candidate plan ${candidatePlan.planKey} was not found.`,
            alternatives: preConfirmResult.allPlans,
            complianceOutcome,
          });
        }
        continue;
      }

      if (isAlreadyConfirmedForLine(currentOffer, line, nowMs)) {
        continue;
      }

      const isFullLot =
        currentOffer.conditions.requiresFullLotT === line.qtyT ||
        currentOffer.conditions.commitFullLotT === line.qtyT;

      const confirmResp = await deps.gateway.confirmOffer({
        runId: input.runId,
        offerId: currentOffer.id,
        qtyT: line.qtyT,
        expectedPriceCentsPerT: line.deliveredPriceCentsPerT,
        proposedConditions: {
          ...(isFullLot ? { commitFullLotT: line.qtyT } : {}),
          dispatchAfterHumanApproval: true,
          validityMinutes: 15,
        },
        internalRationale: `Mandatory route-specific firm confirmation for candidate plan ${planKey} (${line.routeId}, ${line.qtyT} t).`,
      });

      recordPeerResponse(confirmResp, 'CONFIRM_REQUESTED');

      input.sink.onToolCall({
        toolName: 'request_firm_confirmation',
        args: {
          offerId: currentOffer.id,
          routeId: line.routeId,
          qtyT: line.qtyT,
          expectedPriceCentsPerT: line.deliveredPriceCentsPerT,
        },
        result: {
          decision: confirmResp.decision,
          offerRevision: confirmResp.offerRevision,
          etaDay: confirmResp.etaDay,
        },
      });
    }

    flushNewGatewayAuditEntries(deps.persistence, deps.gateway, input.runId, planId, seenAuditIds);

    // Refresh compliance snapshot hash after confirmation revisions advance
    if (complianceActive && deps.complianceEngine) {
      complianceOutcome = deps.complianceEngine.evaluateOffers({
        offers: [...offersById.values()],
        request,
        ...(supplierProfiles ? { supplierProfiles } : {}),
        evidenceByOfferId: recordEvidenceMapToObject(evidenceByOfferId),
        activeUpdates,
        nowIso,
      });
      const syncedOffers = [...offersById.values()].map((o) => ({
        ...o,
        compliance: complianceOutcome?.complianceByOfferId[o.id] ?? null,
      }));
      for (const o of syncedOffers) offersById.set(o.id, o);
      deps.gateway.registerTrustedOffers(input.runId, syncedOffers);
      deps.persistence.saveOffers(syncedOffers);
    }

    const finalEvaluateOpts = complianceActive
      ? {
          nowIso,
          complianceByOfferId: complianceOutcome?.complianceByOfferId,
          ...(supplierProfiles ? { supplierProfiles } : {}),
          preferences,
        }
      : undefined;

    // Re-evaluate strictly after firm confirmations
    const finalResult = deps.optimizer.evaluateAll(
      [...offersById.values()],
      request,
      benchmarkForMode,
      nowIso,
      finalEvaluateOpts,
    );

    const postClassification = classifyCandidatePlans({
      result: finalResult,
      ...(supplierProfiles ? { supplierProfiles } : {}),
      preferences,
      maxDecisionCandidates: complianceActive ? 3 : 1,
    });

    // Build final candidate list: selected non-conflicting executable plans + any conflicting
    // indicative candidates (up to 3 total when no non-conflicting substitute filled the slot)
    const displayPlans: EvaluatedPlan[] = [...confirmationPlan.selectedForConfirmation];
    for (const conflict of confirmationPlan.conflictingCandidates) {
      if (displayPlans.length >= (complianceActive ? 3 : 1)) break;
      if (!displayPlans.some((p) => p.planKey === conflict.plan.planKey)) {
        displayPlans.push(conflict.plan);
      }
    }

    // Ensure every non-conflicting fallback lowest-cost executable plan carries LOWEST_PURCHASE_COST tag
    const effectiveCategoriesByPlanKey: Record<string, PlanCategoryTag[]> = {
      ...postClassification.categoriesByPlanKey,
    };
    for (const plan of displayPlans) {
      if (!effectiveCategoriesByPlanKey[plan.planKey] || effectiveCategoriesByPlanKey[plan.planKey]!.length === 0) {
        if (plan.planKey === finalResult.recommendedPlan?.planKey) {
          effectiveCategoriesByPlanKey[plan.planKey] = ['RECOMMENDED'];
        } else {
          effectiveCategoriesByPlanKey[plan.planKey] = ['LOWEST_PURCHASE_COST'];
        }
      }
    }

    const decisionSet = assembleDecisionSet({
      decisionSetId,
      runId: input.runId,
      revision,
      mode,
      request,
      parentOrderId,
      finalResult,
      offersById,
      complianceOutcome,
      preferences,
      supplierProfiles,
      primaryCandidatePlans: displayPlans,
      conflictingReasonsByPlanKey,
      categoriesByPlanKey: effectiveCategoriesByPlanKey,
      nowMs,
      nowIso,
    });

    const primaryExecutableCandidate =
      decisionSet.candidates.find((c) => c.candidateId === decisionSet.selectedCandidateId) ??
      decisionSet.candidates.find((c) => c.executable) ??
      null;

    const winningPlan =
      primaryExecutableCandidate?.plan ?? finalResult.recommendedPlan;

    if (!winningPlan || !winningPlan.withinBudget || !winningPlan.confirmed || !primaryExecutableCandidate) {
      const reason = !winningPlan
        ? `No feasible plan remained after firm confirmation (${finalResult.diagnosticCode}).`
        : !winningPlan.confirmed || !primaryExecutableCandidate
          ? `Candidate plan ${winningPlan.planKey} failed mandatory route-specific firm confirmation; indicative quotes cannot enter HITL approval.`
          : `Candidate plan ${winningPlan.planKey} exceeds budget after revalidation.`;
      input.sink.onStepFinished('REVALIDATING', reason);
      return finalizeNoFeasiblePlan({
        parentOrderId,
        diagnosis,
        noFeasibleReason: reason,
        alternatives: combineEvaluatedPlans(finalResult.benchmarkA, finalResult.allPlans),
        complianceOutcome,
        metricsExtra: {
          llmMode: activeLlmMode,
          diagnosticCode: finalResult.diagnosticCode,
          offerEvaluations: finalResult.offerEvaluations ?? [],
          cbamComparison: finalResult.cbamComparison ?? null,
        },
      });
    }

    // Re-verify primary candidate bindings strictly via shared validator
    validateDecisionCandidateBindings(primaryExecutableCandidate, offersById, nowMs);

    const offerTermsFingerprint = primaryExecutableCandidate.offerTermsFingerprint;
    const planHash = primaryExecutableCandidate.planHash;
    const earliestExpiresAt = primaryExecutableCandidate.expiresAt;

    const winningLineSignature = winningPlan.lines
      .map((l) => `${l.supplierId}:${l.routeId}:${l.qtyT}`)
      .sort()
      .join('|');
    const preBargainEquivalent =
      phase1Result.allPlans.find((p) => p.planKey === winningPlan.planKey) ??
      phase1Result.allPlans.find(
        (p) =>
          p.lines
            .map((l) => `${l.supplierId}:${l.routeId}:${l.qtyT}`)
            .sort()
            .join('|') === winningLineSignature,
      );
    const negotiatedSavingsCents = preBargainEquivalent
      ? Math.max(0, preBargainEquivalent.landedCostCents - winningPlan.landedCostCents)
      : 0;

    if (complianceActive) {
      emitTimeline(
        'REVALIDATING',
        'optimizer',
        'Alternatives reevaluated',
        `Prepared ${decisionSet.candidates.filter((c) => c.executable).length} executable candidate(s) (${decisionSet.candidates.map((c) => `${c.planKey}:${c.executable ? 'CONFIRMED' : 'INDICATIVE'}`).join(', ')}).`,
        'done',
      );
    }

    emitTimeline(
      'REVALIDATING',
      'workflow-orchestrator',
      'All 10-term bindings revalidated',
      `${winningPlan.planKey} confirmed at €${(winningPlan.landedCostCents / 100).toLocaleString('en-US')} (${winningPlan.downtimeDays}d downtime, expires ${earliestExpiresAt}).`,
      'done',
    );
    input.sink.onStepFinished(
      'REVALIDATING',
      `Confirmed & bound ${winningPlan.planKey} (hash ${planHash.slice(0, 12)})`,
    );

    // -------------------------------------------------------------------------
    // 6. Shared AWAITING_APPROVAL (AG-UI HITL Interrupt Handoff)
    // -------------------------------------------------------------------------
    transitionTo('AWAITING_APPROVAL');
    input.sink.onStepStarted('AWAITING_APPROVAL', 'Presenting confirmed decision set for HITL approval');

    const requiredRole = primaryExecutableCandidate.requiredRole;
    const interruptId = `int-${input.runId}-r${revision}`;
    const interrupt: PendingInterruptDto = {
      id: interruptId,
      reason: 'hitl_plan_approval',
      message: `Approve ${winningPlan.planKey} (€${(winningPlan.landedCostCents / 100).toLocaleString('en-US')}) — requires ${requiredRole}.`,
      planId,
      revision,
      planHash,
      requiredRole,
      landedCostCents: winningPlan.landedCostCents,
      expiresAt: earliestExpiresAt,
      decisionSetId,
      selectedCandidateId: decisionSet.selectedCandidateId ?? undefined,
      complianceSnapshotHash: decisionSet.complianceSnapshotHash,
    };

    deps.persistence.upsertRecoveryPlan({
      id: planId,
      runId: input.runId,
      threadId: input.threadId,
      requestId: request.id,
      workflowMode: mode,
      parentOrderId,
      rawNotice,
      diagnosis,
      state: 'AWAITING_APPROVAL',
      revision,
      planHash,
      offerTermsFingerprint,
      pendingInterruptId: interruptId,
      winningPlan,
      alternatives: combineEvaluatedPlans(finalResult.benchmarkA, finalResult.allPlans),
      decisionSet,
      selectedCandidateId: decisionSet.selectedCandidateId,
      complianceState: toPersistedComplianceState(complianceOutcome, scenarioId),
      metrics: {
        workflowMode: mode,
        llmMode: activeLlmMode,
        negotiatedSavingsCents,
        netEconomicBenefitVsACents: winningPlan.netBenefitVsBenchmarkCents,
        offerEvaluations: finalResult.offerEvaluations ?? [],
        cbamComparison: finalResult.cbamComparison ?? null,
        noFeasibleReason: null,
        requiredRole,
      },
      expiresAt: earliestExpiresAt,
    });

    deps.persistence.appendAuditLog({
      runId: input.runId,
      planId,
      actorType: 'agent',
      actorId: 'workflow-orchestrator',
      eventType: 'PLAN_READY_FOR_HITL',
      summary: `Plan ${winningPlan.planKey} rev ${revision} bound and queued for ${requiredRole} approval (${decisionSet.candidates.filter((c) => c.executable).length} executable candidate(s)).`,
      redactedPayload: {
        workflowMode: mode,
        planId,
        decisionSetId,
        selectedCandidateId: decisionSet.selectedCandidateId,
        revision,
        planHash,
        offerTermsFingerprint,
        complianceSnapshotHash: decisionSet.complianceSnapshotHash,
        landedCostCents: winningPlan.landedCostCents,
        negotiatedSavingsCents,
        requiredRole,
        expiresAt: earliestExpiresAt,
      },
    });

    if (complianceActive) {
      emitTimeline(
        'AWAITING_APPROVAL',
        'workflow-orchestrator',
        'Decision set ready',
        `Decision set ${decisionSetId} rev ${revision} ready with ${decisionSet.candidates.filter((c) => c.executable).length} executable candidate(s).`,
        'done',
      );
    }

    emitTimeline(
      'AWAITING_APPROVAL',
      'workflow-orchestrator',
      'Awaiting human HITL approval',
      interrupt.message,
      'running',
    );

    // Store active thread context for explicit confirmCandidate & mid-flight replayRegulatoryUpdate
    threads.set(input.threadId, {
      runId: input.runId,
      planId,
      decisionSetId,
      rfqId: discovery.rfqId,
      mode,
      scenarioId,
      requestId: request.id,
      parentOrderId,
      rawNotice,
      diagnosis,
      revision,
      workflowState: 'AWAITING_APPROVAL',
      activeLlmMode,
      negotiatedSavingsCents,
      phase1Plans: phase1Result.allPlans,
      offersById,
      evidenceByOfferId,
      complianceOutcome,
      activeUpdates,
      decisionSet,
      preferences,
      seenAuditIds,
    });

    const snapshot = deps.persistence.buildUiStateSnapshot(input.threadId);
    input.sink.onStateSnapshot(snapshot);
    input.sink.onStepFinished('AWAITING_APPROVAL', `Interrupt ${interruptId} emitted`);

    return { state: snapshot, interrupt };
  }

  /**
   * Explicit user-triggered "Confirm favorite alternative" action.
   * NEVER runs automatically on favorite toggle; guards against concurrent runs, confirms only
   * unconfirmed lines of the requested eligible indicative candidate, preserves unaffected valid
   * candidates, demotes any conflicting sibling instead of publishing stale bindings, and bumps revision.
   */
  async function confirmCandidate(
    input: WorkflowConfirmCandidateInput,
  ): Promise<WorkflowActionResult> {
    if (inFlightConfirmations.has(input.threadId)) {
      const state = deps.persistence.buildUiStateSnapshot(input.threadId);
      return {
        state,
        interrupt: null,
        status: 'REJECTED',
        summary: `CONFIRMATION_IN_FLIGHT: another confirmation is already running on thread "${input.threadId}".`,
      };
    }

    inFlightConfirmations.add(input.threadId);
    try {
      const ctx = threads.get(input.threadId);
      const sink = input.sink ?? NOOP_SINK;
      const seqRef = { seq: 1000 };

      if (ctx) {
        syncLiveThreadStateFromPersistence(input.threadId, ctx);
      }

      if (
        !ctx ||
        !ctx.decisionSet ||
        ctx.decisionSet.status !== 'OPEN' ||
        ctx.workflowState !== 'AWAITING_APPROVAL'
      ) {
        const state = deps.persistence.buildUiStateSnapshot(input.threadId);
        return {
          state,
          interrupt: null,
          status: 'REJECTED',
          summary: `NO_OPEN_DECISION_SET: thread "${input.threadId}" is not awaiting approval with an open decision set.`,
        };
      }

      if (input.expectedRevision !== ctx.revision) {
        const state = deps.persistence.buildUiStateSnapshot(input.threadId);
        return {
          state,
          interrupt: null,
          status: 'REJECTED',
          summary: `REVISION_MISMATCH: expected revision ${input.expectedRevision}, active revision is ${ctx.revision}.`,
        };
      }

      const allKnownCandidates = [
        ...ctx.decisionSet.candidates,
        ...(ctx.decisionSet.indicativeFavorites ?? []),
      ];
      const target = allKnownCandidates.find(
        (c) => c.candidateId === input.candidateId || c.planKey === input.candidateId,
      );

      if (!target) {
        const state = deps.persistence.buildUiStateSnapshot(input.threadId);
        return {
          state,
          interrupt: null,
          status: 'REJECTED',
          summary: `CANDIDATE_NOT_FOUND: candidate "${input.candidateId}" is not present in decision set ${ctx.decisionSetId}.`,
        };
      }

      const now = nowFn();
      const nowMs = now.getTime();
      const nowIso = now.toISOString();

      if (target.executable) {
        try {
          validateDecisionCandidateBindings(target, ctx.offersById, nowMs);
          const state = deps.persistence.buildUiStateSnapshot(input.threadId);
          return {
            state,
            interrupt: null,
            status: 'NO_CHANGE',
            summary: `Candidate ${target.planKey} is already confirmed and valid.`,
            complianceStatus: target.complianceStatus,
          };
        } catch {
          // Existing binding expired or drifted; proceed to re-confirm
        }
      }

      // Hard compliance gate: never confirm a candidate whose backing offers are non-PASS
      if (ctx.complianceOutcome) {
        for (const line of target.plan.lines) {
          if (line.supplierId === 'A_MANUAL') continue;
          const comp = ctx.complianceOutcome.complianceByOfferId[line.offerId];
          if (!comp || comp.overallStatus !== 'PASS') {
            const state = deps.persistence.buildUiStateSnapshot(input.threadId);
            return {
              state,
              interrupt: null,
              status: 'REJECTED',
              summary: `COMPLIANCE_BLOCKED: cannot confirm ${target.planKey} because offer ${line.offerId} has status ${comp?.overallStatus ?? 'UNRESOLVED'}.`,
              complianceStatus: comp?.overallStatus ?? 'UNRESOLVED',
            };
          }
        }
      }

      const emitTimeline = makeTimelineEmitter(ctx.runId, sink, seqRef);
      assertValidTransition(ctx.workflowState, 'REVALIDATING', ctx.mode);
      ctx.workflowState = 'REVALIDATING';
      sink.onStepStarted('REVALIDATING', `Confirming candidate ${target.planKey} on user request`);
      emitTimeline(
        'REVALIDATING',
        input.actorId,
        'Confirming favorite alternative',
        `Requesting firm supplier confirmation for ${target.planKey} while preserving unaffected valid candidates.`,
        'running',
      );

      const request = deps.persistence.getActiveRequest(ctx.requestId);
      const supplierProfiles = resolveSupplierProfiles();
      const benchmarkForMode = ctx.mode === 'RECOVERY' ? deps.benchmarkA : null;
      let confirmationFailedReason: string | null = null;

      for (const line of target.plan.lines) {
        if (line.supplierId === 'A_MANUAL') continue;
        const currentOffer = ctx.offersById.get(line.offerId);
        if (!currentOffer) {
          confirmationFailedReason = `Backing offer ${line.offerId} is unavailable.`;
          break;
        }
        if (isAlreadyConfirmedForLine(currentOffer, line, nowMs)) {
          continue;
        }

        const isFullLot =
          currentOffer.conditions.requiresFullLotT === line.qtyT ||
          currentOffer.conditions.commitFullLotT === line.qtyT;

        try {
          const resp = await deps.gateway.confirmOffer({
            runId: ctx.runId,
            offerId: currentOffer.id,
            qtyT: line.qtyT,
            expectedPriceCentsPerT: line.deliveredPriceCentsPerT,
            proposedConditions: {
              ...(isFullLot ? { commitFullLotT: line.qtyT } : {}),
              dispatchAfterHumanApproval: true,
              validityMinutes: 15,
            },
            internalRationale: `Explicit buyer confirmation of alternative ${target.planKey} (${line.routeId}, ${line.qtyT} t) requested by ${input.actorId}.`,
          });

          const updatedOffer = applyPeerResponseToOffer(
            currentOffer,
            resp,
            'CONFIRM_REQUESTED',
            nowFn().toISOString(),
          );
          ctx.offersById.set(updatedOffer.id, updatedOffer);
          const priorEv = ctx.evidenceByOfferId.get(updatedOffer.id);
          if (priorEv) {
            ctx.evidenceByOfferId.set(
              updatedOffer.id,
              syncValidatedEvidenceRevision(
                priorEv,
                updatedOffer.id,
                updatedOffer.lotId,
                updatedOffer.revision,
              ) ?? priorEv,
            );
          }
          deps.gateway.registerTrustedOffers(ctx.runId, [updatedOffer]);
          deps.persistence.saveOffers([updatedOffer]);

          if (resp.decision !== 'CONFIRMED') {
            confirmationFailedReason = `Supplier ${resp.supplierId} replied ${resp.decision} for ${line.routeId} (${line.qtyT} t).`;
            break;
          }
        } catch (err) {
          confirmationFailedReason =
            err instanceof Error ? err.message : 'Supplier confirmation call failed.';
          break;
        }
      }

      flushNewGatewayAuditEntries(
        deps.persistence,
        deps.gateway,
        ctx.runId,
        ctx.planId,
        ctx.seenAuditIds,
      );

      // Refresh compliance snapshot with updated offer revisions
      if (deps.complianceEngine) {
        ctx.complianceOutcome = deps.complianceEngine.evaluateOffers({
          offers: [...ctx.offersById.values()],
          request,
          ...(supplierProfiles ? { supplierProfiles } : {}),
          evidenceByOfferId: recordEvidenceMapToObject(ctx.evidenceByOfferId),
          activeUpdates: ctx.activeUpdates,
          nowIso,
        });
      }

      const evalOpts = deps.complianceEngine
        ? {
            nowIso,
            complianceByOfferId: ctx.complianceOutcome?.complianceByOfferId,
            ...(supplierProfiles ? { supplierProfiles } : {}),
            preferences: ctx.preferences,
          }
        : undefined;

      const reeval = deps.optimizer.evaluateAll(
        [...ctx.offersById.values()],
        request,
        benchmarkForMode,
        nowIso,
        evalOpts,
      );

      const postClassification = classifyCandidatePlans({
        result: reeval,
        ...(supplierProfiles ? { supplierProfiles } : {}),
        preferences: ctx.preferences,
        maxDecisionCandidates: 3,
      });

      // Build combined candidate list preserving unaffected valid candidates + target candidate
      const targetSig = lineAllocationSignature(target.plan);
      const existingPlans = ctx.decisionSet.candidates.map(
        (c) =>
          reeval.allPlans.find((p) => p.planKey === c.planKey) ??
          reeval.allPlans.find(
            (p) => lineAllocationSignature(p) === lineAllocationSignature(c.plan),
          ) ??
          c.plan,
      );
      const targetLivePlan =
        reeval.allPlans.find((p) => p.planKey === target.planKey) ??
        reeval.allPlans.find((p) => lineAllocationSignature(p) === targetSig) ??
        target.plan;
      const orderedPlans: EvaluatedPlan[] = existingPlans.some(
        (p) =>
          p.planKey === targetLivePlan.planKey ||
          lineAllocationSignature(p) === targetSig,
      )
        ? existingPlans
        : [targetLivePlan, ...existingPlans].slice(0, 3);

      // Re-check target candidate validity
      const nextRevision = confirmationFailedReason ? ctx.revision : ctx.revision + 1;
      const tempDecisionSet = assembleDecisionSet({
        decisionSetId: ctx.decisionSetId,
        runId: ctx.runId,
        revision: nextRevision,
        mode: ctx.mode,
        request,
        parentOrderId: ctx.parentOrderId,
        finalResult: reeval,
        offersById: ctx.offersById,
        complianceOutcome: ctx.complianceOutcome,
        preferences: ctx.preferences,
        supplierProfiles,
        primaryCandidatePlans: orderedPlans,
        conflictingReasonsByPlanKey: new Map(),
        categoriesByPlanKey: postClassification.categoriesByPlanKey,
        preferredSelectedCandidateId: confirmationFailedReason
          ? ctx.decisionSet.selectedCandidateId
          : candidateIdFor(targetLivePlan.planKey),
        nowMs,
        nowIso,
      });

      const validatedTarget = tempDecisionSet.candidates.find(
        (c) =>
          c.candidateId === target.candidateId ||
          c.planKey === target.planKey ||
          lineAllocationSignature(c.plan) === targetSig,
      );

      assertValidTransition(ctx.workflowState, 'AWAITING_APPROVAL', ctx.mode);
      ctx.workflowState = 'AWAITING_APPROVAL';

      if (confirmationFailedReason || !validatedTarget || !validatedTarget.executable) {
        const failureSummary =
          confirmationFailedReason ??
          validatedTarget?.nonExecutableReason ??
          `Candidate ${target.planKey} failed confirmation validation; unaffected valid candidates preserved.`;
        emitTimeline(
          'AWAITING_APPROVAL',
          'workflow-orchestrator',
          'Favorite confirmation failed',
          failureSummary,
          'warn',
        );
        sink.onStepFinished('REVALIDATING', failureSummary);
        const state = deps.persistence.buildUiStateSnapshot(input.threadId);
        return {
          state,
          interrupt: null,
          status: 'REJECTED',
          summary: failureSummary,
          complianceStatus: validatedTarget?.complianceStatus,
        };
      }

      // Target confirmed cleanly -> bump revision, invalidate stale previous approval, persist!
      ctx.revision = nextRevision;
      ctx.decisionSet = tempDecisionSet;

      const selectedCandidate =
        tempDecisionSet.candidates.find(
          (c) => c.candidateId === tempDecisionSet.selectedCandidateId,
        ) ?? validatedTarget;
      const interruptId = `int-${ctx.runId}-r${ctx.revision}`;
      const interrupt: PendingInterruptDto = {
        id: interruptId,
        reason: 'hitl_plan_approval',
        message: `Approve ${selectedCandidate.planKey} (€${(selectedCandidate.plan.landedCostCents / 100).toLocaleString('en-US')}) — rev ${ctx.revision}, requires ${selectedCandidate.requiredRole}.`,
        planId: ctx.planId,
        revision: ctx.revision,
        planHash: selectedCandidate.planHash,
        requiredRole: selectedCandidate.requiredRole,
        landedCostCents: selectedCandidate.plan.landedCostCents,
        expiresAt: selectedCandidate.expiresAt,
        decisionSetId: ctx.decisionSetId,
        selectedCandidateId: selectedCandidate.candidateId,
        complianceSnapshotHash: tempDecisionSet.complianceSnapshotHash,
      };

      deps.persistence.upsertRecoveryPlan({
        id: ctx.planId,
        runId: ctx.runId,
        threadId: input.threadId,
        requestId: request.id,
        workflowMode: ctx.mode,
        parentOrderId: ctx.parentOrderId,
        rawNotice: ctx.rawNotice,
        diagnosis: ctx.diagnosis,
        state: 'AWAITING_APPROVAL',
        revision: ctx.revision,
        planHash: selectedCandidate.planHash,
        offerTermsFingerprint: selectedCandidate.offerTermsFingerprint,
        pendingInterruptId: interruptId,
        winningPlan: selectedCandidate.plan,
        alternatives: combineEvaluatedPlans(reeval.benchmarkA, reeval.allPlans),
        decisionSet: tempDecisionSet,
        selectedCandidateId: selectedCandidate.candidateId,
        complianceState: toPersistedComplianceState(ctx.complianceOutcome, ctx.scenarioId),
        metrics: {
          workflowMode: ctx.mode,
          llmMode: ctx.activeLlmMode,
          negotiatedSavingsCents: ctx.negotiatedSavingsCents,
          netEconomicBenefitVsACents: selectedCandidate.plan.netBenefitVsBenchmarkCents,
          offerEvaluations: reeval.offerEvaluations ?? [],
          cbamComparison: reeval.cbamComparison ?? null,
          noFeasibleReason: null,
          requiredRole: selectedCandidate.requiredRole,
        },
        expiresAt: selectedCandidate.expiresAt,
      });

      deps.persistence.appendAuditLog({
        runId: ctx.runId,
        planId: ctx.planId,
        actorType: 'user',
        actorId: input.actorId,
        eventType: 'FAVORITE_CANDIDATE_CONFIRMED',
        summary: `Confirmed alternative ${validatedTarget.planKey}; bumped decision set ${ctx.decisionSetId} to rev ${ctx.revision}.`,
        redactedPayload: {
          candidateId: validatedTarget.candidateId,
          planKey: validatedTarget.planKey,
          revision: ctx.revision,
          planHash: validatedTarget.planHash,
          executableCandidates: tempDecisionSet.candidates
            .filter((c) => c.executable)
            .map((c) => c.planKey),
        },
      });

      emitTimeline(
        'AWAITING_APPROVAL',
        'workflow-orchestrator',
        'Decision set ready',
        `Confirmed ${validatedTarget.planKey} at rev ${ctx.revision}; prior approval revision invalidated.`,
        'done',
      );
      sink.onStepFinished('REVALIDATING', `Candidate ${validatedTarget.planKey} confirmed (rev ${ctx.revision})`);

      const snapshot = deps.persistence.buildUiStateSnapshot(input.threadId);
      sink.onStateSnapshot(snapshot);

      return {
        state: snapshot,
        interrupt,
        status: 'UPDATED',
        summary: `Confirmed ${validatedTarget.planKey} and published revised decision set (rev ${ctx.revision}).`,
        complianceStatus: 'PASS',
      };
    } finally {
      inFlightConfirmations.delete(input.threadId);
    }
  }

  /**
   * Mid-flight P0 simulated regulatory update replay.
   * Explicitly tagged `simulated: true`; atomically bumps revision to invalidate stale approvals,
   * requests supplemental A2A evidence ONLY for affected offers while reusing unaffected offers,
   * re-evaluates compliance & plans deterministically, and publishes a revised decision set.
   */
  async function replayRegulatoryUpdate(
    input: WorkflowRegulatoryReplayInput,
  ): Promise<WorkflowActionResult> {
    const ctx = threads.get(input.threadId);
    const sink = input.sink ?? NOOP_SINK;
    const seqRef = { seq: 2000 };

    if (!deps.complianceEngine) {
      const state = deps.persistence.buildUiStateSnapshot(input.threadId);
      return {
        state,
        interrupt: null,
        status: 'REJECTED',
        summary: 'COMPLIANCE_ENGINE_UNAVAILABLE: cannot replay regulatory update without compliance engine.',
      };
    }

    if (ctx) {
      syncLiveThreadStateFromPersistence(input.threadId, ctx);
    }

    if (
      !ctx ||
      ctx.workflowState !== 'AWAITING_APPROVAL' ||
      !ctx.decisionSet ||
      ctx.decisionSet.status !== 'OPEN'
    ) {
      const state = deps.persistence.buildUiStateSnapshot(input.threadId);
      return {
        state,
        interrupt: null,
        status: 'REJECTED',
        summary: `NO_ACTIVE_APPROVAL_STATE: thread "${input.threadId}" is not in AWAITING_APPROVAL.`,
      };
    }

    const availableUpdates = deps.regulatoryUpdates ?? loadRegulatoryReplayUpdates();
    const update = input.updateId
      ? availableUpdates.find((u) => u.updateId === input.updateId)
      : availableUpdates[0];

    if (!update) {
      const state = deps.persistence.buildUiStateSnapshot(input.threadId);
      return {
        state,
        interrupt: null,
        status: 'REJECTED',
        summary: `REGULATORY_UPDATE_NOT_FOUND: updateId "${String(input.updateId)}" not found.`,
      };
    }

    const now = nowFn();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const request = deps.persistence.getActiveRequest(ctx.requestId);
    const supplierProfiles = resolveSupplierProfiles();
    const benchmarkForMode = ctx.mode === 'RECOVERY' ? deps.benchmarkA : null;
    const emitTimeline = makeTimelineEmitter(ctx.runId, sink, seqRef);

    assertValidTransition(ctx.workflowState, 'REVALIDATING', ctx.mode);
    ctx.workflowState = 'REVALIDATING';
    sink.onStepStarted(
      'REVALIDATING',
      `Replaying SIMULATED regulatory update ${update.updateId}`,
    );

    emitTimeline(
      'REVALIDATING',
      'compliance-engine',
      'Simulated regulatory update replayed',
      `[SIMULATED] ${update.label} (${update.updateId}): ${update.invalidationReason}`,
      'warn',
    );

    // Step 1: Apply simulated update & IMMEDIATELY bump revision to invalidate stale approval
    const updateResult = deps.complianceEngine.applyRegulatoryUpdate({
      update,
      offers: [...ctx.offersById.values()],
      request,
      ...(supplierProfiles ? { supplierProfiles } : {}),
      evidenceByOfferId: recordEvidenceMapToObject(ctx.evidenceByOfferId),
      priorActiveUpdates: ctx.activeUpdates,
      nowIso,
    });

    if (!ctx.activeUpdates.some((u) => u.updateId === update.updateId)) {
      ctx.activeUpdates.push(update);
    }
    ctx.complianceOutcome = updateResult;
    const invalidatedRevision = ctx.revision;
    ctx.revision += 1;

    // Persist invalidated REVALIDATING checkpoint immediately so stale rev approvals fail atomically
    deps.persistence.upsertRecoveryPlan({
      id: ctx.planId,
      runId: ctx.runId,
      threadId: input.threadId,
      requestId: request.id,
      workflowMode: ctx.mode,
      parentOrderId: ctx.parentOrderId,
      rawNotice: ctx.rawNotice,
      diagnosis: ctx.diagnosis,
      state: 'REVALIDATING',
      revision: ctx.revision,
      planHash: null,
      offerTermsFingerprint: null,
      pendingInterruptId: null,
      winningPlan: null,
      alternatives: [],
      decisionSet: {
        ...ctx.decisionSet,
        revision: ctx.revision,
        status: 'SUPERSEDED',
        complianceSnapshotHash: updateResult.complianceSnapshotHash,
        updatedAt: nowIso,
      },
      selectedCandidateId: null,
      complianceState: toPersistedComplianceState(updateResult, ctx.scenarioId),
      metrics: {
        workflowMode: ctx.mode,
        llmMode: ctx.activeLlmMode,
        negotiatedSavingsCents: ctx.negotiatedSavingsCents,
        invalidatedRevision,
        replayedUpdateId: update.updateId,
        simulatedReplay: update.simulated,
      },
      expiresAt: null,
    });

    deps.persistence.appendAuditLog({
      runId: ctx.runId,
      planId: ctx.planId,
      actorType: 'user',
      actorId: input.actorId,
      eventType: 'REGULATORY_REPLAY_APPLIED',
      summary: `[SIMULATED] Applied ${update.updateId}; invalidated rev ${invalidatedRevision} -> rev ${ctx.revision}; affected offers: ${updateResult.affectedOfferIds.join(', ') || 'none'}.`,
      redactedPayload: {
        updateId: update.updateId,
        simulated: update.simulated,
        invalidatedRevision,
        newRevision: ctx.revision,
        affectedOfferIds: updateResult.affectedOfferIds,
        affectedSupplierIds: updateResult.affectedSupplierIds,
        complianceSnapshotHash: updateResult.complianceSnapshotHash,
      },
    });

    // Step 2: Autonomous A2A supplemental evidence retrieval ONLY for affected offers (reuse unaffected!)
    if (updateResult.affectedOfferIds.length > 0) {
      const compPass = await executeComplianceScreeningPass({
        step: 'REVALIDATING',
        runId: ctx.runId,
        planId: ctx.planId,
        rfqId: ctx.rfqId,
        request,
        offersById: ctx.offersById,
        evidenceByOfferId: ctx.evidenceByOfferId,
        activeUpdates: ctx.activeUpdates,
        targetOfferIds: updateResult.affectedOfferIds,
        seenAuditIds: ctx.seenAuditIds,
        sink,
        emitTimeline,
        nowIso,
      });
      ctx.complianceOutcome = compPass.outcome;
      if (compPass.llmModeUsed) ctx.activeLlmMode = compPass.llmModeUsed;
    }

    // Step 3: Re-evaluate plans & rebuild revised DecisionSetDto
    const finalCompliance = ctx.complianceOutcome!;
    const reeval = deps.optimizer.evaluateAll(
      [...ctx.offersById.values()],
      request,
      benchmarkForMode,
      nowIso,
      {
        nowIso,
        complianceByOfferId: finalCompliance.complianceByOfferId,
        ...(supplierProfiles ? { supplierProfiles } : {}),
        preferences: ctx.preferences,
      },
    );

    const postClassification = classifyCandidatePlans({
      result: reeval,
      ...(supplierProfiles ? { supplierProfiles } : {}),
      preferences: ctx.preferences,
      maxDecisionCandidates: 3,
    });

    // Preserve previous executable plans that remain compliant + any newly ranked plans
    const candidatePlans: EvaluatedPlan[] = [];
    const seenPlanKeys = new Set<string>();
    for (const plan of postClassification.decisionCandidates) {
      if (!seenPlanKeys.has(plan.planKey)) {
        seenPlanKeys.add(plan.planKey);
        candidatePlans.push(plan);
      }
    }
    for (const prevCand of ctx.decisionSet.candidates) {
      const livePlan = reeval.allPlans.find((p) => p.planKey === prevCand.planKey);
      if (livePlan && livePlan.withinBudget && !seenPlanKeys.has(livePlan.planKey) && candidatePlans.length < 3) {
        seenPlanKeys.add(livePlan.planKey);
        candidatePlans.push(livePlan);
      }
    }

    const revisedDecisionSet = assembleDecisionSet({
      decisionSetId: ctx.decisionSetId,
      runId: ctx.runId,
      revision: ctx.revision,
      mode: ctx.mode,
      request,
      parentOrderId: ctx.parentOrderId,
      finalResult: reeval,
      offersById: ctx.offersById,
      complianceOutcome: finalCompliance,
      preferences: ctx.preferences,
      supplierProfiles,
      primaryCandidatePlans: candidatePlans,
      conflictingReasonsByPlanKey: new Map(),
      categoriesByPlanKey: postClassification.categoriesByPlanKey,
      preferredSelectedCandidateId: ctx.decisionSet.selectedCandidateId,
      nowMs,
      nowIso,
    });

    const primaryExecutable =
      revisedDecisionSet.candidates.find(
        (c) => c.candidateId === revisedDecisionSet.selectedCandidateId && c.executable,
      ) ??
      revisedDecisionSet.candidates.find((c) => c.executable) ??
      null;

    if (!primaryExecutable) {
      assertValidTransition(ctx.workflowState, 'NO_FEASIBLE_PLAN', ctx.mode);
      ctx.workflowState = 'NO_FEASIBLE_PLAN';
      ctx.decisionSet = { ...revisedDecisionSet, status: 'SUPERSEDED' };
      const reason = `After simulated regulatory replay (${update.updateId}), no compliant executable candidate remained within budget.`;
      deps.persistence.upsertRecoveryPlan({
        id: ctx.planId,
        runId: ctx.runId,
        threadId: input.threadId,
        requestId: request.id,
        workflowMode: ctx.mode,
        parentOrderId: ctx.parentOrderId,
        rawNotice: ctx.rawNotice,
        diagnosis: ctx.diagnosis,
        state: 'NO_FEASIBLE_PLAN',
        revision: ctx.revision,
        planHash: null,
        offerTermsFingerprint: null,
        pendingInterruptId: null,
        winningPlan: null,
        alternatives: combineEvaluatedPlans(reeval.benchmarkA, reeval.allPlans),
        decisionSet: ctx.decisionSet,
        selectedCandidateId: null,
        complianceState: toPersistedComplianceState(finalCompliance, ctx.scenarioId),
        metrics: {
          workflowMode: ctx.mode,
          llmMode: ctx.activeLlmMode,
          noFeasibleReason: reason,
          replayedUpdateId: update.updateId,
          simulatedReplay: update.simulated,
        },
        expiresAt: null,
      });
      emitTimeline('NO_FEASIBLE_PLAN', 'compliance-engine', 'No feasible plan after replay', reason, 'warn');
      sink.onStepFinished('REVALIDATING', reason);
      const snapshot = deps.persistence.buildUiStateSnapshot(input.threadId);
      sink.onStateSnapshot(snapshot);
      return {
        state: snapshot,
        interrupt: null,
        status: 'UPDATED',
        summary: reason,
        complianceStatus: 'EVIDENCE_REQUESTED',
      };
    }

    assertValidTransition(ctx.workflowState, 'AWAITING_APPROVAL', ctx.mode);
    ctx.workflowState = 'AWAITING_APPROVAL';
    ctx.decisionSet = revisedDecisionSet;

    const interruptId = `int-${ctx.runId}-r${ctx.revision}`;
    const interrupt: PendingInterruptDto = {
      id: interruptId,
      reason: 'hitl_plan_approval',
      message: `Approve revised ${primaryExecutable.planKey} (€${(primaryExecutable.plan.landedCostCents / 100).toLocaleString('en-US')}) — rev ${ctx.revision} after simulated update ${update.updateId}, requires ${primaryExecutable.requiredRole}.`,
      planId: ctx.planId,
      revision: ctx.revision,
      planHash: primaryExecutable.planHash,
      requiredRole: primaryExecutable.requiredRole,
      landedCostCents: primaryExecutable.plan.landedCostCents,
      expiresAt: primaryExecutable.expiresAt,
      decisionSetId: ctx.decisionSetId,
      selectedCandidateId: primaryExecutable.candidateId,
      complianceSnapshotHash: revisedDecisionSet.complianceSnapshotHash,
    };

    deps.persistence.upsertRecoveryPlan({
      id: ctx.planId,
      runId: ctx.runId,
      threadId: input.threadId,
      requestId: request.id,
      workflowMode: ctx.mode,
      parentOrderId: ctx.parentOrderId,
      rawNotice: ctx.rawNotice,
      diagnosis: ctx.diagnosis,
      state: 'AWAITING_APPROVAL',
      revision: ctx.revision,
      planHash: primaryExecutable.planHash,
      offerTermsFingerprint: primaryExecutable.offerTermsFingerprint,
      pendingInterruptId: interruptId,
      winningPlan: primaryExecutable.plan,
      alternatives: combineEvaluatedPlans(reeval.benchmarkA, reeval.allPlans),
      decisionSet: revisedDecisionSet,
      selectedCandidateId: primaryExecutable.candidateId,
      complianceState: toPersistedComplianceState(finalCompliance, ctx.scenarioId),
      metrics: {
        workflowMode: ctx.mode,
        llmMode: ctx.activeLlmMode,
        negotiatedSavingsCents: ctx.negotiatedSavingsCents,
        netEconomicBenefitVsACents: primaryExecutable.plan.netBenefitVsBenchmarkCents,
        offerEvaluations: reeval.offerEvaluations ?? [],
        cbamComparison: reeval.cbamComparison ?? null,
        noFeasibleReason: null,
        requiredRole: primaryExecutable.requiredRole,
        replayedUpdateId: update.updateId,
        simulatedReplay: update.simulated,
      },
      expiresAt: primaryExecutable.expiresAt,
    });

    deps.persistence.appendAuditLog({
      runId: ctx.runId,
      planId: ctx.planId,
      actorType: 'system',
      actorId: 'workflow-orchestrator',
      eventType: 'DECISION_SET_REVISED',
      summary: `Revised decision set ${ctx.decisionSetId} to rev ${ctx.revision} after simulated update ${update.updateId}; ${revisedDecisionSet.candidates.filter((c) => c.executable).length} executable candidate(s).`,
      redactedPayload: {
        updateId: update.updateId,
        simulated: update.simulated,
        revision: ctx.revision,
        complianceSnapshotHash: revisedDecisionSet.complianceSnapshotHash,
        selectedCandidateId: primaryExecutable.candidateId,
        planHash: primaryExecutable.planHash,
      },
    });

    emitTimeline(
      'REVALIDATING',
      'optimizer',
      'Alternatives reevaluated',
      `Re-evaluated ${revisedDecisionSet.candidates.filter((c) => c.executable).length} compliant executable candidate(s) after simulated update ${update.updateId}.`,
      'done',
    );
    emitTimeline(
      'AWAITING_APPROVAL',
      'workflow-orchestrator',
      'Decision set ready',
      `Revised decision set rev ${ctx.revision} requires fresh human approval (prior rev ${invalidatedRevision} invalidated).`,
      'done',
    );
    sink.onStepFinished('REVALIDATING', `Revised decision set published (rev ${ctx.revision})`);

    const snapshot = deps.persistence.buildUiStateSnapshot(input.threadId);
    sink.onStateSnapshot(snapshot);

    return {
      state: snapshot,
      interrupt,
      status: 'UPDATED',
      summary: `[SIMULATED] Replayed ${update.updateId}, re-verified affected offers via A2A, invalidated rev ${invalidatedRevision}, and published rev ${ctx.revision}.`,
      complianceStatus: 'PASS',
    };
  }

  return {
    runWorkflow,
    confirmCandidate,
    replayRegulatoryUpdate,
    runRecovery(input) {
      return runWorkflow({
        mode: 'RECOVERY',
        threadId: input.threadId,
        runId: input.runId,
        rawNotice: input.rawNotice,
        actorRole: input.actorRole,
        clarification: input.clarification,
        peerUrls: input.peerUrls,
        sink: input.sink,
      });
    },
  };
}
