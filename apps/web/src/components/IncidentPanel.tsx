import { useState } from 'react';
import { ArrowRight, AlertTriangle } from 'lucide-react';
import type { CarbonClearUiState, PendingInterruptDto } from '@carbonclear/shared';
import { Badge } from './ui/primitives.js';
import { money, tonnes, words } from '../lib/format.js';

export function IncidentPanel({ state, pendingInterrupt, disabled, onTrigger, onClarify }: {
  state: CarbonClearUiState | null;
  pendingInterrupt: PendingInterruptDto | null;
  disabled: boolean;
  onTrigger: (notice: string) => void;
  onClarify: (notice: string) => void;
}) {
  const order = state?.initialOrder;
  const request = state?.request;
  const nominal = () => `The rolling mill supplying ${order?.orderCode ?? 'PO-1042'} has shut down unexpectedly. The unshipped ${request?.requiredQtyT ?? ''} t are released in full under ${order?.releaseEvidence?.reference ?? 'REL-UA-1042-SIGNED'}. Find a replacement supply plan.`;
  const [notice, setNotice] = useState<string | null>(null);
  const [clarification, setClarification] = useState('');
  const needsClarification = pendingInterrupt?.reason === 'needs_clarification';
  return <section className="panel incident-panel">
    <div className="panel-heading"><span className="eyebrow">Supply disruption</span><Badge tone={order?.status === 'AT_RISK' ? 'warn' : 'muted'}>{order ? words(order.status) : 'LOADING'}</Badge></div>
    <h1>{order?.orderCode ?? 'Recovery workspace'}<span className="title-detail">{request?.materialSpec ?? 'Loading material…'}</span></h1>
    <p className="muted material-line">{request ? `${tonnes(request.requiredQtyT)} · CN ${request.cnCode} · ${request.destinationRegion}` : 'Connecting to the buyer ledger…'}</p>
    <div className="incident-metrics">
      <div><small>Available stock</small><strong>{request ? tonnes(request.initialStockT) : '—'}</strong><span>{request && request.dailyConsumptionT > 0 ? `${request.initialStockT / request.dailyConsumptionT} days of production` : 'Stock cover'}</span></div>
      <div><small>Commercial budget</small><strong>{request ? money(request.budgetCents) : '—'}</strong><span>Including estimated CBAM</span></div>
      <div><small>Daily consumption</small><strong>{request ? tonnes(request.dailyConsumptionT) : '—'}</strong><span>Per production day</span></div>
      <div><small>Downtime / day</small><strong>{request ? money(request.downtimeCostCentsPerDay) : '—'}</strong><span>Per day · scenario estimate</span></div>
    </div>
    <div className="release-note">Release evidence <code>{order?.releaseEvidence?.reference ?? 'Not available'}</code></div>
    <div className="preset-row"><span className="eyebrow">Incident notice</span><button className="text-button" disabled={disabled} onClick={() => setNotice(nominal())}>Nominal Shutdown</button><button className="text-button" disabled={disabled} onClick={() => setNotice(`There is an unconfirmed rumor of a production delay affecting ${order?.orderCode ?? 'PO-1042'}. No supplier release has been verified.`)}>Ambiguous Rumor</button></div>
    <label className="sr-only" htmlFor="incident-notice">Incident notice</label>
    <textarea id="incident-notice" value={notice ?? nominal()} onChange={(e) => setNotice(e.target.value)} maxLength={4000} disabled={disabled} />
    {needsClarification ? <form className="clarification" onSubmit={(e) => { e.preventDefault(); onClarify(clarification); }}>
      <p><AlertTriangle size={13} /> {pendingInterrupt.message}</p>
      <label htmlFor="clarification">Confirmed tonnes and signed release reference</label>
      <input id="clarification" placeholder={`${request?.requiredQtyT ?? ''} t released, REL-…`} value={clarification} onChange={(e) => setClarification(e.target.value)} required disabled={disabled} />
      <button className="primary" disabled={disabled || !clarification.trim()}>Resume with clarification <ArrowRight size={14} /></button>
    </form> : <button className="primary full" disabled={disabled || !state || !(notice ?? nominal()).trim() || !!pendingInterrupt || state.workflowState === 'COMMITTED_LOCAL'} onClick={() => onTrigger(notice ?? nominal())}>Trigger Autonomous Recovery <ArrowRight size={15} /></button>}
    <p className="micro muted">Agents discover and negotiate. You authorize the local purchase orders.</p>
  </section>;
}
