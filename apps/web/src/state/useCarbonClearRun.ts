import { useCallback, useEffect, useRef, useState } from 'react';
import { HttpAgent, type AgentSubscriber, type BaseEvent } from '@ag-ui/client';
import type {
  AgentTimelineItem,
  CarbonClearUiState,
  ClarificationResumePayload,
  DecisionCandidateDto,
  DemoRole,
  DemoScenarioId,
  HitlResumePayload,
  PendingInterruptDto,
  RecoveryWorkflowState,
  RequestConfig,
  SourcingTriggerInput,
  SupplierId,
  UseCarbonClearRunReturn,
} from '@carbonclear/shared';

/**
 * Frontend AG-UI 1.0 SSE client (@ag-ui/client HttpAgent) + reload hydration hook.
 * - threadId lives in the URL (?thread=) and sessionStorage, so F5 restores the same run.
 * - On mount it hydrates from GET /api/state (incl. a pending HITL interrupt).
 * - Approvals use a stable idempotency key per (planId, revision, decision, actorId): a retried
 *   click after a network drop replays safely and never creates duplicate POs.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */

export const THREAD_STORAGE_KEY = 'carbonclear.threadId';
export const THREAD_URL_PARAM = 'thread';
export const TIMELINE_CUSTOM_EVENT = 'carbonclear.timeline';

const WORKFLOW_STATES: ReadonlySet<string> = new Set<RecoveryWorkflowState>([
  'DETECTED', 'DIAGNOSING', 'DISCOVERY', 'OPTIMIZING', 'BARGAINING', 'REVALIDATING', 'AWAITING_APPROVAL',
  'COMMITTED_LOCAL', 'NEEDS_CLARIFICATION', 'NO_FEASIBLE_PLAN', 'TIMED_OUT', 'REJECTED',
]);

/** Human-readable banners for structured RUN_ERROR codes coming from the server. */
export const RUN_ERROR_MESSAGES: Record<string, string> = {
  ROLE_LIMIT_EXCEEDED: 'This plan exceeds the Achizitor approval limit. Switch to Aprobator financiar to approve it.',
  QUOTE_EXPIRED: 'The supplier confirmations expired (15-minute TTL). Re-run the recovery to obtain fresh quotes.',
  OFFER_TERMS_CHANGED: 'Supplier terms changed after the plan was built. Re-run to re-validate before approving.',
  IDEMPOTENCY_KEY_CONFLICT: 'This approval key was already used for a different decision.',
  PLAN_REVISION_STALE: 'The plan changed since you opened it. Refresh to review the latest revision.',
  BUDGET_EXCEEDED: 'The plan is over the commercial budget and cannot be approved.',
  INTERRUPT_NOT_PENDING: 'There is no pending decision for this run anymore. Refreshing state.',
  REPLACEMENT_QTY_EXCEEDED: 'PO-1042 is already fully covered by local POs approved in an earlier run, so nothing was ordered twice. Use Q&A controls → Reset Demo to start over.',
  SOURCING_QTY_EXCEEDED: 'This request is already fully covered by approved local POs, so nothing was ordered twice. Start a new procurement request instead.',
  DEADLINE_EXCEEDED: 'A supplier ETA is after the delivery deadline, so this plan cannot be approved.',
  LOT_STEP_VIOLATION: 'A quantity does not respect the lot size, so this plan cannot be approved.',
  PLAN_COST_MISMATCH: 'The plan cost no longer matches the confirmed supplier terms. Re-run to re-validate before approving.',
  COMPLIANCE_BLOCKED: 'This plan is blocked by a compliance check (trade restriction or missing evidence) and cannot be approved.',
  COMPLIANCE_STALE: 'Compliance changed (for example after a regulatory update). Review the refreshed plans before approving.',
  CANDIDATE_NOT_EXECUTABLE: 'This plan is not approvable yet: it uses indicative quotes, is over budget or failed compliance.',
  CANDIDATE_NOT_IN_DECISION_SET: 'That plan is no longer part of the current decision set. Refreshing.',
  DECISION_SET_CLOSED: 'This decision is already closed (approved, rejected or superseded).',
  DECISION_SET_MISMATCH: 'The decision set changed. Refresh to review the latest plans.',
  CONFIRMATION_IN_FLIGHT: 'A confirmation is already in progress for this run.',
  WORKFLOW_ACTION_UNSUPPORTED: 'This action is not available with the current workflow configuration.',
};

