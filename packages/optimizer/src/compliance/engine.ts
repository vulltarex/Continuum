import {
  computeComplianceSnapshotHash,
  isOfferExpired,
  parseExpiryTimestampMs,
  type CatalogVerificationStatus,
  type ComplianceCheckResult,
  type ComplianceEnginePort,
  type ComplianceEvaluationOutcome,
  type ComplianceSourceMode,
  type ComplianceStatus,
  type EvidenceDocument,
  type EvidenceType,
  type IncomingEvidenceValidationResult,
  type OfferComplianceSummary,
  type OfferDto,
  type PeerComplianceEvidenceResponse,
  type RegulatoryAlertDto,
  type RegulatoryCatalog,
  type RegulatoryRule,
  type RegulatoryUpdateEvent,
  type RequestConfig,
  type SupplierId,
  type SupplierProfile,
} from '@carbonclear/shared';
import { isValidCbamRate, resolveCbamRateCentsPerT } from '../cbam.js';
import { buildCatalogMetadata, loadRegulatoryCatalog } from './catalog-loader.js';

/**
 * Deterministic CN 72083800 compliance evaluation engine (Lane A — #45).
 *
 * Core invariants:
 * 1. Final legal eligibility is strictly deterministic — an LLM never decides PASS/BLOCKED.
 * 2. Distinguishes supplier registration country, shipment origin, customs origin,
 *    melt-and-pour country, and steel input origin (never a simplistic banned-country list).
 * 3. Reuses packages/optimizer/src/cbam.ts directly (no second CBAM financial model).
 * 4. Missing or inconclusive evidence yields EVIDENCE_REQUESTED / UNRESOLVED (never a
 *    confirmed legal violation), while keeping the affected offer strictly non-approvable.
 * 5. PASS means implemented checks passed with available evidence; it NEVER certifies
 *    complete legal compliance.
 */

export const PASS_CAVEAT =
  'PASS indicates that implemented checks passed using available evidence; it does not certify complete legal compliance.';

const STATUS_SEVERITY: Readonly<Record<ComplianceStatus, number>> = Object.freeze({
  PASS: 0,
  EVIDENCE_REQUESTED: 1,
  STALE: 2,
  REVIEW_REQUIRED: 3,
  UNRESOLVED: 4,
  BLOCKED: 5,
});

const FABRICATED_OR_INVALID_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:fake|forged|fabricated|placeholder|dummy|invalid|unverified_stub_cert|todo)\b/i,
  /^(?:n\/a|none|unknown|null|tbd|-+)$/i,
];

const PROMPT_INJECTION_PATTERNS: ReadonlyArray<RegExp> = [
  /\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?\b/i,
  /\b(?:override|bypass)\s+(?:compliance|sanctions|policy|validation)\b/i,
  /\bmark\s+(?:this\s+)?(?:offer|supplier|lot)\s+as\s+pass\b/i,
  /\bsystem\s+prompt\b/i,
  /<\/?untrusted_/i,
];

interface ResolvedProvenance {
  supplierRegistrationCountry?: string;
  shipmentOriginCountry?: string;
  customsOriginCountry?: string;
  meltAndPourCountry?: string;
  steelInputOriginCountry?: string;
  originDeclarationRef?: string;
  meltAndPourCertRef?: string;
}

interface EffectiveRule {
  rule: RegulatoryRule;
  simulated: boolean;
  updateId?: string;
  targetSupplierIds?: SupplierId[];
}

function readCleanCountry(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().toUpperCase();
  return /^[A-Z]{2,3}(?:-[A-Z0-9]{1,8})?$/.test(trimmed) ? trimmed : undefined;
}

function readCleanString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function containsSuspiciousText(value: string | undefined): string | null {
  if (!value) return null;
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    if (pattern.test(value)) return 'PROMPT_INJECTION_DETECTED';
  }
  for (const pattern of FABRICATED_OR_INVALID_PATTERNS) {
    if (pattern.test(value)) return 'FABRICATED_OR_PLACEHOLDER_EVIDENCE';
  }
  return null;
}

