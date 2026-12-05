import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUp, FileText, Info, Lock, MessageSquareText, Package, Route, Sparkles, X } from 'lucide-react';
import type { AssistantAskResponse, AssistantCitation } from '@carbonclear/shared';
import type { DrawerTarget } from './OfferPlanDetailDrawer.js';

/**
 * Optional floating "Ask CarbonClear" assistant (#17): collapsed by default, bottom-right, NON-modal
 * (the page — including HITL approval — stays fully usable while it is open), strictly read-only,
 * grounded in the active thread's state, and gracefully degrading when the assistant is unavailable.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */

export const STARTER_QUESTIONS = [
  'What is happening right now?',
  'Why did B+C2 beat B+D1?',
  'How was estimated CBAM calculated?',
  'What happens if I reject this plan?',
] as const;

const MAX_QUESTION_CHARS = 1000;
const HISTORY_TURNS = 10;

type Availability = 'checking' | 'available' | 'unavailable';

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: AssistantCitation[];
  unavailableFacts?: string[];
  mode?: AssistantAskResponse['mode'];
}

export interface ContextualChatWidgetProps {
  threadId: string;
  focusedOfferId?: string | null;
  focusedPlanKey?: string | null;
  /** Opens the offer/plan detail drawer (#16) when a citation pill is clicked. */
  onCitation?: (target: Exclude<DrawerTarget, null>) => void;
}

