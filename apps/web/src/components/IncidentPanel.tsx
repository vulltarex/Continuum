import type { DemoRole } from '@carbonclear/shared';

/** Incident notice input + Nominal/Ambiguous presets + Trigger Recovery CTA. Owned by Dev 4 (Issue #5). */
export function IncidentPanel(_props: {
  onTrigger: (rawNotice: string, actorRole: DemoRole) => Promise<void>;
  isStreaming: boolean;
}) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 text-sm">
      <h2 className="font-semibold text-slate-200">1. Incident Trigger (PO #1042)</h2>
      <p className="text-xs text-slate-400 mt-1">Scaffold ready for Issue #5 (Dev 4).</p>
    </div>
  );
}
