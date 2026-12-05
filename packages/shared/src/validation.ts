import type {
  CbamEvidenceStatus,
  ComplianceStatus,
  DecisionCandidateDto,
  MoneyCents,
  OfferComplianceSummary,
  OfferConditions,
  OfferConfirmationBinding,
  OfferDto,
  PlanLine,
  SupplierId,
  WorkflowMode,
} from './types.js';

/** Frozen V4 single-clock quote TTL: 15 minutes (900,000 ms). */
export const QUOTE_TTL_MS = 15 * 60 * 1000;

/** Strict ISO-8601 timestamp with explicit timezone offset or UTC 'Z'. */
const STRICT_ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Parses and validates an ISO-8601 expiration timestamp strictly.
 * Rejects empty, malformed, non-ISO, or unparseable timestamps rather than evaluating NaN as unexpired.
 */
export function parseExpiryTimestampMs(expiresAtIso: string): number {
  if (typeof expiresAtIso !== 'string' || !STRICT_ISO_TIMESTAMP_REGEX.test(expiresAtIso)) {
    throw new Error(`INVALID_EXPIRY_TIMESTAMP: "${String(expiresAtIso)}" is not a valid ISO-8601 timestamp`);
  }
  const [datePart] = expiresAtIso.split('T');
  const [yearStr, monthStr, dayStr] = (datePart ?? '').split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  const ms = Date.parse(expiresAtIso);
  if (!Number.isFinite(ms)) {
    throw new Error(`INVALID_EXPIRY_TIMESTAMP: "${expiresAtIso}" could not be parsed`);
  }

  // Guard against calendar rollovers such as 2026-02-31 silently normalizing to March.
  const checkUtc = new Date(Date.UTC(year, month - 1, day));
  if (
    checkUtc.getUTCFullYear() !== year ||
    checkUtc.getUTCMonth() !== month - 1 ||
    checkUtc.getUTCDate() !== day
  ) {
    throw new Error(`INVALID_EXPIRY_TIMESTAMP: "${expiresAtIso}" is not a valid calendar date`);
  }

  return ms;
}

/** Computes real 15-minute TTL expiration timestamp from issuedAt. */
export function computeExpiryIso(issuedAt: Date = new Date()): string {
  const issuedMs = issuedAt.getTime();
  if (!Number.isFinite(issuedMs)) {
    throw new Error('INVALID_EXPIRY_TIMESTAMP: issuedAt must be a valid Date');
  }
  return new Date(issuedMs + QUOTE_TTL_MS).toISOString();
}

/**
 * Computes a real past ISO timestamp for Simulate Quote Expiry so simulated expiration
 * exercises the exact same single-clock validation path as real 15-minute TTL expiration.
 */
export function computeSimulatedExpiredIso(nowMs: number = Date.now()): string {
  if (!Number.isFinite(nowMs)) {
    throw new Error('INVALID_EXPIRY_TIMESTAMP: nowMs must be a finite number');
  }
  return new Date(nowMs - 1_000).toISOString();
}

/**
 * Single-clock expiration check. Rejects invalid timestamps by throwing INVALID_EXPIRY_TIMESTAMP.
 */
export function isOfferExpired(expiresAtIso: string, nowMs: number = Date.now()): boolean {
  if (!Number.isFinite(nowMs)) {
    throw new Error('INVALID_EXPIRY_TIMESTAMP: nowMs must be a finite number');
  }
  const expiryMs = parseExpiryTimestampMs(expiresAtIso);
  return expiryMs <= nowMs;
}

/** Asserts that an ISO expiration timestamp is valid and strictly in the future relative to nowMs. */
export function assertOfferNotExpired(expiresAtIso: string, nowMs: number = Date.now()): void {
  if (isOfferExpired(expiresAtIso, nowMs)) {
    throw new Error(`QUOTE_EXPIRED: expiration timestamp "${expiresAtIso}" is at or before current clock`);
  }
}

