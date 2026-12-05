import { z } from 'zod';
import type { EvidenceType, MoneyCents, OfferDto, RequestConfig, SupplierId } from './types.js';
import { parseExpiryTimestampMs } from './validation.js';

const SAFE_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ROUTE_ID_REGEX = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;
const CN_CODE_REGEX = /^\d{8}$/;
const REGION_CODE_REGEX = /^[A-Z]{2}-[A-Z]{2}-[A-Za-z0-9-]{1,48}$/;
const MATERIAL_SPEC_REGEX = /^[A-Za-z0-9 ()/,._-]{1,120}$/;

/**
 * Sensitive semantic patterns that MUST NEVER appear inside any outbound string field.
 * Checked only on string values (never on legitimate numeric commercial price fields).
 */
const FORBIDDEN_OUTBOUND_STRING_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: 'budget', regex: /\bbudget\b|budget[_\s-]*cents/i },
  { label: 'downtime', regex: /\bdowntime\b|downtime[_\s-]*cost/i },
  { label: 'internal_ceiling', regex: /internal[_\s-]*(?:ceiling|max|cap|allowable)/i },
  { label: 'competitor_reference', regex: /\b(?:rival|competitor|competing|other\s+supplier|peer[_\s-]+[bcd])\b/i },
  { label: 'currency_or_sensitive_leak', regex: /(?:€|eur|euro)\s*3[78]0[\s.,]?000|\b380000(?:00)?\b|\b370000(?:00)?\b|\b8000000\b/i },
];

const StrictIsoTimestampSchema = z.string().superRefine((val, ctx) => {
  try {
    parseExpiryTimestampMs(val);
  } catch (err) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err instanceof Error ? err.message : 'Invalid ISO-8601 timestamp',
    });
  }
});

/**
 * Structured commercial conditions for outbound A2A negotiation and confirmation.
 * Replaces arbitrary free-text string arrays so no LLM prose can leak onto the wire.
 */
export const StructuredCommercialConditionsSchema = z
  .object({
    commitFullLotT: z.number().int().positive().optional(),
    dispatchAfterHumanApproval: z.literal(true).optional(),
    preferredEtaDay: z.number().int().min(0).max(30).optional(),
    validityMinutes: z.number().int().min(1).max(60).optional(),
  })
  .strict();

export const RfqDiscoveryPayloadSchema = z
  .object({
    type: z.literal('rfq.discovery'),
    commandId: z.string().regex(SAFE_ID_REGEX),
    rfqId: z.string().regex(SAFE_ID_REGEX),
    cnCode: z.string().regex(CN_CODE_REGEX),
    materialSpec: z.string().regex(MATERIAL_SPEC_REGEX),
    qtyT: z.number().int().positive(),
    deliveryWindow: z
      .object({
        maxEtaDay: z.number().int().min(1).max(60),
      })
      .strict(),
    destinationRegion: z.string().regex(REGION_CODE_REGEX),
    nonBinding: z.literal(true),
  })
  .strict();

export const QuoteOptionSchema = z
  .object({
    offerId: z.string().regex(SAFE_ID_REGEX),
    offerRevision: z.number().int().positive(),
    routeId: z.string().regex(ROUTE_ID_REGEX),
    routeLabel: z.string().min(1).max(160).optional(),
    etaDay: z.number().int().min(0),
    minT: z.number().int().positive(),
    maxT: z.number().int().positive(),
    stepT: z.number().int().positive(),
    deliveredPriceCentsPerT: z.number().int().positive(),
    estimatedCbamCentsPerT: z.number().int().min(0),
    priceIncludesTransport: z.boolean().optional(),
    cbamEvidenceStatus: z.enum([
      'EU_FREE_CIRCULATION',
      'VERIFIED_SIMULATED',
      'DEFAULT_UNVERIFIED',
    ]),
    cbamEvidenceRef: z.record(z.unknown()),
  })
  .strict();

export const QuoteIndicativePayloadSchema = z
  .object({
    type: z.literal('quote.indicative'),
    commandId: z.string().regex(SAFE_ID_REGEX),
    rfqId: z.string().regex(SAFE_ID_REGEX),
    supplierId: z.enum(['B', 'C', 'D']),
    supplierName: z.string().min(1).max(160).optional(),
    lotId: z.string().regex(SAFE_ID_REGEX),
    lotMaxT: z.number().int().positive(),
    options: z.array(QuoteOptionSchema).min(1),
    commercialTermsText: z.string(),
    expiresAt: StrictIsoTimestampSchema,
  })
  .strict();

