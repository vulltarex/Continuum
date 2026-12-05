import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  areOfferConditionsEqual,
  assertConfirmedOfferAllocation,
  assertPlanLineMatchesConfirmedOffer,
  computeExpiryIso,
  computeOfferTermsFingerprint,
  InboundDiscoveryResponseSchema,
  QuoteIndicativePayloadSchema,
  QuoteNoOfferPayloadSchema,
  QuoteResponsePayloadSchema,
  serializeOfferTermsForFingerprint,
  type OfferDto,
  type PlanLine,
} from '@carbonclear/shared';
import {
  buildApiChildEnv,
  buildPeerChildEnv,
  buildWebChildEnv,
} from '../../tools/dev-runner.mjs';

const ISSUED_AT = new Date('2026-12-05T12:00:00.000Z');
const NOW_MS = Date.parse('2026-12-05T12:05:00.000Z');
const EXPIRES_AT = computeExpiryIso(ISSUED_AT); // 2026-12-05T12:15:00.000Z

function makeConfirmedOffer(overrides: Partial<OfferDto> = {}): OfferDto {
  return {
    id: 'offer-run1-B-B1',
    runId: 'run-1',
    rfqId: 'rfq-1042',
    supplierId: 'B',
    supplierName: 'Danube EU Steel Hub (Peer B)',
    lotId: 'B-LOT-2026',
    lotMaxT: 200,
    routeId: 'B1',
    routeLabel: 'EU Regional Truck Dispatch',
    revision: 2,
    minT: 50,
    maxT: 200,
    stepT: 50,
    confirmedQtyT: 200,
    etaDay: 1,
    deliveredPriceCentsPerT: 82000,
    estimatedCbamCentsPerT: 0,
    cbamEvidenceStatus: 'EU_FREE_CIRCULATION',
    cbamEvidence: { origin: 'EU Free Circulation' },
    commercialTermsText: 'Full-lot 200t spot EU warehouse rate €820/t',
    conditions: {
      requiresFullLotT: 200,
      commitFullLotT: 200,
      dispatchAfterApproval: true,
      validityMinutes: 15,
    },
    priceIncludesTransport: true,
    status: 'CONFIRMED',
    issuedAt: ISSUED_AT.toISOString(),
    expiresAt: EXPIRES_AT,
    sourcePeerUrl: 'http://localhost:4101',
    ...overrides,
  };
}

function makeMatchingPlanLine(offer: OfferDto, overrides: Partial<PlanLine> = {}): PlanLine {
  const qtyT = offer.confirmedQtyT ?? 200;
  const lineExCbamCents = qtyT * offer.deliveredPriceCentsPerT;
  const lineCbamCents = qtyT * offer.estimatedCbamCentsPerT;
  return {
    lineId: 'line-1',
    offerId: offer.id,
    offerRevision: offer.revision,
    supplierId: offer.supplierId,
    lotId: offer.lotId,
    routeId: offer.routeId,
    qtyT,
    etaDay: offer.etaDay,
    deliveredPriceCentsPerT: offer.deliveredPriceCentsPerT,
    estimatedCbamCentsPerT: offer.estimatedCbamCentsPerT,
    lineExCbamCents,
    lineCbamCents,
    lineLandedCents: lineExCbamCents + lineCbamCents,
    cbamEvidenceStatus: offer.cbamEvidenceStatus,
    conditions: { ...offer.conditions },
    expiresAt: offer.expiresAt,
    confirmed: true,
    confirmedQtyT: offer.confirmedQtyT,
    ...overrides,
  };
}

describe('areOfferConditionsEqual', () => {
  it('compares conditions canonically regardless of key order and ignores undefined values', () => {
    expect(
      areOfferConditionsEqual(
        {
          requiresFullLotT: 200,
          dispatchAfterApproval: true,
          validityMinutes: 15,
          firmQuote: undefined,
        },
        {
          validityMinutes: 15,
          dispatchAfterApproval: true,
          requiresFullLotT: 200,
        },
      ),
    ).toBe(true);

    expect(
      areOfferConditionsEqual(
        { requiresFullLotT: 200, dispatchAfterApproval: true },
        { requiresFullLotT: 200, dispatchAfterApproval: false },
      ),
    ).toBe(false);

    expect(
      areOfferConditionsEqual(
        { requiresFullLotT: 200 },
        { requiresFullLotT: 200, commitFullLotT: 200 },
      ),
    ).toBe(false);
  });
});

