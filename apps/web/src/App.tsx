import { useCallback, useEffect, useRef, useState } from 'react';
import { Factory, PackageSearch } from 'lucide-react';
import { TopBar } from './components/TopBar.js';
import { IncidentPanel } from './components/IncidentPanel.js';
import { AgentTimelineFeed } from './components/AgentTimelineFeed.js';
import { PlanComparisonTable } from './components/PlanComparisonTable.js';
import { SupplierOffersStrip } from './components/SupplierOffersStrip.js';
import { InventoryChart } from './components/InventoryChart.js';
import { HitlApprovalCard } from './components/HitlApprovalCard.js';
import { AuditDrawer } from './components/AuditDrawer.js';
import { ProcurementEntryPanel, SourcingRequestSummary, type WorkspaceView } from './components/ProcurementEntryPanel.js';
import { OfferPlanDetailDrawer, type DrawerTarget } from './components/OfferPlanDetailDrawer.js';
import { ContextualChatWidget } from './components/ContextualChatWidget.js';
import { RegulatoryAlertStrip } from './components/RegulatoryAlertStrip.js';
import './components/integration.css';
import { words } from './lib/format.js';
import type { DemoScenarioId } from '@carbonclear/shared';
import { approvalCandidate, useCarbonClearRun } from './state/useCarbonClearRun.js';