export interface ExpectedOfferAllocation {
  supplierId: SupplierId;
  offerId: string;
  offerRevision: number;
  routeId: string;
  qtyT: number;
  expectedPriceCentsPerT?: MoneyCents;
  expectedCbamCentsPerT?: MoneyCents;
  expectedCbamEvidenceStatus?: CbamEvidenceStatus;
  expectedEtaDay?: number;
  expectedConditions?: OfferConditions;
  expectedExpiresAt?: string;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const keys = Object.keys(value as Record<string, unknown>).sort();
    for (const key of keys) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        out[key] = canonicalizeValue(entry);
      }
    }
    return out;
  }
  return value;
}

/**
 * Deterministic key-order-independent JSON serializer ignoring undefined object properties.
 * Safe for both Node and browser environments.
 */
export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

/**
 * Canonical key-order-independent deep equality for OfferConditions, ignoring undefined values.
 */
export function areOfferConditionsEqual(a: OfferConditions, b: OfferConditions): boolean {
  return canonicalJsonStringify(a ?? {}) === canonicalJsonStringify(b ?? {});
}

// Pure-TypeScript FIPS 180-4 SHA-256 (isomorphic: synchronous in SQLite transactions and browser-safe in Vite).
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const bitLenHi = Math.floor(bitLen / 0x100000000);
  const bitLenLo = bitLen >>> 0;
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = (rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3)) >>> 0;
      const s1 = (rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10)) >>> 0;
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + s1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const s0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => (word >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

/**
 * Produces the canonical serialized commercial terms representation for a set of offers.
 * Order-independent across offer arrays and condition object keys.
 */
export function serializeOfferTermsForFingerprint(offers: OfferDto[]): string {
  const sorted = [...offers].sort((a, b) => {
    const bySupplier = a.supplierId.localeCompare(b.supplierId);
    if (bySupplier !== 0) return bySupplier;
    const byRoute = a.routeId.localeCompare(b.routeId);
    if (byRoute !== 0) return byRoute;
    const byId = a.id.localeCompare(b.id);
    if (byId !== 0) return byId;
    return a.revision - b.revision;
  });

  const canonicalOffers = sorted.map((offer) => ({
    cbamEvidenceStatus: offer.cbamEvidenceStatus,
    commercialTermsText: offer.commercialTermsText,
    conditions: canonicalizeValue(offer.conditions ?? {}),
    confirmedQtyT: offer.confirmedQtyT,
    deliveredPriceCentsPerT: offer.deliveredPriceCentsPerT,
    estimatedCbamCentsPerT: offer.estimatedCbamCentsPerT,
    etaDay: offer.etaDay,
    expiresAt: offer.expiresAt,
    id: offer.id,
    lotId: offer.lotId,
    lotMaxT: offer.lotMaxT,
    revision: offer.revision,
    routeId: offer.routeId,
    status: offer.status,
    supplierId: offer.supplierId,
  }));

  return canonicalJsonStringify(canonicalOffers);
}

/**
 * Computes a deterministic SHA-256 hex digest covering all bound commercial offer terms
 * (supplier, offerId, revision, route, lot, status, confirmedQtyT, price, CBAM, ETA,
 * conditions, commercialTermsText, expiresAt). Shared identically between orchestrator (#10)
 * and SQLite HITL transaction (#13).
 */
export function computeOfferTermsFingerprint(offers: OfferDto[]): string {
  return sha256Hex(serializeOfferTermsForFingerprint(offers));
}

/**
 * Validates that an offer carries a valid, unexpired, route- and quantity-bound confirmation
 * covering the exact requested allocation and all provided commercial terms.
 * Indicative availability never satisfies this check.
 */
export function assertConfirmedOfferAllocation(
  offer: OfferDto,
  expected: ExpectedOfferAllocation,
  nowMs: number = Date.now(),
): OfferConfirmationBinding {
  if (offer.status !== 'CONFIRMED') {
    throw new Error(
      `UNCONFIRMED_OFFER: offer "${offer.id}" has status "${offer.status}" (expected "CONFIRMED")`,
    );
  }

  // Always validate expiration timestamp strictly before accepting any confirmation.
  assertOfferNotExpired(offer.expiresAt, nowMs);

  if (offer.supplierId !== expected.supplierId) {
    throw new Error(
      `SUPPLIER_MISMATCH: offer "${offer.id}" belongs to "${offer.supplierId}", expected "${expected.supplierId}"`,
    );
  }
  if (offer.id !== expected.offerId || offer.revision !== expected.offerRevision) {
    throw new Error(
      `OFFER_REVISION_MISMATCH: expected "${expected.offerId}@r${expected.offerRevision}", got "${offer.id}@r${offer.revision}"`,
    );
  }
  if (offer.routeId !== expected.routeId) {
    throw new Error(
      `ROUTE_MISMATCH: offer "${offer.id}" is bound to route "${offer.routeId}", cannot substitute "${expected.routeId}"`,
    );
  }

  const maxAllowedQty = Math.min(offer.maxT, offer.lotMaxT);
  if (
    offer.confirmedQtyT === null ||
    !Number.isInteger(offer.confirmedQtyT) ||
    offer.confirmedQtyT <= 0 ||
    offer.confirmedQtyT < offer.minT ||
    offer.confirmedQtyT > maxAllowedQty
  ) {
    throw new Error(
      `INVALID_CONFIRMED_QTY: offer "${offer.id}" has invalid confirmedQtyT=${String(offer.confirmedQtyT)}`,
    );
  }

  if (expected.qtyT > offer.confirmedQtyT) {
    throw new Error(
      `CONFIRMED_QTY_EXCEEDED: requested ${expected.qtyT}t exceeds confirmed allocation ${offer.confirmedQtyT}t for "${offer.id}"`,
    );
  }
  if (expected.qtyT !== offer.confirmedQtyT) {
    throw new Error(
      `CONFIRMED_QTY_MISMATCH: offer "${offer.id}" is confirmed for exact quantity ${offer.confirmedQtyT}t, not ${expected.qtyT}t`,
    );
  }

  if (
    expected.expectedPriceCentsPerT !== undefined &&
    offer.deliveredPriceCentsPerT !== expected.expectedPriceCentsPerT
  ) {
    throw new Error(
      `PRICE_MISMATCH: offer "${offer.id}" confirmed price ${offer.deliveredPriceCentsPerT} != expected ${expected.expectedPriceCentsPerT}`,
    );
  }

  if (
    expected.expectedCbamCentsPerT !== undefined &&
    offer.estimatedCbamCentsPerT !== expected.expectedCbamCentsPerT
  ) {
    throw new Error(
      `CBAM_MISMATCH: offer "${offer.id}" estimated CBAM ${offer.estimatedCbamCentsPerT} != expected ${expected.expectedCbamCentsPerT}`,
    );
  }

  if (
    expected.expectedCbamEvidenceStatus !== undefined &&
    offer.cbamEvidenceStatus !== expected.expectedCbamEvidenceStatus
  ) {
    throw new Error(
      `CBAM_MISMATCH: offer "${offer.id}" CBAM evidence status "${offer.cbamEvidenceStatus}" != expected "${expected.expectedCbamEvidenceStatus}"`,
    );
  }

  if (expected.expectedEtaDay !== undefined && offer.etaDay !== expected.expectedEtaDay) {
    throw new Error(
      `ETA_MISMATCH: offer "${offer.id}" etaDay ${offer.etaDay} != expected ${expected.expectedEtaDay}`,
    );
  }

  if (
    expected.expectedConditions !== undefined &&
    !areOfferConditionsEqual(offer.conditions, expected.expectedConditions)
  ) {
    throw new Error(
      `CONDITIONS_MISMATCH: offer "${offer.id}" commercial conditions do not match expected conditions`,
    );
  }

  if (expected.expectedExpiresAt !== undefined) {
    parseExpiryTimestampMs(expected.expectedExpiresAt);
    if (offer.expiresAt !== expected.expectedExpiresAt) {
      throw new Error(
        `EXPIRY_MISMATCH: offer "${offer.id}" expiresAt "${offer.expiresAt}" != expected "${expected.expectedExpiresAt}"`,
      );
    }
  }

  if (
    offer.conditions.requiresFullLotT !== undefined &&
    expected.qtyT !== offer.conditions.requiresFullLotT
  ) {
    throw new Error(
      `CONDITIONS_NOT_MET: offer "${offer.id}" requires full lot ${offer.conditions.requiresFullLotT}t, got ${expected.qtyT}t`,
    );
  }
  if (
    offer.conditions.commitFullLotT !== undefined &&
    expected.qtyT !== offer.conditions.commitFullLotT
  ) {
    throw new Error(
      `CONDITIONS_NOT_MET: offer "${offer.id}" requires committed full lot ${offer.conditions.commitFullLotT}t, got ${expected.qtyT}t`,
    );
  }

  const binding: OfferConfirmationBinding = {
    supplierId: offer.supplierId,
    offerId: offer.id,
    offerRevision: offer.revision,
    routeId: offer.routeId,
    confirmedQtyT: offer.confirmedQtyT,
    confirmedPriceCentsPerT: offer.deliveredPriceCentsPerT,
    estimatedCbamCentsPerT: offer.estimatedCbamCentsPerT,
    etaDay: offer.etaDay,
    conditions: offer.conditions,
    expiresAt: offer.expiresAt,
    cbamEvidenceStatus: offer.cbamEvidenceStatus,
  };

  if (offer.confirmation) {
    const c = offer.confirmation;
    assertOfferNotExpired(c.expiresAt, nowMs);
    if (
      c.supplierId !== binding.supplierId ||
      c.offerId !== binding.offerId ||
      c.offerRevision !== binding.offerRevision ||
      c.routeId !== binding.routeId ||
      c.confirmedQtyT !== binding.confirmedQtyT ||
      c.confirmedPriceCentsPerT !== binding.confirmedPriceCentsPerT ||
      c.estimatedCbamCentsPerT !== binding.estimatedCbamCentsPerT ||
      c.etaDay !== binding.etaDay ||
      !areOfferConditionsEqual(c.conditions, binding.conditions) ||
      c.expiresAt !== binding.expiresAt ||
      (c.cbamEvidenceStatus !== undefined && c.cbamEvidenceStatus !== binding.cbamEvidenceStatus)
    ) {
      throw new Error(
        `CONFIRMATION_BINDING_INCONSISTENT: offer "${offer.id}" confirmation binding does not match offer fields`,
      );
    }
  }

  return binding;
}

/**
 * Unconditionally enforces all 10 commercial confirmation bindings between a persisted/evaluated
 * PlanLine and its backing CONFIRMED OfferDto at runtime (used in REVALIDATING and HITL BEGIN IMMEDIATE):
 *   1. supplierId (rejects A_MANUAL)
 *   2. offerId
 *   3. offerRevision
 *   4. routeId
 *   5. exact confirmedQtyT === qtyT
 *   6. deliveredPriceCentsPerT
 *   7. estimatedCbamCentsPerT (and cbamEvidenceStatus when provided)
 *   8. etaDay
 *   9. canonical commercial conditions
 *  10. non-null, unexpired ISO-8601 expiresAt
 */
export function assertPlanLineMatchesConfirmedOffer(
  offer: OfferDto,
  line: PlanLine,
  nowMs: number = Date.now(),
): OfferConfirmationBinding {
  if (line.supplierId === 'A_MANUAL') {
    throw new Error('INVALID_LINE_SUPPLIER: benchmark A_MANUAL cannot match a confirmed supplier offer');
  }

  if (line.confirmed === false) {
    throw new Error(`UNCONFIRMED_PLAN_LINE: plan line "${line.lineId}" is explicitly marked unconfirmed`);
  }

  if (line.confirmedQtyT === undefined || line.confirmedQtyT === null) {
    throw new Error(
      `MISSING_PLAN_LINE_BINDING: plan line "${line.lineId}" is missing required confirmedQtyT`,
    );
  }
  if (!Number.isInteger(line.confirmedQtyT) || line.confirmedQtyT <= 0) {
    throw new Error(
      `INVALID_CONFIRMED_QTY: plan line "${line.lineId}" has invalid confirmedQtyT=${String(line.confirmedQtyT)}`,
    );
  }
  if (line.confirmedQtyT !== line.qtyT) {
    throw new Error(
      `CONFIRMED_QTY_MISMATCH: plan line "${line.lineId}" qtyT (${line.qtyT}) != confirmedQtyT (${line.confirmedQtyT})`,
    );
  }

  if (!Number.isInteger(line.etaDay) || line.etaDay < 0) {
    throw new Error(`ETA_MISMATCH: plan line "${line.lineId}" has invalid etaDay=${String(line.etaDay)}`);
  }

  if (line.conditions === undefined || line.conditions === null || typeof line.conditions !== 'object') {
    throw new Error(
      `MISSING_PLAN_LINE_BINDING: plan line "${line.lineId}" is missing required commercial conditions`,
    );
  }

  if (typeof line.expiresAt !== 'string' || line.expiresAt.length === 0) {
    throw new Error(
      `MISSING_PLAN_LINE_BINDING: plan line "${line.lineId}" is missing required non-null expiresAt`,
    );
  }
  assertOfferNotExpired(line.expiresAt, nowMs);

  return assertConfirmedOfferAllocation(
    offer,
    {
      supplierId: line.supplierId,
      offerId: line.offerId,
      offerRevision: line.offerRevision,
      routeId: line.routeId,
      qtyT: line.qtyT,
      expectedPriceCentsPerT: line.deliveredPriceCentsPerT,
      expectedCbamCentsPerT: line.estimatedCbamCentsPerT,
      expectedCbamEvidenceStatus: line.cbamEvidenceStatus,
      expectedEtaDay: line.etaDay,
      expectedConditions: line.conditions,
      expectedExpiresAt: line.expiresAt,
    },
    nowMs,
  );
}

/**
 * Boolean check for optimizer line evaluation.
 * Still throws INVALID_EXPIRY_TIMESTAMP if an offer carries a corrupted expiration timestamp.
 */
export function isConfirmedOfferAllocationValid(
  offer: OfferDto,
  expected: ExpectedOfferAllocation,
  nowMs: number = Date.now(),
): boolean {
  // Always reject corrupted timestamps immediately.
  parseExpiryTimestampMs(offer.expiresAt);
  try {
    assertConfirmedOfferAllocation(offer, expected, nowMs);
    return true;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('INVALID_EXPIRY_TIMESTAMP')) {
      throw err;
    }
    return false;
  }
}