describe('10-term OfferConfirmationBinding & assertPlanLineMatchesConfirmedOffer', () => {
  it('returns a complete 10-term OfferConfirmationBinding when all commercial terms match', () => {
    const offer = makeConfirmedOffer();
    const line = makeMatchingPlanLine(offer, {
      // Different key order + undefined entry must still pass canonical equality
      conditions: {
        validityMinutes: 15,
        dispatchAfterApproval: true,
        commitFullLotT: 200,
        requiresFullLotT: 200,
        firmQuote: undefined,
      },
    });

    const binding = assertPlanLineMatchesConfirmedOffer(offer, line, NOW_MS);
    expect(binding).toEqual({
      supplierId: 'B',
      offerId: 'offer-run1-B-B1',
      offerRevision: 2,
      routeId: 'B1',
      confirmedQtyT: 200,
      confirmedPriceCentsPerT: 82000,
      estimatedCbamCentsPerT: 0,
      etaDay: 1,
      conditions: offer.conditions,
      expiresAt: EXPIRES_AT,
      cbamEvidenceStatus: 'EU_FREE_CIRCULATION',
    });
  });

  it('rejects tampering across EVERY ONE of the 10 commercial confirmation terms', () => {
    const offer = makeConfirmedOffer({
      estimatedCbamCentsPerT: 2500,
      cbamEvidenceStatus: 'VERIFIED_SIMULATED',
    });
    const validLine = makeMatchingPlanLine(offer);

    // 1. supplierId tampered (and A_MANUAL rejected)
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(offer, { ...validLine, supplierId: 'C' }, NOW_MS),
    ).toThrow(/SUPPLIER_MISMATCH/);
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(offer, { ...validLine, supplierId: 'A_MANUAL' }, NOW_MS),
    ).toThrow(/INVALID_LINE_SUPPLIER/);

    // 2. offerId tampered
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(offer, { ...validLine, offerId: 'offer-other' }, NOW_MS),
    ).toThrow(/OFFER_REVISION_MISMATCH/);

    // 3. offerRevision tampered
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(offer, { ...validLine, offerRevision: 1 }, NOW_MS),
    ).toThrow(/OFFER_REVISION_MISMATCH/);

    // 4. routeId tampered
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(offer, { ...validLine, routeId: 'C2' }, NOW_MS),
    ).toThrow(/ROUTE_MISMATCH/);

    // 5. confirmedQtyT / qtyT tampered
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(offer, { ...validLine, qtyT: 150, confirmedQtyT: 150 }, NOW_MS),
    ).toThrow(/CONFIRMED_QTY_MISMATCH/);
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(offer, { ...validLine, qtyT: 200, confirmedQtyT: 150 }, NOW_MS),
    ).toThrow(/CONFIRMED_QTY_MISMATCH/);
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(
        makeConfirmedOffer({ confirmedQtyT: 150 }),
        { ...validLine, qtyT: 200, confirmedQtyT: 200 },
        NOW_MS,
      ),
    ).toThrow(/CONFIRMED_QTY_EXCEEDED/);

    // 6. deliveredPriceCentsPerT tampered
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(
        offer,
        { ...validLine, deliveredPriceCentsPerT: 81000 },
        NOW_MS,
      ),
    ).toThrow(/PRICE_MISMATCH/);

    // 7. estimatedCbamCentsPerT or cbamEvidenceStatus tampered
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(
        offer,
        { ...validLine, estimatedCbamCentsPerT: 6500 },
        NOW_MS,
      ),
    ).toThrow(/CBAM_MISMATCH/);
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(
        offer,
        { ...validLine, cbamEvidenceStatus: 'DEFAULT_UNVERIFIED' },
        NOW_MS,
      ),
    ).toThrow(/CBAM_MISMATCH/);

    // 8. etaDay tampered
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(offer, { ...validLine, etaDay: 4 }, NOW_MS),
    ).toThrow(/ETA_MISMATCH/);

    // 9. conditions tampered
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(
        offer,
        {
          ...validLine,
          conditions: { ...offer.conditions, dispatchAfterApproval: false },
        },
        NOW_MS,
      ),
    ).toThrow(/CONDITIONS_MISMATCH/);

    // 10. expiresAt tampered or expired
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(
        offer,
        { ...validLine, expiresAt: '2026-12-05T12:20:00.000Z' },
        NOW_MS,
      ),
    ).toThrow(/EXPIRY_MISMATCH/);
    expect(() =>
      assertPlanLineMatchesConfirmedOffer(
        offer,
        validLine,
        Date.parse('2026-12-05T12:16:00.000Z'),
      ),
    ).toThrow(/QUOTE_EXPIRED/);
  });

  it('rejects missing runtime commercial binding fields on PlanLine', () => {
    const offer = makeConfirmedOffer();
    const validLine = makeMatchingPlanLine(offer);

    const noConditions: PlanLine = { ...validLine };
    delete noConditions.conditions;
    expect(() => assertPlanLineMatchesConfirmedOffer(offer, noConditions, NOW_MS)).toThrow(
      /MISSING_PLAN_LINE_BINDING/,
    );

    expect(() =>
      assertPlanLineMatchesConfirmedOffer(offer, { ...validLine, expiresAt: null }, NOW_MS),
    ).toThrow(/MISSING_PLAN_LINE_BINDING/);

    expect(() =>
      assertPlanLineMatchesConfirmedOffer(offer, { ...validLine, confirmedQtyT: null }, NOW_MS),
    ).toThrow(/MISSING_PLAN_LINE_BINDING/);

    expect(() =>
      assertPlanLineMatchesConfirmedOffer(offer, { ...validLine, confirmed: false }, NOW_MS),
    ).toThrow(/UNCONFIRMED_PLAN_LINE/);
  });

  it('rejects inconsistent embedded offer.confirmation across all 10 terms', () => {
    const base = makeConfirmedOffer();
    const inconsistentEta = makeConfirmedOffer({
      confirmation: {
        supplierId: base.supplierId,
        offerId: base.id,
        offerRevision: base.revision,
        routeId: base.routeId,
        confirmedQtyT: 200,
        confirmedPriceCentsPerT: base.deliveredPriceCentsPerT,
        estimatedCbamCentsPerT: base.estimatedCbamCentsPerT,
        etaDay: 3, // inconsistent with offer.etaDay = 1
        conditions: base.conditions,
        expiresAt: base.expiresAt,
      },
    });
    expect(() =>
      assertConfirmedOfferAllocation(
        inconsistentEta,
        {
          supplierId: 'B',
          offerId: base.id,
          offerRevision: base.revision,
          routeId: 'B1',
          qtyT: 200,
        },
        NOW_MS,
      ),
    ).toThrow(/CONFIRMATION_BINDING_INCONSISTENT/);
  });
});

