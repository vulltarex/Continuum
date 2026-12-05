import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { CarbonClearUiState } from '@carbonclear/shared';
import { Badge, Empty } from './ui/primitives.js';
import { time } from '../lib/format.js';

export function AuditDrawer({ state, open, onClose }: { state: CarbonClearUiState | null; open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current?.close();
  }, [open]);
  return <dialog ref={dialog} className="audit-drawer" onCancel={onClose} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="audit-content"><div className="panel-heading"><h2>A2A payloads &amp; audit</h2><button aria-label="Close audit drawer" onClick={onClose}><X size={16} /></button></div>
      <p className="muted">Persisted workflow activity and exact allowlisted A2A payloads received from the backend. Internal rationale stays internal.</p>
      <h3>Redacted A2A transcript</h3>
      {!state?.a2aTranscript.length ? <Empty>No A2A messages recorded.</Empty> : state.a2aTranscript.map((entry) => <details className="audit-entry" key={entry.id}><summary><span><Badge tone={entry.direction === 'OUTBOUND' ? 'blue' : 'muted'}>{entry.direction}</Badge> Peer {entry.peerId} · {entry.messageType}</span><Badge tone={entry.leakCheckPassed ? 'good' : 'bad'}>{entry.leakCheckPassed ? 'LEAK CHECK PASSED' : 'CHECK FAILED'}</Badge></summary><p className="micro muted">{time(entry.timestamp)} · {entry.summary}</p><pre>{JSON.stringify(entry.redactedPayload, null, 2)}</pre></details>)}
      <h3>SQLite-backed workflow activity</h3>
      <p className="micro muted">Actor names below come from persisted AG-UI activity. This is the activity exposed by the state API.</p>
      {!state?.timeline.length ? <Empty>No workflow activity recorded.</Empty> : state.timeline.map((item) => <article className="audit-event" key={item.id}><time className="numeric muted">{time(item.timestamp)}</time><Badge>{item.actor}</Badge><strong>{item.title}</strong><p>{item.detail}</p></article>)}
      {(state?.createdLocalOrders.length ?? 0) > 0 && <><h3>Local purchase ledger</h3>{state?.createdLocalOrders.map((o) => <div className="audit-event" key={o.id}><code>{o.orderCode}</code><p>{o.qtyT} t · {o.status} · created by {o.createdBy}</p></div>)}</>}
    </div>
  </dialog>;
}
