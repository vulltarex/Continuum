import { createHash } from 'node:crypto';
import {
  assertPlanLineMatchesConfirmedOffer,
  canonicalJsonStringify,
  computeOfferTermsFingerprint,
  isOfferExpired,
  parseExpiryTimestampMs,
  type AgentRuntimePort,
  type BenchmarkOffer,
  type DemoRole,
  type DiagnosisOutcome,
  type EvaluatedPlan,
  type OfferConfirmationBinding,
  type OfferDto,
  type OfferNegotiationEvent,
  type OptimizerPort,
  type OrderDto,
  type PeerQuoteResponse,
  type PendingInterruptDto,
  type PersistencePort,
  type PolicyGatewayPort,
  type RecoveryWorkflowPort,
  type RecoveryWorkflowState,
  type RedactedA2aAuditEntry,
  type WorkflowMode,
  type WorkflowRunInput,
  type WorkflowRunResult,
} from '@carbonclear/shared';
import { assertValidTransition } from './state-machine.js';

export interface RecoveryWorkflowDeps {
  persistence: PersistencePort;
  optimizer: OptimizerPort;
  gateway: PolicyGatewayPort;
  agents: AgentRuntimePort;
  benchmarkA: BenchmarkOffer;
  /** Original disrupted order code for RECOVERY mode (default: 'PO-1042'). */
  defaultOriginalOrderCode?: string;
  /** Default LLM mode label surfaced in metrics when bargaining is skipped. */
  llmMode?: 'LIVE' | 'REPLAY';
  /** Optional deterministic clock for tests. */
  now?: () => Date;
}

function combineEvaluatedPlans(
  benchmarkA: EvaluatedPlan | null,
  allPlans: EvaluatedPlan[],
): EvaluatedPlan[] {
  if (!benchmarkA) return [...allPlans];
  if (allPlans.some((p) => p.isBenchmark)) return [...allPlans];
  return [benchmarkA, ...allPlans];
}