describe('computeOfferTermsFingerprint', () => {
  it('produces canonical order-independent SHA-256 identical to node:crypto and detects any term mutation', () => {
    const offerB = makeConfirmedOffer();
    const offerC = makeConfirmedOffer({
      id: 'offer-run1-C-C2',
      supplierId: 'C',
      lotId: 'C-LOT-EAF-2026',
      lotMaxT: 300,
      routeId: 'C2',
      maxT: 300,
      confirmedQtyT: 300,
      etaDay: 5,
      deliveredPriceCentsPerT: 68500,
      estimatedCbamCentsPerT: 2500,
      cbamEvidenceStatus: 'VERIFIED_SIMULATED',
      conditions: { firmQuote: true, dispatchAfterApproval: true },
    });

    const fp1 = computeOfferTermsFingerprint([offerB, offerC]);
    const fp2 = computeOfferTermsFingerprint([
      {
        ...offerC,
        conditions: { dispatchAfterApproval: true, firmQuote: true, commitFullLotT: undefined },
      },
      offerB,
    ]);

    expect(fp1).toBe(fp2);
    expect(fp1).toMatch(/^[0-9a-f]{64}$/);

    // Verify pure-TS SHA-256 is bit-for-bit identical to node:crypto SHA-256
    const serialized = serializeOfferTermsForFingerprint([offerB, offerC]);
    const expectedNodeSha = createHash('sha256').update(serialized, 'utf8').digest('hex');
    expect(fp1).toBe(expectedNodeSha);

    // Mutating ETA, CBAM, conditions, terms text, or expiry MUST alter the fingerprint
    expect(computeOfferTermsFingerprint([{ ...offerB, etaDay: 2 }, offerC])).not.toBe(fp1);
    expect(computeOfferTermsFingerprint([{ ...offerB, estimatedCbamCentsPerT: 2500 }, offerC])).not.toBe(fp1);
    expect(
      computeOfferTermsFingerprint([
        { ...offerB, conditions: { ...offerB.conditions, dispatchAfterApproval: false } },
        offerC,
      ]),
    ).not.toBe(fp1);
    expect(
      computeOfferTermsFingerprint([{ ...offerB, commercialTermsText: 'Mutated terms' }, offerC]),
    ).not.toBe(fp1);
    expect(
      computeOfferTermsFingerprint([{ ...offerB, expiresAt: '2026-12-05T12:20:00.000Z' }, offerC]),
    ).not.toBe(fp1);
  });
});