export interface ComplianceSnapshotHashInput {
  catalogVersion: string;
  complianceByOfferId: Record<string, OfferComplianceSummary>;
  activeRegulatoryUpdateIds?: string[];
}

/**
 * Produces a deterministic, order-independent SHA-256 hex digest binding a decision set
 * to the exact compliance catalog version, active simulated updates, and per-offer compliance outcomes.
 * Any compliance status flip or regulatory update replay mutates this hash and invalidates stale approvals.
 */
export function computeComplianceSnapshotHash(input: ComplianceSnapshotHashInput): string {
  const offerIds = Object.keys(input.complianceByOfferId).sort();
  const canonicalOffers = offerIds.map((offerId) => {
    const summary = input.complianceByOfferId[offerId]!;
    const sortedChecks = [...summary.checks]
      .sort((a, b) => a.ruleId.localeCompare(b.ruleId) || a.domain.localeCompare(b.domain))
      .map((check) => ({
        applicableDate: check.applicableDate,
        domain: check.domain,
        legalReference: check.legalReference,
        requiredEvidence: [...check.requiredEvidence].sort(),
        ruleId: check.ruleId,
        simulated: check.simulated === true,
        sourceMode: check.sourceMode,
        status: check.status,
        verificationStatus: check.verificationStatus,
      }));

    return {
      approvable: summary.approvable,
      catalogVersion: summary.catalogVersion,
      checks: sortedChecks,
      lotId: summary.lotId,
      missingEvidence: [...summary.missingEvidence].sort(),
      offerId: summary.offerId,
      offerRevision: summary.offerRevision,
      overallStatus: summary.overallStatus,
      supplierId: summary.supplierId,
      verificationStatus: summary.verificationStatus,
    };
  });

  const sortedUpdateIds = [...new Set(input.activeRegulatoryUpdateIds ?? [])].sort();
  return sha256Hex(
    canonicalJsonStringify({
      activeRegulatoryUpdateIds: sortedUpdateIds,
      catalogVersion: input.catalogVersion,
      offers: canonicalOffers,
    }),
  );
}

