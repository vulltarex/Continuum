import type { CarbonClearUiState } from '@carbonclear/shared';

/** Redacted A2A Leak Proof & SQLite Audit Trail Drawer. Owned by Dev 4 (Issue #5). */
export function AuditDrawer({ state }: { state: CarbonClearUiState | null }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 text-xs text-slate-400">
      Audit &amp; A2A Leak Proof ({state?.a2aTranscript.length ?? 0} messages recorded)
    </div>
  );
}