export const QuoteNoOfferPayloadSchema = z
  .object({
    type: z.literal('quote.no_offer'),
    commandId: z.string().regex(SAFE_ID_REGEX),
    rfqId: z.string().regex(SAFE_ID_REGEX),
    supplierId: z.enum(['B', 'C', 'D']),
    supplierName: z.string().min(1).max(160).optional(),
    reasonCode: z.enum(['UNSUPPORTED_CN_CODE', 'INSUFFICIENT_CAPACITY', 'NO_OPEN_ROUTES']),
    reasonText: z.string().max(400).optional(),
    supportedCnCodes: z.array(z.string().regex(CN_CODE_REGEX)),
  })
  .strict();

export const InboundDiscoveryResponseSchema = z.discriminatedUnion('type', [
  QuoteIndicativePayloadSchema,
  QuoteNoOfferPayloadSchema,
]);

/**
 * Outbound counteroffer wire payload.
 * Intentionally omits any arbitrary LLM-generated justification text;
 * internal rationale MUST stay exclusively in internal audit records.
 */
export const QuoteCounterofferPayloadSchema = z
  .object({
    type: z.literal('quote.counteroffer'),
    commandId: z.string().regex(SAFE_ID_REGEX),
    rfqId: z.string().regex(SAFE_ID_REGEX),
    offerId: z.string().regex(SAFE_ID_REGEX),
    offerRevision: z.number().int().positive(),
    routeId: z.string().regex(ROUTE_ID_REGEX),
    requestedQtyT: z.number().int().positive(),
    proposedDeliveredPriceCentsPerT: z.number().int().positive(),
    proposedConditions: StructuredCommercialConditionsSchema,
    nonBinding: z.literal(true),
  })
  .strict();

/**
 * Outbound route- and quantity-specific firm confirmation request.
 * Supports primary plans as well as fallback plans obtaining their own valid route-specific confirmations.
 */
export const QuoteConfirmPayloadSchema = z
  .object({
    type: z.literal('quote.confirm'),
    commandId: z.string().regex(SAFE_ID_REGEX),
    rfqId: z.string().regex(SAFE_ID_REGEX),
    offerId: z.string().regex(SAFE_ID_REGEX),
    offerRevision: z.number().int().positive(),
    routeId: z.string().regex(ROUTE_ID_REGEX),
    qtyT: z.number().int().positive(),
    expectedPriceCentsPerT: z.number().int().positive(),
    proposedConditions: StructuredCommercialConditionsSchema.optional(),
    dispatchAfterHumanApproval: z.literal(true),
  })
  .strict();

export const QuoteResponsePayloadSchema = z
  .object({
    type: z.literal('quote.response'),
    commandId: z.string().regex(SAFE_ID_REGEX),
    rfqId: z.string().regex(SAFE_ID_REGEX),
    offerId: z.string().regex(SAFE_ID_REGEX),
    offerRevision: z.number().int().positive(),
    supplierId: z.enum(['B', 'C', 'D']),
    routeId: z.string().regex(ROUTE_ID_REGEX),
    decision: z.enum(['CONFIRMED', 'COUNTER', 'REJECTED', 'FIRM_QUOTE']),
    qtyT: z.number().int().positive(),
    etaDay: z.number().int().min(0),
    deliveredPriceCentsPerT: z.number().int().positive(),
    estimatedCbamCentsPerT: z.number().int().min(0),
    conditions: z
      .object({
        requiresFullLotT: z.number().int().positive().optional(),
        commitFullLotT: z.number().int().positive().optional(),
        dispatchAfterApproval: z.boolean().optional(),
        firmQuote: z.boolean().optional(),
        preferredEtaDay: z.number().int().min(0).max(30).optional(),
        validityMinutes: z.number().int().min(1).max(60).optional(),
      })
      .strict(),
    commercialTermsText: z.string(),
    expiresAt: StrictIsoTimestampSchema,
  })
  .strict();

export const EvidenceTypeSchema = z.enum([
  'MILL_TEST_CERT_EN10204',
  'MELT_AND_POUR_CERT',
  'ORIGIN_DECLARATION',
  'CBAM_INSTALLATION_ATTESTATION',
  'TECHNICAL_QUALIFICATION',
]);

const COUNTRY_CODE_REGEX = /^[A-Z]{2,3}(?:-[A-Z0-9]{1,8})?$/;