describe('A2A v1.0 Inbound Schemas (etaDay & QuoteNoOfferPayloadSchema)', () => {
  it('requires integer etaDay >= 0 on QuoteResponsePayloadSchema', () => {
    const validResponse = {
      type: 'quote.response' as const,
      commandId: 'cmd-10',
      rfqId: 'rfq-1042',
      offerId: 'offer-run1-B-B1',
      offerRevision: 2,
      supplierId: 'B' as const,
      routeId: 'B1',
      decision: 'CONFIRMED' as const,
      qtyT: 200,
      etaDay: 1,
      deliveredPriceCentsPerT: 82000,
      estimatedCbamCentsPerT: 0,
      conditions: { requiresFullLotT: 200, dispatchAfterApproval: true },
      commercialTermsText: 'Confirmed full lot',
      expiresAt: EXPIRES_AT,
    };

    expect(QuoteResponsePayloadSchema.parse(validResponse).etaDay).toBe(1);

    const { etaDay: _omitted, ...missingEta } = validResponse;
    expect(QuoteResponsePayloadSchema.safeParse(missingEta).success).toBe(false);
    expect(QuoteResponsePayloadSchema.safeParse({ ...validResponse, etaDay: -1 }).success).toBe(false);
  });

  it('validates QuoteNoOfferPayloadSchema (UNSUPPORTED_CN_CODE) and QuoteIndicativePayloadSchema metadata', () => {
    const noOffer = {
      type: 'quote.no_offer' as const,
      commandId: 'cmd-no-offer-1',
      rfqId: 'rfq-alu-1',
      supplierId: 'B' as const,
      supplierName: 'Danube EU Steel Hub (Peer B)',
      reasonCode: 'UNSUPPORTED_CN_CODE' as const,
      reasonText: 'Peer B only quotes CN 72083800 hot-rolled steel coil.',
      supportedCnCodes: ['72083800'],
    };

    expect(QuoteNoOfferPayloadSchema.parse(noOffer)).toEqual(noOffer);
    expect(InboundDiscoveryResponseSchema.parse(noOffer).type).toBe('quote.no_offer');

    const indicative = {
      type: 'quote.indicative' as const,
      commandId: 'cmd-disc-1',
      rfqId: 'rfq-1042',
      supplierId: 'B' as const,
      supplierName: 'Danube EU Steel Hub (Peer B)',
      lotId: 'B-LOT-2026',
      lotMaxT: 200,
      options: [
        {
          offerId: 'offer-run1-B-B1',
          offerRevision: 1,
          routeId: 'B1',
          routeLabel: 'EU Regional Truck Dispatch',
          etaDay: 1,
          minT: 50,
          maxT: 200,
          stepT: 50,
          deliveredPriceCentsPerT: 86000,
          estimatedCbamCentsPerT: 0,
          priceIncludesTransport: true,
          cbamEvidenceStatus: 'EU_FREE_CIRCULATION' as const,
          cbamEvidenceRef: { origin: 'EU Free Circulation' },
        },
      ],
      commercialTermsText: 'Spot rate €860/t',
      expiresAt: EXPIRES_AT,
    };

    const parsedIndicative = QuoteIndicativePayloadSchema.parse(indicative);
    expect(parsedIndicative.supplierName).toBe('Danube EU Steel Hub (Peer B)');
    expect(parsedIndicative.options[0]?.routeLabel).toBe('EU Regional Truck Dispatch');
    expect(parsedIndicative.options[0]?.priceIncludesTransport).toBe(true);
    expect(InboundDiscoveryResponseSchema.parse(indicative).type).toBe('quote.indicative');
  });
});

