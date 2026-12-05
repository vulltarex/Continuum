import { useCallback, useEffect, useState } from 'react';
import { TopBar } from './components/TopBar.js';
import { IncidentPanel } from './components/IncidentPanel.js';
import { AgentTimelineFeed } from './components/AgentTimelineFeed.js';
import { PlanComparisonTable } from './components/PlanComparisonTable.js';
import { SupplierOffersStrip } from './components/SupplierOffersStrip.js';
import { InventoryChart } from './components/InventoryChart.js';
import { HitlApprovalCard } from './components/HitlApprovalCard.js';
import { AuditDrawer } from './components/AuditDrawer.js';
import { words } from './lib/format.js';
import { useCarbonClearRun } from './state/useCarbonClearRun.js';

export function App() {
  const session = useCarbonClearRun();
  const [view, setView] = useState<'plans' | 'offers'>('plans');
  const [exCbam, setExCbam] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const closeAudit = useCallback(() => setAuditOpen(false), []);
  const { setActorRole } = session;
  useEffect(() => { setActorRole('Aprobator financiar'); }, [setActorRole]);
  useEffect(() => { setSelectedKey(null); setExCbam(false); }, [session.state?.runId]);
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
  return <div className="control-room">
    <TopBar state={state} actorRole={session.actorRole} onRoleChange={session.setActorRole} disabled={busy}
      onScenario={(patch) => void perform(() => session.setScenario(patch))}
      onExpire={() => void perform(session.simulateQuoteExpiry)} onReset={() => void perform(session.resetDemo)} />
    <div className="workspace-strip"><span className="workspace-active">PO #1042 Recovery</span><span className="muted">Procurement / Supply continuity</span><span className="workspace-status">{state?.initialOrder?.orderCode ?? 'Buyer ledger'} · {state?.initialOrder ? words(state.initialOrder.status) : 'Connecting'}</span></div>
    {((session.error && !approvalError) || actionError) && <div className="error-banner" role="alert"><strong>{session.runError?.code ?? 'REQUEST FAILED'}</strong> {actionError ?? session.error}</div>}
    <main className="room-grid">
      <div className="left-column"><IncidentPanel state={state} pendingInterrupt={session.pendingInterrupt} disabled={busy} onTrigger={(notice) => void perform(() => session.triggerRecovery(notice, session.actorRole))} onClarify={(notice) => void perform(() => session.submitClarification(notice))} /><AgentTimelineFeed state={state} isStreaming={session.isStreaming} onOpenAudit={() => setAuditOpen(true)} /></div>
      <div className="right-column">
        <section className="panel evidence-panel"><div className="evidence-heading"><div className="tabs" role="tablist" aria-label="Supply evidence"><button id="plans-tab" role="tab" aria-selected={view === 'plans'} aria-controls="evidence-content" onClick={() => setView('plans')}>Evaluated Plans</button><button id="offers-tab" role="tab" aria-selected={view === 'offers'} aria-controls="evidence-content" onClick={() => setView('offers')}>Supplier Offers <span>{state?.offers.length ?? 0}</span></button></div>{view === 'plans' && <label className="cbam-switch"><input type="checkbox" checked={exCbam} onChange={(e) => setExCbam(e.target.checked)} />Ex-CBAM Counterfactual</label>}</div>
          <div className="evidence-scroll" id="evidence-content" role="tabpanel" aria-labelledby={`${view}-tab`}>{view === 'plans' ? <PlanComparisonTable state={state} exCbam={exCbam} selectedKey={selectedKey} onSelect={setSelectedKey} /> : <SupplierOffersStrip state={state} onSelect={(id) => { const offer = state?.offers.find((o) => o.id === id); if (offer) setSelectedKey(state?.evaluatedPlans.find((p) => p.lines.some((l) => l.offerId === id))?.planKey ?? null); }} />}</div>
        </section>
        <InventoryChart state={state} plan={selectedPlan} />
        <HitlApprovalCard state={state} pendingInterrupt={session.pendingInterrupt} actorRole={session.actorRole} disabled={busy} error={approvalError} onDecision={(decision) => void perform(() => session.submitApproval(decision))} />
      </div>
    </main>
    <AuditDrawer state={state} open={auditOpen} onClose={closeAudit} />
  </div>;
}
