import type { CarbonClearUiState } from '@carbonclear/shared';

/** Live AG-UI step timeline + redacted A2A discovery/bargaining feed. Owned by Claude 1 Pro (Full-Stack Engineer). */
export function AgentTimelineFeed({ state }: { state: CarbonClearUiState | null }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 text-sm flex-1">
      <h2 className="font-semibold text-slate-200">2. Live AG-UI &amp; A2A Stream</h2>
      <p className="text-xs text-slate-400 mt-1">
        {state ? `${state.timeline.length} events` : 'Awaiting recovery run...'}
      </p>
    </div>
  );
}