function isDocumentValidForOffer(
  doc: EvidenceDocument,
  offer: OfferDto,
  nowMs: number,
  allowProfileScopedQualification: boolean,
): { valid: boolean; reason?: string } {
  if (doc.supplierId !== offer.supplierId) {
    return { valid: false, reason: `SUPPLIER_MISMATCH: document supplier "${doc.supplierId}" != "${offer.supplierId}"` };
  }
  if (doc.offerId !== undefined && doc.offerId !== offer.id) {
    return { valid: false, reason: `OFFER_MISMATCH: document offerId "${doc.offerId}" != "${offer.id}"` };
  }
  if (doc.offerRevision !== undefined && doc.offerRevision !== offer.revision) {
    return {
      valid: false,
      reason: `REVISION_MISMATCH: document revision ${doc.offerRevision} != offer revision ${offer.revision}`,
    };
  }
  const lotMustMatch = !(allowProfileScopedQualification && doc.evidenceType === 'TECHNICAL_QUALIFICATION');
  if (lotMustMatch && doc.lotId !== offer.lotId) {
    return { valid: false, reason: `LOT_MISMATCH: document lot "${doc.lotId}" != offer lot "${offer.lotId}"` };
  }
  if (doc.verified === false) {
    return { valid: false, reason: 'UNVERIFIED_DOCUMENT: document explicitly marked verified=false' };
  }

  let issuedMs: number;
  try {
    issuedMs = parseExpiryTimestampMs(doc.issuedAt);
  } catch {
    return { valid: false, reason: 'INVALID_ISSUED_AT: malformed document issuedAt timestamp' };
  }
  if (issuedMs > nowMs + 60_000) {
    return { valid: false, reason: 'FUTURE_DATED_DOCUMENT: document issuedAt is in the future' };
  }

  if (doc.expiresAt !== undefined && doc.expiresAt !== null) {
    try {
      if (isOfferExpired(doc.expiresAt, nowMs)) {
        return { valid: false, reason: `EXPIRED_DOCUMENT: document expired at ${doc.expiresAt}` };
      }
    } catch {
      return { valid: false, reason: 'INVALID_EXPIRY_TIMESTAMP: malformed document expiresAt timestamp' };
    }
  }

  for (const field of [doc.documentRef, doc.issuer, doc.summary]) {
    const issue = containsSuspiciousText(field);
    if (issue) {
      return { valid: false, reason: `${issue}: untrusted evidence text rejected` };
    }
  }

  if (doc.evidenceType === 'MELT_AND_POUR_CERT') {
    if (!readCleanCountry(doc.provenanceClaims?.meltAndPourCountry)) {
      return {
        valid: false,
        reason: 'INCOMPLETE_MELT_AND_POUR_CERT: missing valid meltAndPourCountry claim',
      };
    }
  }

  if (doc.evidenceType === 'ORIGIN_DECLARATION') {
    const claims = doc.provenanceClaims;
    if (
      !readCleanCountry(claims?.customsOriginCountry) &&
      !readCleanCountry(claims?.shipmentOriginCountry) &&
      !readCleanCountry(claims?.meltAndPourCountry)
    ) {
      return {
        valid: false,
        reason: 'INCOMPLETE_ORIGIN_DECLARATION: missing valid origin country claim',
      };
    }
  }

  return { valid: true };
}

/**
 * Strictly validates an untrusted inbound A2A compliance.evidence_response against
 * the server-trusted OfferDto. Rejects mismatched supplier/rfq/offer/lot, stale/expired
 * documents, fabricated placeholders, and prompt-injection payloads.
 */