export interface RunError {
  code: string;
  message: string;
}

/** Sourcing launch input: the shared trigger plus the request constraints edited in the procurement form. */
export type SourcingLaunchInput = SourcingTriggerInput &
  Partial<Pick<RequestConfig, 'maxSuppliers' | 'lotStepT' | 'downtimeCostCentsPerDay'>>;

export interface UseCarbonClearRunExtras {
  triggerSourcing: (input: SourcingLaunchInput, actorRole: DemoRole) => Promise<void>;
  /** Continuum decision actions (#49). All are server-authoritative and survive F5. */
  selectCandidate: (candidateId: string) => Promise<void>;
  toggleFavoriteSupplier: (supplierId: SupplierId) => Promise<void>;
  setTrustedOnly: (trustedOnly: boolean) => Promise<void>;
  confirmFavoriteAlternative: (candidateId: string) => Promise<void>;
  triggerRegulatoryReplay: (updateId?: string) => Promise<void>;
  setDemoScenario: (scenarioId: DemoScenarioId) => Promise<void>;
  isConfirmingCandidate: boolean;
  /** Thread that most recently ran a live AG-UI stream in this session (drives paced timeline reveal without replaying F5 reloads). */
  lastLiveThreadId: string | null;
  threadId: string;
  actorRole: DemoRole;
  setActorRole: (role: DemoRole) => void;
  runError: RunError | null;
  startNewThread: () => void;
  /** Re-opens an existing thread (e.g. returning from sourcing to the PO #1042 recovery run). */
  switchThread: (threadId: string) => void;
  simulateQuoteExpiry: () => Promise<void>;
  resetDemo: () => Promise<void>;
  setScenario: (patch: { budgetCents?: number; peerBMaxT?: number | null }) => Promise<void>;
}

export type UseCarbonClearRun = Omit<UseCarbonClearRunReturn, 'triggerSourcing'> & UseCarbonClearRunExtras;

// ---------------------------------------------------------------------------
// Pure helpers (unit-testable without a browser)
// ---------------------------------------------------------------------------

