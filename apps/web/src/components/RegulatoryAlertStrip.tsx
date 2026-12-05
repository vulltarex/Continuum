import { useState } from 'react';
import { ChevronDown, ExternalLink, RefreshCw, Scale } from 'lucide-react';
import type { RegulatoryAlertDto, RegulatoryCatalogMetadata } from '@carbonclear/shared';
import { Badge } from './ui/primitives.js';
import { COMPLIANCE_STATUS_LABELS } from './offer-plan-format.js';

export interface EurLexCheckResponse {
  sourceMode: 'LIVE_EURLEX_RSS' | 'FALLBACK_LOCAL_CATALOG';
  checkedAt: string;
  feedUrl: string;
  totalItemsScanned: number;
  deduplicatedCount: number;
  relevantCount: number;
  alerts: RegulatoryAlertDto[];
  autoRulesCreated: 0;
  summary: string;
  summaryMode: 'LIVE' | 'REPLAY' | 'DETERMINISTIC';
  fallbackReason?: string;
}

/**
 * Compact regulatory alert strip (#50 + #52 manual EUR-Lex RSS check):
 * one row by default (protects the 1280×720 vertical budget), expandable to the full list.
 * Simulated replay alerts are always badged — never presented as real new law.
 * Manual EUR-Lex RSS checks are read-only and emit REVIEW_REQUIRED alerts without mutating rules.
 */
