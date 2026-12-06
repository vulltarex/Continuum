import { CircleHelp, Star } from 'lucide-react';
import type { CarbonClearUiState } from '@carbonclear/shared';
import { Badge, Empty } from './ui/primitives.js';
import { money } from '../lib/format.js';
import { CANDIDATE_AVAILABILITY_LABELS, PLAN_CATEGORY_LABELS, candidateAvailability } from './offer-plan-format.js';

export function PlanComparisonTable({ state, exCbam = false, selectedKey, onSelect, onInspect }: {
  state: CarbonClearUiState | null;
  exCbam?: boolean;
  selectedKey?: string | null;
  onSelect?: (key: string) => void;
  onInspect?: (key: string) => void;
}) {
  const plans = state ? [state.benchmarkA, ...state.evaluatedPlans].filter((p, i, all) => p && all.findIndex((a) => a?.planKey === p.planKey) === i) : [];
  const comparison = state?.cbamComparison;
  // Continuum (#50): when a decision set exists, rows reflect each candidate's real approvability & categories.
  const decisionSet = state?.decisionSet ?? null;
  const candidateByKey = new Map((decisionSet?.candidates ?? []).map((c) => [c.planKey, c]));
  const authoritativeKey = decisionSet?.candidates.find((c) => c.candidateId === (state?.selectedCandidateId ?? decisionSet.selectedCandidateId))?.planKey ?? null;
  const highlightedKey = selectedKey ?? authoritativeKey;
  const nowMs = Date.now();
  return <>
    {!plans.length ? <Empty>Complete supply plans will appear after supplier discovery.</Empty> : <table className="plan-table"><thead><tr><th>Complete plan</th><th>{exCbam ? 'Ex-CBAM' : 'Landed cost'}</th><th>CBAM</th><th>Outage</th><th>Decision</th>{onInspect && <th className="plan-about-col" aria-label="About plan" />}</tr></thead><tbody>
      {plans.map((p) => {
        if (!p) return null;
        const candidate = candidateByKey.get(p.planKey);
        const availability = candidate && decisionSet ? candidateAvailability(candidate, decisionSet, nowMs) : null;
        const blocked = availability === 'BLOCKED';
        const displayName = p.isBenchmark ? 'Benchmark A' : p.planKey;
        return <tr key={p.planKey} className={`${p.planKey === state?.winningPlan?.planKey ? 'winner' : ''} ${p.planKey === highlightedKey ? 'selected' : ''} ${blocked ? 'blocked' : ''} ${exCbam && comparison?.cbamFlipDetected && p.planKey === comparison.cheapestExCbamPlanKey ? 'counterfactual' : ''}`} onClick={() => onSelect?.(p.planKey)}>
          <td>
            <button type="button" className="plan-select" title={candidate?.nonExecutableReason ?? p.explanationSummary ?? p.label} onClick={(e) => { e.stopPropagation(); onSelect?.(p.planKey); }}>
              <strong>{displayName}</strong>
              {candidate?.usesFavoriteSupplier && <Star size={11} className="plan-favorite" aria-label="Uses a favorite supplier" />}
            </button>
            {candidate && candidate.categories.length > 0 && <span className="plan-categories">{candidate.categories.map((c) => <span key={c} className={`plan-category ${c === 'RECOMMENDED' ? 'recommended' : ''}`}>{PLAN_CATEGORY_LABELS[c]}</span>)}</span>}
          </td>
          <td className="numeric">{money(exCbam ? p.exCbamCents : p.landedCostCents)}</td><td className="numeric muted">{money(p.cbamCents)}</td><td><span className={p.downtimeDays ? 'warn-text numeric' : 'good-text numeric'}>{p.downtimeDays}d</span></td>
          <td>{availability
            ? <Badge tone={CANDIDATE_AVAILABILITY_LABELS[availability].tone}>{CANDIDATE_AVAILABILITY_LABELS[availability].label}</Badge>
            : <Badge tone={p.isBenchmark ? 'muted' : !p.withinBudget ? 'bad' : p.planKey === state?.winningPlan?.planKey ? 'good' : 'warn'}>{p.isBenchmark ? 'Benchmark' : !p.withinBudget ? 'Over budget' : p.planKey === state?.winningPlan?.planKey ? p.continuity ? 'Recommended' : 'Recommended fallback' : 'Fallback'}</Badge>}</td>
          {onInspect && <td className="plan-about-col">
            <button
              type="button"
              className="plan-about-btn"
              aria-label={`About ${displayName}`}
              title={`About ${displayName}`}
              onClick={(e) => { e.stopPropagation(); onInspect(p.planKey); }}
            >
              <CircleHelp size={13} aria-hidden="true" />
            </button>
          </td>}
        </tr>;
      })}
    </tbody></table>}
    {comparison?.cbamFlipDetected && <div className="comparison-note"><Badge tone="warn">{exCbam ? 'Counterfactual only' : 'Carbon changes the ranking'}</Badge><span>{comparison.cheapestExCbamPlanKey} {money(comparison.cheapestExCbamExCbamCents)} ex-CBAM → {money(comparison.cheapestExCbamLandedCents)} landed. {comparison.recommendedPlanKey} {money(comparison.recommendedLandedCents)} landed.{comparison.recommendedExCbamCents !== null && comparison.cheapestExCbamExCbamCents !== null ? ` Ex-CBAM gap: ${money(comparison.recommendedExCbamCents - comparison.cheapestExCbamExCbamCents)}.` : ''}</span></div>}
  </>;
}