function computeCanonicalPlanHash(input: {
  planId: string;
  revision: number;
  mode: WorkflowMode;
  requestId: string;
  parentOrderId: string | null;
  planKey: string;
  landedCostCents: number;
  offerTermsFingerprint: string;
  lines: EvaluatedPlan['lines'];
}): string {
  const canonical = canonicalJsonStringify(input);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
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

/**
 * Single shared workflow orchestration engine powering BOTH disrupted-order recovery (PO #1042)
 * and minimal initial procurement sourcing (CN 72083800) through one deterministic A2A discovery,
 * optimization, autonomous bargaining, mandatory route-specific firm confirmation, revalidation,
 * and AG-UI HITL interrupt pipeline.
 *
 * Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
 */
export function createRecoveryWorkflow(deps: RecoveryWorkflowDeps): RecoveryWorkflowPort {
  const defaultOrderCode = deps.defaultOriginalOrderCode ?? 'PO-1042';
  const defaultLlmMode = deps.llmMode ?? 'REPLAY';
  const nowFn = deps.now ?? (() => new Date());

  async function runWorkflow(input: WorkflowRunInput): Promise<WorkflowRunResult> {
    const mode: WorkflowMode = input.mode;
    const now = nowFn();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const planId = `plan-${input.runId}`;
    const revision = 1;
    const seenAuditIds = new Set<string>();
    let timelineSeq = 0;
    let currentState: RecoveryWorkflowState = 'DETECTED';

    const request = deps.persistence.getActiveRequest(input.requestId);
    const rawNotice =
      input.rawNotice ??
      (mode === 'SOURCING'
        ? `Initial sourcing request for ${request.requiredQtyT} t of ${request.materialSpec} (CN ${request.cnCode}).`
        : '');

    const transitionTo = (next: RecoveryWorkflowState): void => {
      assertValidTransition(currentState, next, mode);
      currentState = next;
    };

    const emitTimeline = (
      step: RecoveryWorkflowState,
      actor: string,
      title: string,
      detail: string,
      status: 'running' | 'done' | 'warn' | 'error',
    ): void => {
      timelineSeq += 1;
      input.sink.onTimelineEntry({
        id: `${input.runId}-tl-${timelineSeq}`,
        timestamp: nowFn().toISOString(),
        step,
        actor,
        title,
        detail,
        status,
      });
    };

    const finalizeNoFeasiblePlan = (params: {
      parentOrderId: string | null;
      diagnosis: DiagnosisOutcome | null;
      noFeasibleReason: string;
      alternatives?: EvaluatedPlan[];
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
    // 2. Shared DISCOVERY (Parallel A2A v1.0 via PolicyGateway)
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
        .map((r) => `Peer ${r.supplierId}: ${r.reasonCode}${r.supportedCnCodes.length > 0 ? ` (supports CN ${r.supportedCnCodes.join(', ')})` : ''}`)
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

    emitTimeline(
      'DISCOVERY',
      'policy-gateway',
      'Indicative A2A quotes received',
      `Received ${discovery.offers.length} indicative quote option(s) across pre-qualified peers.`,
      'done',
    );
    input.sink.onStepFinished(
      'DISCOVERY',
      `Received ${discovery.offers.length} indicative quote option(s)`,
    );

    // -------------------------------------------------------------------------
    // 3. Shared OPTIMIZING (Phase 1 deterministic evaluation)
    // -------------------------------------------------------------------------
    transitionTo('OPTIMIZING');
    input.sink.onStepStarted(
      'OPTIMIZING',
      'Evaluating supplier-route combinations, CBAM exposure, and 12-day inventory',
    );
    emitTimeline(
      'OPTIMIZING',
      'optimizer',
      'Running deterministic optimization',
      `Evaluating ${offersById.size} indicative offer(s) against €${(request.budgetCents / 100).toLocaleString('en-US')} budget and ${request.requiredQtyT} t demand.`,
      'running',
    );

    const benchmarkForMode: BenchmarkOffer | null = mode === 'RECOVERY' ? deps.benchmarkA : null;
    const phase1Result = deps.optimizer.evaluateAll(
      [...offersById.values()],
      request,
      benchmarkForMode,
      nowIso,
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
        noFeasibleReason: `No supplier combination can fulfill ${request.requiredQtyT} t by Day ${request.deliveryDeadlineDay} (${phase1Result.diagnosticCode}).`,
        metricsExtra: {
          diagnosticCode: phase1Result.diagnosticCode,
          offerEvaluations: phase1Result.offerEvaluations ?? [],
        },
      });
    }

    // -------------------------------------------------------------------------
    // 4. Shared BARGAINING (when over-budget continuity targets exist)
    // -------------------------------------------------------------------------
    let activeLlmMode: 'LIVE' | 'REPLAY' = defaultLlmMode;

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

      const bargainResult = await deps.agents.runBargaining({
        runId: input.runId,
        rfqId: discovery.rfqId,
        indicativeOffers: [...offersById.values()],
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
    // 5. Shared REVALIDATING + Mandatory Route-Specific Firm Confirmation
    // -------------------------------------------------------------------------
    transitionTo('REVALIDATING');
    input.sink.onStepStarted(
      'REVALIDATING',
      'Obtaining route-specific firm confirmations and revalidating 10-term bindings',
    );

    const preConfirmResult = deps.optimizer.evaluateAll(
      [...offersById.values()],
      request,
      benchmarkForMode,
      nowIso,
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
        metricsExtra: {
          llmMode: activeLlmMode,
          diagnosticCode: preConfirmResult.diagnosticCode,
          offerEvaluations: preConfirmResult.offerEvaluations ?? [],
          cbamComparison: preConfirmResult.cbamComparison ?? null,
        },
      });
    }

    // Confirm EVERY line in the selected candidate plan that is not yet CONFIRMED for exact (offerId, routeId, qtyT, price).
    // Candidate plans have <= 1 route per supplier, so C1 and C2 on shared 300 t lot are never confirmed simultaneously.
    for (const line of candidatePlan.lines) {
      if (line.supplierId === 'A_MANUAL') continue;
      const currentOffer = offersById.get(line.offerId);
      if (!currentOffer) {
        input.sink.onStepFinished('REVALIDATING', `Missing backing offer ${line.offerId}`);
        return finalizeNoFeasiblePlan({
          parentOrderId,
          diagnosis,
          noFeasibleReason: `Backing offer "${line.offerId}" for candidate plan ${candidatePlan.planKey} was not found.`,
          alternatives: preConfirmResult.allPlans,
        });
      }

      const alreadyConfirmed =
        currentOffer.status === 'CONFIRMED' &&
        currentOffer.routeId === line.routeId &&
        currentOffer.confirmedQtyT === line.qtyT &&
        currentOffer.deliveredPriceCentsPerT === line.deliveredPriceCentsPerT &&
        !isOfferExpired(currentOffer.expiresAt, nowMs);

      if (alreadyConfirmed) continue;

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
        internalRationale: `Mandatory route-specific firm confirmation for candidate plan ${candidatePlan.planKey} (${line.routeId}, ${line.qtyT} t).`,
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

    // Re-evaluate strictly after firm confirmations
    const finalResult = deps.optimizer.evaluateAll(
      [...offersById.values()],
      request,
      benchmarkForMode,
      nowIso,
    );
    const winningPlan = finalResult.recommendedPlan;

    if (!winningPlan || !winningPlan.withinBudget || !winningPlan.confirmed) {
      const reason = !winningPlan
        ? `No feasible plan remained after firm confirmation (${finalResult.diagnosticCode}).`
        : !winningPlan.confirmed
          ? `Candidate plan ${winningPlan.planKey} failed mandatory route-specific firm confirmation; indicative quotes cannot enter HITL approval.`
          : `Candidate plan ${winningPlan.planKey} exceeds budget after revalidation.`;
      input.sink.onStepFinished('REVALIDATING', reason);
      return finalizeNoFeasiblePlan({
        parentOrderId,
        diagnosis,
        noFeasibleReason: reason,
        alternatives: combineEvaluatedPlans(finalResult.benchmarkA, finalResult.allPlans),
        metricsExtra: {
          llmMode: activeLlmMode,
          diagnosticCode: finalResult.diagnosticCode,
          offerEvaluations: finalResult.offerEvaluations ?? [],
          cbamComparison: finalResult.cbamComparison ?? null,
        },
      });
    }

    // Enforce complete 10-term commercial binding on EVERY line before entering AWAITING_APPROVAL
    const winningOffers: OfferDto[] = [];
    let earliestExpiryMs = Number.POSITIVE_INFINITY;
    let earliestExpiresAt: string | null = null;

    for (const line of winningPlan.lines) {
      const offer = offersById.get(line.offerId);
      if (!offer) {
        return finalizeNoFeasiblePlan({
          parentOrderId,
          diagnosis,
          noFeasibleReason: `Revalidation error: backing offer "${line.offerId}" missing for ${winningPlan.planKey}.`,
          alternatives: finalResult.allPlans,
        });
      }
      const binding = assertPlanLineMatchesConfirmedOffer(offer, line, nowMs);
      const expiryMs = parseExpiryTimestampMs(binding.expiresAt);
      if (expiryMs < earliestExpiryMs) {
        earliestExpiryMs = expiryMs;
        earliestExpiresAt = binding.expiresAt;
      }
      winningOffers.push(offer);
    }

    const offerTermsFingerprint = computeOfferTermsFingerprint(winningOffers);
    const planHash = computeCanonicalPlanHash({
      planId,
      revision,
      mode,
      requestId: request.id,
      parentOrderId,
      planKey: winningPlan.planKey,
      landedCostCents: winningPlan.landedCostCents,
      offerTermsFingerprint,
      lines: winningPlan.lines,
    });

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

    emitTimeline(
      'REVALIDATING',
      'workflow-orchestrator',
      'All 10-term bindings revalidated',
      `${winningPlan.planKey} confirmed at €${(winningPlan.landedCostCents / 100).toLocaleString('en-US')} (${winningPlan.downtimeDays}d downtime, expires ${earliestExpiresAt ?? 'n/a'}).`,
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
    input.sink.onStepStarted('AWAITING_APPROVAL', 'Presenting confirmed plan for HITL approval');

    const requiredRole: DemoRole =
      winningPlan.landedCostCents > request.achizitorApprovalLimitCents
        ? 'Aprobator financiar'
        : 'Achizitor';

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
      expiresAt: earliestExpiresAt ?? undefined,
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
      summary: `Plan ${winningPlan.planKey} rev ${revision} bound and queued for ${requiredRole} approval.`,
      redactedPayload: {
        workflowMode: mode,
        planId,
        revision,
        planHash,
        offerTermsFingerprint,
        landedCostCents: winningPlan.landedCostCents,
        negotiatedSavingsCents,
        requiredRole,
        expiresAt: earliestExpiresAt,
      },
    });

    emitTimeline(
      'AWAITING_APPROVAL',
      'workflow-orchestrator',
      'Awaiting human HITL approval',
      interrupt.message,
      'running',
    );

    const snapshot = deps.persistence.buildUiStateSnapshot(input.threadId);
    input.sink.onStateSnapshot(snapshot);
    input.sink.onStepFinished('AWAITING_APPROVAL', `Interrupt ${interruptId} emitted`);

    return { state: snapshot, interrupt };
  }

  return {
    runWorkflow,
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