export function RegulatoryAlertStrip({ alerts, catalogMeta, onOpenOffer, threadId }: {
  alerts: RegulatoryAlertDto[];
  catalogMeta: RegulatoryCatalogMetadata | null | undefined;
  onOpenOffer: (offerId: string) => void;
  threadId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [rssResult, setRssResult] = useState<EurLexCheckResponse | null>(null);
  const [rssError, setRssError] = useState<string | null>(null);

  const combinedAlerts: RegulatoryAlertDto[] = [
    ...alerts,
    ...(rssResult?.alerts ?? []).filter((a) => !alerts.some((existing) => existing.alertId === a.alertId)),
  ];

  const handleCheckEurLex = async () => {
    if (checking) return;
    setChecking(true);
    setRssError(null);
    try {
      const response = await fetch('/api/compliance/check-eurlex-updates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(threadId ? { threadId } : {}),
      });
      const data = (await response.json().catch(() => null)) as (EurLexCheckResponse & { error?: string; message?: string }) | null;
      if (!response.ok || !data) {
        throw new Error(data?.message ?? data?.error ?? `HTTP ${response.status}`);
      }
      setRssResult(data);
      setOpen(true);
    } catch (err) {
      setRssError(err instanceof Error ? err.message : String(err));
      setOpen(true);
    } finally {
      setChecking(false);
    }
  };

  const first = combinedAlerts[0] ?? null;
  const simulated = combinedAlerts.some((a) => a.simulated);
  const status = first ? COMPLIANCE_STATUS_LABELS[first.resolutionStatus] : null;
  const hasAlerts = combinedAlerts.length > 0;

  return (
    <section className={`reg-strip ${open ? 'open' : ''} ${hasAlerts ? '' : 'idle'}`} aria-label="Regulatory alerts">
      <div className="reg-strip-bar">
        <button className="reg-strip-summary" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <Scale size={14} aria-hidden="true" />
          {hasAlerts && first && status ? (
            <>
              <strong>{combinedAlerts.length} compliance alert{combinedAlerts.length > 1 ? 's' : ''}</strong>
              <span className="reg-strip-text">{first.regulationId.split(' (')[0]} · {first.eligibilityImpact}</span>
              {simulated && <Badge tone="blue">SIMULATED REGULATORY REPLAY</Badge>}
              <Badge tone={status.tone === 'muted' ? 'muted' : status.tone}>{status.label}</Badge>
            </>
          ) : (
            <>
              <strong>Regulatory monitor</strong>
              <span className="reg-strip-text">
                {rssResult
                  ? rssResult.summary
                  : catalogMeta
                    ? `Local catalog ${catalogMeta.catalogVersion} (${catalogMeta.verificationStatus === 'VERIFIED_PRIMARY_SOURCE' ? 'verified' : 'dev stub'})`
                    : 'Manual EUR-Lex Official Journal L check available'}
              </span>
            </>
          )}
          {rssResult && (
            <Badge tone={rssResult.sourceMode === 'LIVE_EURLEX_RSS' ? 'good' : 'warn'}>
              {rssResult.sourceMode === 'LIVE_EURLEX_RSS' ? 'LIVE EUR-LEX RSS' : 'FALLBACK LOCAL CATALOG'}
            </Badge>
          )}
          <ChevronDown size={14} aria-hidden="true" className="reg-strip-chevron" />
        </button>
        <button
          type="button"
          className="reg-rss-btn"
          disabled={checking}
          aria-busy={checking}
          title="Manual on-demand fetch of Official Journal L RSS (read-only; falls back to local catalog)"
          onClick={() => void handleCheckEurLex()}
        >
          <RefreshCw size={11} aria-hidden="true" className={checking ? 'spin' : ''} />
          {checking ? 'Checking…' : 'Check EUR-Lex RSS'}
        </button>
      </div>
      {open && (
        <ul className="reg-strip-list">
          {rssError && (
            <li className="reg-rss-status bad-text">
              EUR-Lex check failed ({rssError}). Active local compliance catalog remains in use.
            </li>
          )}
          {rssResult && (
            <li className="reg-rss-status">
              <div className="reg-alert-head">
                <strong>EUR-Lex Official Journal L RSS</strong>
                <Badge tone={rssResult.sourceMode === 'LIVE_EURLEX_RSS' ? 'good' : 'warn'}>
                  {rssResult.sourceMode === 'LIVE_EURLEX_RSS' ? 'LIVE EUR-LEX RSS' : 'FALLBACK LOCAL CATALOG'}
                </Badge>
                <span className="muted">
                  Checked {new Date(rssResult.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  {' · '}{rssResult.deduplicatedCount} scanned · {rssResult.relevantCount} relevant
                </span>
              </div>
              <p className="reg-rss-summary">{rssResult.summary}</p>
              <div className="reg-alert-links">
                <a href={rssResult.feedUrl} target="_blank" rel="noreferrer noopener">
                  Official EUR-Lex RSS feed <ExternalLink size={11} aria-hidden="true" />
                </a>
                <span className="muted">Read-only check · 0 executable rules auto-created</span>
              </div>
            </li>
          )}
          {combinedAlerts.map((a) => (
            <li key={a.alertId}>
              <div className="reg-alert-head">
                <strong>{a.regulationId}</strong>
                <span className="muted">{a.articleRef} · effective {a.effectiveDate}</span>
                {a.simulated && <Badge tone="blue">SIMULATED</Badge>}
                <Badge tone={COMPLIANCE_STATUS_LABELS[a.resolutionStatus].tone === 'muted' ? 'muted' : COMPLIANCE_STATUS_LABELS[a.resolutionStatus].tone}>{COMPLIANCE_STATUS_LABELS[a.resolutionStatus].label}</Badge>
              </div>
              <dl className="reg-alert-grid">
                <dt>Missing requirement</dt><dd>{a.missingRequirement}</dd>
                <dt>Agent action</dt><dd>{a.agentAction}</dd>
                <dt>Eligibility impact</dt><dd>{a.eligibilityImpact}</dd>
              </dl>
              <div className="reg-alert-links">
                <a href={a.sourceUrl} target="_blank" rel="noreferrer noopener">Official source <ExternalLink size={11} aria-hidden="true" /></a>
                {a.affectedOfferIds.map((id) => (
                  <button key={id} className="text-button" onClick={() => onOpenOffer(id)}>Inspect affected offer</button>
                ))}
              </div>
            </li>
          ))}
          {catalogMeta && (
            <li className="reg-strip-caveat muted">
              {catalogMeta.verificationStatus === 'UNVERIFIED_DEV_STUB' ? 'Dev-stub catalog (unverified). ' : 'Verified catalog. '}
              {catalogMeta.legalDisclaimer}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
