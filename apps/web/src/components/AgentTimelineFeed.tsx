import { useEffect, useRef, useState } from 'react';
import { Activity, ArrowUpRight } from 'lucide-react';
import type { CarbonClearUiState } from '@carbonclear/shared';
import { Badge, Empty } from './ui/primitives.js';
import { time, words } from '../lib/format.js';
import {
  actorLabel,
  computeStepDelayMs,
  describeWorkingStatus,
  visibleMessageCount,
} from './agent-activity-pacing.js';

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

interface RevealProgress {
  threadId: string | null;
  count: number;
  baseline: number;
}

export function AgentTimelineFeed({
  state,
  isStreaming,
  liveThreadId = null,
  onOpenAudit,
}: {
  state: CarbonClearUiState | null;
  isStreaming: boolean;
  liveThreadId?: string | null;
  onOpenAudit: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);

  const timeline = state?.timeline ?? [];
  const threadId = state?.threadId ?? null;
  const isLiveThread = Boolean(threadId && (isStreaming || liveThreadId === threadId));
  const reducedMotion = prefersReducedMotion();

  const [progress, setProgress] = useState<RevealProgress>(() => {
    const immediate = !threadId ? 0 : !isLiveThread || reducedMotion ? timeline.length : 0;
    return { threadId, count: immediate, baseline: immediate };
  });

  // Derive the synchronous visible count so F5 hydration renders immediately with zero flicker,
  // while live runs start from 0 and pace through each agent step.
  const isThreadSynced = progress.threadId === threadId;
  const effectiveCount = !threadId
    ? 0
    : !isThreadSynced
      ? !isLiveThread || reducedMotion
        ? timeline.length
        : 0
      : Math.min(progress.count, timeline.length);
  const effectiveBaseline = !threadId
    ? 0
    : !isThreadSynced
      ? !isLiveThread || reducedMotion
        ? timeline.length
        : 0
      : Math.min(progress.baseline, timeline.length);

  // Sync progress state when switching threads, hydrating, resetting, or honoring reduced motion.
  useEffect(() => {
    if (!threadId) {
      stickToBottomRef.current = true;
      setProgress((prev) => (prev.threadId === null && prev.count === 0 ? prev : { threadId: null, count: 0, baseline: 0 }));
      return;
    }
    if (progress.threadId !== threadId) {
      stickToBottomRef.current = true;
      const startCount = !isLiveThread || reducedMotion ? timeline.length : 0;
      setProgress({ threadId, count: startCount, baseline: startCount });
      return;
    }
    if (reducedMotion && progress.count < timeline.length) {
      setProgress((prev) => ({ ...prev, count: timeline.length }));
      return;
    }
    if (timeline.length < progress.count) {
      setProgress((prev) => ({
        ...prev,
        count: timeline.length,
        baseline: Math.min(prev.baseline, timeline.length),
      }));
    }
  }, [threadId, isLiveThread, reducedMotion, timeline.length, progress.threadId, progress.count]);

  // Pace newly arrived timeline entries one step at a time with a brief beat before agent handoffs.
  const currentItem = effectiveCount > 0 ? timeline[effectiveCount - 1] : undefined;
  const nextItem = effectiveCount < timeline.length ? timeline[effectiveCount] : undefined;
  const remainingCount = Math.max(0, timeline.length - effectiveCount);

  useEffect(() => {
    if (!threadId || !isThreadSynced || reducedMotion) return;
    if (effectiveCount >= timeline.length) return;
    const delayMs = computeStepDelayMs(currentItem, nextItem, remainingCount);
    const timer = window.setTimeout(() => {
      setProgress((prev) => {
        if (prev.threadId !== threadId) return prev;
        return { ...prev, count: Math.min(prev.count + 1, timeline.length) };
      });
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [threadId, isThreadSynced, reducedMotion, effectiveCount, timeline.length, currentItem, nextItem, remainingCount]);

  const visibleItems = timeline.slice(0, effectiveCount);
  const hasQueued = effectiveCount < timeline.length;
  const isWorking = isStreaming || hasQueued;
  const workingStatus = describeWorkingStatus(currentItem, nextItem, isStreaming);

  // Follow newly revealed steps automatically unless the user intentionally scrolled up to read earlier ones.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !stickToBottomRef.current) return;
    el.scrollTo({ top: el.scrollHeight, behavior: isWorking && !reducedMotion ? 'smooth' : 'auto' });
  }, [visibleItems.length, workingStatus?.label, isWorking, reducedMotion]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 56;
  };

  const badgeLabel = isWorking
    ? currentItem
      ? words(currentItem.step)
      : 'Working'
    : state
      ? words(state.workflowState)
      : 'CONNECTING';
  const displayedMessages = visibleMessageCount(effectiveCount, timeline.length, state?.a2aTranscript.length ?? 0);

  return (
    <section className="panel timeline-panel">
      <div className="panel-heading">
        <h2>
          <Activity size={15} /> Agent activity
        </h2>
        <Badge tone={isWorking ? 'blue' : 'muted'}>
          {isWorking && <i className="timeline-badge-dot" aria-hidden="true" />}
          {badgeLabel}
        </Badge>
      </div>
      <div
        ref={scrollRef}
        className="timeline-scroll"
        onScroll={handleScroll}
        aria-live="polite"
        aria-relevant="additions"
      >
        {!visibleItems.length && !workingStatus ? (
          <Empty>The workflow will appear here as AG-UI events arrive.</Empty>
        ) : (
          <>
            {visibleItems.map((item, idx) => {
              const isLatest = idx === visibleItems.length - 1;
              const isActiveStep =
                isWorking &&
                isLatest &&
                (item.status === 'running' || Boolean(nextItem && item.actor === nextItem.actor));
              const isFresh = idx >= effectiveBaseline;
              const dotTone =
                item.status === 'error'
                  ? 'bad'
                  : item.status === 'warn'
                    ? 'warn'
                    : item.status === 'done'
                      ? 'good'
                      : 'blue';
              return (
                <article
                  className={`timeline-item ${item.status}${isFresh ? ' timeline-item-enter' : ''}${isActiveStep ? ' is-active' : ''}`}
                  key={item.id}
                >
                  <i className={`dot ${dotTone}${isActiveStep ? ' working-pulse' : ''}`} />
                  <div>
                    <div className="timeline-meta">
                      <span>{actorLabel(item.actor)}</span>
                      <time>{time(item.timestamp)}</time>
                    </div>
                    <strong className={isActiveStep ? 'timeline-title-shimmer' : undefined}>{item.title}</strong>
                    <p>{item.detail}</p>
                  </div>
                </article>
              );
            })}
            {workingStatus && (
              <div className={`timeline-working ${workingStatus.phase}`} role="status" aria-live="polite">
                <span className="timeline-spark" aria-hidden="true">
                  <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor">
                    <path d="M8 1.2 9.45 6.55 14.8 8 9.45 9.45 8 14.8 6.55 9.45 1.2 8 6.55 6.55Z" />
                  </svg>
                </span>
                <span className="timeline-working-text">{workingStatus.label}</span>
              </div>
            )}
          </>
        )}
      </div>
      <button className="audit-link" onClick={onOpenAudit}>
        Inspect A2A payloads &amp; persisted activity{' '}
        <span>
          {displayedMessages} messages <ArrowUpRight size={13} />
        </span>
      </button>
    </section>
  );
}
