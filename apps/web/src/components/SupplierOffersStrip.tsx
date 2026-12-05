import { Star } from 'lucide-react';
import type { CarbonClearUiState, OfferDto, SupplierId } from '@carbonclear/shared';
import { Badge, Empty } from './ui/primitives.js';
import { money, tonnes, ttl, useNow, words } from '../lib/format.js';
import { COMPLIANCE_STATUS_LABELS } from './offer-plan-format.js';

export function SupplierOffersStrip({ state, onSelect, onToggleFavorite, onTrustedOnlyChange }: {
  state: CarbonClearUiState | null;
  onSelect?: (key: string) => void;
  /** Continuum (#50): favorite toggles re-rank deterministically on the server (no A2A, no LLM). */
  onToggleFavorite?: (supplierId: SupplierId) => void;
  onTrustedOnlyChange?: (trustedOnly: boolean) => void;
}) {
  const now = useNow();
  const ds = state?.decisionSet;
  const selected = ds?.candidates.find((c) => c.candidateId === (state?.selectedCandidateId ?? ds.selectedCandidateId));
  // Main offers: lines of the recommended plan and of the currently selected candidate. Nothing is ever hidden.
  const used = new Set([...(state?.winningPlan?.lines ?? []), ...(selected?.plan.lines ?? [])].map((l) => l.offerId));
  const favorites = new Set(state?.preferences?.favoriteSupplierIds ?? []);
  const profiles = new Map((state?.supplierProfiles ?? []).map((p) => [p.supplierId, p]));
  const offers = [...(state?.offers ?? [])].sort((a, b) => Number(used.has(b.id)) - Number(used.has(a.id)));
  function offerRow(o: OfferDto) {
    const evaluation = state?.offerEvaluations?.find((e) => e.offerId === o.id);
    const compliance = state?.complianceByOfferId?.[o.id] ?? o.compliance ?? null;
    const profile = profiles.get(o.supplierId);
    const favorite = favorites.has(o.supplierId);
    const expired = !Number.isFinite(Date.parse(o.expiresAt)) || Date.parse(o.expiresAt) <= now || o.status === 'EXPIRED';
    return <article className="offer-row" key={o.id}>
      <div className="offer-title">{onToggleFavorite && <button className={`favorite-toggle ${favorite ? 'on' : ''}`} aria-pressed={favorite} aria-label={`${favorite ? 'Remove' : 'Mark'} supplier ${o.supplierId} as favorite`} title={favorite ? 'Favorite supplier' : 'Mark as favorite'} onClick={() => onToggleFavorite(o.supplierId)}><Star size={13} /></button>}<button className="plan-select" onClick={() => onSelect?.(o.id)} title={o.commercialTermsText}><strong>{o.routeId}</strong> · {o.supplierName ?? `Supplier ${o.supplierId}`}</button>{compliance && <Badge tone={COMPLIANCE_STATUS_LABELS[compliance.overallStatus].tone}>{COMPLIANCE_STATUS_LABELS[compliance.overallStatus].label}</Badge>}<Badge tone={expired || o.status === 'REJECTED' ? 'bad' : o.status === 'CONFIRMED' ? 'good' : 'warn'}>{expired ? 'EXPIRED' : o.status}</Badge>{o.conditions.firmQuote && <Badge>FIRM QUOTE</Badge>}<Badge tone={evaluation?.eligible && !expired ? 'blue' : 'muted'}>{expired ? 'INELIGIBLE' : evaluation ? evaluation.eligible ? 'ELIGIBLE' : 'INELIGIBLE' : 'NOT EVALUATED'}</Badge>{used.has(o.id) && <Badge tone="good">IN RECOMMENDATION</Badge>}</div>
      <div className="offer-metrics numeric"><span>Available {tonnes(o.maxT)}</span><span>Confirmed {o.confirmedQtyT === null ? '—' : tonnes(o.confirmedQtyT)}</span><span>{money(o.deliveredPriceCentsPerT)}/t <small>transport incl.</small></span><span>CBAM {money(o.estimatedCbamCentsPerT)}/t</span><span>Day {o.etaDay}</span><span className={expired ? 'bad-text' : ''}>TTL {ttl(o.expiresAt, now)}</span></div>
      <p className="micro muted">{words(o.cbamEvidenceStatus)} · Lot {o.lotId}, shared maximum {tonnes(o.lotMaxT)}{o.conditions.requiresFullLotT ? ` · Full-lot condition ${tonnes(o.conditions.requiresFullLotT)}` : ''}{o.originMetadata ? ` · ${o.originMetadata.originSummary}` : ''}</p>
      {profile && <p className="micro supplier-history"><span className={`qualification ${profile.qualificationStatus.toLowerCase()}`}>{words(profile.qualificationStatus)}</span>{profile.previouslyUsed ? ` · ${profile.completedOrdersCount} completed orders · ${profile.onTimeDeliveryRatePct}% on time` : ' · No order history yet'} · <em>Synthetic history</em></p>}
      {evaluation && <p className="micro muted">{evaluation.explanation}</p>}
    </article>;
  }
  return <div className="offers-scroll"><p className="offer-disclaimer">Individual quotes can cover only part of the requirement. Confirmed terms are non-binding; physical stock is not reserved by this demo. Approval is available only for a complete validated plan.</p>
    {onTrustedOnlyChange && state?.preferences && <label className="trusted-only"><input type="checkbox" checked={state.preferences.trustedOnly === true} onChange={(e) => onTrustedOnlyChange(e.target.checked)} />Prefer trusted suppliers only <span className="muted">· ranks favorites first, never hides offers</span></label>}
    {!offers.length ? <Empty>No supplier quotes received yet.</Empty> : <>{used.size > 0 && <p className="offer-group eyebrow">Main offers</p>}{offers.filter((o) => used.has(o.id)).map(offerRow)}<p className="offer-group eyebrow">Other offers</p>{offers.filter((o) => !used.has(o.id)).map(offerRow)}</>}</div>;
}
