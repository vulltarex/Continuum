import { useEffect, useRef } from 'react';
import { Activity, ArrowUpRight } from 'lucide-react';
import type { CarbonClearUiState } from '@carbonclear/shared';
import { Badge, Empty } from './ui/primitives.js';
import { time, words } from '../lib/format.js';

/** Human-readable actor names for emitted workflow, compliance and decision-set events (#50). */
const ACTOR_LABELS: Record<string, string> = {
  'workflow-orchestrator': 'Workflow orchestrator',
  'recovery-agent': 'Recovery agent',
  'negotiation-agent': 'Negotiation agent',
  'compliance-agent': 'Compliance agent',
  'compliance-engine': 'Compliance engine',
  'policy-gateway': 'Policy gateway (A2A)',
  optimizer: 'Optimizer',
};

export function AgentTimelineFeed({ state, isStreaming, onOpenAudit }: { state: CarbonClearUiState | null; isStreaming: boolean; onOpenAudit: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [state?.timeline.length]);
  return <section className="panel timeline-panel">
    <div className="panel-heading"><h2><Activity size={15} /> Agent activity</h2><Badge tone={isStreaming ? 'blue' : 'muted'}>{isStreaming ? 'STREAMING' : state ? words(state.workflowState) : 'CONNECTING'}</Badge></div>
    <div className="timeline-scroll" aria-live="polite" aria-relevant="additions">
      {!state?.timeline.length ? <Empty>The workflow will appear here as AG-UI events arrive.</Empty> : state.timeline.map((item) => <article className={`timeline-item ${item.status}`} key={item.id}>
        <i className={`dot ${item.status === 'error' ? 'bad' : item.status === 'warn' ? 'warn' : item.status === 'done' ? 'good' : 'blue'}`} />
        <div><div className="timeline-meta"><span>{ACTOR_LABELS[item.actor] ?? item.actor}</span><time>{time(item.timestamp)}</time></div><strong>{item.title}</strong><p>{item.detail}</p></div>
      </article>)}<div ref={end} />
    </div>
    <button className="audit-link" onClick={onOpenAudit}>Inspect A2A payloads &amp; persisted activity <span>{state?.a2aTranscript.length ?? 0} messages <ArrowUpRight size={13} /></span></button>
  </section>;
}
