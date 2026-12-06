import { Check, ShieldCheck, Star } from 'lucide-react';
import type { CarbonClearUiState, DecisionCandidateDto, DemoRole, EvaluatedPlan, PendingInterruptDto } from '@carbonclear/shared';
import { Badge } from './ui/primitives.js';
import { money, ttl, useNow, words } from '../lib/format.js';
import { CANDIDATE_AVAILABILITY_LABELS, COMPLIANCE_STATUS_LABELS, candidateAvailability, canApproveCandidate, canConfirmFavoriteAlternative, planRejectionReason } from './offer-plan-format.js';

export function HitlApprovalCard({ state, pendingInterrupt, actorRole, disabled, error, onDecision, candidate = null, inspectedPlan = null, isConfirming = false, onConfirmFavorite }: {
  state: CarbonClearUiState | null;
  pendingInterrupt: PendingInterruptDto | null;
  actorRole: DemoRole;
  disabled: boolean;
  error: string | null;
  onDecision: (decision: 'APPROVED' | 'REJECTED') => void;
  /** Continuum (#50): the candidate currently selected/inspected; approval binds ONLY to it. */
  candidate?: DecisionCandidateDto | null;
  /** A non-candidate plan being inspected (e.g. benchmark) — shown read-only, never approvable. */
  inspectedPlan?: EvaluatedPlan | null;
  isConfirming?: boolean;
  onConfirmFavorite?: (candidateId: string) => void;
}) {
  const now = useNow();
  const decisionSet = state?.decisionSet ?? null;
  const plan = candidate?.plan ?? inspectedPlan ?? state?.winningPlan;
  const pending = pendingInterrupt?.reason === 'hitl_plan_approval' ? pendingInterrupt : null;
  const expiry = candidate?.expiresAt ?? pending?.expiresAt ?? state?.expiresAt;
  const expired = !expiry || !Number.isFinite(Date.parse(expiry)) || Date.parse(expiry) <= now;
  const committed = state?.workflowState === 'COMMITTED_LOCAL';
  const bindingMatches = decisionSet
    ? !!pending && pending.planId === state?.planId && pending.revision === state?.revision && (!pending.decisionSetId || pending.decisionSetId === decisionSet.decisionSetId)
    : !!pending && pending.planId === state?.planId && pending.revision === state?.revision && pending.planHash === state?.planHash;
  const canApprove = decisionSet
    ? !inspectedPlan && canApproveCandidate(candidate, decisionSet, now) && bindingMatches
    : !!plan && !plan.isBenchmark && plan.withinBudget && plan.confirmed && !expired && bindingMatches;
  const availability = candidate && decisionSet ? candidateAvailability(candidate, decisionSet, now) : inspectedPlan?.isBenchmark ? 'BENCHMARK' : null;
  const showConfirmFavorite = !!onConfirmFavorite && canConfirmFavoriteAlternative(candidate, decisionSet, state?.preferences?.favoriteSupplierIds ?? []);
  const requiredRole = candidate?.requiredRole ?? pending?.requiredRole;
  const bindingHash = candidate?.planHash ?? state?.planHash;
  // Figures always describe the plan on screen: a selected alternative shows its own benefit, never the winner's.
  const showsOtherPlan = !!(candidate || inspectedPlan) && plan?.planKey !== state?.winningPlan?.planKey;
  const planNetBenefit = showsOtherPlan ? (plan?.netBenefitVsBenchmarkCents ?? null) : (state?.netEconomicBenefitVsACents ?? null);
  const planNegotiatedSavings = showsOtherPlan && !plan?.lines.some((l) => l.supplierId === 'B') ? 0 : (state?.negotiatedSavingsCents ?? 0);
  const rejectionReason = planRejectionReason({ state, plan, candidate, canApprove, expired, committed });
  return <section className={`panel approval-panel ${committed ? 'committed' : ''}`}>
    <div className="panel-heading">
      <div className="approval-heading-left">
        <h2><ShieldCheck size={16} /> {committed ? 'Purchase orders created locally' : 'Human authorization'}</h2>
        {rejectionReason && (
          <span className="approval-rejection-box" role="status" title={rejectionReason}>
            {rejectionReason}
          </span>
        )}
      </div>
      <Badge tone={committed ? 'good' : pending ? expired ? 'bad' : 'warn' : 'muted'}>{committed ? 'COMMITTED LOCAL' : pending ? expired ? 'QUOTE EXPIRED' : 'DECISION REQUIRED' : state ? words(state.workflowState) : 'LOADING'}</Badge>
    </div>
    {plan ? <>
      {(candidate || inspectedPlan) && <div className="approval-candidate">
        <span><strong>{plan.isBenchmark ? 'Benchmark A' : plan.planKey}</strong>{candidate?.usesFavoriteSupplier && <Star size={11} aria-label="Uses a favorite supplier" />}</span>
        {availability && <Badge tone={CANDIDATE_AVAILABILITY_LABELS[availability].tone}>{CANDIDATE_AVAILABILITY_LABELS[availability].label}</Badge>}
        {candidate && availability !== 'BLOCKED' && availability !== 'MISSING_EVIDENCE' && <Badge tone={COMPLIANCE_STATUS_LABELS[candidate.complianceStatus].tone}>{COMPLIANCE_STATUS_LABELS[candidate.complianceStatus].label}</Badge>}
      </div>}
      <div className="approval-metrics"><div><small>{plan.planKey} · commercial total</small><strong className="numeric">{money(plan.landedCostCents)}</strong></div><div><small>Negotiated savings</small><strong className="numeric good-text">{money(planNegotiatedSavings)}</strong></div><div><small>Net benefit vs A · estimated</small><strong className="numeric">{planNetBenefit == null ? '—' : money(planNetBenefit)}</strong></div></div>
      {committed ? <div className="created-orders"><Check size={15} /><span>{state?.createdLocalOrders.map((o) => <code key={o.id}>{o.orderCode} · {o.qtyT} t </code>)}<small>{state?.initialOrder?.orderCode}: {state?.initialOrder?.status}</small></span></div> : <>
        <div className="approval-binding numeric"><span title={state?.planId ?? ''}>{state?.planId} · r{state?.revision} · #{bindingHash?.slice(0, 10)}</span><span className={expired ? 'bad-text' : 'warn-text'}>TTL {ttl(expiry, now)}</span></div>
        <div className="approval-footer"><div className="approval-actions">{showConfirmFavorite
          ? <button className="primary" disabled={disabled || isConfirming} aria-busy={isConfirming} onClick={() => candidate && onConfirmFavorite?.(candidate.candidateId)}>{isConfirming ? 'Confirming…' : 'Confirm favorite alternative'}</button>
          : <button className="primary" disabled={disabled || !canApprove} onClick={() => onDecision('APPROVED')}>Approve &amp; Create Local POs</button>}<button disabled={disabled || !pending || !bindingMatches} onClick={() => onDecision('REJECTED')}>Reject</button></div><span className="micro muted">Required: {requiredRole ?? 'Awaiting validation'}<br />Acting: {actorRole}</span></div>
        {pending && !canApprove && (candidate || inspectedPlan) && <p className="micro warn-text approval-note">{showConfirmFavorite
          ? 'Indicative favorite alternative — request firm supplier confirmation before it can be approved.'
          : `Selected for inspection — not approvable${availability && availability !== 'APPROVABLE' ? ` (${CANDIDATE_AVAILABILITY_LABELS[availability].label}${candidate?.nonExecutableReason ? `: ${candidate.nonExecutableReason}` : ''})` : ''}.`}</p>}
        {!pending && <p className="micro muted">{state?.workflowState === 'REJECTED' ? 'Plan rejected. No replacement was authorized. Start a new recovery to review another plan.' : 'Waiting for confirmed terms and a revision-bound approval request.'}</p>}
        {pending && !plan.confirmed && !candidate && !inspectedPlan && <p className="micro warn-text">Supplier allocations are not fully confirmed.</p>}
      </>}
    </> : <p className="empty approval-empty">{state?.noFeasibleReason ?? (state?.workflowState === 'REJECTED' ? 'Plan rejected. No purchase orders created.' : 'A validated plan will arrive here for your decision. No purchase orders are created before approval.')}</p>}
    {error && <div className="inline-error" role="alert">{error}</div>}
  </section>;
}
