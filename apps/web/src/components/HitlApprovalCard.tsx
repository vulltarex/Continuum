import type { CarbonClearUiState, PendingInterruptDto } from '@carbonclear/shared';

/** Revision-bound HITL Approval Card (plan_id, rev, hash, 15m TTL, RBAC role gate). Owned by Dev 4 (Issue #5). */
export function HitlApprovalCard(_props: {
  state: CarbonClearUiState | null;
  pendingInterrupt: PendingInterruptDto | null;
  onDecision: (decision: 'APPROVED' | 'REJECTED', reason?: string) => Promise<void>;
}) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 text-sm">
      <h2 className="font-semibold text-slate-200">5. HITL Approval &amp; Local POs</h2>
      <p className="text-xs text-slate-400 mt-1">Scaffold ready for Issue #5 (Dev 4).</p>
    </div>
  );
}