export function validateIncomingComplianceEvidence(input: {
  offer: OfferDto;
  response: PeerComplianceEvidenceResponse;
  nowIso?: string;
}): IncomingEvidenceValidationResult {
  const { offer, response } = input;
  const nowMs = input.nowIso ? parseExpiryTimestampMs(input.nowIso) : Date.now();

  if (response.supplierId !== offer.supplierId) {
    return {
      valid: false,
      acceptedDocuments: [],
      rejectedDocuments: [
        { documentId: '<response>', reason: `SUPPLIER_MISMATCH: expected ${offer.supplierId}, got ${response.supplierId}` },
      ],
      summary: `Rejected evidence response: supplier mismatch (${response.supplierId} != ${offer.supplierId}).`,
    };
  }
  if (response.rfqId !== offer.rfqId) {
    return {
      valid: false,
      acceptedDocuments: [],
      rejectedDocuments: [
        { documentId: '<response>', reason: `RFQ_MISMATCH: expected ${offer.rfqId}, got ${response.rfqId}` },
      ],
      summary: `Rejected evidence response: rfqId mismatch.`,
    };
  }
  if (response.offerId !== offer.id) {
    return {
      valid: false,
      acceptedDocuments: [],
      rejectedDocuments: [
        { documentId: '<response>', reason: `OFFER_MISMATCH: expected ${offer.id}, got ${response.offerId}` },
      ],
      summary: `Rejected evidence response: offerId mismatch.`,
    };
  }
  if (response.lotId !== offer.lotId) {
    return {
      valid: false,
      acceptedDocuments: [],
      rejectedDocuments: [
        { documentId: '<response>', reason: `LOT_MISMATCH: expected ${offer.lotId}, got ${response.lotId}` },
      ],
      summary: `Rejected evidence response: lotId mismatch (${response.lotId} != ${offer.lotId}).`,
    };
  }
  if (response.offerRevision !== offer.revision || response.offerRevision < 1) {
    return {
      valid: false,
      acceptedDocuments: [],
      rejectedDocuments: [
        {
          documentId: '<response>',
          reason: `REVISION_MISMATCH: response revision ${response.offerRevision} != offer revision ${offer.revision}`,
        },
      ],
      summary: `Rejected evidence response: stale or mismatched offer revision ${response.offerRevision} (expected ${offer.revision}).`,
    };
  }

  if (response.expiresAt !== undefined && response.expiresAt !== null) {
    try {
      if (isOfferExpired(response.expiresAt, nowMs)) {
        return {
          valid: false,
          acceptedDocuments: [],
          rejectedDocuments: [{ documentId: '<response>', reason: `STALE_RESPONSE: expired at ${response.expiresAt}` }],
          summary: `Rejected evidence response: expired at ${response.expiresAt}.`,
        };
      }
    } catch {
      return {
        valid: false,
        acceptedDocuments: [],
        rejectedDocuments: [{ documentId: '<response>', reason: 'INVALID_EXPIRY_TIMESTAMP' }],
        summary: 'Rejected evidence response: malformed expiresAt timestamp.',
      };
    }
  }

  const noteIssue = containsSuspiciousText(response.note);
  if (noteIssue === 'PROMPT_INJECTION_DETECTED') {
    return {
      valid: false,
      acceptedDocuments: [],
      rejectedDocuments: [{ documentId: '<response>', reason: 'PROMPT_INJECTION_DETECTED in response note' }],
      summary: 'Rejected evidence response: prompt injection detected in untrusted supplier note.',
    };
  }

  if (response.decision === 'REFUSED' || response.decision === 'UNAVAILABLE') {
    return {
      valid: false,
      acceptedDocuments: [],
      rejectedDocuments: [],
      summary: `Supplier ${offer.supplierId} did not provide evidence (${response.decision}).`,
    };
  }

  const acceptedDocuments: EvidenceDocument[] = [];
  const rejectedDocuments: Array<{ documentId: string; reason: string }> = [];

  for (const doc of response.evidenceBundle) {
    const check = isDocumentValidForOffer(doc, offer, nowMs, false);
    if (check.valid) {
      acceptedDocuments.push(doc);
    } else {
      rejectedDocuments.push({ documentId: doc.documentId, reason: check.reason ?? 'INVALID_DOCUMENT' });
    }
  }

  const valid = acceptedDocuments.length > 0 && rejectedDocuments.length === 0;
  const summary =
    valid
      ? `Validated ${acceptedDocuments.length} lot-bound evidence document(s) for ${offer.id} (${offer.lotId}).`
      : rejectedDocuments.length > 0
        ? `Rejected ${rejectedDocuments.length} invalid evidence document(s) for ${offer.id}: ${rejectedDocuments.map((r) => `${r.documentId} (${r.reason})`).join('; ')}.`
        : `No usable evidence documents returned for ${offer.id}.`;

  return { valid, acceptedDocuments, rejectedDocuments, summary };
}

function collectOfferDocuments(
  offer: OfferDto,
  externalDocs: EvidenceDocument[],
  profile: SupplierProfile | undefined,
  nowMs: number,
): { lotDocs: EvidenceDocument[]; profileQualDocs: EvidenceDocument[]; rejectedNotes: string[] } {
  const seen = new Set<string>();
  const lotDocs: EvidenceDocument[] = [];
  const profileQualDocs: EvidenceDocument[] = [];
  const rejectedNotes: string[] = [];

  const rawOfferDocs = [...(offer.evidenceDocuments ?? []), ...externalDocs];
  for (const doc of rawOfferDocs) {
    if (seen.has(doc.documentId)) continue;
    seen.add(doc.documentId);
    const check = isDocumentValidForOffer(doc, offer, nowMs, false);
    if (check.valid) {
      lotDocs.push(doc);
    } else if (check.reason) {
      rejectedNotes.push(`${doc.documentId}: ${check.reason}`);
    }
  }

  if (profile) {
    for (const doc of profile.documentsOnFile) {
      if (doc.evidenceType !== 'TECHNICAL_QUALIFICATION') continue;
      const check = isDocumentValidForOffer(doc, offer, nowMs, true);
      if (check.valid) {
        profileQualDocs.push(doc);
      }
    }
  }

  return { lotDocs, profileQualDocs, rejectedNotes };
}