describe('tools/dev-runner.mjs Per-Role Child Environment Isolation', () => {
  const hostEnv: Record<string, string> = {
    // Mixed-case Windows runtime keys
    Path: 'C:\\Windows\\System32;C:\\Program Files\\nodejs',
    SystemRoot: 'C:\\Windows',
    ComSpec: 'C:\\Windows\\System32\\cmd.exe',
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    TEMP: 'C:\\Temp',
    TMP: 'C:\\Temp',
    // POSIX runtime keys
    HOME: '/home/demo',
    LANG: 'en_US.UTF-8',
    TERM: 'xterm-256color',
    // Buyer secrets & cross-service config that MUST NEVER leak to peers
    GEMINI_API_KEY: 'secret-gemini-key',
    GEMINI_MODEL: 'gemini-2.5-flash',
    GOOGLE_API_KEY: 'secret-google-key',
    OPENAI_API_KEY: 'secret-openai-key',
    ANTHROPIC_API_KEY: 'secret-anthropic-key',
    LLM_MODE: 'live',
    SQLITE_DB_PATH: './data/carbonclear.db',
    PEER_B_URL: 'http://localhost:4101',
    PEER_C_URL: 'http://localhost:4102',
    PEER_D_URL: 'http://localhost:4103',
    PEER_B_PORT: '4101',
    PEER_C_PORT: '4102',
    PEER_D_PORT: '4103',
    API_PORT: '4000',
    WEB_PORT: '5173',
    VITE_APP_NAME: 'CarbonClear',
    UNRELATED_HOST_TOKEN: 'do-not-forward',
  };

  it('buildPeerChildEnv strips all LLM keys, LLM_MODE, SQLITE_DB_PATH, and sibling peer URLs/ports while keeping Windows/POSIX OS vars', () => {
    const peerBEnv = buildPeerChildEnv(hostEnv, 'B');

    // Retains Windows casing without creating duplicate PATH/Path keys
    expect(peerBEnv.Path).toBe(hostEnv.Path);
    expect('PATH' in peerBEnv).toBe(false);
    expect(peerBEnv.SystemRoot).toBe(hostEnv.SystemRoot);
    expect(peerBEnv.ComSpec).toBe(hostEnv.ComSpec);
    expect(peerBEnv.PATHEXT).toBe(hostEnv.PATHEXT);
    expect(peerBEnv.TEMP).toBe(hostEnv.TEMP);
    expect(peerBEnv.TMP).toBe(hostEnv.TMP);
    expect(peerBEnv.HOME).toBe(hostEnv.HOME);
    expect(peerBEnv.LANG).toBe(hostEnv.LANG);
    expect(peerBEnv.TERM).toBe(hostEnv.TERM);

    // Retains ONLY peer B's own port
    expect(peerBEnv.PEER_B_PORT).toBe('4101');
    expect('PEER_C_PORT' in peerBEnv).toBe(false);
    expect('PEER_D_PORT' in peerBEnv).toBe(false);

    // Strips all secrets, buyer config, and sibling peer URLs
    for (const forbidden of [
      'GEMINI_API_KEY',
      'GEMINI_MODEL',
      'GOOGLE_API_KEY',
      'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY',
      'LLM_MODE',
      'SQLITE_DB_PATH',
      'PEER_B_URL',
      'PEER_C_URL',
      'PEER_D_URL',
      'API_PORT',
      'WEB_PORT',
      'UNRELATED_HOST_TOKEN',
    ]) {
      expect(forbidden in peerBEnv).toBe(false);
    }
  });

  it('buildWebChildEnv keeps VITE_* and WEB_PORT/API_PORT while stripping all LLM keys and SQLITE_DB_PATH', () => {
    const webEnv = buildWebChildEnv(hostEnv);
    expect(webEnv.Path).toBe(hostEnv.Path);
    expect(webEnv.WEB_PORT).toBe('5173');
    expect(webEnv.API_PORT).toBe('4000');
    expect(webEnv.VITE_APP_NAME).toBe('CarbonClear');
    expect('GEMINI_API_KEY' in webEnv).toBe(false);
    expect('SQLITE_DB_PATH' in webEnv).toBe(false);
    expect('PEER_B_URL' in webEnv).toBe(false);
    expect('UNRELATED_HOST_TOKEN' in webEnv).toBe(false);
  });

  it('buildApiChildEnv keeps API/LLM/SQLite/Peer URLs while excluding unrelated host secrets', () => {
    const apiEnv = buildApiChildEnv(hostEnv);
    expect(apiEnv.Path).toBe(hostEnv.Path);
    expect(apiEnv.API_PORT).toBe('4000');
    expect(apiEnv.GEMINI_API_KEY).toBe('secret-gemini-key');
    expect(apiEnv.GEMINI_MODEL).toBe('gemini-2.5-flash');
    expect(apiEnv.LLM_MODE).toBe('live');
    expect(apiEnv.SQLITE_DB_PATH).toBe('./data/carbonclear.db');
    expect(apiEnv.PEER_B_URL).toBe('http://localhost:4101');
    expect('OPENAI_API_KEY' in apiEnv).toBe(false);
    expect('ANTHROPIC_API_KEY' in apiEnv).toBe(false);
    expect('UNRELATED_HOST_TOKEN' in apiEnv).toBe(false);
  });
});