export function newId(prefix: string): string {
  const uuid =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${uuid}`;
}

export function actorIdForRole(role: DemoRole): string {
  return role === 'Aprobator financiar' ? 'demo-aprobator-financiar' : 'demo-achizitor';
}

export function buildIdempotencyKey(planId: string, revision: number, decision: 'APPROVED' | 'REJECTED', actorId: string, candidateId?: string | null): string {
  // Candidate-scoped keys: switching candidate or role never collides, an identical retry always replays.
  return candidateId ? `hitl:${planId}:r${revision}:${candidateId}:${decision}:${actorId}` : `hitl:${planId}:r${revision}:${decision}:${actorId}`;
}

/** The executable candidate an approval binds to: the server-side selection, else the recommendation. */
export function approvalCandidate(state: CarbonClearUiState | null): DecisionCandidateDto | null {
  const ds = state?.decisionSet;
  if (!ds) return null;
  const executable = ds.candidates.filter((c) => c.executable);
  const selectedId = state?.selectedCandidateId ?? ds.selectedCandidateId;
  return executable.find((c) => c.candidateId === selectedId) ?? executable.find((c) => c.candidateId === ds.recommendedCandidateId) ?? null;
}

/** Extracts released tonnage ("500 t") and the signed release reference ("REL-…") from free text. */
export function parseClarification(text: string, fallbackQtyT: number): ClarificationResumePayload {
  const qty = text.match(/(\d{1,6})\s*(?:t\b|tone|tonnes?|tons?)/i)?.[1];
  const ref = text.match(/\bREL-[A-Z0-9-]+/i)?.[0];
  return {
    clarificationText: text.trim(),
    confirmedReleasedQtyT: qty ? Number(qty) : fallbackQtyT,
    releaseReference: ref ? ref.toUpperCase() : '',
  };
}

export function interruptFromRunFinished(event: BaseEvent): PendingInterruptDto | null {
  const outcome = (event as { outcome?: { type?: string; interrupts?: Array<{ metadata?: { carbonclear?: PendingInterruptDto } }> } }).outcome;
  if (outcome?.type !== 'interrupt') return null;
  return outcome.interrupts?.[0]?.metadata?.carbonclear ?? null;
}

export interface RunViewState {
  state: CarbonClearUiState | null;
  pendingInterrupt: PendingInterruptDto | null;
  runError: RunError | null;
}

/** Folds one AG-UI event into the view state (shared by the hook and the integration tests). */
export function applyAgUiEvent(view: RunViewState, event: BaseEvent): RunViewState {
  switch (event.type) {
    case 'STATE_SNAPSHOT': {
      const snapshot = (event as unknown as { snapshot: CarbonClearUiState }).snapshot;
      return { ...view, state: snapshot, pendingInterrupt: snapshot.pendingInterrupt };
    }
    case 'STEP_STARTED': {
      const step = (event as unknown as { stepName: string }).stepName;
      if (!view.state || !WORKFLOW_STATES.has(step)) return view;
      return { ...view, state: { ...view.state, workflowState: step as RecoveryWorkflowState } };
    }
    case 'CUSTOM': {
      const custom = event as unknown as { name: string; value: AgentTimelineItem };
      if (custom.name !== TIMELINE_CUSTOM_EVENT || !view.state) return view;
      if (view.state.timeline.some((t) => t.id === custom.value.id)) return view;
      return { ...view, state: { ...view.state, timeline: [...view.state.timeline, custom.value] } };
    }
    case 'RUN_FINISHED':
      return { ...view, pendingInterrupt: interruptFromRunFinished(event) };
    case 'RUN_ERROR': {
      const e = event as unknown as { code?: string; message: string };
      return { ...view, runError: { code: e.code ?? 'RUN_ERROR', message: e.message } };
    }
    default:
      return view;
  }
}

function readThreadIdFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const fromUrl = new URLSearchParams(window.location.search).get(THREAD_URL_PARAM);
  if (fromUrl) return fromUrl;
  try {
    return window.sessionStorage.getItem(THREAD_STORAGE_KEY);
  } catch {
    return null;
  }
}

function persistThreadId(threadId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(THREAD_STORAGE_KEY, threadId);
  } catch {
    // storage may be disabled; the URL still carries the thread
  }
  const url = new URL(window.location.href);
  url.searchParams.set(THREAD_URL_PARAM, threadId);
  window.history.replaceState(window.history.state, '', url);
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!r.ok) throw new Error(`${data.error ?? `HTTP_${r.status}`}: ${data.message ?? r.statusText}`);
  return data;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useCarbonClearRun(): UseCarbonClearRun {
  const [threadId, setThreadId] = useState<string>(() => readThreadIdFromLocation() ?? newId('thread'));
  const [view, setView] = useState<RunViewState>({ state: null, pendingInterrupt: null, runError: null });
  const [isStreaming, setIsStreaming] = useState(false);
  const [actorRole, setActorRole] = useState<DemoRole>('Achizitor');
  const [isConfirmingCandidate, setIsConfirmingCandidate] = useState(false);
  const [lastLiveThreadId, setLastLiveThreadId] = useState<string | null>(null);
  const streamingRef = useRef(false);
  const confirmingRef = useRef(false);
  // Monotonic sequence: a slower, older response can never overwrite a newer selection or preference.
  const requestSeqRef = useRef(0);
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => {
    persistThreadId(threadId);
  }, [threadId]);

  const refreshStateFor = useCallback(async (targetThread: string) => {
    const r = await fetch(`/api/state?threadId=${encodeURIComponent(targetThread)}`);
    if (!r.ok) throw new Error(`STATE_UNAVAILABLE: HTTP ${r.status}`);
    const snapshot = (await r.json()) as CarbonClearUiState;
    setView((v) => ({ ...v, state: snapshot, pendingInterrupt: snapshot.pendingInterrupt }));
  }, []);

  const refreshState = useCallback(() => refreshStateFor(threadId), [refreshStateFor, threadId]);

  // Hydrate on mount and whenever the thread changes (browser reload lands here with the same threadId).
  useEffect(() => {
    refreshStateFor(threadId).catch((err: unknown) =>
      setView((v) => ({ ...v, runError: { code: 'STATE_UNAVAILABLE', message: err instanceof Error ? err.message : String(err) } })),
    );
  }, [refreshStateFor, threadId]);

  const run = useCallback(
    async (targetThread: string, params: Parameters<HttpAgent['runAgent']>[0]) => {
      if (streamingRef.current) return;
      streamingRef.current = true;
      setIsStreaming(true);
      setLastLiveThreadId(targetThread);
      setView((v) => ({ ...v, runError: null }));
      let sawRunError = false;
      const agent = new HttpAgent({ url: '/ag-ui/run', threadId: targetThread, headers: { Accept: 'text/event-stream' } });
      const subscriber: AgentSubscriber = {
        onEvent: ({ event }) => {
          if (event.type === 'RUN_ERROR') sawRunError = true;
          setView((v) => applyAgUiEvent(v, event));
        },
      };
      try {
        await agent.runAgent({ runId: newId('run'), ...params }, subscriber);
      } catch (err) {
        if (!sawRunError) {
          const message = err instanceof Error ? err.message : String(err);
          setView((v) => ({ ...v, runError: { code: 'STREAM_FAILED', message } }));
        }
        await refreshStateFor(targetThread).catch(() => undefined);
      } finally {
        streamingRef.current = false;
        setIsStreaming(false);
      }
    },
    [refreshStateFor],
  );

  const triggerRecovery = useCallback(
    async (rawNotice: string, role: DemoRole) => {
      await run(threadId, {
        forwardedProps: { workflowMode: 'RECOVERY', rawNotice, actorRole: role, actorId: actorIdForRole(role) },
      });
    },
    [run, threadId],
  );

  const triggerSourcing = useCallback(
    async (input: SourcingLaunchInput, role: DemoRole) => {
      const request: Partial<RequestConfig> = {
        cnCode: input.cnCode,
        requiredQtyT: input.requiredQtyT,
        budgetCents: input.budgetCents,
        deliveryDeadlineDay: input.deliveryDeadlineDay,
        ...(input.materialSpec ? { materialSpec: input.materialSpec } : {}),
        ...(input.initialStockT !== undefined ? { initialStockT: input.initialStockT } : {}),
        ...(input.dailyConsumptionT !== undefined ? { dailyConsumptionT: input.dailyConsumptionT } : {}),
        ...(input.horizonDays !== undefined ? { horizonDays: input.horizonDays } : {}),
        ...(input.destinationRegion ? { destinationRegion: input.destinationRegion } : {}),
        ...(input.maxSuppliers !== undefined ? { maxSuppliers: input.maxSuppliers } : {}),
        ...(input.lotStepT !== undefined ? { lotStepT: input.lotStepT } : {}),
        ...(input.downtimeCostCentsPerDay !== undefined ? { downtimeCostCentsPerDay: input.downtimeCostCentsPerDay } : {}),
      };
      let created: { request: RequestConfig; threadId: string };
      try {
        created = await postJson('/api/requests', { workflowMode: 'SOURCING', request });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const [code, ...rest] = message.split(': ');
        setView((v) => ({ ...v, runError: { code: code ?? 'REQUEST_REJECTED', message: rest.join(': ') || message } }));
        return;
      }
      // A sourcing run always gets its own thread so the seeded PO #1042 recovery is never touched.
      setThreadId(created.threadId);
      setView({ state: null, pendingInterrupt: null, runError: null });
      await run(created.threadId, {
        forwardedProps: { workflowMode: 'SOURCING', requestId: created.request.id, actorRole: role, actorId: actorIdForRole(role) },
      });
    },
    [run],
  );

  const submitApproval = useCallback(
    async (decision: 'APPROVED' | 'REJECTED', reason?: string) => {
      const pending = viewRef.current.pendingInterrupt;
      if (!pending || pending.reason !== 'hitl_plan_approval' || !pending.planId || !pending.planHash || pending.revision === undefined) {
        setView((v) => ({ ...v, runError: { code: 'NO_PENDING_APPROVAL', message: 'There is no plan waiting for approval.' } }));
        return;
      }
      const actorId = actorIdForRole(actorRole);
      const current = viewRef.current.state;
      const candidate = approvalCandidate(current);
      const ds = current?.decisionSet ?? null;
      const payload: HitlResumePayload = {
        decision,
        idempotencyKey: buildIdempotencyKey(pending.planId, current?.revision ?? pending.revision, decision, actorId, candidate?.candidateId),
        actorId,
        actorRole,
        expectedRevision: current?.revision ?? pending.revision,
        expectedPlanHash: candidate?.planHash ?? pending.planHash,
        ...(reason ? { reason } : {}),
        ...(ds && candidate
          ? { decisionSetId: ds.decisionSetId, selectedCandidateId: candidate.candidateId, expectedComplianceSnapshotHash: ds.complianceSnapshotHash }
          : {}),
      };
      await run(threadId, {
        resume: [{ interruptId: pending.id, status: 'resolved', payload }],
        forwardedProps: { actorRole, actorId },
      });
    },
    [actorRole, run, threadId],
  );

  const submitClarification = useCallback(
    async (clarificationText: string) => {
      const pending = viewRef.current.pendingInterrupt;
      if (!pending || pending.reason !== 'needs_clarification') {
        setView((v) => ({ ...v, runError: { code: 'NO_PENDING_CLARIFICATION', message: 'No clarification is being requested.' } }));
        return;
      }
      const fallbackQty = viewRef.current.state?.initialOrder?.qtyT ?? 0;
      const payload = parseClarification(clarificationText, fallbackQty);
      await run(threadId, {
        resume: [{ interruptId: pending.id, status: 'resolved', payload }],
        forwardedProps: { actorRole, actorId: actorIdForRole(actorRole) },
      });
    },
    [actorRole, run, threadId],
  );

  /** Applies a REST state response only if no newer request has been issued since. */
  const applyLatest = useCallback((seq: number, state: CarbonClearUiState | null | undefined) => {
    if (seq !== requestSeqRef.current || !state) return;
    setView((v) => ({ ...v, state, pendingInterrupt: state.pendingInterrupt }));
  }, []);
  const reportError = useCallback((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    const [code, ...rest] = message.split(': ');
    setView((v) => ({ ...v, runError: { code: code ?? 'REQUEST_FAILED', message: rest.join(': ') || message } }));
  }, []);

  const selectCandidate = useCallback(
    async (candidateId: string) => {
      const current = viewRef.current.state;
      const ds = current?.decisionSet;
      if (!current || !ds || ds.status !== 'OPEN') return;
      const seq = ++requestSeqRef.current;
      try {
        const res = await postJson<{ state: CarbonClearUiState }>(`/api/runs/${encodeURIComponent(threadId)}/select-candidate`, {
          decisionSetId: ds.decisionSetId,
          candidateId,
          expectedRevision: current.revision,
          actorId: actorIdForRole(actorRole),
        });
        applyLatest(seq, res.state);
      } catch (err) {
        reportError(err);
        await refreshStateFor(threadId).catch(() => undefined);
      }
    },
    [actorRole, applyLatest, refreshStateFor, reportError, threadId],
  );

  const savePreferences = useCallback(
    async (patch: { favoriteSupplierIds?: SupplierId[]; trustedOnly?: boolean }) => {
      const prefs = viewRef.current.state?.preferences ?? { favoriteSupplierIds: [], trustedOnly: false };
      const next = { favoriteSupplierIds: patch.favoriteSupplierIds ?? prefs.favoriteSupplierIds, trustedOnly: patch.trustedOnly ?? prefs.trustedOnly ?? false };
      // Optimistic, then reconciled with the server's deterministic re-rank (zero A2A, zero LLM).
      setView((v) => (v.state ? { ...v, state: { ...v.state, preferences: next } } : v));
      const seq = ++requestSeqRef.current;
      try {
        const res = await postJson<{ state: CarbonClearUiState | null }>('/api/preferences', { threadId, ...next });
        applyLatest(seq, res.state);
      } catch (err) {
        reportError(err);
        await refreshStateFor(threadId).catch(() => undefined);
      }
    },
    [applyLatest, refreshStateFor, reportError, threadId],
  );

  const toggleFavoriteSupplier = useCallback(
    async (supplierId: SupplierId) => {
      const favorites = viewRef.current.state?.preferences?.favoriteSupplierIds ?? [];
      await savePreferences({ favoriteSupplierIds: favorites.includes(supplierId) ? favorites.filter((id) => id !== supplierId) : [...favorites, supplierId] });
    },
    [savePreferences],
  );

  const setTrustedOnly = useCallback((trustedOnly: boolean) => savePreferences({ trustedOnly }), [savePreferences]);

  const confirmFavoriteAlternative = useCallback(
    async (candidateId: string) => {
      const current = viewRef.current.state;
      if (!current || confirmingRef.current) return;
      confirmingRef.current = true;
      setIsConfirmingCandidate(true);
      const seq = ++requestSeqRef.current;
      try {
        const res = await postJson<{ state: CarbonClearUiState }>(`/api/runs/${encodeURIComponent(threadId)}/confirm-candidate`, {
          candidateId,
          expectedRevision: current.revision,
          actorId: actorIdForRole(actorRole),
          actorRole,
        });
        applyLatest(seq, res.state);
      } catch (err) {
        reportError(err);
        await refreshStateFor(threadId).catch(() => undefined);
      } finally {
        confirmingRef.current = false;
        setIsConfirmingCandidate(false);
      }
    },
    [actorRole, applyLatest, refreshStateFor, reportError, threadId],
  );

  const triggerRegulatoryReplay = useCallback(
    async (updateId?: string) => {
      const seq = ++requestSeqRef.current;
      try {
        const res = await postJson<{ state: CarbonClearUiState }>('/api/dev/regulatory-replay', { threadId, ...(updateId ? { updateId } : {}) });
        applyLatest(seq, res.state);
      } catch (err) {
        reportError(err);
      }
    },
    [applyLatest, reportError, threadId],
  );

  const setDemoScenario = useCallback(
    async (scenarioId: DemoScenarioId) => {
      await postJson('/api/dev/scenario', { scenarioId });
      await refreshStateFor(threadId).catch(() => undefined);
    },
    [refreshStateFor, threadId],
  );

  const startNewThread = useCallback(() => {
    setLastLiveThreadId(null);
    setView({ state: null, pendingInterrupt: null, runError: null });
    setThreadId(newId('thread'));
  }, []);

  const switchThread = useCallback((target: string) => {
    if (!target || streamingRef.current) return;
    setLastLiveThreadId(null);
    setView({ state: null, pendingInterrupt: null, runError: null });
    setThreadId(target);
  }, []);

  const simulateQuoteExpiry = useCallback(async () => {
    const result = await postJson<{ state: CarbonClearUiState }>('/api/dev/expire-offers', { threadId });
    setView((v) => ({ ...v, state: result.state, pendingInterrupt: result.state.pendingInterrupt }));
  }, [threadId]);

  const resetDemo = useCallback(async () => {
    await postJson('/api/dev/reset', {});
    startNewThread();
  }, [startNewThread]);

  const setScenario = useCallback(
    async (patch: { budgetCents?: number; peerBMaxT?: number | null }) => {
      await postJson('/api/dev/scenario', patch);
      await refreshState();
    },
    [refreshState],
  );

  const runError = view.runError;
  return {
    state: view.state,
    isStreaming,
    error: runError ? (RUN_ERROR_MESSAGES[runError.code] ?? `${runError.code}: ${runError.message}`) : null,
    pendingInterrupt: view.pendingInterrupt,
    triggerRecovery,
    triggerSourcing,
    submitApproval,
    submitClarification,
    refreshState,
    threadId,
    actorRole,
    setActorRole,
    runError,
    startNewThread,
    switchThread,
    selectCandidate,
    toggleFavoriteSupplier,
    setTrustedOnly,
    confirmFavoriteAlternative,
    triggerRegulatoryReplay,
    setDemoScenario,
    isConfirmingCandidate,
    lastLiveThreadId,
    simulateQuoteExpiry,
    resetDemo,
    setScenario,
  };
}
