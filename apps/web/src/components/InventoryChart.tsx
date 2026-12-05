import type { CarbonClearUiState, EvaluatedPlan } from '@carbonclear/shared';
import { Empty } from './ui/primitives.js';
import { tonnes } from '../lib/format.js';

export function InventoryChart({ state, plan }: { state: CarbonClearUiState | null; plan?: EvaluatedPlan | null }) {
  const selected = plan ?? state?.winningPlan;
  const baseline = state?.benchmarkA;
  const points = selected?.dailyTimeline ?? [];
  const allPoints = [...points, ...(baseline?.dailyTimeline ?? [])];
  const max = Math.max(1, ...allPoints.map((p) => p.endStockT));
  const lastDay = Math.max(1, (state?.request.horizonDays ?? 12) - 1);
  const x = (day: number) => 38 + day / lastDay * 692;
  const y = (stock: number) => 94 - stock / max * 70;
  const path = (p: EvaluatedPlan) => p.dailyTimeline.map((v, i) => `${i ? 'L' : 'M'}${x(v.day)},${y(v.endStockT)}`).join(' ');
  return <section className="panel inventory-panel">
    <div className="panel-heading"><h2>Inventory continuity</h2><span className="micro muted numeric">{state ? `${tonnes(state.request.dailyConsumptionT)}/day · days 0–${lastDay}` : 'Awaiting simulation'}</span></div>
    {!points.length ? <Empty>The stock simulation will compare the benchmark with the recommended plan.</Empty> : <>
      <div className="chart-legend">{baseline && <span className="muted">○ Benchmark A · {baseline.downtimeDays}d outage</span>}<span className="good-text">● {selected?.planKey} · {selected?.downtimeDays}d outage</span><span className="muted numeric">Buffer {tonnes(selected?.minPreArrivalBufferT ?? 0)} · closing stock</span></div>
      <svg viewBox="0 0 760 118" role="img" aria-label={`Daily closing stock: ${selected?.planKey}, ${selected?.downtimeDays} outage days; benchmark ${baseline?.downtimeDays ?? 'unavailable'} outage days`}>
        <defs><linearGradient id="cc-stock-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#2f74f2" stopOpacity="0.22" /><stop offset="100%" stopColor="#2f74f2" stopOpacity="0" /></linearGradient></defs>
        {[0, max].map((t) => <g key={t}><line x1="38" y1={y(t)} x2="730" y2={y(t)} stroke="#e6ebf2" /><text x="30" y={y(t) + 3} textAnchor="end">{t}t</text></g>)}
        {baseline?.dailyTimeline.filter((p) => p.deficitT > 0).map((p) => <rect key={p.day} x={x(p.day) - 8} y="20" width="16" height="74" fill="#ef4444" opacity="0.08" rx="3" />)}
        {baseline && <path d={path(baseline)} fill="none" stroke="#94a3b8" strokeWidth="1.75" strokeDasharray="5 4" />}
        {selected && selected.dailyTimeline.length > 0 && <path d={`${path(selected)} L${x(selected.dailyTimeline[selected.dailyTimeline.length - 1]!.day)},${y(0)} L${x(selected.dailyTimeline[0]!.day)},${y(0)} Z`} fill="url(#cc-stock-fill)" />}
        {selected && <path d={path(selected)} fill="none" stroke="#1a5fdc" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
        {points.map((p) => <g key={p.day}><circle cx={x(p.day)} cy={y(p.endStockT)} r="3.5" stroke="#fff" strokeWidth="1.5" fill={p.deficitT > 0 ? '#ef4444' : '#1a5fdc'}><title>{`Day ${p.day}: ${p.endStockT} t closing stock; arrivals ${p.arrivalsT} t; deficit ${p.deficitT} t; pre-consumption stock ${p.startStockT} t`}</title></circle><text x={x(p.day)} y="112" textAnchor="middle">{p.day}</text></g>)}
      </svg>
    </>}
  </section>;
}
