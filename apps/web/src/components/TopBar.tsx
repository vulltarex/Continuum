import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Infinity, Radio, X } from 'lucide-react';
import type { CarbonClearUiState, DemoRole, DemoScenarioId } from '@carbonclear/shared';
import { Badge } from './ui/primitives.js';
import { money, words } from '../lib/format.js';

type Health = { peers: Record<string, { reachable: boolean }> };
const SCENARIOS: Array<{ id: DemoScenarioId; label: string }> = [
  { id: 'v4_frozen', label: 'V4 Frozen Baseline' },
  { id: 'demo_recovery_compliance', label: 'Compliance & Trusted Demo' },
  { id: 'demo_restricted_origin', label: 'Restricted-Origin Demo' },
];

export function TopBar({ state, actorRole, onRoleChange, disabled, onScenario, onExpire, onReset, rightSlot, scenarioId, onDemoScenario, onRegulatoryReplay }: {
  state: CarbonClearUiState | null;
  actorRole: DemoRole;
  onRoleChange: (role: DemoRole) => void;
  disabled: boolean;
  onScenario: (patch: { budgetCents?: number; peerBMaxT?: number | null }) => void;
  onExpire: () => void;
  onReset: () => void;
  rightSlot?: ReactNode;
  /** Continuum (#50) demo controls — scenario applies to the next run; replay is explicitly simulated. */
  scenarioId?: DemoScenarioId;
  onDemoScenario?: (scenarioId: DemoScenarioId) => void;
  onRegulatoryReplay?: () => void;
}) {
  const [health, setHealth] = useState<Health | null>(null);
  const controls = useRef<HTMLDetailsElement>(null);
  const act = (action: () => void) => {
    if (controls.current) controls.current.open = false;
    action();
  };
  // Close the Q&A popover on an outside click/tap or Escape (standard menu behaviour).
  useEffect(() => {
    const close = (focusTrigger: boolean) => {
      const el = controls.current;
      if (!el?.open) return;
      el.open = false;
      if (focusTrigger) el.querySelector('summary')?.focus();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (controls.current && !controls.current.contains(e.target as Node)) close(false);
    };
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') close(true); };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);
  useEffect(() => {
    let mounted = true;
    const check = () => fetch('/api/health').then((r) => {
      if (!r.ok) throw new Error('Health unavailable');
      return r.json() as Promise<Health>;
    }).then((data) => { if (mounted) setHealth(data); }).catch(() => { if (mounted) setHealth(null); });
    void check();
    const timer = window.setInterval(() => void check(), 15000);
    return () => { mounted = false; window.clearInterval(timer); };
  }, []);
  return <header className="topbar">
    <div className="brand"><Infinity size={24} strokeWidth={1.8} aria-hidden="true" /><strong>Continuum</strong><span className="brand-divider" /><span className="muted">Control room</span></div>
    <Badge tone="warn">SYNTHETIC DEMO DATA</Badge>
    <Badge tone={state?.llmMode === 'LIVE' ? 'good' : 'muted'}><Radio size={11} /> {state ? state.llmMode === 'LIVE' ? 'LIVE LLM' : 'REPLAY MODE' : 'CONNECTING'}</Badge>
    <div className="topbar-spacer" />
    {rightSlot}
    <label className="role-switch"><span className="sr-only">Acting role</span><select aria-label="Acting role" value={actorRole} onChange={(e) => onRoleChange(e.target.value as DemoRole)} disabled={disabled}>
      <option value="Aprobator financiar">Aprobator financiar</option>
      <option value="Achizitor">Achizitor (≤ {state ? money(state.request.achizitorApprovalLimitCents) : '…'})</option>
    </select></label>
    <details ref={controls} className="qa-controls"><summary role="button">Q&amp;A controls <ChevronDown size={13} /></summary><div className="qa-popover">
      <div className="qa-popover-head"><p className="eyebrow">Scenario overrides · next run</p><button type="button" className="qa-close" aria-label="Close Q&amp;A controls" title="Close" onClick={() => { if (controls.current) { controls.current.open = false; controls.current.querySelector('summary')?.focus(); } }}><X size={13} /></button></div>
      <button disabled={disabled} onClick={() => act(() => onScenario({ budgetCents: 37000000 }))}>Budget €370k</button>
      <button disabled={disabled} onClick={() => act(() => onScenario({ peerBMaxT: 150 }))}>Peer B max 150 t</button>
      <button disabled={disabled || !state?.expiresAt} onClick={() => act(onExpire)}>Simulate Quote Expiry</button>
      <button disabled={disabled} onClick={() => act(onReset)}>Reset Demo</button>
      {onDemoScenario && <><p className="eyebrow qa-section">Continuum demo scenario · next run</p>
        <label className="qa-scenario"><span className="sr-only">Demo scenario</span><select aria-label="Demo scenario" value={scenarioId ?? 'v4_frozen'} disabled={disabled} onChange={(e) => onDemoScenario(e.target.value as DemoScenarioId)}>
          {SCENARIOS.map((sc) => <option key={sc.id} value={sc.id}>{sc.label}</option>)}
        </select></label></>}
      {onRegulatoryReplay && <button disabled={disabled || state?.workflowState !== 'AWAITING_APPROVAL' || !state?.decisionSet} onClick={() => act(onRegulatoryReplay)}>Replay Regulatory Update (Simulated)</button>}
      {state?.catalogMeta && <small className="qa-catalog"><i className={`dot ${state.catalogMeta.verificationStatus === 'VERIFIED_PRIMARY_SOURCE' ? 'good' : 'warn'}`} />{state.catalogMeta.verificationStatus === 'VERIFIED_PRIMARY_SOURCE' ? 'Verified Catalog' : 'Dev Stub Catalog'} · {state.catalogMeta.catalogVersion}</small>}
      <div className="peer-health">{['B', 'C', 'D'].map((id) => <span key={id} title={`Peer ${id}: ${health ? health.peers[id]?.reachable ? 'reachable' : 'unreachable' : 'unknown'}`}><i className={`dot ${health ? health.peers[id]?.reachable ? 'good' : 'bad' : ''}`} />{id}</span>)}</div>
      <small className="muted">{state ? words(state.workflowState) : 'Waiting for API'}</small>
    </div></details>
  </header>;
}
