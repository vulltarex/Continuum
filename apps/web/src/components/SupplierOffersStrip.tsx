import type { CarbonClearUiState, OfferDto } from '@carbonclear/shared';
import { Badge, Empty } from './ui/primitives.js';
import { money, tonnes, ttl, useNow, words } from '../lib/format.js';

export function SupplierOffersStrip({ state, onSelect }: { state: CarbonClearUiState | null; onSelect?: (key: string) => void }) {
  const now = useNow();
  const used = new Set(state?.winningPlan?.lines.map((l) => l.offerId));
  const offers = [...(state?.offers ?? [])].sort((a, b) => Number(used.has(b.id)) - Number(used.has(a.id)));
  function offerRow(o: OfferDto) {
    const evaluation = state?.offerEvaluations?.find((e) => e.offerId === o.id);
    const expired = !Number.isFinite(Date.parse(o.expiresAt)) || Date.parse(o.expiresAt) <= now || o.status === 'EXPIRED';
    return <article className="offer-row" key={o.id}>
      <div className="offer-title"><button className="plan-select" onClick={() => onSelect?.(o.id)} title={o.commercialTermsText}><strong>{o.routeId}</strong> · {o.supplierName ?? `Supplier ${o.supplierId}`}</button><Badge tone={expired || o.status === 'REJECTED' ? 'bad' : o.status === 'CONFIRMED' ? 'good' : 'warn'}>{expired ? 'EXPIRED' : o.status}</Badge>{o.conditions.firmQuote && <Badge>FIRM QUOTE</Badge>}<Badge tone={evaluation?.eligible && !expired ? 'blue' : 'muted'}>{expired ? 'INELIGIBLE' : evaluation ? evaluation.eligible ? 'ELIGIBLE' : 'INELIGIBLE' : 'NOT EVALUATED'}</Badge>{used.has(o.id) && <Badge tone="good">IN RECOMMENDATION</Badge>}</div>
      <div className="offer-metrics numeric"><span>Available {tonnes(o.maxT)}</span><span>Confirmed {o.confirmedQtyT === null ? '—' : tonnes(o.confirmedQtyT)}</span><span>{money(o.deliveredPriceCentsPerT)}/t <small>transport incl.</small></span><span>CBAM {money(o.estimatedCbamCentsPerT)}/t</span><span>Day {o.etaDay}</span><span className={expired ? 'bad-text' : ''}>TTL {ttl(o.expiresAt, now)}</span></div>
      <p className="micro muted">{words(o.cbamEvidenceStatus)} · Lot {o.lotId}, shared maximum {tonnes(o.lotMaxT)}{o.conditions.requiresFullLotT ? ` · Full-lot condition ${tonnes(o.conditions.requiresFullLotT)}` : ''}{o.originMetadata ? ` · ${o.originMetadata.originSummary}` : ''}</p>
      {evaluation && <p className="micro muted">{evaluation.explanation}</p>}
    </article>;
  }
  return <div className="offers-scroll"><p className="offer-disclaimer">Individual quotes can cover only part of the requirement. Confirmed terms are non-binding; physical stock is not reserved by this demo. Approval is available only for a complete validated plan.</p>{!offers.length ? <Empty>No supplier quotes received yet.</Empty> : <>{used.size > 0 && <p className="offer-group eyebrow">Recommended allocations</p>}{offers.filter((o) => used.has(o.id)).map(offerRow)}<p className="offer-group eyebrow">Other supplier offers</p>{offers.filter((o) => !used.has(o.id)).map(offerRow)}</>}</div>;
}
