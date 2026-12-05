import type { CarbonClearUiState } from '@carbonclear/shared';

/** Header bar (56px): Synthetic Demo badge, PO #1042 status, Role switcher, Q&A Controls. Owned by Claude 1 Pro (Full-Stack Engineer). */
export function TopBar({ state }: { state: CarbonClearUiState | null }) {
  return (
    <header className="h-14 border-b border-slate-800 px-4 flex items-center justify-between bg-slate-900">
      <div className="flex items-center gap-3">
        <span className="font-bold tracking-tight">CARBONCLEAR</span>
        <span className="text-xs px-2 py-0.5 rounded bg-amber-500/20 text-amber-300">
          SYNTHETIC DEMO DATA
        </span>
      </div>
      <div className="text-xs text-slate-300">
        {state
          ? `${state.initialOrder?.orderCode ?? `CN ${state.request.cnCode}`} · ${state.workflowState}`
          : 'PO-1042 · Ready'}
      </div>
    </header>
  );
}