export function App() {
  const session = useCarbonClearRun();
  const [view, setView] = useState<'plans' | 'offers'>('plans');
  const [exCbam, setExCbam] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceView>('recovery');
  const [drawerTarget, setDrawerTarget] = useState<DrawerTarget>(null);
  const [demoScenario, setDemoScenarioLocal] = useState<DemoScenarioId>('v4_frozen');
  // Each workspace keeps its own thread, so switching never loses a run.
  const recoveryThread = useRef<string | null>(null);
  const sourcingThread = useRef<string | null>(null);
  const closeDrawer = useCallback(() => setDrawerTarget(null), []);
  const [auditOpen, setAuditOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const closeAudit = useCallback(() => setAuditOpen(false), []);
  const { setActorRole } = session;
  useEffect(() => { setActorRole('Aprobator financiar'); }, [setActorRole]);
  useEffect(() => { setSelectedKey(null); setExCbam(false); setDrawerTarget(null); }, [session.state?.runId]);
  useEffect(() => {
    if (workspace === 'recovery') recoveryThread.current = session.threadId;
    else sourcingThread.current = session.threadId;
  }, [session.threadId, workspace]);
  // A reload on a sourcing thread reopens the procurement workspace.
  useEffect(() => { if (session.state?.workflowMode === 'SOURCING') setWorkspace('procurement'); }, [session.state?.workflowMode]);
  useEffect(() => { if (session.state?.scenarioId) setDemoScenarioLocal(session.state.scenarioId); }, [session.state?.scenarioId]);
  const perform = async (action: () => Promise<void>) => {
    setActionBusy(true);
    setActionError(null);
    try { await action(); } catch (error) { setActionError(error instanceof Error ? error.message : String(error)); }
    finally { setActionBusy(false); }
  };
  const busy = actionBusy || session.isStreaming;
  const state = session.state;
  const approvalError = session.runError && session.pendingInterrupt?.reason === 'hitl_plan_approval'
    ? `${session.runError.code}: ${session.error}`
    : null;
  const selectedPlan = [state?.benchmarkA, ...(state?.evaluatedPlans ?? [])].find((p) => p?.planKey === selectedKey) ?? state?.winningPlan;
  const openWorkspace = (next: WorkspaceView) => {
    if (next === workspace || busy) return;
    setWorkspace(next);
    setDrawerTarget(null);
    const target = next === 'recovery' ? recoveryThread.current : sourcingThread.current;
    if (target) session.switchThread(target);
    else session.startNewThread();
  };
  const decisionSet = state?.decisionSet ?? null;
  const selectPlan = (planKey: string) => {
    setSelectedKey(planKey);
    // Server-authoritative selection (survives F5); benchmark & legacy plans stay inspect-only.
    const candidate = decisionSet?.status === 'OPEN' ? decisionSet.candidates.find((c) => c.planKey === planKey) : undefined;
    if (candidate && candidate.candidateId !== state?.selectedCandidateId) void session.selectCandidate(candidate.candidateId);
  };
  const inspectPlan = (planKey: string) => {
    setDrawerTarget({ kind: 'plan', planKey });
  };
  // What the approval card shows: the inspected candidate, else the authoritative selection / recommendation.
  const inspectedCandidate = decisionSet?.candidates.find((c) => c.planKey === selectedKey) ?? null;
  const cardCandidate = decisionSet ? (inspectedCandidate ?? (selectedKey ? null : approvalCandidate(state))) : null;
  const cardInspectedPlan = decisionSet && selectedKey && !inspectedCandidate ? (selectedPlan ?? null) : null;
  const selectOffer = (offerId: string) => {
    setSelectedKey(state?.evaluatedPlans.find((p) => p.lines.some((l) => l.offerId === offerId))?.planKey ?? null);
    setDrawerTarget({ kind: 'offer', offerId });
  };
  const sourcingError = workspace === 'procurement' && session.runError && !approvalError ? session.error : null;
  const inProcurementWizard = workspace === 'procurement' && state?.workflowMode !== 'SOURCING';
  const startNewProcurement = () => {
    if (busy) return;
    sourcingThread.current = null;
    setDrawerTarget(null);
    setSelectedKey(null);
    session.startNewThread();
  };
  return <div className="control-room">
    <TopBar state={state} actorRole={session.actorRole} onRoleChange={session.setActorRole} disabled={busy}
      onScenario={(patch) => void perform(() => session.setScenario(patch))}
      onExpire={() => void perform(session.simulateQuoteExpiry)} onReset={() => void perform(async () => { recoveryThread.current = null; sourcingThread.current = null; setWorkspace('recovery'); setDemoScenarioLocal('v4_frozen'); await session.resetDemo(); })}
      scenarioId={demoScenario} onDemoScenario={(id) => { setDemoScenarioLocal(id); void perform(() => session.setDemoScenario(id)); }}
      onRegulatoryReplay={() => void perform(() => session.triggerRegulatoryReplay())} />
    <nav className="workspace-strip" role="tablist" aria-label="Workspace">
      <button className="workspace-tab" role="tab" aria-selected={workspace === 'recovery'} disabled={busy && workspace !== 'recovery'} onClick={() => openWorkspace('recovery')}><Factory size={13} aria-hidden="true" /> PO #1042 Recovery</button>
      <button className="workspace-tab" role="tab" aria-selected={workspace === 'procurement'} disabled={busy && workspace !== 'procurement'} onClick={() => openWorkspace('procurement')}><PackageSearch size={13} aria-hidden="true" /> New Procurement</button>
      <span className="workspace-status">{workspace === 'procurement'
        ? state?.workflowMode === 'SOURCING' ? `${state.request.requiredQtyT} t · CN ${state.request.cnCode} · ${words(state.workflowState)}` : 'Configure a new sourcing request'
        : `${state?.initialOrder?.orderCode ?? 'Buyer ledger'} · ${state?.initialOrder ? words(state.initialOrder.status) : 'Connecting'}`}</span>
      <ContextualChatWidget variant="inline" threadId={session.threadId} focusedOfferId={drawerTarget?.kind === 'offer' ? drawerTarget.offerId : null} focusedPlanKey={drawerTarget?.kind === 'plan' ? drawerTarget.planKey : selectedKey} onCitation={setDrawerTarget} />
    </nav>
    {((session.error && !approvalError && !sourcingError) || actionError) && <div className="error-banner" role="alert"><strong>{session.runError?.code ?? 'REQUEST FAILED'}</strong> {actionError ?? session.error}</div>}
    <main className={`room-grid ${inProcurementWizard ? 'procurement-wizard' : ''}`}>
      {inProcurementWizard ? (
        <div className="procurement-wizard-wrap">
          <ProcurementEntryPanel actorRole={session.actorRole} isStreaming={session.isStreaming} serverError={sourcingError} onLaunchSourcing={(input, role) => perform(() => session.triggerSourcing(input, role))} onOpenRecovery={() => openWorkspace('recovery')} />
        </div>
      ) : (
        <>
          <div className="left-column">
            {workspace === 'recovery'
              ? <><IncidentPanel state={state} pendingInterrupt={session.pendingInterrupt} disabled={busy} onTrigger={(notice) => void perform(() => session.triggerRecovery(notice, session.actorRole))} onClarify={(notice) => void perform(() => session.submitClarification(notice))} /><AgentTimelineFeed state={state} isStreaming={session.isStreaming} liveThreadId={session.lastLiveThreadId} onOpenAudit={() => setAuditOpen(true)} /></>
              : <>{state && <SourcingRequestSummary state={state} disabled={busy} onNewRequest={startNewProcurement} />}<AgentTimelineFeed state={state} isStreaming={session.isStreaming} liveThreadId={session.lastLiveThreadId} onOpenAudit={() => setAuditOpen(true)} /></>}
          </div>
          <div className="right-column">
            <RegulatoryAlertStrip alerts={state?.regulatoryAlerts ?? []} catalogMeta={state?.catalogMeta} threadId={session.threadId} onOpenOffer={(offerId) => setDrawerTarget({ kind: 'offer', offerId })} />
            <section className="panel evidence-panel"><div className="evidence-heading"><div className="tabs" role="tablist" aria-label="Supply evidence"><button id="plans-tab" role="tab" aria-selected={view === 'plans'} aria-controls="evidence-content" onClick={() => setView('plans')}>Evaluated Plans</button><button id="offers-tab" role="tab" aria-selected={view === 'offers'} aria-controls="evidence-content" onClick={() => setView('offers')}>Supplier Offers <span>{state?.offers.length ?? 0}</span></button></div>{view === 'plans' && <label className="cbam-switch"><input type="checkbox" checked={exCbam} onChange={(e) => setExCbam(e.target.checked)} />Ex-CBAM Counterfactual</label>}</div>
              <div className="evidence-scroll" id="evidence-content" role="tabpanel" aria-labelledby={`${view}-tab`}>{view === 'plans' ? <PlanComparisonTable state={state} exCbam={exCbam} selectedKey={selectedKey} onSelect={selectPlan} onInspect={inspectPlan} /> : <SupplierOffersStrip state={state} onSelect={selectOffer} onToggleFavorite={(id) => void session.toggleFavoriteSupplier(id)} onTrustedOnlyChange={(v) => void session.setTrustedOnly(v)} />}</div>
            </section>
            <InventoryChart state={state} plan={selectedPlan} />
            <HitlApprovalCard state={state} pendingInterrupt={session.pendingInterrupt} actorRole={session.actorRole} disabled={busy} error={approvalError} onDecision={(decision) => void perform(() => session.submitApproval(decision))}
              candidate={cardCandidate} inspectedPlan={cardInspectedPlan} isConfirming={session.isConfirmingCandidate} onConfirmFavorite={(id) => void session.confirmFavoriteAlternative(id)} />
          </div>
        </>
      )}
    </main>
    <AuditDrawer state={state} open={auditOpen} onClose={closeAudit} />
    <OfferPlanDetailDrawer target={drawerTarget} state={state} onClose={closeDrawer} onNavigate={setDrawerTarget} onToggleFavorite={(id) => void session.toggleFavoriteSupplier(id)} />
  </div>;
}