export interface DecisionCandidateHashInput {
  decisionSetId: string;
  candidateId: string;
  revision: number;
  mode: WorkflowMode;
  requestId: string;
  parentOrderId: string | null;
  planKey: string;
  landedCostCents: MoneyCents;
  offerTermsFingerprint: string;
  complianceSnapshotHash: string;
  complianceStatus: ComplianceStatus;
  lines: PlanLine[];
}

/**
 * Computes a deterministic, key-order-independent SHA-256 hex digest binding an executable
 * decision-set candidate to its exact revision, commercial lines, offer-terms fingerprint,
 * and compliance snapshot hash. Shared identically between Lane A orchestrator and Lane B HITL transaction.
 */
export function computeDecisionCandidateHash(input: DecisionCandidateHashInput): string {
  const sortedLines = [...input.lines].sort(
    (a, b) =>
      a.lineId.localeCompare(b.lineId) ||
      a.offerId.localeCompare(b.offerId) ||
      a.routeId.localeCompare(b.routeId),
  );
  return sha256Hex(
    canonicalJsonStringify({
      candidateId: input.candidateId,
      complianceSnapshotHash: input.complianceSnapshotHash,
      complianceStatus: input.complianceStatus,
      decisionSetId: input.decisionSetId,
      landedCostCents: input.landedCostCents,
      lines: sortedLines,
      mode: input.mode,
      offerTermsFingerprint: input.offerTermsFingerprint,
      parentOrderId: input.parentOrderId,
      planKey: input.planKey,
      requestId: input.requestId,
      revision: input.revision,
    }),
  );
}

