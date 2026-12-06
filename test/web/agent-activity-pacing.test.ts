import { describe, expect, it } from 'vitest';
import type { AgentTimelineItem } from '@carbonclear/shared';
import {
  PACING_MS,
  actorLabel,
  computeStepDelayMs,
  describeWorkingStatus,
  visibleMessageCount,
} from '../../apps/web/src/components/agent-activity-pacing.js';

function item(over: Partial<AgentTimelineItem> = {}): AgentTimelineItem {
  return {
    id: 'evt-1',
    timestamp: '2026-12-06T12:40:01.000Z',
    step: 'DIAGNOSING',
    actor: 'recovery-agent',
    title: 'Diagnosing disruption notice',
    detail: 'Evaluating incident notice against PO-1042.',
    status: 'running',
    ...over,
  };
}

describe('Agent activity pacing helpers', () => {
  it('resolves human-readable labels for workflow agents, peers and unknown ids', () => {
    expect(actorLabel('recovery-agent')).toBe('Recovery agent');
    expect(actorLabel('policy-gateway')).toBe('Policy gateway (A2A)');
    expect(actorLabel('peer-C')).toBe('Supplier Peer C');
    expect(actorLabel('peer-X')).toBe('Supplier Peer X');
    expect(actorLabel('custom-worker')).toBe('Custom worker');
  });

  it('paces running steps longer than done steps and adds a handoff pause when switching agents', () => {
    const running = item({ actor: 'recovery-agent', status: 'running' });
    const done = item({ id: 'evt-2', actor: 'recovery-agent', status: 'done' });
    const nextAgent = item({ id: 'evt-3', actor: 'policy-gateway', step: 'DISCOVERY', status: 'running' });

    expect(computeStepDelayMs(undefined, running, 5)).toBe(PACING_MS.initialBeat);
    expect(computeStepDelayMs(running, done, 5)).toBe(PACING_MS.runningStep);
    expect(computeStepDelayMs(done, item({ id: 'evt-2b', actor: 'recovery-agent', status: 'done' }), 5)).toBe(
      PACING_MS.completedStep,
    );
    expect(computeStepDelayMs(done, nextAgent, 5)).toBe(PACING_MS.completedStep + PACING_MS.actorHandoffExtra);
    expect(computeStepDelayMs(running, nextAgent, 5)).toBe(PACING_MS.runningStep + PACING_MS.actorHandoffExtra);
  });

  it('compresses step delays slightly for large bursts without dropping below the minimum floor', () => {
    const done = item({ actor: 'recovery-agent', status: 'done' });
    const nextSame = item({ id: 'evt-2', actor: 'recovery-agent', status: 'done' });
    const normal = computeStepDelayMs(done, nextSame, 6);
    const burst = computeStepDelayMs(done, nextSame, PACING_MS.burstThreshold + 4);

    expect(burst).toBeLessThan(normal);
    expect(burst).toBeGreaterThanOrEqual(PACING_MS.minStepDelay);
  });

  it('describes starting, working, handoff and settled states cleanly', () => {
    const running = item({ actor: 'recovery-agent', status: 'running' });
    const done = item({ id: 'evt-2', actor: 'recovery-agent', status: 'done' });
    const gateway = item({ id: 'evt-3', actor: 'policy-gateway', status: 'running' });

    expect(describeWorkingStatus(undefined, undefined, false)).toBeNull();
    expect(describeWorkingStatus(done, undefined, false)).toBeNull();
    expect(describeWorkingStatus(undefined, undefined, true)).toEqual({
      phase: 'starting',
      label: 'Starting workflow…',
    });
    expect(describeWorkingStatus(running, done, false)).toEqual({
      phase: 'working',
      label: 'Recovery agent is working…',
    });
    expect(describeWorkingStatus(done, gateway, false)).toEqual({
      phase: 'handoff',
      label: 'Handing off to Policy gateway (A2A)…',
    });
  });

  it('reveals footer A2A message counts progressively and settles on the exact count', () => {
    expect(visibleMessageCount(0, 12, 18)).toBe(0);
    expect(visibleMessageCount(6, 12, 18)).toBe(9);
    expect(visibleMessageCount(12, 12, 18)).toBe(18);
    expect(visibleMessageCount(15, 12, 18)).toBe(18);
    expect(visibleMessageCount(4, 12, 0)).toBe(0);
  });
});
