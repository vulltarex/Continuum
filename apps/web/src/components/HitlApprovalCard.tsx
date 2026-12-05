import { Check, ShieldCheck } from 'lucide-react';
import type { CarbonClearUiState, DemoRole, PendingInterruptDto } from '@carbonclear/shared';
import { Badge } from './ui/primitives.js';
import { money, ttl, useNow, words } from '../lib/format.js';

export function HitlApprovalCard({ state, pendingInterrupt, actorRole, disabled, error, onDecision }: {
  state: CarbonClearUiState | null;
  pendingInterrupt: PendingInterruptDto | null;
  actorRole: DemoRole;
  disabled: boolean;
  error: string | null;
  onDecision: (decision: 'APPROVED' | 'REJECTED') => void;
}) {
  const now = useNow();
  const plan = state?.winningPlan;
  const pending = pendingInterrupt?.reason === 'hitl_plan_approval' ? pendingInterrupt : null;
  const expiry = pending?.expiresAt ?? state?.expiresAt;
  const expired = !expiry || !Number.isFinite(Date.parse(expiry)) || Date.parse(expiry) <= now;
  const committed = state?.workflowState === 'COMMITTED_LOCAL';
  const bindingMatches = !!pending && pending.planId === state?.planId && pending.revision === state?.revision && pending.planHash === state?.planHash;
  const canApprove = !!plan && !plan.isBenchmark && plan.withinBudget && plan.confirmed && !expired && bindingMatches;
  return <section className={`panel approval-panel ${committed ? 'committed' : pending && !expired ? 'awaiting' : ''}`}>
    <div className="panel-heading"><h2><ShieldCheck size={16} /> {committed ? 'Purchase orders created locally' : 'Human authorization'}</h2><Badge tone={committed ? 'good' : pending ? expired ? 'bad' : 'warn' : 'muted'}>{committed ? 'COMMITTED LOCAL' : pending ? expired ? 'QUOTE EXPIRED' : 'DECISION REQUIRED' : state ? words(state.workflowState) : 'LOADING'}</Badge></div>
    {plan ? <>
      <div className="approval-metrics"><div><small>{plan.planKey} · commercial total</small><strong className="numeric">{money(plan.landedCostCents)}</strong></div><div><small>Negotiated savings</small><strong className="numeric good-text">{money(state?.negotiatedSavingsCents ?? 0)}</strong></div>{state?.workflowMode === 'SOURCING' || state?.netEconomicBenefitVsACents == null
        ? <div><small>Budget headroom</small><strong className="numeric">{state ? money(state.request.budgetCents - plan.landedCostCents) : '—'}</strong></div>
        : <div><small>Net benefit vs A · estimated</small><strong className="numeric">{money(state.netEconomicBenefitVsACents)}</strong></div>}</div>
      {committed ? <div className="created-orders"><Check size={15} /><span>{state?.createdLocalOrders.map((o) => <code key={o.id}>{o.orderCode} · {o.qtyT} t </code>)}<small>{state?.initialOrder?.orderCode}: {state?.initialOrder?.status}</small></span></div> : <>
        <div className="approval-binding numeric"><span title={state?.planId ?? ''}>{state?.planId} · r{state?.revision} · #{state?.planHash?.slice(0, 10)}</span><span className={expired ? 'bad-text' : 'warn-text'}>TTL {ttl(expiry, now)}</span></div>
        <div className="approval-footer"><div className="approval-actions"><button className="approve" disabled={disabled || !canApprove} onClick={() => onDecision('APPROVED')}><Check size={15} strokeWidth={2.5} /> Approve &amp; Create Local POs</button><button className="reject" disabled={disabled || !pending || !bindingMatches} onClick={() => onDecision('REJECTED')}>Reject</button></div><span className="micro muted">Required: {pending?.requiredRole ?? 'Awaiting validation'}<br />Acting: {actorRole}</span></div>
        {!pending && <p className="micro muted">{state?.workflowState === 'REJECTED' ? 'Plan rejected. No replacement was authorized. Start a new recovery to review another plan.' : 'Waiting for confirmed terms and a revision-bound approval request.'}</p>}
        {pending && !plan.confirmed && <p className="micro warn-text">Supplier allocations are not fully confirmed.</p>}
      </>}
    </> : <p className="empty approval-empty">{state?.noFeasibleReason ?? (state?.workflowState === 'REJECTED' ? 'Plan rejected. No purchase orders created.' : 'A validated plan will arrive here for your decision. No purchase orders are created before approval.')}</p>}
    {error && <div className="inline-error" role="alert">{error}</div>}
  </section>;
}