/**
 * Validates that every line in a DecisionCandidateDto matches its live CONFIRMED backing offer
 * across all 10 commercial bindings, matches the candidate's compliance PASS status, and is unexpired.
 */
export function validateDecisionCandidateBindings(
  candidate: DecisionCandidateDto,
  offersById: ReadonlyMap<string, OfferDto>,
  nowMs: number = Date.now(),
): OfferConfirmationBinding[] {
  if (!candidate.executable) {
    throw new Error(
      `CANDIDATE_NOT_EXECUTABLE: candidate "${candidate.candidateId}" (${candidate.planKey}) is not marked executable`,
    );
  }
  if (candidate.complianceStatus !== 'PASS') {
    throw new Error(
      `COMPLIANCE_BLOCKED: candidate "${candidate.candidateId}" (${candidate.planKey}) has compliance status "${candidate.complianceStatus}"`,
    );
  }
  assertOfferNotExpired(candidate.expiresAt, nowMs);

  const bindings: OfferConfirmationBinding[] = [];
  const boundOffers: OfferDto[] = [];
  for (const line of candidate.plan.lines) {
    const offer = offersById.get(line.offerId);
    if (!offer) {
      throw new Error(
        `OFFER_NOT_FOUND: backing offer "${line.offerId}" missing for candidate "${candidate.candidateId}"`,
      );
    }
    bindings.push(assertPlanLineMatchesConfirmedOffer(offer, line, nowMs));
    boundOffers.push(offer);
  }

  const liveFingerprint = computeOfferTermsFingerprint(boundOffers);
  if (liveFingerprint !== candidate.offerTermsFingerprint) {
    throw new Error(
      `OFFER_TERMS_CHANGED: candidate "${candidate.candidateId}" offer-terms fingerprint no longer matches live offers`,
    );
  }

  return bindings;
}