const MODE_BADGE: Record<AssistantAskResponse['mode'], { label: string; cls: string; title: string }> = {
  LIVE: { label: 'LIVE', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700', title: 'Answer generated live by the language model from the current state' },
  REPLAY: { label: 'REPLAY', cls: 'border-brand-200 bg-brand-50 text-brand-700', title: 'Deterministic grounded answer (replay mode)' },
  DEGRADED_FALLBACK: { label: 'DEGRADED', cls: 'border-amber-200 bg-amber-50 text-amber-700', title: 'Live model unavailable — deterministic fallback answer' },
};

/** Short, human label for a citation pill: "offer-rfq-…-B-B1 (B/B1 rev 2)" → "B/B1 rev 2". */
export function citationLabel(c: AssistantCitation): string {
  const inner = c.label.match(/\(([^()]+)\)\s*$/)?.[1];
  const label = c.kind === 'offer' && inner ? inner : c.label;
  return label.length > 32 ? `${label.slice(0, 31)}…` : label;
}

/** Maps a citation to a drawer target when it points at something the drawer can show. */
export function citationTarget(c: AssistantCitation): Exclude<DrawerTarget, null> | null {
  if (c.kind === 'offer') return { kind: 'offer', offerId: c.id };
  if (c.kind === 'plan') return { kind: 'plan', planKey: c.id };
  return null;
}

function CitationIcon({ kind }: { kind: AssistantCitation['kind'] }) {
  const cls = 'h-3 w-3';
  if (kind === 'offer') return <Package aria-hidden className={cls} />;
  if (kind === 'plan') return <Route aria-hidden className={cls} />;
  return <FileText aria-hidden className={cls} />;
}

export function ContextualChatWidget({ threadId, focusedOfferId = null, focusedPlanKey = null, onCitation }: ContextualChatWidgetProps) {
  const [open, setOpen] = useState(false);
  const [availability, setAvailability] = useState<Availability>('checking');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [entered, setEntered] = useState(false);
  const panelId = useId();
  const launcherRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Availability from /api/health — failures are silent (no console noise) and simply hide the assistant.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/health')
      .then((r) => (r.ok ? (r.json() as Promise<{ assistantAvailable?: boolean }>) : { assistantAvailable: false }))
      .then((h) => !cancelled && setAvailability(h.assistantAvailable ? 'available' : 'unavailable'))
      .catch(() => !cancelled && setAvailability('unavailable'));
    return () => {
      cancelled = true;
    };
  }, []);

  // A different run means a different context: start a fresh conversation.
  useEffect(() => {
    setTurns([]);
    setNotice(null);
  }, [threadId]);

  useEffect(() => {
    if (!open) {
      setEntered(false);
      return;
    }
    const raf = requestAnimationFrame(() => {
      setEntered(true);
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, pending]);

  const close = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => launcherRef.current?.focus());
  }, []);

  const ask = useCallback(
    async (question: string) => {
      const q = question.trim().slice(0, MAX_QUESTION_CHARS);
      if (!q || pending) return;
      const userTurn: ChatTurn = { id: `u-${Date.now()}`, role: 'user', content: q };
      const history = turns.slice(-HISTORY_TURNS).map((t) => ({ role: t.role, content: t.content }));
      setTurns((prev) => [...prev, userTurn]);
      setDraft('');
      setNotice(null);
      setPending(true);
      try {
        const r = await fetch('/api/assistant/ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ threadId, question: q, history, focusedOfferId, focusedPlanKey }),
        });
        if (r.status === 503) {
          setAvailability('unavailable');
          setNotice('The assistant is unavailable right now. Procurement, recovery and approvals keep working normally.');
          return;
        }
        if (!r.ok) {
          setNotice('The assistant could not answer that. Try rephrasing — nothing in your workflow was affected.');
          return;
        }
        const answer = (await r.json()) as AssistantAskResponse;
        setTurns((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: answer.answer,
            citations: answer.citations,
            mode: answer.mode,
            ...(answer.unavailableFacts?.length ? { unavailableFacts: answer.unavailableFacts } : {}),
          },
        ]);
      } catch {
        setNotice('Connection to the assistant was interrupted. Nothing in your workflow was affected.');
      } finally {
        setPending(false);
      }
    },
    [focusedOfferId, focusedPlanKey, pending, threadId, turns],
  );

  const onInputKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void ask(draft);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  if (availability === 'checking') return null;

  if (availability === 'unavailable' && !open) {
    return (
      <div className="pointer-events-none fixed bottom-3 right-3 z-30" role="status">
        <span className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/95 px-3 py-1.5 text-[11px] text-slate-500 shadow-lg" title="The read-only assistant is not configured. Everything else works normally.">
          <Info aria-hidden className="h-3.5 w-3.5" /> Assistant unavailable
        </span>
      </div>
    );
  }

  const lastMode = [...turns].reverse().find((t) => t.mode)?.mode;
  const focusLabel = focusedPlanKey ? `plan ${focusedPlanKey}` : focusedOfferId ? 'the selected offer' : null;
  const remaining = MAX_QUESTION_CHARS - draft.length;

  return (
    <div className="fixed bottom-3 right-3 z-30 flex flex-col items-end gap-2">
      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-modal="false"
          aria-label="Ask Continuum — read-only assistant"
          onKeyDown={(e) => e.key === 'Escape' && close()}
          className={`flex h-[430px] w-[360px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl shadow-navy-900/20 origin-bottom-right transition duration-150 ease-out motion-reduce:transition-none ${entered ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'}`}
        >
          <header className="flex items-center gap-2 border-b border-slate-200 px-3 py-2">
            <Sparkles aria-hidden className="h-4 w-4 text-brand-600" />
            <h2 className="flex-1 text-sm font-semibold text-slate-900">Ask Continuum</h2>
            {lastMode && (
              <span title={MODE_BADGE[lastMode].title} className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${MODE_BADGE[lastMode].cls}`}>
                {MODE_BADGE[lastMode].label}
              </span>
            )}
            <button
              type="button"
              onClick={close}
              aria-label="Close assistant"
              className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              <X aria-hidden className="h-4 w-4" />
            </button>
          </header>

          <p className="flex items-center gap-1.5 border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
            <Lock aria-hidden className="h-3 w-3 shrink-0" /> Read-only assistant — cannot approve POs, negotiate, or modify budgets
          </p>

          <div ref={listRef} aria-live="polite" className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
            {turns.length === 0 && (
              <div>
                <p className="mb-2 text-xs text-slate-600">Ask about the current run. Answers use only the data on this screen.</p>
                <div className="flex flex-col gap-1.5">
                  {STARTER_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void ask(q)}
                      disabled={availability !== 'available'}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-left text-xs text-slate-700 transition-colors hover:border-brand-300 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {turns.map((t) =>
              t.role === 'user' ? (
                <div key={t.id} className="flex justify-end">
                  <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand-50 px-3 py-2 text-xs text-brand-700">{t.content}</p>
                </div>
              ) : (
                <div key={t.id} className="max-w-[92%]">
                  <p className="whitespace-pre-line rounded-2xl rounded-bl-sm bg-slate-100 px-3 py-2 text-xs leading-relaxed text-slate-900">{t.content}</p>
                  {t.citations && t.citations.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1" aria-label="Sources">
                      {t.citations.map((c) => {
                        const target = citationTarget(c);
                        const base = 'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]';
                        return target && onCitation ? (
                          <button
                            key={`${c.kind}-${c.id}`}
                            type="button"
                            onClick={() => onCitation(target)}
                            title={`Open ${c.kind} details — ${c.label}`}
                            className={`${base} border-brand-200 text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500`}
                          >
                            <CitationIcon kind={c.kind} /> {citationLabel(c)}
                          </button>
                        ) : (
                          <span key={`${c.kind}-${c.id}`} className={`${base} border-slate-200 text-slate-600`}>
                            <CitationIcon kind={c.kind} /> {citationLabel(c)}
                          </span>
                        );
                      })}
                    </div>
                  )}
                  {t.unavailableFacts && (
                    <p className="mt-1 text-[10px] text-slate-500">Not in the current data: {t.unavailableFacts.join(', ')}</p>
                  )}
                </div>
              ),
            )}

            {pending && (
              <div className="flex items-center gap-1 px-1" aria-label="Assistant is answering">
                {[0, 1, 2].map((i) => (
                  <span key={i} className="h-1.5 w-1.5 rounded-full bg-slate-500 motion-safe:animate-bounce" style={{ animationDelay: `${i * 120}ms` }} />
                ))}
              </div>
            )}
            {notice && (
              <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">{notice}</p>
            )}
          </div>

          <footer className="border-t border-slate-200 p-2">
            {focusLabel && <p className="mb-1 px-1 text-[10px] text-slate-500">Focused on {focusLabel}</p>}
            <div className="flex items-end gap-2 rounded-lg border border-slate-200 bg-white px-2 py-1.5 focus-within:outline-2 focus-within:outline-brand-500">
              <label htmlFor={`${panelId}-input`} className="sr-only">Your question</label>
              <textarea
                id={`${panelId}-input`}
                ref={inputRef}
                rows={1}
                value={draft}
                maxLength={MAX_QUESTION_CHARS}
                disabled={availability !== 'available'}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onInputKey}
                placeholder={availability === 'available' ? 'Ask about suppliers, CBAM, costs…' : 'Assistant unavailable'}
                className="max-h-20 min-h-[20px] flex-1 resize-none bg-transparent text-xs text-slate-900 placeholder:text-slate-400 outline-none disabled:cursor-not-allowed"
              />
              <button
                type="button"
                onClick={() => void ask(draft)}
                disabled={!draft.trim() || pending || availability !== 'available'}
                aria-label="Send question"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-linear-to-b from-brand-500 to-brand-700 text-white shadow-sm shadow-brand-600/40 transition hover:-translate-y-px hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-400 disabled:bg-slate-200 disabled:text-slate-400"
              >
                <ArrowUp aria-hidden className="h-3.5 w-3.5" />
              </button>
            </div>
            {remaining < 100 && <p className="mt-1 px-1 text-right text-[10px] text-slate-500">{remaining} characters left</p>}
          </footer>
        </div>
      )}

      <button
        ref={launcherRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        className={`flex items-center gap-2 rounded-full border px-4 py-2.5 text-[12.5px] font-semibold transition duration-200 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 active:scale-[.97] ${
          open
            ? 'border-slate-200 bg-white text-slate-700 shadow-md shadow-navy-900/10 hover:bg-slate-50'
            : 'border-navy-700 bg-linear-to-br from-navy-800 via-navy-700 to-brand-600 text-white shadow-lg shadow-brand-600/35 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-brand-600/45'
        }`}
      >
        {open ? <X aria-hidden className="h-4 w-4" /> : <MessageSquareText aria-hidden className="h-4 w-4" />}
        {open ? 'Close' : 'Ask Continuum'}
      </button>
    </div>
  );
}
