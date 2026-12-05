import type { CarbonClearUiState } from '@carbonclear/shared';

/** 12-Day Inventory & Downtime Timeline (Days 0-11): Baseline A vs Winning B+C2. Owned by Dev 4 (Issue #5). */
export function InventoryChart({ state }: { state: CarbonClearUiState | null }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 text-sm">
      <h2 className="font-semibold text-slate-200">4. 12-Day Inventory Timeline (Days 0–11)</h2>
      <p className="text-xs text-slate-400 mt-1">
        {state?.winningPlan ? `Downtime: ${state.winningPlan.downtimeDays} days` : 'Scaffold ready for Issue #5 (Dev 4).'}
      </p>
    </div>
  );
}