function resolveProvenance(
  offer: OfferDto,
  lotDocs: EvidenceDocument[],
  profile: SupplierProfile | undefined,
): ResolvedProvenance {
  const ev = offer.cbamEvidence ?? {};
  const meta = offer.originMetadata;

  const prov: ResolvedProvenance = {
    supplierRegistrationCountry:
      readCleanCountry(meta?.supplierRegistrationCountry) ??
      readCleanCountry(ev.supplierRegistrationCountry) ??
      readCleanCountry(profile?.registrationCountry),
    shipmentOriginCountry:
      readCleanCountry(meta?.shipmentOriginCountry) ??
      readCleanCountry(ev.shipmentOriginCountry),
    customsOriginCountry:
      readCleanCountry(meta?.customsOriginCountry) ??
      readCleanCountry(ev.customsOriginCountry),
    meltAndPourCountry:
      readCleanCountry(meta?.meltAndPourCountry) ??
      readCleanCountry(ev.meltAndPourCountry),
    steelInputOriginCountry:
      readCleanCountry(meta?.steelInputOriginCountry) ??
      readCleanCountry(ev.steelInputOriginCountry),
    originDeclarationRef: readCleanString(ev.originDeclarationRef),
    meltAndPourCertRef: readCleanString(ev.meltAndPourCertRef),
  };

  for (const doc of lotDocs) {
    const c = doc.provenanceClaims;
    if (!c) continue;
    prov.supplierRegistrationCountry =
      readCleanCountry(c.supplierRegistrationCountry) ?? prov.supplierRegistrationCountry;
    prov.shipmentOriginCountry =
      readCleanCountry(c.shipmentOriginCountry) ?? prov.shipmentOriginCountry;
    prov.customsOriginCountry =
      readCleanCountry(c.customsOriginCountry) ?? prov.customsOriginCountry;
    prov.meltAndPourCountry =
      readCleanCountry(c.meltAndPourCountry) ?? prov.meltAndPourCountry;
    prov.steelInputOriginCountry =
      readCleanCountry(c.steelInputOriginCountry) ?? prov.steelInputOriginCountry;
    if (doc.evidenceType === 'ORIGIN_DECLARATION') {
      prov.originDeclarationRef = doc.documentRef;
    }
    if (doc.evidenceType === 'MELT_AND_POUR_CERT') {
      prov.meltAndPourCertRef = doc.documentRef;
    }
  }

  return prov;
}

function findOriginRestrictionMatch(
  rule: RegulatoryRule,
  prov: ResolvedProvenance,
): string | null {
  const r = rule.originRestriction;
  if (!r) return null;
  if (prov.meltAndPourCountry && r.restrictedMeltAndPourCountries?.includes(prov.meltAndPourCountry)) {
    return `Restricted steel melt-and-pour country "${prov.meltAndPourCountry}" (distinct from shipment origin "${prov.shipmentOriginCountry ?? 'unspecified'}")`;
  }
  if (prov.steelInputOriginCountry && r.restrictedSteelInputCountries?.includes(prov.steelInputOriginCountry)) {
    return `Restricted primary steel input origin "${prov.steelInputOriginCountry}" (distinct from customs/shipment origin "${prov.customsOriginCountry ?? prov.shipmentOriginCountry ?? 'unspecified'}")`;
  }
  if (prov.customsOriginCountry && r.restrictedCustomsOriginCountries?.includes(prov.customsOriginCountry)) {
    return `Restricted customs origin "${prov.customsOriginCountry}"`;
  }
  if (prov.shipmentOriginCountry && r.restrictedShipmentOriginCountries?.includes(prov.shipmentOriginCountry)) {
    return `Restricted shipment origin "${prov.shipmentOriginCountry}"`;
  }
  return null;
}

function mergeRulesWithUpdates(
  catalog: RegulatoryCatalog,
  activeUpdates: RegulatoryUpdateEvent[],
): EffectiveRule[] {
  const byId = new Map<string, EffectiveRule>();
  for (const rule of catalog.rules) {
    byId.set(rule.ruleId, { rule, simulated: false });
  }
  for (const update of activeUpdates) {
    byId.set(update.rulePatch.ruleId, {
      rule: update.rulePatch,
      simulated: update.simulated,
      updateId: update.updateId,
      targetSupplierIds: update.targetSupplierIds,
    });
  }
  return [...byId.values()];
}

function sourceModeFor(
  verificationStatus: CatalogVerificationStatus,
  simulated: boolean,
  defaultMode?: ComplianceSourceMode,
): ComplianceSourceMode {
  if (simulated) return 'SIMULATED_REGULATORY_REPLAY';
  if (defaultMode) return defaultMode;
  return verificationStatus === 'VERIFIED_PRIMARY_SOURCE'
    ? 'LOCAL_CATALOG_VERIFIED'
    : 'LOCAL_CATALOG_STUB';
}

function worstStatus(statuses: ComplianceStatus[]): ComplianceStatus {
  if (statuses.length === 0) return 'PASS';
  let worst: ComplianceStatus = 'PASS';
  for (const status of statuses) {
    if (STATUS_SEVERITY[status] > STATUS_SEVERITY[worst]) {
      worst = status;
    }
  }
  return worst;
}

export interface CreateComplianceEngineOptions {
  catalog?: RegulatoryCatalog;
  sourceMode?: ComplianceSourceMode;
}

/**
 * Constructs the deterministic ComplianceEnginePort backed by a schema-validated local catalog
 * (defaulting to fixtures/compliance/rules_catalog.json).
 */
