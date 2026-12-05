import { useState } from 'react';
import type {
  CarbonClearUiState,
  DemoRole,
  PendingInterruptDto,
  UseCarbonClearRunReturn,
} from '@carbonclear/shared';

/**
 * Frontend AG-UI 1.0 SSE client (@ag-ui/client HttpAgent) + reload hydration hook.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */
export function useCarbonClearRun(): UseCarbonClearRunReturn {
  const [state] = useState<CarbonClearUiState | null>(null);
  const [isStreaming] = useState(false);
  const [error] = useState<string | null>(null);
  const [pendingInterrupt] = useState<PendingInterruptDto | null>(null);

  return {
    state,
    isStreaming,
    error,
    pendingInterrupt,
    async triggerRecovery(_rawNotice: string, _actorRole: DemoRole) {
      throw new Error('TODO(Claude 1 Pro): connect POST /ag-ui/run via @ag-ui/client');
    },
    async submitApproval(_decision: 'APPROVED' | 'REJECTED', _reason?: string) {
      throw new Error('TODO(Claude 1 Pro): send AG-UI resume[] payload');
    },
    async submitClarification(_clarificationText: string) {
      throw new Error('TODO(Claude 1 Pro): send NEEDS_CLARIFICATION resume payload');
    },
    async refreshState() {
      throw new Error('TODO(Claude 1 Pro): hydrate snapshot from GET /api/state');
    },
  };
}
