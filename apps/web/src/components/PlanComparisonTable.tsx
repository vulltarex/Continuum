import type { CarbonClearUiState } from '@carbonclear/shared';
import { Badge, Empty } from './ui/primitives.js';
import { money } from '../lib/format.js';

export function PlanComparisonTable({ state, exCbam = false, selectedKey, onSelect }: {
  state: CarbonClearUiState | null; exCbam?: boolean; selectedKey?: string | null; onSelect?: (key: string) => void;
}) {
  const plans = state ? [state.benchmarkA, ...state.evaluatedPlans].filter((p, i, all) => p && all.findIndex((a) => a?.planKey === p.planKey) === i) : [];
  const comparison = state?.cbamComparison;
  return <>
    {!plans.length ? <Empty>Complete supply plans will appear after supplier discovery.</Empty> : <table className="plan-table"><thead><tr><th>Complete plan</th><th>{exCbam ? 'Ex-CBAM' : 'Landed cost'}</th><th>CBAM</th><th>Outage</th><th>Decision</th></tr></thead><tbody>
      {plans.map((p) => p && <tr key={p.planKey} onClick={() => onSelect?.(p.planKey)} className={`${p.planKey === state?.winningPlan?.planKey ? 'winner' : ''} ${p.planKey === selectedKey ? 'selected' : ''} ${exCbam && comparison?.cbamFlipDetected && p.planKey === comparison.cheapestExCbamPlanKey ? 'counterfactual' : ''}`}>
        <td><button className="plan-select" title={p.explanationSummary ?? p.label} onClick={(e) => { e.stopPropagation(); onSelect?.(p.planKey); }}><strong>{p.isBenchmark ? 'Benchmark A' : p.planKey}</strong></button></td>
        <td className="numeric">{money(exCbam ? p.exCbamCents : p.landedCostCents)}</td><td className="numeric muted">{money(p.cbamCents)}</td><td><span className={p.downtimeDays ? 'warn-text numeric' : 'good-text numeric'}>{p.downtimeDays}d</span></td>
        <td><Badge tone={p.isBenchmark ? 'muted' : !p.withinBudget ? 'bad' : p.planKey === state?.winningPlan?.planKey ? 'good' : 'warn'}>{p.isBenchmark ? 'Benchmark' : !p.withinBudget ? 'Over budget' : p.planKey === state?.winningPlan?.planKey ? p.continuity ? 'Recommended' : 'Recommended fallback' : 'Fallback'}</Badge></td>
      </tr>)}
    </tbody></table>}
    {comparison?.cbamFlipDetected && <div className="comparison-note"><Badge tone="warn">{exCbam ? 'Counterfactual only' : 'Carbon changes the ranking'}</Badge><span>{comparison.cheapestExCbamPlanKey} {money(comparison.cheapestExCbamExCbamCents)} ex-CBAM → {money(comparison.cheapestExCbamLandedCents)} landed. {comparison.recommendedPlanKey} {money(comparison.recommendedLandedCents)} landed.{comparison.recommendedExCbamCents !== null && comparison.cheapestExCbamExCbamCents !== null ? ` Ex-CBAM gap: ${money(comparison.recommendedExCbamCents - comparison.cheapestExCbamExCbamCents)}.` : ''}</span></div>}
  </>;
}
