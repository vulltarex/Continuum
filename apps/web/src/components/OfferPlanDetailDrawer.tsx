import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { BadgeCheck, Clock, ExternalLink, FileText, Globe2, History, Leaf, Route, Scale, ShieldCheck, Star, Timer, TriangleAlert, Truck, X } from 'lucide-react';
import type { CarbonClearUiState, EvaluatedPlan, OfferDto, SupplierId } from '@carbonclear/shared';
import {
  CANDIDATE_AVAILABILITY_LABELS,
  CBAM_EVIDENCE_LABELS,
  COMPLIANCE_STATUS_LABELS,
  PLAN_CATEGORY_LABELS,
  candidateAvailability,
  describeConditions,
  formatEur,
  formatEurPerT,
  formatTtl,
  humanizeCode,
  netBenefitDisplay,
  OFFER_REASON_LABELS,
  offerIsConfirmed,
  PLAN_REASON_LABELS,
  planRejectionDetails,
  transportLabel,
} from './offer-plan-format.js';

/**
 * Right-hand slide-over (#16) for inspecting ANY supplier offer or ANY evaluated plan.
 * Strictly read-only: it never offers an Approve action (approval lives only in the HITL panel and
 * only for complete, confirmed, unexpired, within-budget plans). Shows backend-derived fields only.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */

const drawerTone = (t: 'good' | 'warn' | 'bad' | 'muted'): 'good' | 'warn' | 'bad' | 'neutral' => (t === 'muted' ? 'neutral' : t);

export type DrawerTarget = { kind: 'offer'; offerId: string } | { kind: 'plan'; planKey: string } | null;