describe('fixtures/sourcing_fixture.json', () => {
  it('provides supported CN 72083800, unsupported catalog materials, and explicit illustrative scenario notice', () => {
    const raw = readFileSync(resolve(process.cwd(), 'fixtures/sourcing_fixture.json'), 'utf8');
    const fixture = JSON.parse(raw) as {
      _syntheticNotice: string;
      materialCatalog: Array<{ cnCode: string; supported: boolean; unsupportedReason?: string }>;
      defaultSourcingRequest: { cnCode: string; requiredQtyT: number; budgetCents: number };
    };

    expect(fixture._syntheticNotice).toMatch(/illustrative/i);
    expect(fixture._syntheticNotice).toMatch(/NOT a customer/i);

    const hrc = fixture.materialCatalog.find((m) => m.cnCode === '72083800');
    const crc = fixture.materialCatalog.find((m) => m.cnCode === '72091690');
    const alu = fixture.materialCatalog.find((m) => m.cnCode === '76061220');

    expect(hrc?.supported).toBe(true);
    expect(crc?.supported).toBe(false);
    expect(crc?.unsupportedReason).toBeTruthy();
    expect(alu?.supported).toBe(false);
    expect(alu?.unsupportedReason).toBeTruthy();
    expect(fixture.defaultSourcingRequest.cnCode).toBe('72083800');
  });
});
