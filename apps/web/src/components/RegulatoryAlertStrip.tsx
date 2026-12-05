import { useState } from 'react';
import { ChevronDown, ExternalLink, Scale } from 'lucide-react';
import type { RegulatoryAlertDto, RegulatoryCatalogMetadata } from '@carbonclear/shared';
import { Badge } from './ui/primitives.js';
import { COMPLIANCE_STATUS_LABELS } from './offer-plan-format.js';

/**
 * Compact regulatory alert strip (#50): one row by default (protects the 1280×720 vertical budget),
 * expandable to the full list. Simulated replay alerts are always badged — never presented as real new law.
 * Owned by Claude 1 Pro (Lane B — Decision Integrity & Application).
 */
export function RegulatoryAlertStrip({ alerts, catalogMeta, onOpenOffer }: {
  alerts: RegulatoryAlertDto[];
  catalogMeta: RegulatoryCatalogMetadata | null | undefined;
  onOpenOffer: (offerId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (alerts.length === 0) return null;
  const first = alerts[0]!;
  const simulated = alerts.some((a) => a.simulated);
  const status = COMPLIANCE_STATUS_LABELS[first.resolutionStatus];

  return (
    <section className={`reg-strip ${open ? 'open' : ''}`} aria-label="Regulatory alerts">
      <button className="reg-strip-summary" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Scale size={14} aria-hidden="true" />
        <strong>{alerts.length} compliance alert{alerts.length > 1 ? 's' : ''}</strong>
        <span className="reg-strip-text">{first.regulationId.split(' (')[0]} · {first.eligibilityImpact}</span>
        {simulated && <Badge tone="blue">SIMULATED REGULATORY REPLAY</Badge>}
        <Badge tone={status.tone === 'muted' ? 'muted' : status.tone}>{status.label}</Badge>
        <ChevronDown size={14} aria-hidden="true" className="reg-strip-chevron" />
      </button>
      {open && (
        <ul className="reg-strip-list">
          {alerts.map((a) => (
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