export const EvidenceDocumentWireSchema = z
  .object({
    documentId: z.string().regex(SAFE_ID_REGEX),
    evidenceType: EvidenceTypeSchema,
    supplierId: z.enum(['B', 'C', 'D']),
    offerId: z.string().regex(SAFE_ID_REGEX).optional(),
    offerRevision: z.number().int().positive().optional(),
    lotId: z.string().regex(SAFE_ID_REGEX),
    cnCode: z.string().regex(CN_CODE_REGEX).optional(),
    documentRef: z.string().min(1).max(160),
    issuer: z.string().min(1).max(200),
    issuedAt: StrictIsoTimestampSchema,
    expiresAt: StrictIsoTimestampSchema.nullable().optional(),
    synthetic: z.boolean(),
    verified: z.boolean().optional(),
    provenanceClaims: z
      .object({
        supplierRegistrationCountry: z.string().regex(COUNTRY_CODE_REGEX).optional(),
        shipmentOriginCountry: z.string().regex(COUNTRY_CODE_REGEX).optional(),
        customsOriginCountry: z.string().regex(COUNTRY_CODE_REGEX).optional(),
        meltAndPourCountry: z.string().regex(COUNTRY_CODE_REGEX).optional(),
        steelInputOriginCountry: z.string().regex(COUNTRY_CODE_REGEX).optional(),
        enStandard: z.string().min(1).max(120).optional(),
        millName: z.string().min(1).max(160).optional(),
        installationId: z.string().regex(SAFE_ID_REGEX).optional(),
        reportingPeriod: z.string().min(1).max(64).optional(),
        productionRoute: z.string().min(1).max(64).optional(),
      })
      .strict()
      .optional(),
    summary: z.string().max(400).optional(),
  })
  .strict();

/**
 * Outbound A2A v1.0 compliance evidence request.
 * Bound strictly to server-owned identifiers and typed EvidenceType enums —
 * zero arbitrary LLM prose, budget, downtime, or competitor references.
 */
export const ComplianceEvidenceRequestPayloadSchema = z
  .object({
    type: z.literal('compliance.evidence_request'),
    commandId: z.string().regex(SAFE_ID_REGEX),
    rfqId: z.string().regex(SAFE_ID_REGEX),
    offerId: z.string().regex(SAFE_ID_REGEX),
    offerRevision: z.number().int().positive(),
    lotId: z.string().regex(SAFE_ID_REGEX),
    cnCode: z.string().regex(CN_CODE_REGEX),
    requestedEvidenceTypes: z.array(EvidenceTypeSchema).min(1).max(5),
    nonBinding: z.literal(true),
  })
  .strict();

/**
 * Inbound A2A v1.0 compliance evidence response from a supplier peer.
 * Treated strictly as untrusted supplier input until deterministically validated.
 */
export const ComplianceEvidenceResponsePayloadSchema = z
  .object({
    type: z.literal('compliance.evidence_response'),
    commandId: z.string().regex(SAFE_ID_REGEX),
    rfqId: z.string().regex(SAFE_ID_REGEX),
    supplierId: z.enum(['B', 'C', 'D']),
    offerId: z.string().regex(SAFE_ID_REGEX),
    offerRevision: z.number().int().positive(),
    lotId: z.string().regex(SAFE_ID_REGEX),
    decision: z.enum(['PROVIDED', 'PARTIAL', 'UNAVAILABLE', 'REFUSED']),
    evidenceBundle: z.array(EvidenceDocumentWireSchema).max(10),
    issuedAt: StrictIsoTimestampSchema,
    expiresAt: StrictIsoTimestampSchema.nullable().optional(),
    note: z.string().max(500).optional(),
  })
  .strict();

export const OutboundA2aPayloadSchema = z.discriminatedUnion('type', [
  RfqDiscoveryPayloadSchema,
  QuoteCounterofferPayloadSchema,
  QuoteConfirmPayloadSchema,
  ComplianceEvidenceRequestPayloadSchema,
]);

export type StructuredCommercialConditions = z.infer<typeof StructuredCommercialConditionsSchema>;
export type RfqDiscoveryInput = z.infer<typeof RfqDiscoveryPayloadSchema>;
export type QuoteIndicativePayload = z.infer<typeof QuoteIndicativePayloadSchema>;
export type QuoteNoOfferPayload = z.infer<typeof QuoteNoOfferPayloadSchema>;
export type InboundDiscoveryResponse = z.infer<typeof InboundDiscoveryResponseSchema>;
export type CounterofferInput = z.infer<typeof QuoteCounterofferPayloadSchema>;
export type ConfirmOfferInput = z.infer<typeof QuoteConfirmPayloadSchema>;
export type PeerQuoteResponse = z.infer<typeof QuoteResponsePayloadSchema>;
export type ComplianceEvidenceRequestInput = z.infer<typeof ComplianceEvidenceRequestPayloadSchema>;
export type PeerComplianceEvidenceResponse = z.infer<typeof ComplianceEvidenceResponsePayloadSchema>;
export type OutboundA2aPayload = z.infer<typeof OutboundA2aPayloadSchema>;