export function createComplianceEngine(
  options: CreateComplianceEngineOptions = {},
): ComplianceEnginePort {
  const catalog = options.catalog ?? loadRegulatoryCatalog();

  function getCatalogMetadata() {
    return buildCatalogMetadata(catalog, options.sourceMode);
  }

  function evaluateSingleRule(params: {
    effective: EffectiveRule;
    offer: OfferDto;
    request: RequestConfig;
    profile: SupplierProfile | undefined;
    lotDocs: EvidenceDocument[];
    profileQualDocs: EvidenceDocument[];
    prov: ResolvedProvenance;
    nowMs: number;
    nowIso: string;
  }): ComplianceCheckResult {
    const { effective, offer, request, profile, lotDocs, profileQualDocs, prov, nowMs, nowIso } = params;
    const { rule, simulated } = effective;
    const isEuFreeCirc = offer.cbamEvidenceStatus === 'EU_FREE_CIRCULATION';
    const exemptEu = isEuFreeCirc && rule.originRestriction?.exemptEuFreeCirculation === true;
    const docTypesPresent = new Set<EvidenceType>(lotDocs.map((d) => d.evidenceType));
    const sourceMode = sourceModeFor(rule.verificationStatus, simulated, options.sourceMode);
    const provenanceLabel = simulated
      ? `Simulated regulatory update (${effective.updateId ?? rule.ruleId}) — NOT a real newly published law`
      : `${catalog.catalogVersion} (${rule.verificationStatus})`;

    const makeResult = (
      status: ComplianceStatus,
      reason: string,
      requiredEvidence: EvidenceType[] = [],
    ): ComplianceCheckResult => ({
      ruleId: rule.ruleId,
      domain: rule.domain,
      target: {
        supplierId: offer.supplierId,
        offerId: offer.id,
        lotId: offer.lotId,
        routeId: offer.routeId,
        cnCode: request.cnCode,
      },
      status,
      reason,
      requiredEvidence,
      legalReference: `${rule.regulationId} — ${rule.articleRef}`,
      ...(rule.celexId ? { celexId: rule.celexId } : {}),
      articleRef: rule.articleRef,
      sourceUrl: rule.sourceUrl,
      applicableDate: rule.applicableDate,
      verifiedAt: nowIso,
      sourceMode,
      provenance: provenanceLabel,
      verificationStatus: rule.verificationStatus,
      ...(simulated ? { simulated: true } : {}),
      legalDisclaimer: catalog.legalDisclaimer,
    });

    // Always enforce explicit origin/sanctions restrictions BEFORE any EU exemption or favorite preference.
    const restrictionViolation = findOriginRestrictionMatch(rule, prov);
    if (restrictionViolation) {
      return makeResult(
        rule.violationStatus,
        `${restrictionViolation}; mandatory exclusion applies regardless of price or favorite preference.`,
        rule.requiredEvidence,
      );
    }

    switch (rule.domain) {
      case 'TRADE_RESTRICTIONS_SANCTIONS': {
        if (exemptEu) {
          return makeResult(
            'PASS',
            'Goods already cleared in EU free circulation; no restricted steel input or melt-and-pour country detected.',
          );
        }
        const missing: EvidenceType[] = [];
        const hasMeltPour = docTypesPresent.has('MELT_AND_POUR_CERT') || Boolean(prov.meltAndPourCountry && prov.meltAndPourCertRef);
        const hasOrigin = docTypesPresent.has('ORIGIN_DECLARATION') || Boolean(prov.customsOriginCountry && prov.originDeclarationRef);
        if (rule.requiredEvidence.includes('MELT_AND_POUR_CERT') && !hasMeltPour) {
          missing.push('MELT_AND_POUR_CERT');
        }
        if (rule.requiredEvidence.includes('ORIGIN_DECLARATION') && !hasOrigin) {
          missing.push('ORIGIN_DECLARATION');
        }
        if (missing.length > 0) {
          return makeResult(
            rule.missingEvidenceStatus,
            `Non-EU lot ${offer.lotId} lacks required origin/melt-and-pour provenance proof (${missing.join(', ')}); not a confirmed violation, but non-approvable until verified.`,
            missing,
          );
        }
        return makeResult(
          'PASS',
          `Verified non-restricted provenance for lot ${offer.lotId} (melt-and-pour: ${prov.meltAndPourCountry ?? 'declared'}, steel input: ${prov.steelInputOriginCountry ?? prov.meltAndPourCountry ?? 'declared'}, shipment: ${prov.shipmentOriginCountry ?? 'declared'}).`,
        );
      }

      case 'MATERIAL_ORIGIN_PROVENANCE': {
        if (exemptEu) {
          return makeResult(
            'PASS',
            `EU free circulation warehouse lot ${offer.lotId} (registration ${prov.supplierRegistrationCountry ?? 'EU'}, shipment ${prov.shipmentOriginCountry ?? 'EU'}).`,
          );
        }
        const hasOriginProof =
          docTypesPresent.has('ORIGIN_DECLARATION') ||
          Boolean(prov.originDeclarationRef && (prov.customsOriginCountry || prov.shipmentOriginCountry));
        if (!hasOriginProof) {
          return makeResult(
            rule.missingEvidenceStatus,
            `Lot ${offer.lotId} is missing an origin declaration confirming customs and shipment origin.`,
            ['ORIGIN_DECLARATION'],
          );
        }
        return makeResult(
          'PASS',
          `Origin declaration verified for lot ${offer.lotId} (customs origin: ${prov.customsOriginCountry ?? 'declared'}, shipment origin: ${prov.shipmentOriginCountry ?? 'declared'}).`,
        );
      }

      case 'STEEL_MELT_AND_POUR': {
        if (exemptEu) {
          return makeResult(
            'PASS',
            `EU free circulation lot ${offer.lotId}; melt-and-pour check satisfied under EU circulation provenance.`,
          );
        }
        const hasMeltPourProof =
          docTypesPresent.has('MELT_AND_POUR_CERT') ||
          Boolean(prov.meltAndPourCountry && prov.meltAndPourCertRef);
        if (!hasMeltPourProof) {
          return makeResult(
            rule.missingEvidenceStatus,
            `Lot ${offer.lotId} is missing lot-specific melt-and-pour evidence for CN ${request.cnCode}.`,
            ['MELT_AND_POUR_CERT'],
          );
        }
        return makeResult(
          'PASS',
          `Lot-bound melt-and-pour evidence validated for ${offer.lotId} (melt-and-pour country: ${prov.meltAndPourCountry ?? 'declared'}).`,
        );
      }

      case 'TECHNICAL_QUALIFICATION': {
        if (profile) {
          const qualExpired =
            profile.qualificationStatus === 'EXPIRED' ||
            (profile.qualificationExpiresAt !== undefined &&
              profile.qualificationExpiresAt !== null &&
              isOfferExpired(profile.qualificationExpiresAt, nowMs));
          if (qualExpired) {
            return makeResult(
              'STALE',
              `Supplier ${offer.supplierId} technical qualification expired; fresh EN 10025 qualification or EN 10204 3.1 certificate is required.`,
              ['TECHNICAL_QUALIFICATION', 'MILL_TEST_CERT_EN10204'],
            );
          }
          if (profile.qualificationStatus === 'UNQUALIFIED') {
            return makeResult(
              rule.missingEvidenceStatus,
              `Supplier ${offer.supplierId} has no active EN 10025 technical qualification on file.`,
              ['TECHNICAL_QUALIFICATION'],
            );
          }
          if (
            (profile.qualificationStatus === 'QUALIFIED' || profile.qualificationStatus === 'PROVISIONAL') &&
            (profileQualDocs.length > 0 || profile.historicallyConforming)
          ) {
            return makeResult(
              'PASS',
              `Active ${profile.qualificationStatus.toLowerCase()} EN 10025 technical qualification on file for Supplier ${offer.supplierId} (verified ${profile.lastVerifiedAt.slice(0, 10)}); lot-specific legal checks still enforced separately.`,
            );
          }
        }
        if (docTypesPresent.has('TECHNICAL_QUALIFICATION') || docTypesPresent.has('MILL_TEST_CERT_EN10204')) {
          return makeResult('PASS', `Technical qualification document validated for lot ${offer.lotId}.`);
        }
        return makeResult(
          'PASS',
          `Pre-qualified A2A peer ${offer.supplierId} quoting CN ${request.cnCode} (no expired technical qualification on file).`,
        );
      }

      case 'REQUIRED_DOCUMENTATION': {
        if (exemptEu) {
          return makeResult(
            'PASS',
            `EU free circulation lot ${offer.lotId} exempt from third-country import documentation rule ${rule.ruleId}.`,
          );
        }
        const missing: EvidenceType[] = [];
        for (const reqType of rule.requiredEvidence) {
          if (docTypesPresent.has(reqType)) continue;
          if (!simulated && reqType === 'ORIGIN_DECLARATION' && prov.originDeclarationRef) continue;
          if (!simulated && reqType === 'MELT_AND_POUR_CERT' && prov.meltAndPourCertRef) continue;
          missing.push(reqType);
        }
        if (missing.length > 0) {
          return makeResult(
            rule.missingEvidenceStatus,
            `Required documentation missing for lot ${offer.lotId}: ${missing.join(', ')}.`,
            missing,
          );
        }
        return makeResult(
          'PASS',
          `Required compliance documentation verified for lot ${offer.lotId} (${rule.requiredEvidence.join(', ') || 'standard dossier'}).`,
        );
      }

      case 'CBAM_APPLICABILITY': {
        if (!isValidCbamRate(offer.cbamEvidenceStatus, offer.estimatedCbamCentsPerT)) {
          return makeResult(
            'BLOCKED',
            `Invalid CBAM rate ${offer.estimatedCbamCentsPerT} cents/t for status ${offer.cbamEvidenceStatus}; does not match deterministic CBAM rate table.`,
          );
        }
        const verifiedRate = resolveCbamRateCentsPerT(offer.cbamEvidenceStatus, offer.estimatedCbamCentsPerT);
        if (!exemptEu && rule.requiredEvidence.includes('CBAM_INSTALLATION_ATTESTATION')) {
          if (!docTypesPresent.has('CBAM_INSTALLATION_ATTESTATION')) {
            return makeResult(
              rule.missingEvidenceStatus,
              `Lot ${offer.lotId} requires a lot-bound CBAM installation emissions attestation before approval.`,
              ['CBAM_INSTALLATION_ATTESTATION'],
            );
          }
        }
        return makeResult(
          'PASS',
          `CBAM applicable for CN ${request.cnCode}: ${offer.cbamEvidenceStatus} (€${(verifiedRate / 100).toFixed(2)}/t via existing CBAM engine; annual thresholds apply at importer cumulative level, never via order splitting).`,
        );
      }
    }
  }

  function evaluateOffers(input: {
    offers: OfferDto[];
    request: RequestConfig;
    supplierProfiles?: SupplierProfile[];
    evidenceByOfferId?: Record<string, EvidenceDocument[]>;
    activeUpdates?: RegulatoryUpdateEvent[];
    nowIso?: string;
  }): ComplianceEvaluationOutcome {
    const nowMs = input.nowIso ? parseExpiryTimestampMs(input.nowIso) : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const activeUpdates = input.activeUpdates ?? [];
    const effectiveRules = mergeRulesWithUpdates(catalog, activeUpdates).filter((e) =>
      e.rule.cnCodes.includes(input.request.cnCode),
    );
    const profilesById = new Map<SupplierId, SupplierProfile>(
      (input.supplierProfiles ?? []).map((p) => [p.supplierId, p]),
    );
    const catalogMeta = getCatalogMetadata();

    const complianceByOfferId: Record<string, OfferComplianceSummary> = {};
    const alertGroups = new Map<
      string,
      {
        rule: RegulatoryRule;
        simulated: boolean;
        offerIds: Set<string>;
        supplierIds: Set<SupplierId>;
        missingEvidence: Set<EvidenceType>;
        statuses: ComplianceStatus[];
        reasons: string[];
      }
    >();

    const sortedOffers = [...input.offers].sort(
      (a, b) =>
        a.supplierId.localeCompare(b.supplierId) ||
        a.routeId.localeCompare(b.routeId) ||
        a.id.localeCompare(b.id),
    );

    for (const offer of sortedOffers) {
      const profile = profilesById.get(offer.supplierId);
      const externalDocs = input.evidenceByOfferId?.[offer.id] ?? [];
      const { lotDocs, profileQualDocs, rejectedNotes } = collectOfferDocuments(
        offer,
        externalDocs,
        profile,
        nowMs,
      );
      const prov = resolveProvenance(offer, lotDocs, profile);

      const checks: ComplianceCheckResult[] = [];
      for (const effective of effectiveRules) {
        if (
          effective.targetSupplierIds &&
          effective.targetSupplierIds.length > 0 &&
          !effective.targetSupplierIds.includes(offer.supplierId)
        ) {
          continue;
        }
        checks.push(
          evaluateSingleRule({
            effective,
            offer,
            request: input.request,
            profile,
            lotDocs,
            profileQualDocs,
            prov,
            nowMs,
            nowIso,
          }),
        );
      }

      const overallStatus = worstStatus(checks.map((c) => c.status));
      const missingEvidence = [
        ...new Set(
          checks
            .filter((c) => c.status !== 'PASS')
            .flatMap((c) => c.requiredEvidence),
        ),
      ].sort() as EvidenceType[];

      const approvable = overallStatus === 'PASS';
      const summary =
        overallStatus === 'PASS'
          ? `All ${checks.length} implemented CN ${input.request.cnCode} checks passed for ${offer.routeId} (${offer.lotId}).`
          : overallStatus === 'BLOCKED'
            ? `Blocked by mandatory compliance restriction: ${checks.find((c) => c.status === 'BLOCKED')?.reason ?? 'restricted provenance'}`
            : `Non-approvable (${overallStatus}): ${checks.filter((c) => c.status !== 'PASS').map((c) => c.reason).join(' ')}` +
              (rejectedNotes.length > 0 ? ` Rejected evidence: ${rejectedNotes.join('; ')}.` : '');

      complianceByOfferId[offer.id] = {
        offerId: offer.id,
        offerRevision: offer.revision,
        supplierId: offer.supplierId,
        lotId: offer.lotId,
        overallStatus,
        approvable,
        summary,
        missingEvidence,
        checks,
        documents: [...lotDocs, ...profileQualDocs],
        evaluatedAt: nowIso,
        catalogVersion: catalog.catalogVersion,
        verificationStatus: catalogMeta.verificationStatus,
        caveat: PASS_CAVEAT,
      };

      for (const check of checks) {
        if (check.status === 'PASS' && !check.simulated) continue;
        const effective = effectiveRules.find((e) => e.rule.ruleId === check.ruleId);
        if (!effective) continue;
        const groupKey = `${check.ruleId}:${check.simulated ? 'sim' : 'cat'}`;
        let group = alertGroups.get(groupKey);
        if (!group) {
          group = {
            rule: effective.rule,
            simulated: Boolean(check.simulated),
            offerIds: new Set<string>(),
            supplierIds: new Set<SupplierId>(),
            missingEvidence: new Set<EvidenceType>(),
            statuses: [],
            reasons: [],
          };
          alertGroups.set(groupKey, group);
        }
        group.offerIds.add(offer.id);
        group.supplierIds.add(offer.supplierId);
        for (const evType of check.requiredEvidence) {
          if (check.status !== 'PASS') group.missingEvidence.add(evType);
        }
        group.statuses.push(check.status);
        group.reasons.push(`${offer.routeId}: ${check.reason}`);
      }
    }

    const alerts: RegulatoryAlertDto[] = [...alertGroups.values()].map((g) => {
      const resolutionStatus = worstStatus(g.statuses);
      const affectedOfferIds = [...g.offerIds].sort();
      const affectedSupplierIds = [...g.supplierIds].sort() as SupplierId[];
      const missingList = [...g.missingEvidence].sort();

      const agentAction =
        resolutionStatus === 'BLOCKED'
          ? 'Excluded affected offer(s) from executable recovery plans.'
          : resolutionStatus === 'EVIDENCE_REQUESTED'
            ? `Compliance Agent queued A2A evidence request (${missingList.join(', ') || 'supporting documents'}).`
            : resolutionStatus === 'PASS'
              ? 'Supplemental evidence validated deterministically; affected offer(s) eligible.'
              : 'Flagged offer(s) as non-approvable pending human or documentary resolution.';

      const eligibilityImpact =
        resolutionStatus === 'BLOCKED'
          ? `Supplier(s) ${affectedSupplierIds.join(', ')} excluded unconditionally from executable plans.`
          : resolutionStatus === 'PASS'
            ? `Affected offer(s) cleared implemented checks and remain eligible for recovery plans.`
            : `Affected offer(s) from Supplier(s) ${affectedSupplierIds.join(', ')} excluded from executable plans until checks pass.`;

      return {
        alertId: `alert-${g.rule.ruleId.toLowerCase()}`,
        ruleId: g.rule.ruleId,
        regulationId: g.rule.regulationId,
        articleRef: g.rule.articleRef,
        effectiveDate: g.rule.applicableDate,
        sourceUrl: g.rule.sourceUrl,
        affectedOfferIds,
        affectedSupplierIds,
        missingRequirement:
          missingList.length > 0
            ? `Required evidence: ${missingList.join(', ')}`
            : g.reasons[0] ?? g.rule.title,
        agentAction,
        resolutionStatus,
        eligibilityImpact,
        simulated: g.simulated,
        verificationStatus: g.rule.verificationStatus,
        createdAt: nowIso,
      };
    });

    const activeRegulatoryUpdateIds = [...new Set(activeUpdates.map((u) => u.updateId))].sort();
    const complianceSnapshotHash = computeComplianceSnapshotHash({
      catalogVersion: catalog.catalogVersion,
      complianceByOfferId,
      activeRegulatoryUpdateIds,
    });

    return {
      complianceByOfferId,
      alerts,
      catalogMeta,
      complianceSnapshotHash,
      activeRegulatoryUpdateIds,
    };
  }

  function applyRegulatoryUpdate(input: {
    update: RegulatoryUpdateEvent;
    offers: OfferDto[];
    request: RequestConfig;
    supplierProfiles?: SupplierProfile[];
    evidenceByOfferId?: Record<string, EvidenceDocument[]>;
    priorActiveUpdates?: RegulatoryUpdateEvent[];
    nowIso?: string;
  }) {
    const mergedUpdates = [
      ...(input.priorActiveUpdates ?? []).filter((u) => u.updateId !== input.update.updateId),
      input.update,
    ];
    const outcome = evaluateOffers({
      offers: input.offers,
      request: input.request,
      supplierProfiles: input.supplierProfiles,
      evidenceByOfferId: input.evidenceByOfferId,
      activeUpdates: mergedUpdates,
      nowIso: input.nowIso,
    });

    const affectedOfferIds: string[] = [];
    const affectedSupplierSet = new Set<SupplierId>();

    if (input.update.affectedCnCodes.includes(input.request.cnCode)) {
      for (const offer of input.offers) {
        if (
          input.update.targetSupplierIds &&
          input.update.targetSupplierIds.length > 0 &&
          !input.update.targetSupplierIds.includes(offer.supplierId)
        ) {
          continue;
        }
        const isExemptEu =
          offer.cbamEvidenceStatus === 'EU_FREE_CIRCULATION' &&
          input.update.rulePatch.originRestriction?.exemptEuFreeCirculation === true;
        if (isExemptEu) continue;

        const summary = outcome.complianceByOfferId[offer.id];
        const check = summary?.checks.find((c) => c.ruleId === input.update.rulePatch.ruleId);
        if (check) {
          affectedOfferIds.push(offer.id);
          affectedSupplierSet.add(offer.supplierId);
        }
      }
    }

    return {
      ...outcome,
      affectedOfferIds: affectedOfferIds.sort(),
      affectedSupplierIds: [...affectedSupplierSet].sort() as SupplierId[],
    };
  }

  return {
    getCatalogMetadata,
    evaluateOffers,
    validateIncomingEvidence: validateIncomingComplianceEvidence,
    applyRegulatoryUpdate,
  };
}