export interface OfferPlanDetailDrawerProps {
  target: DrawerTarget;
  state: CarbonClearUiState | null;
  onClose: () => void;
  /** Lets rows inside the drawer jump to a related offer or plan. */
  onNavigate?: (target: Exclude<DrawerTarget, null>) => void;
  /** Continuum (#50): favorite toggle from the supplier profile (deterministic re-rank, no A2A). */
  onToggleFavorite?: (supplierId: SupplierId) => void;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export function OfferPlanDetailDrawer({ target, state, onClose, onNavigate, onToggleFavorite }: OfferPlanDetailDrawerProps) {
  const open = target !== null;
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const [entered, setEntered] = useState(false);
  const now = useNow(open);

  // Enter animation, focus management and Esc / Tab handling.
  useEffect(() => {
    if (!open) {
      setEntered(false);
      return;
    }
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    const raf = requestAnimationFrame(() => {
      setEntered(true);
      closeRef.current?.focus();
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Tab' && panelRef.current) {
        const focusables = panelRef.current.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey);
      restoreFocusRef.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open || !state) return null;

  const offer = target.kind === 'offer' ? state.offers.find((o) => o.id === target.offerId) ?? null : null;
  const plan =
    target.kind === 'plan'
      ? (state.winningPlan?.planKey === target.planKey ? state.winningPlan : null) ??
        state.evaluatedPlans.find((p) => p.planKey === target.planKey) ??
        (state.benchmarkA?.planKey === target.planKey ? state.benchmarkA : null)
      : null;

  return (
    <div className="cc-ui fixed inset-0 z-40" role="presentation">
      <div
        aria-hidden
        onClick={onClose}
        className={`absolute inset-0 bg-stone-900/30 backdrop-blur-[1px] transition-opacity duration-200 motion-reduce:transition-none ${entered ? 'opacity-100' : 'opacity-0'}`}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`absolute right-0 top-0 flex h-full w-full max-w-[500px] flex-col border-l border-stone-200 bg-white shadow-2xl shadow-stone-900/20 transition-transform duration-200 ease-out motion-reduce:transition-none ${
          entered ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {offer ? (
          <OfferView offer={offer} state={state} now={now} titleId={titleId} closeRef={closeRef} onClose={onClose} onNavigate={onNavigate} onToggleFavorite={onToggleFavorite} />
        ) : plan ? (
          <PlanView plan={plan} state={state} titleId={titleId} closeRef={closeRef} onClose={onClose} onNavigate={onNavigate} />
        ) : (
          <>
            <DrawerHeader titleId={titleId} closeRef={closeRef} onClose={onClose} eyebrow="Not found" title="This item is no longer available" />
            <p className="p-4 text-sm text-stone-600">It may belong to an earlier run. Close this panel and pick an item from the current run.</p>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared layout pieces
// ---------------------------------------------------------------------------

function DrawerHeader({
  titleId,
  closeRef,
  onClose,
  eyebrow,
  title,
  subtitle,
  badge,
}: {
  titleId: string;
  closeRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  eyebrow: string;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
}) {
  return (
    <header className="sticky top-0 z-10 flex items-start gap-3 border-b border-stone-200 bg-white/95 px-4 py-3 backdrop-blur">
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">{eyebrow}</p>
        <h2 id={titleId} className="truncate text-base font-semibold text-stone-900">{title}</h2>
        {subtitle && <p className="truncate text-xs text-stone-500">{subtitle}</p>}
      </div>
      {badge}
      <button
        ref={closeRef}
        type="button"
        onClick={onClose}
        aria-label="Close details"
        className="rounded p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-emerald-500"
      >
        <X aria-hidden className="h-5 w-5" />
      </button>
    </header>
  );
}

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="border-b border-stone-100 px-4 py-3 last:border-b-0">
      <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-500">
        {icon}
        {title}
      </h3>
      {children}
    </section>
  );
}

function Stat({ label, value, hint, tone = 'default' }: { label: string; value: string; hint?: string; tone?: 'default' | 'good' | 'warn' | 'bad' }) {
  const toneClass = { default: 'text-stone-900', good: 'text-emerald-700', warn: 'text-amber-700', bad: 'text-rose-700' }[tone];
  return (
    <div className="rounded-md border border-stone-200 bg-stone-50 px-3 py-2">
      <p className="text-[11px] text-stone-500">{label}</p>
      <p className={`text-lg font-semibold tabular-nums leading-tight ${toneClass}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] leading-tight text-stone-500">{hint}</p>}
    </div>
  );
}

function KV({ rows }: { rows: Array<[string, ReactNode] | null | false> }) {
  return (
    <dl className="grid grid-cols-[minmax(0,40%)_1fr] gap-x-3 gap-y-1.5 text-xs">
      {rows.filter((r): r is [string, ReactNode] => Boolean(r)).map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-stone-500">{k}</dt>
          <dd className="tabular-nums text-stone-900">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Badge({ tone, children }: { tone: 'good' | 'warn' | 'bad' | 'info' | 'neutral'; children: ReactNode }) {
  const cls = {
    good: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    warn: 'border-amber-200 bg-amber-50 text-amber-700',
    bad: 'border-rose-200 bg-rose-50 text-rose-700',
    info: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    neutral: 'border-stone-300 bg-stone-100 text-stone-600',
  }[tone];
  return <span className={`inline-flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${cls}`}>{children}</span>;
}

const ReadOnlyFooter = () => (
  <p className="mt-auto flex items-start gap-2 border-t border-stone-200 px-4 py-3 text-[11px] text-stone-500">
    <ShieldCheck aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
    Read-only inspection. Purchase orders are created only from the approval panel, for a complete, confirmed plan, by an authorized role.
  </p>
);

// ---------------------------------------------------------------------------
// Offer view
// ---------------------------------------------------------------------------

const STATUS_BADGE: Record<OfferDto['status'], { tone: 'good' | 'warn' | 'bad' | 'info' | 'neutral'; label: string }> = {
  CONFIRMED: { tone: 'good', label: 'Confirmed' },
  COUNTERED: { tone: 'info', label: 'Countered' },
  INDICATIVE: { tone: 'warn', label: 'Indicative' },
  EXPIRED: { tone: 'bad', label: 'Expired' },
  REJECTED: { tone: 'bad', label: 'Rejected' },
};

const EVENT_LABEL: Record<string, string> = {
  INDICATIVE_QUOTE: 'Indicative quote',
  COUNTEROFFER_SENT: 'Buyer counteroffer',
  COUNTER_RECEIVED: 'Supplier counter',
  FIRM_QUOTE: 'Firm quote',
  CONFIRM_REQUESTED: 'Confirmation requested',
  CONFIRMED: 'Confirmed',
  REJECTED: 'Rejected',
  EXPIRED: 'Expired',
};

function OfferView({
  offer,
  state,
  now,
  titleId,
  closeRef,
  onClose,
  onNavigate,
  onToggleFavorite,
}: {
  offer: OfferDto;
  state: CarbonClearUiState;
  now: number;
  titleId: string;
  closeRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onNavigate?: OfferPlanDetailDrawerProps['onNavigate'];
  onToggleFavorite?: OfferPlanDetailDrawerProps['onToggleFavorite'];
}) {
  const profile = state.supplierProfiles?.find((p) => p.supplierId === offer.supplierId) ?? null;
  const favorite = state.preferences?.favoriteSupplierIds.includes(offer.supplierId) ?? false;
  const compliance = state.complianceByOfferId?.[offer.id] ?? offer.compliance ?? null;
  const evidenceTrail = state.a2aTranscript.filter((t) => t.peerId === offer.supplierId && /COMPLIANCE|EVIDENCE/i.test(t.messageType));
  const confirmed = offerIsConfirmed(offer);
  const ttl = formatTtl(offer.expiresAt, now);
  const status = ttl.expired && offer.status !== 'REJECTED' ? STATUS_BADGE.EXPIRED : STATUS_BADGE[offer.status];
  const evaluation = state.offerEvaluations?.find((e) => e.offerId === offer.id) ?? null;
  const siblings = state.offers.filter((o) => o.supplierId === offer.supplierId && o.id !== offer.id);
  const cbam = CBAM_EVIDENCE_LABELS[offer.cbamEvidenceStatus];
  const origin = offer.originMetadata;
  const evidence = offer.cbamEvidence as Record<string, unknown>;
  const evidenceField = (key: 'installationId' | 'reportingPeriod' | 'productionRoute') =>
    (origin?.[key] as string | undefined) ?? (typeof evidence[key] === 'string' ? (evidence[key] as string) : undefined);
  const landedPerT = offer.deliveredPriceCentsPerT + offer.estimatedCbamCentsPerT;
  const deadline = state.request.deliveryDeadlineDay;
  const onTime = offer.etaDay <= deadline;
  const conditions = describeConditions(offer.conditions);
  const history = offer.negotiationHistory ?? [];

  return (
    <>
      <DrawerHeader
        titleId={titleId}
        closeRef={closeRef}
        onClose={onClose}
        eyebrow={`Supplier offer · ${offer.supplierId} · rev ${offer.revision}`}
        title={offer.supplierName ?? origin?.supplierName ?? `Supplier ${offer.supplierId}`}
        subtitle={`Route ${offer.routeId}${offer.routeLabel ? ` — ${offer.routeLabel}` : ''}`}
        badge={<Badge tone={status.tone}>{status.label}</Badge>}
      />
      <div className="flex-1 overflow-y-auto">
        <Section icon={<Scale aria-hidden className="h-3.5 w-3.5" />} title="Price per tonne">
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Delivered price" value={formatEurPerT(offer.deliveredPriceCentsPerT)} />
            <Stat label="Est. CBAM" value={formatEurPerT(offer.estimatedCbamCentsPerT)} tone={offer.estimatedCbamCentsPerT >= 5000 ? 'warn' : 'default'} />
            <Stat label="Landed" value={formatEurPerT(landedPerT)} />
          </div>
          <p className="mt-2 flex items-center gap-1.5 text-xs text-stone-600">
            <Truck aria-hidden className="h-3.5 w-3.5 text-stone-500" /> {transportLabel(offer)}
          </p>
        </Section>

        <Section icon={<Route aria-hidden className="h-3.5 w-3.5" />} title="Quantity & delivery">
          <KV
            rows={[
              ['Material', `CN ${state.request.cnCode} · ${state.request.materialSpec}`],
              ['Available (indicative)', `${offer.minT}–${offer.maxT} t in ${offer.stepT} t steps`],
              ['Physical lot', `${offer.lotId} · max ${offer.lotMaxT} t`],
              [
                'Confirmed quantity',
                confirmed ? (
                  <span className="font-semibold text-emerald-700">{offer.confirmedQtyT} t (firm)</span>
                ) : (
                  <span className="text-amber-700">Not confirmed — availability is indicative only</span>
                ),
              ],
              confirmed && ['Total at confirmed qty', `${formatEur(offer.deliveredPriceCentsPerT * (offer.confirmedQtyT ?? 0))} + ${formatEur(offer.estimatedCbamCentsPerT * (offer.confirmedQtyT ?? 0))} est. CBAM`],
              [
                'Arrival',
                <span key="eta" className={onTime ? 'text-stone-900' : 'text-rose-700'}>
                  Day {offer.etaDay} {onTime ? `· within Day ${deadline} deadline` : `· after Day ${deadline} deadline`}
                </span>,
              ],
            ]}
          />
          {siblings.length > 0 && (
            <div className="mt-2">
              <p className="mb-1 text-[11px] text-stone-500">Other routes from this supplier</p>
              <div className="flex flex-wrap gap-1.5">
                {siblings.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onNavigate?.({ kind: 'offer', offerId: s.id })}
                    className="rounded-full border border-stone-200 bg-white px-2.5 py-1 text-[11px] text-stone-700 transition-colors hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 focus-visible:outline-2 focus-visible:outline-emerald-500"
                  >
                    {s.routeId}{s.routeLabel ? ` · ${s.routeLabel}` : ''} · Day {s.etaDay} · {formatEurPerT(s.deliveredPriceCentsPerT)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </Section>

        <Section icon={<Timer aria-hidden className="h-3.5 w-3.5" />} title="Validity">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-stone-600">
              Expires {Number.isFinite(Date.parse(offer.expiresAt)) ? new Date(offer.expiresAt).toLocaleTimeString('en-GB') : '—'}
            </span>
            <Badge tone={ttl.expired ? 'bad' : ttl.urgent ? 'warn' : 'neutral'}>
              <Clock aria-hidden className="h-3 w-3" /> <span aria-live="polite">{ttl.label}</span>
            </Badge>
          </div>
        </Section>

        <Section icon={<Leaf aria-hidden className="h-3.5 w-3.5" />} title="Origin & CBAM evidence">
          <p className={`mb-2 text-xs font-medium ${cbam.tone === 'good' ? 'text-emerald-700' : cbam.tone === 'warn' ? 'text-amber-700' : 'text-emerald-700'}`}>{cbam.label}</p>
          <KV
            rows={[
              origin?.country ? ['Country / region', origin.country] : null,
              origin?.originSummary ? ['Origin', origin.originSummary] : null,
              evidenceField('productionRoute') ? ['Production route', evidenceField('productionRoute')!] : null,
              evidenceField('installationId') ? ['Installation ID', <span key="i" className="font-mono">{evidenceField('installationId')}</span>] : null,
              evidenceField('reportingPeriod') ? ['Reporting period', evidenceField('reportingPeriod')!] : null,
            ]}
          />
        </Section>

        {profile && (
          <Section icon={<BadgeCheck aria-hidden className="h-3.5 w-3.5" />} title="Supplier profile">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs text-stone-700">{profile.supplierName}</span>
              {onToggleFavorite && (
                <button
                  type="button"
                  aria-pressed={favorite}
                  onClick={() => onToggleFavorite(offer.supplierId)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${favorite ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-stone-300 bg-white text-stone-600 hover:bg-stone-50'}`}
                >
                  <Star aria-hidden className="h-3 w-3" /> {favorite ? 'Favorite' : 'Mark favorite'}
                </button>
              )}
            </div>
            <KV
              rows={[
                ['Qualification', profile.qualificationStatus.charAt(0) + profile.qualificationStatus.slice(1).toLowerCase()],
                ['History', profile.previouslyUsed ? `${profile.completedOrdersCount} orders · ${profile.deliveredTonnageT.toLocaleString('en-US')} t · ${profile.onTimeDeliveryRatePct}% on time` : 'No previous orders'],
                ['Last verified', new Date(profile.lastVerifiedAt).toLocaleDateString('en-GB')],
                ['Documents on file', profile.documentsOnFile.length ? profile.documentsOnFile.map((d) => d.evidenceType.replaceAll('_', ' ').toLowerCase()).join(', ') : 'None'],
              ]}
            />
            <p className="mt-1 text-[11px] text-stone-500">Synthetic history for demonstration — not a real supplier record.</p>
          </Section>
        )}

        {(origin?.supplierRegistrationCountry || origin?.meltAndPourCountry) && (
          <Section icon={<Globe2 aria-hidden className="h-3.5 w-3.5" />} title="Material origin">
            <KV
              rows={[
                origin?.supplierRegistrationCountry ? ['Supplier registration', origin.supplierRegistrationCountry] : null,
                origin?.shipmentOriginCountry ? ['Shipment origin', origin.shipmentOriginCountry] : null,
                origin?.customsOriginCountry ? ['Customs origin', origin.customsOriginCountry] : null,
                origin?.meltAndPourCountry ? ['Melt-and-pour', origin.meltAndPourCountry] : null,
                origin?.steelInputOriginCountry ? ['Steel input origin', origin.steelInputOriginCountry] : null,
              ]}
            />
          </Section>
        )}

        {compliance && (
          <Section icon={<ShieldCheck aria-hidden className="h-3.5 w-3.5" />} title="Compliance checks">
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <Badge tone={drawerTone(COMPLIANCE_STATUS_LABELS[compliance.overallStatus].tone)}>{COMPLIANCE_STATUS_LABELS[compliance.overallStatus].label}</Badge>
              {compliance.verificationStatus === 'UNVERIFIED_DEV_STUB' && <Badge tone="warn">Unverified dev stub</Badge>}
            </div>
            <ul className="space-y-2">
              {compliance.checks.map((c) => (
                <li key={c.ruleId} className="rounded border border-stone-200 px-2.5 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-stone-800">{c.legalReference.split(' — ')[0]}</span>
                    <span className={`text-[11px] font-semibold ${c.status === 'PASS' ? 'text-emerald-700' : c.status === 'BLOCKED' ? 'text-rose-700' : 'text-amber-700'}`}>{COMPLIANCE_STATUS_LABELS[c.status].label}{c.simulated ? ' · simulated' : ''}</span>
                  </div>
                  <p className="mt-0.5 text-stone-600">{c.reason}</p>
                  <p className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-stone-500">
                    <span>{c.articleRef}</span>
                    <span>applies {c.applicableDate}</span>
                    <span>checked {new Date(c.verifiedAt).toLocaleTimeString('en-GB')}</span>
                    <a href={c.sourceUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 text-emerald-800 underline-offset-2 hover:underline">official source <ExternalLink aria-hidden className="h-2.5 w-2.5" /></a>
                  </p>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-stone-500">{compliance.caveat}</p>
          </Section>
        )}

        {evidenceTrail.length > 0 && (
          <Section icon={<History aria-hidden className="h-3.5 w-3.5" />} title="A2A evidence trail">
            <ol className="space-y-1 text-xs text-stone-700">
              {evidenceTrail.map((t) => (
                <li key={t.id} className="flex gap-2"><span className="text-stone-400">{new Date(t.timestamp).toLocaleTimeString('en-GB')}</span><span>{t.direction === 'OUTBOUND' ? '→' : '←'} {t.summary}</span></li>
              ))}
            </ol>
          </Section>
        )}

        <Section icon={<FileText aria-hidden className="h-3.5 w-3.5" />} title="Commercial terms">
          {conditions.length > 0 && (
            <ul className="mb-2 space-y-1 text-xs text-stone-700">
              {conditions.map((c) => (
                <li key={c} className="flex gap-2"><span aria-hidden className="text-stone-500">•</span>{c}</li>
              ))}
            </ul>
          )}
          <blockquote className="rounded border-l-2 border-stone-300 bg-stone-50 px-3 py-2 text-xs italic text-stone-600">“{offer.commercialTermsText}”</blockquote>
          <p className="mt-1 text-[11px] text-stone-500">Verbatim supplier wording, revision {offer.revision}.</p>
        </Section>

        {history.length > 0 && (
          <Section icon={<History aria-hidden className="h-3.5 w-3.5" />} title="Negotiation history">
            <ol className="relative space-y-2 border-l border-stone-200 pl-4">
              {history.map((h, i) => (
                <li key={`${h.timestamp}-${i}`} className="text-xs">
                  <span aria-hidden className={`absolute -left-[5px] mt-1 h-2.5 w-2.5 rounded-full ${h.actor === 'buyer' ? 'bg-emerald-500' : h.eventType === 'CONFIRMED' ? 'bg-emerald-500' : 'bg-stone-400'}`} />
                  <p className="text-stone-900">
                    <span className="font-medium">{EVENT_LABEL[h.eventType] ?? h.eventType}</span>
                    <span className="text-stone-500"> · {h.actor} · rev {h.revision}</span>
                  </p>
                  <p className="tabular-nums text-stone-600">
                    {formatEurPerT(h.deliveredPriceCentsPerT)}{h.qtyT ? ` · ${h.qtyT} t` : ''} · {new Date(h.timestamp).toLocaleTimeString('en-GB')}
                  </p>
                </li>
              ))}
            </ol>
          </Section>
        )}

        {evaluation && (
          <Section icon={<ShieldCheck aria-hidden className="h-3.5 w-3.5" />} title="Agent evaluation">
            <div className="mb-2 flex flex-wrap gap-1.5">
              <Badge tone={evaluation.eligible ? 'good' : 'bad'}>{evaluation.eligible ? 'Eligible' : 'Not eligible'}</Badge>
              {evaluation.usedInRecommendedPlan && <Badge tone="info">Used in recommended plan</Badge>}
            </div>
            <ul className="space-y-1 text-xs text-stone-700">
              {evaluation.reasonCodes.map((code) => (
                <li key={code} className="flex gap-2"><span aria-hidden className="text-stone-500">•</span>{OFFER_REASON_LABELS[code] ?? humanizeCode(code)}</li>
              ))}
            </ul>
            {evaluation.explanation && <p className="mt-2 text-xs text-stone-500">{evaluation.explanation}</p>}
          </Section>
        )}
      </div>
      <ReadOnlyFooter />
    </>
  );
}

// ---------------------------------------------------------------------------
// Plan view
// ---------------------------------------------------------------------------

const VERDICT_BADGE: Record<string, { tone: 'good' | 'warn' | 'bad' | 'info' | 'neutral'; label: string }> = {
  WINNER: { tone: 'good', label: 'Recommended' },
  OVER_BUDGET: { tone: 'bad', label: 'Over budget' },
  DOWNTIME: { tone: 'warn', label: 'Causes downtime' },
  BENCHMARK: { tone: 'neutral', label: 'Benchmark' },
  ALTERNATIVE: { tone: 'info', label: 'Alternative' },
};

function isWinnerKey(state: CarbonClearUiState, plan: EvaluatedPlan): boolean {
  return state.winningPlan?.planKey === plan.planKey;
}

/** Maps any optimizer verdict tag (mock or live) to a human label; never shows raw SCREAMING_CASE. */
function verdictBadge(plan: EvaluatedPlan, isWinner: boolean): { tone: 'good' | 'warn' | 'bad' | 'info' | 'neutral'; label: string } {
  const known = VERDICT_BADGE[plan.verdictTag];
  if (known) return known;
  const tag = plan.verdictTag.toUpperCase();
  if (plan.isBenchmark || tag.includes('BENCHMARK')) return { tone: 'neutral', label: 'Benchmark' };
  if (isWinner || tag.includes('RECOMMENDED') || tag.includes('WINNER')) return { tone: 'good', label: plan.continuity ? 'Recommended' : 'Recommended fallback' };
  if (!plan.withinBudget || tag.includes('BUDGET')) return { tone: 'bad', label: 'Over budget' };
  if (!plan.continuity || tag.includes('DOWNTIME') || tag.includes('FALLBACK')) return { tone: 'warn', label: 'Causes downtime' };
  const words = plan.verdictTag.toLowerCase().replaceAll('_', ' ');
  return { tone: 'info', label: words.charAt(0).toUpperCase() + words.slice(1) };
}

function PlanView({
  plan,
  state,
  titleId,
  closeRef,
  onClose,
  onNavigate,
}: {
  plan: EvaluatedPlan;
  state: CarbonClearUiState;
  titleId: string;
  closeRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onNavigate?: OfferPlanDetailDrawerProps['onNavigate'];
}) {
  const verdict = verdictBadge(plan, isWinnerKey(state, plan));
  const isWinner = state.winningPlan?.planKey === plan.planKey;
  const headroom = state.request.budgetCents - plan.landedCostCents;
  const netBenefit = netBenefitDisplay(plan, state.workflowMode);
  const showSavings = isWinner && state.negotiatedSavingsCents > 0;
  const maxStock = Math.max(1, ...plan.dailyTimeline.map((d) => d.startStockT));
  const candidate = state.decisionSet?.candidates.find((c) => c.planKey === plan.planKey) ?? null;
  const rejection = planRejectionDetails({ state, plan, candidate, nowMs: Date.now() });

  return (
    <>
      <DrawerHeader
        titleId={titleId}
        closeRef={closeRef}
        onClose={onClose}
        eyebrow={`Evaluated plan${state.workflowMode ? ` · ${state.workflowMode.toLowerCase()}` : ''}`}
        title={plan.planKey}
        subtitle={plan.label}
        badge={<Badge tone={verdict.tone}>{verdict.label}</Badge>}
      />
      <div className="flex-1 overflow-y-auto">
        {rejection && (
          <div className="border-b border-rose-200 bg-rose-50 px-5 py-3.5 text-xs text-rose-900" role="status">
            <p className="flex items-center gap-1.5 font-semibold text-rose-800">
              <TriangleAlert aria-hidden className="h-3.5 w-3.5 shrink-0 text-rose-600" />
              {rejection.headline}
            </p>
            <ul className="mt-1.5 space-y-1 pl-5 text-rose-800 list-disc">
              {rejection.details.map((item, idx) => (
                <li key={idx} className="leading-relaxed">{item}</li>
              ))}
            </ul>
          </div>
        )}
        <Section icon={<Scale aria-hidden className="h-3.5 w-3.5" />} title="Cost & continuity">
          <div className="grid grid-cols-2 gap-2">
            <Stat
              label="Landed cost (incl. est. CBAM)"
              value={formatEur(plan.landedCostCents)}
              hint={headroom >= 0 ? `${formatEur(headroom)} under the ${formatEur(state.request.budgetCents)} budget` : `${formatEur(-headroom)} over the ${formatEur(state.request.budgetCents)} budget`}
              tone={headroom >= 0 ? 'default' : 'bad'}
            />
            <Stat
              label="Production downtime"
              value={plan.downtimeDays === 0 ? 'None' : `${plan.downtimeDays} day${plan.downtimeDays > 1 ? 's' : ''}`}
              hint={plan.downtimeDays > 0 ? `${formatEur(plan.downtimeCostCents)} at ${formatEur(state.request.downtimeCostCentsPerDay)}/day` : plan.minPreArrivalBufferT > 0 ? `Lowest buffer ${plan.minPreArrivalBufferT} t before last arrival` : undefined}
              tone={plan.downtimeDays === 0 ? 'good' : 'warn'}
            />
            <Stat label="Total economic cost" value={formatEur(plan.economicCostCents)} hint="Landed cost + downtime cost" />
            {netBenefit ? (
              <Stat label="Net benefit vs benchmark A" value={netBenefit} tone={(plan.netBenefitVsBenchmarkCents ?? 0) >= 0 ? 'good' : 'bad'} hint="Economic cost saved against the manual route" />
            ) : showSavings ? null : (
              <Stat label="Est. CBAM in plan" value={formatEur(plan.cbamCents)} hint={`${formatEur(plan.exCbamCents)} before CBAM`} />
            )}
            {showSavings && <Stat label="Negotiated savings" value={formatEur(state.negotiatedSavingsCents)} tone="good" hint="From the agent's counteroffer" />}
          </div>
        </Section>

        {candidate && state.decisionSet && (
          <Section icon={<ShieldCheck aria-hidden className="h-3.5 w-3.5" />} title="Decision candidate">
            <div className="mb-2 flex flex-wrap gap-1.5">
              {candidate.categories.map((c) => <Badge key={c} tone="info">{PLAN_CATEGORY_LABELS[c]}</Badge>)}
              <Badge tone={drawerTone(CANDIDATE_AVAILABILITY_LABELS[candidateAvailability(candidate, state.decisionSet, Date.now())].tone)}>{CANDIDATE_AVAILABILITY_LABELS[candidateAvailability(candidate, state.decisionSet, Date.now())].label}</Badge>
              <Badge tone={drawerTone(COMPLIANCE_STATUS_LABELS[candidate.complianceStatus].tone)}>{COMPLIANCE_STATUS_LABELS[candidate.complianceStatus].label}</Badge>
              {candidate.usesFavoriteSupplier && <Badge tone="warn"><Star aria-hidden className="h-3 w-3" /> Favorite supplier</Badge>}
            </div>
            <KV
              rows={[
                ['Required approver', candidate.requiredRole],
                ['Binding', <span key="b" className="font-mono text-[11px]">r{candidate.revision} · #{candidate.planHash.slice(0, 12)}</span>],
                candidate.nonExecutableReason ? ['Not approvable because', candidate.nonExecutableReason] : null,
              ]}
            />
          </Section>
        )}

        <Section icon={<Truck aria-hidden className="h-3.5 w-3.5" />} title="Allocations">
          <table className="w-full text-xs">
            <caption className="sr-only">Supplier allocations in {plan.planKey}</caption>
            <thead>
              <tr className="text-left text-[11px] text-stone-500">
                <th scope="col" className="pb-1 font-medium">Route</th>
                <th scope="col" className="pb-1 text-right font-medium">Qty</th>
                <th scope="col" className="pb-1 text-right font-medium">Arrives</th>
                <th scope="col" className="pb-1 text-right font-medium">€/t + CBAM</th>
                <th scope="col" className="pb-1 text-right font-medium">Line total</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {plan.lines.map((l) => {
                const clickable = l.supplierId !== 'A_MANUAL' && state.offers.some((o) => o.id === l.offerId);
                return (
                  <tr key={l.lineId} className="border-t border-stone-200">
                    <td className="py-1.5">
                      {clickable ? (
                        <button type="button" onClick={() => onNavigate?.({ kind: 'offer', offerId: l.offerId })} className="bg-transparent p-0 font-semibold text-emerald-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-emerald-500">
                          {l.routeId}
                        </button>
                      ) : (
                        <span className="font-medium text-stone-700">{l.routeId}</span>
                      )}
                      <span className={`ml-1.5 text-[10px] ${l.confirmed ? 'text-emerald-700' : 'text-amber-700'}`}>{l.supplierId === 'A_MANUAL' ? 'manual' : l.confirmed ? 'confirmed' : 'indicative'}</span>
                    </td>
                    <td className="py-1.5 text-right">{l.qtyT} t</td>
                    <td className="py-1.5 text-right">Day {l.etaDay}</td>
                    <td className="py-1.5 text-right">{formatEur(l.deliveredPriceCentsPerT)} + {formatEur(l.estimatedCbamCentsPerT)}</td>
                    <td className="py-1.5 text-right font-medium text-stone-900">{formatEur(l.lineLandedCents)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Section>

        {plan.dailyTimeline.length > 0 && (
          <Section icon={<Route aria-hidden className="h-3.5 w-3.5" />} title={`Inventory coverage · Days 0–${plan.dailyTimeline.length - 1}`}>
            <div className="flex h-16 items-end gap-1" aria-hidden>
              {plan.dailyTimeline.map((d) => (
                <div key={d.day} className="flex h-full flex-1 flex-col items-center justify-end gap-0.5">
                  {d.arrivalsT > 0 && <span className="h-1 w-1 rounded-full bg-emerald-500" />}
                  <div
                    className={`w-full rounded-sm ${d.deficitT > 0 ? 'bg-rose-500' : 'bg-emerald-500'}`}
                    style={{ height: `${d.deficitT > 0 ? 100 : Math.max(6, (d.endStockT / maxStock) * 100)}%` }}
                  />
                </div>
              ))}
            </div>
            <table className="mt-1 w-full table-fixed text-center text-[10px] tabular-nums">
              <caption className="sr-only">Daily stock simulation: arrivals, end-of-day stock and unmet demand</caption>
              <tbody>
                <tr className="text-stone-500">
                  <th scope="row" className="w-14 text-left font-normal">Day</th>
                  {plan.dailyTimeline.map((d) => <td key={d.day}>{d.day}</td>)}
                </tr>
                <tr className="text-emerald-700">
                  <th scope="row" className="text-left font-normal text-stone-500">In</th>
                  {plan.dailyTimeline.map((d) => <td key={d.day}>{d.arrivalsT || ''}</td>)}
                </tr>
                <tr className="text-stone-700">
                  <th scope="row" className="text-left font-normal text-stone-500">Stock</th>
                  {plan.dailyTimeline.map((d) => <td key={d.day}>{d.endStockT}</td>)}
                </tr>
                <tr className="text-rose-700">
                  <th scope="row" className="text-left font-normal text-stone-500">Short</th>
                  {plan.dailyTimeline.map((d) => <td key={d.day}>{d.deficitT || ''}</td>)}
                </tr>
              </tbody>
            </table>
            <p className="mt-1 text-[11px] text-stone-500">
              {state.request.dailyConsumptionT} t/day consumption from {state.request.initialStockT} t on hand · red = line stopped
            </p>
          </Section>
        )}

        <Section icon={<ShieldCheck aria-hidden className="h-3.5 w-3.5" />} title="Why this verdict">
          {plan.explanationSummary && <p className="mb-2 text-xs text-stone-700">{plan.explanationSummary}</p>}
          <ul className="space-y-1 text-xs text-stone-600">
            {(plan.reasonCodes ?? []).map((code) => (
              <li key={code} className="flex gap-2"><span aria-hidden className="text-stone-500">•</span>{PLAN_REASON_LABELS[code] ?? humanizeCode(code)}</li>
            ))}
          </ul>
          {!plan.confirmed && !plan.isBenchmark && (
            <p className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-700">
              <TriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Built on indicative quotes — it cannot be approved until every line is firmly confirmed.
            </p>
          )}
        </Section>

        <Section icon={<Leaf aria-hidden className="h-3.5 w-3.5" />} title="Cost breakdown">
          <KV
            rows={[
              ['Before CBAM', formatEur(plan.exCbamCents)],
              ['Estimated CBAM', formatEur(plan.cbamCents)],
              ['Landed cost', <span key="l" className="font-semibold">{formatEur(plan.landedCostCents)}</span>],
              ['Downtime cost', formatEur(plan.downtimeCostCents)],
              ['Economic cost', <span key="e" className="font-semibold">{formatEur(plan.economicCostCents)}</span>],
            ]}
          />
        </Section>
      </div>
      <ReadOnlyFooter />
    </>
  );
}