/**
 * Server-trusted discovery request.
 * PolicyGateway derives cnCode, materialSpec, destinationRegion, deliveryWindow, rfqId, and commandId
 * strictly from server-owned RequestConfig — never from arbitrary LLM strings.
 */
export interface TrustedDiscoveryRequest {
  runId: string;
  request: RequestConfig;
  qtyT?: number;
  rfqId?: string;
}

/**
 * Server-trusted counteroffer command.
 * PolicyGateway resolves supplierId, rfqId, offerRevision, routeId, and sourcePeerUrl
 * strictly from TrustedOfferRegistry using (runId, offerId).
 */
export interface GatewayCounterofferCommand {
  runId: string;
  offerId: string;
  requestedQtyT: number;
  proposedDeliveredPriceCentsPerT: MoneyCents;
  proposedConditions: StructuredCommercialConditions;
  /** Stored ONLY in internal audit data; NEVER transmitted over A2A. */
  internalRationale?: string;
}

/**
 * Server-trusted firm confirmation command.
 * PolicyGateway resolves supplierId, rfqId, offerRevision, routeId, and sourcePeerUrl
 * strictly from TrustedOfferRegistry using (runId, offerId).
 */
export interface GatewayConfirmCommand {
  runId: string;
  offerId: string;
  qtyT: number;
  expectedPriceCentsPerT: MoneyCents;
  proposedConditions?: StructuredCommercialConditions;
  /** Stored ONLY in internal audit data; NEVER transmitted over A2A. */
  internalRationale?: string;
}

/**
 * Server-trusted compliance evidence request command.
 * PolicyGateway resolves supplierId, rfqId, offerRevision, lotId, and sourcePeerUrl
 * strictly from TrustedOfferRegistry using (runId, offerId).
 */
export interface GatewayEvidenceRequestCommand {
  runId: string;
  offerId: string;
  cnCode: string;
  requestedEvidenceTypes: EvidenceType[];
  /** Stored ONLY in internal audit data; NEVER transmitted over A2A. */
  internalRationale?: string;
}

export interface PeerDiscoveryError {
  supplierId: SupplierId;
  peerUrl: string;
  error: string;
}

export interface DiscoveryOutcome {
  rfqId: string;
  offers: OfferDto[];
  noOfferResponses: QuoteNoOfferPayload[];
  errors: PeerDiscoveryError[];
}

/** Internal gateway request allowing agents to record internal reasoning without transmitting it over A2A. */
export interface CounterofferRequest extends CounterofferInput {
  internalRationale?: string;
}

/** Internal gateway request allowing agents to record internal confirmation rationale without transmitting it over A2A. */
export interface ConfirmOfferRequest extends ConfirmOfferInput {
  internalRationale?: string;
}

/** Internal gateway request allowing ComplianceAgent to record internal rationale without transmitting it over A2A. */
export interface ComplianceEvidenceRequest extends ComplianceEvidenceRequestInput {
  internalRationale?: string;
}

