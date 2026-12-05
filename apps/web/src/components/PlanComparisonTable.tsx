import type { CarbonClearUiState } from '@carbonclear/shared';

/** Single Unified Plan Comparison Table (A, B+C1, B+D1, B+C2, C+D) + Ex-CBAM toggle. Owned by Dev 4 (Issue #5). */
export function PlanComparisonTable({ state }: { state: CarbonClearUiState | null }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 text-sm">
      <h2 className="font-semibold text-slate-200">3. Unified Plan Comparison &amp; CBAM</h2>
      <p className="text-xs text-slate-400 mt-1">
        {state ? `${state.evaluatedPlans.length} plans evaluated` : 'Scaffold ready for Issue #5 (Dev 4).'}
      </p>
    </div>
  );
}
