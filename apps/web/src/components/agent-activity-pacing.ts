import type { AgentTimelineItem } from '@carbonclear/shared';

/** Human-readable actor names for emitted workflow, compliance, peer and decision-set events. */
export const ACTOR_LABELS: Record<string, string> = {
  'workflow-orchestrator': 'Workflow orchestrator',
  'recovery-agent': 'Recovery agent',
  'negotiation-agent': 'Negotiation agent',
  'compliance-agent': 'Compliance agent',
  'compliance-engine': 'Compliance engine',
  'policy-gateway': 'Policy gateway (A2A)',
  optimizer: 'Optimizer',
  'peer-B': 'Supplier Peer B',
  'peer-C': 'Supplier Peer C',
  'peer-D': 'Supplier Peer D',
  'demo-achizitor': 'Buyer (Achizitor)',
  'demo-aprobator-financiar': 'Financial approver',
};

export function actorLabel(actor: string): string {
  if (ACTOR_LABELS[actor]) return ACTOR_LABELS[actor];
  const peerMatch = actor.match(/^peer-([A-Za-z0-9]+)$/);
  if (peerMatch) return `Supplier Peer ${peerMatch[1]}`;
  return actor
    .replace(/[-_]+/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}

/** Pacing constants (ms) tuned for natural Claude-style working cadence without slowing down live demos. */
export const PACING_MS = {
  initialBeat: 240,
  runningStep: 620,
  completedStep: 440,
  actorHandoffExtra: 280,
  burstThreshold: 12,
  burstScale: 0.75,
  minStepDelay: 260,
} as const;

/**
 * Computes how long to pause on `current` before revealing `next` in the Agent activity feed.
 * - `running` steps dwell slightly longer so the user sees the active working animation.
 * - Switching to a different actor adds a short handoff beat before the next agent takes over.
 * - Very long bursts compress slightly so total playback stays snappy (~6–9s).
 */
export function computeStepDelayMs(
  current: AgentTimelineItem | undefined,
  next: AgentTimelineItem | undefined,
  remainingCount: number,
): number {
  if (!current) return PACING_MS.initialBeat;
  const base = current.status === 'running' ? PACING_MS.runningStep : PACING_MS.completedStep;
  const handoff = next && current.actor !== next.actor ? PACING_MS.actorHandoffExtra : 0;
  const raw = base + handoff;
  if (remainingCount > PACING_MS.burstThreshold) {
    return Math.max(PACING_MS.minStepDelay, Math.round(raw * PACING_MS.burstScale));
  }
  return raw;
}

export interface WorkingStatus {
  phase: 'starting' | 'working' | 'handoff';
  label: string;
}

/** Describes the Claude-style live status row shown while agents are working or handing off. */
export function describeWorkingStatus(
  current: AgentTimelineItem | undefined,
  next: AgentTimelineItem | undefined,
  isStreaming: boolean,
): WorkingStatus | null {
  if (!isStreaming && !next) return null;
  if (!current && !next) {
    return { phase: 'starting', label: 'Starting workflow…' };
  }
  if (!current && next) {
    return { phase: 'working', label: `${actorLabel(next.actor)} is starting…` };
  }
  if (current && next && current.actor !== next.actor) {
    return { phase: 'handoff', label: `Handing off to ${actorLabel(next.actor)}…` };
  }
  if (current && current.status === 'running') {
    return { phase: 'working', label: `${actorLabel(current.actor)} is working…` };
  }
  if (next) {
    return { phase: 'working', label: `${actorLabel(next.actor)} is working…` };
  }
  return { phase: 'working', label: `${actorLabel(current!.actor)} is working…` };
}

/**
 * Progressive A2A message count displayed in the footer while paced reveal is in progress,
 * preventing the final message total from appearing before the timeline reaches it.
 */
export function visibleMessageCount(revealedCount: number, totalItems: number, totalMessages: number): number {
  if (totalMessages <= 0) return 0;
  if (totalItems <= 0 || revealedCount >= totalItems) return totalMessages;
  if (revealedCount <= 0) return 0;
  return Math.min(totalMessages, Math.max(0, Math.round((revealedCount / totalItems) * totalMessages)));
}