function scanOutboundStringsForPolicyLeak(value: unknown, path: string): void {
  if (typeof value === 'string') {
    for (const pattern of FORBIDDEN_OUTBOUND_STRING_PATTERNS) {
      if (pattern.regex.test(value)) {
        throw new Error(
          `POLICY_LEAK_BLOCKED: outbound A2A string field "${path}" matched forbidden pattern "${pattern.label}"`,
        );
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanOutboundStringsForPolicyLeak(item, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      scanOutboundStringsForPolicyLeak(entry, path ? `${path}.${key}` : key);
    }
  }
}

/**
 * Deterministic outbound A2A policy guard.
 * Enforces strict allowlisted typed schemas (rejecting any extra/internal/prose fields)
 * and scans only string values so legitimate numeric prices (e.g. 80000 or 83500 cents/t)
 * are never falsely rejected.
 */
export function assertNoOutboundPolicyLeak(payload: unknown): OutboundA2aPayload {
  const parsed = OutboundA2aPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new Error(`POLICY_LEAK_BLOCKED: outbound A2A payload failed strict allowlist validation (${details})`);
  }
  scanOutboundStringsForPolicyLeak(parsed.data, '');
  return parsed.data;
}

/**
 * Allowlist builder for outbound rfq.discovery payloads.
 * Copies ONLY allowlisted fields and drops any extra internal data.
 */
export function buildOutboundRfqDiscoveryPayload(input: RfqDiscoveryInput): RfqDiscoveryInput {
  const candidate: RfqDiscoveryInput = {
    type: 'rfq.discovery',
    commandId: input.commandId,
    rfqId: input.rfqId,
    cnCode: input.cnCode,
    materialSpec: input.materialSpec,
    qtyT: input.qtyT,
    deliveryWindow: {
      maxEtaDay: input.deliveryWindow.maxEtaDay,
    },
    destinationRegion: input.destinationRegion,
    nonBinding: true,
  };
  return assertNoOutboundPolicyLeak(candidate) as RfqDiscoveryInput;
}

/**
 * Allowlist builder for outbound quote.counteroffer payloads.
 * Strips internalRationale and any unallowlisted fields, validates structured commercial conditions,
 * and returns the exact object safe to transmit over A2A.
 */
export function buildOutboundCounterofferPayload(input: CounterofferRequest): CounterofferInput {
  const conditions: StructuredCommercialConditions = {};
  if (input.proposedConditions.commitFullLotT !== undefined) {
    conditions.commitFullLotT = input.proposedConditions.commitFullLotT;
  }
  if (input.proposedConditions.dispatchAfterHumanApproval !== undefined) {
    conditions.dispatchAfterHumanApproval = input.proposedConditions.dispatchAfterHumanApproval;
  }
  if (input.proposedConditions.preferredEtaDay !== undefined) {
    conditions.preferredEtaDay = input.proposedConditions.preferredEtaDay;
  }
  if (input.proposedConditions.validityMinutes !== undefined) {
    conditions.validityMinutes = input.proposedConditions.validityMinutes;
  }

  const candidate: CounterofferInput = {
    type: 'quote.counteroffer',
    commandId: input.commandId,
    rfqId: input.rfqId,
    offerId: input.offerId,
    offerRevision: input.offerRevision,
    routeId: input.routeId,
    requestedQtyT: input.requestedQtyT,
    proposedDeliveredPriceCentsPerT: input.proposedDeliveredPriceCentsPerT,
    proposedConditions: conditions,
    nonBinding: true,
  };
  return assertNoOutboundPolicyLeak(candidate) as CounterofferInput;
}

/**
 * Allowlist builder for outbound quote.confirm payloads.
 * Strips internalRationale and any unallowlisted fields and binds confirmation to exact offer/revision/route/qty/price.
 */
export function buildOutboundConfirmPayload(input: ConfirmOfferRequest): ConfirmOfferInput {
  const candidate: ConfirmOfferInput = {
    type: 'quote.confirm',
    commandId: input.commandId,
    rfqId: input.rfqId,
    offerId: input.offerId,
    offerRevision: input.offerRevision,
    routeId: input.routeId,
    qtyT: input.qtyT,
    expectedPriceCentsPerT: input.expectedPriceCentsPerT,
    dispatchAfterHumanApproval: true,
  };
  if (input.proposedConditions) {
    const conditions: StructuredCommercialConditions = {};
    if (input.proposedConditions.commitFullLotT !== undefined) {
      conditions.commitFullLotT = input.proposedConditions.commitFullLotT;
    }
    if (input.proposedConditions.dispatchAfterHumanApproval !== undefined) {
      conditions.dispatchAfterHumanApproval = input.proposedConditions.dispatchAfterHumanApproval;
    }
    if (input.proposedConditions.preferredEtaDay !== undefined) {
      conditions.preferredEtaDay = input.proposedConditions.preferredEtaDay;
    }
    if (input.proposedConditions.validityMinutes !== undefined) {
      conditions.validityMinutes = input.proposedConditions.validityMinutes;
    }
    candidate.proposedConditions = conditions;
  }
  return assertNoOutboundPolicyLeak(candidate) as ConfirmOfferInput;
}

/**
 * Allowlist builder for outbound compliance.evidence_request payloads.
 * Strips internalRationale and any unallowlisted fields, deduplicates requestedEvidenceTypes,
 * and enforces strict schema + outbound anti-leak validation.
 */
export function buildOutboundEvidenceRequestPayload(
  input: ComplianceEvidenceRequest,
): ComplianceEvidenceRequestInput {
  const uniqueEvidenceTypes = [...new Set(input.requestedEvidenceTypes)];
  const candidate: ComplianceEvidenceRequestInput = {
    type: 'compliance.evidence_request',
    commandId: input.commandId,
    rfqId: input.rfqId,
    offerId: input.offerId,
    offerRevision: input.offerRevision,
    lotId: input.lotId,
    cnCode: input.cnCode,
    requestedEvidenceTypes: uniqueEvidenceTypes,
    nonBinding: true,
  };
  return assertNoOutboundPolicyLeak(candidate) as ComplianceEvidenceRequestInput;
}
