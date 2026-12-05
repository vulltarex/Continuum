import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertNoOutboundPolicyLeak,
  buildOutboundEvidenceRequestPayload,
  ComplianceEvidenceResponsePayloadSchema,
  computeComplianceSnapshotHash,
  computeDecisionCandidateHash,
  computeExpiryIso,
  computeOfferTermsFingerprint,
  OutboundA2aPayloadSchema,
  RegulatoryCatalogSchema,
  RegulatoryReplayFixtureSchema,
  ScenarioPeerFixtureSchema,
  SupplierProfilesFixtureSchema,
  validateDecisionCandidateBindings,
  type DecisionCandidateDto,
  type OfferComplianceSummary,
  type OfferDto,
  type PlanLine,
} from '@carbonclear/shared';

const ISSUED_AT = new Date('2026-12-05T20:00:00.000Z');
const NOW_MS = Date.parse('2026-12-05T20:05:00.000Z');
const EXPIRES_AT = computeExpiryIso(ISSUED_AT);

function loadJson(relativePath: string): unknown {
  return JSON.parse(readFileSync(resolve(process.cwd(), relativePath), 'utf8')) as unknown;
}

function makeConfirmedOffer(overrides: Partial<OfferDto> = {}): OfferDto {
  return {
    id: 'offer-run1-D-D1',
    runId: 'run-1',
    rfqId: 'rfq-1042',
    supplierId: 'D',
    supplierName: 'Black Sea Steel Works (Peer D)',
    lotId: 'D-LOT-COMP-2026',
    lotMaxT: 300,
    routeId: 'D1',
    routeLabel: 'Express Danube + Rail Corridor',
    revision: 2,
    minT: 50,
    maxT: 300,
    stepT: 50,
    confirmedQtyT: 300,
    etaDay: 5,
    deliveredPriceCentsPerT: 69000,
    estimatedCbamCentsPerT: 2500,
    cbamEvidenceStatus: 'VERIFIED_SIMULATED',
    cbamEvidence: { installationId: 'INST-RS-EAF-04-SIM', productionRoute: 'EAF' },
    commercialTermsText: 'Firm partner rate €690/t delivered Day 5.',
    conditions: { firmQuote: true, dispatchAfterApproval: true, validityMinutes: 15 },
    priceIncludesTransport: true,
    status: 'CONFIRMED',
    issuedAt: ISSUED_AT.toISOString(),
    expiresAt: EXPIRES_AT,
    sourcePeerUrl: 'http://localhost:4103',
    ...overrides,
  };
}

function makeComplianceSummary(
  offerId: string,
  supplierId: 'B' | 'C' | 'D',
  status: OfferComplianceSummary['overallStatus'] = 'PASS',
): OfferComplianceSummary {
  return {
    offerId,
    offerRevision: 2,
    supplierId,
    lotId: `${supplierId}-LOT-2026`,
    overallStatus: status,
    approvable: status === 'PASS',
    summary: `Compliance ${status}`,
    missingEvidence: status === 'EVIDENCE_REQUESTED' ? ['MELT_AND_POUR_CERT'] : [],
    checks: [
      {
        ruleId: 'RULE-EU-833-2014-ART3G-7208',
        domain: 'TRADE_RESTRICTIONS_SANCTIONS',
        target: { supplierId, offerId, lotId: `${supplierId}-LOT-2026`, cnCode: '72083800' },
        status,
        reason: `Checked ${status}`,
        requiredEvidence: ['MELT_AND_POUR_CERT', 'ORIGIN_DECLARATION'],
        legalReference: 'Council Regulation (EU) No 833/2014 Art. 3g',
        sourceUrl: 'https://eur-lex.europa.eu/eli/reg/2014/833/oj',
        applicableDate: '2023-09-30',
        verifiedAt: ISSUED_AT.toISOString(),
        sourceMode: 'LOCAL_CATALOG_STUB',
        provenance: 'rules_catalog.json (UNVERIFIED_DEV_STUB)',
        verificationStatus: 'UNVERIFIED_DEV_STUB',
      },
    ],
    documents: [],
    evaluatedAt: ISSUED_AT.toISOString(),
    catalogVersion: '2026.12.05-dev-stub.1',
    verificationStatus: 'UNVERIFIED_DEV_STUB',
    caveat: 'PASS means implemented checks passed with available evidence; does not certify complete legal compliance.',
  };
}

describe('#44 A2A v1.0 Compliance Evidence Wire Contracts & Anti-Leak Guard', () => {
  it('builds strict allowlisted compliance.evidence_request payloads and strips internalRationale', () => {
    const wire = buildOutboundEvidenceRequestPayload({
      type: 'compliance.evidence_request',
      commandId: 'cmd-ev-1',
      rfqId: 'rfq-1042',
      offerId: 'offer-run1-D-D1',
      offerRevision: 1,
      lotId: 'D-LOT-COMP-2026',
      cnCode: '72083800',
      requestedEvidenceTypes: ['MELT_AND_POUR_CERT', 'ORIGIN_DECLARATION', 'MELT_AND_POUR_CERT'],
      nonBinding: true,
      internalRationale: 'Internal budget €380,000 and downtime €80,000/day vs Peer C',
    });

    expect(wire).toEqual({
      type: 'compliance.evidence_request',
      commandId: 'cmd-ev-1',
      rfqId: 'rfq-1042',
      offerId: 'offer-run1-D-D1',
      offerRevision: 1,
      lotId: 'D-LOT-COMP-2026',
      cnCode: '72083800',
      requestedEvidenceTypes: ['MELT_AND_POUR_CERT', 'ORIGIN_DECLARATION'],
      nonBinding: true,
    });
    expect('internalRationale' in wire).toBe(false);
    expect(OutboundA2aPayloadSchema.parse(wire).type).toBe('compliance.evidence_request');
  });

  it('rejects extra fields, free-text prose, budget/downtime strings, and competitor references with POLICY_LEAK_BLOCKED', () => {
    const validBase = {
      type: 'compliance.evidence_request' as const,
      commandId: 'cmd-ev-2',
      rfqId: 'rfq-1042',
      offerId: 'offer-run1-D-D1',
      offerRevision: 1,
      lotId: 'D-LOT-COMP-2026',
      cnCode: '72083800',
      requestedEvidenceTypes: ['MELT_AND_POUR_CERT' as const],
      nonBinding: true as const,
    };

    // Extra field / arbitrary LLM prose
    expect(() =>
      assertNoOutboundPolicyLeak({ ...validBase, freeTextNote: 'Please hurry, we have a €380,000 cap' }),
    ).toThrow(/POLICY_LEAK_BLOCKED/);

    // Budget / downtime / competitor tokens smuggled inside an ID field
    expect(() =>
      assertNoOutboundPolicyLeak({ ...validBase, commandId: 'cmd-budget-380000' }),
    ).toThrow(/POLICY_LEAK_BLOCKED/);
    expect(() =>
      assertNoOutboundPolicyLeak({ ...validBase, commandId: 'cmd-downtime-check' }),
    ).toThrow(/POLICY_LEAK_BLOCKED/);
    expect(() =>
      assertNoOutboundPolicyLeak({ ...validBase, commandId: 'cmd-peer-C-compare' }),
    ).toThrow(/POLICY_LEAK_BLOCKED/);

    // Empty requestedEvidenceTypes
    expect(() =>
      assertNoOutboundPolicyLeak({ ...validBase, requestedEvidenceTypes: [] }),
    ).toThrow(/POLICY_LEAK_BLOCKED/);
  });

  it('validates inbound compliance.evidence_response payloads strictly', () => {
    const validResponse = {
      type: 'compliance.evidence_response' as const,
      commandId: 'cmd-ev-1',
      rfqId: 'rfq-1042',
      supplierId: 'D' as const,
      offerId: 'offer-run1-D-D1',
      offerRevision: 1,
      lotId: 'D-LOT-COMP-2026',
      decision: 'PROVIDED' as const,
      evidenceBundle: [
        {
          documentId: 'doc-D-mp-1',
          evidenceType: 'MELT_AND_POUR_CERT' as const,
          supplierId: 'D' as const,
          offerId: 'offer-run1-D-D1',
          offerRevision: 1,
          lotId: 'D-LOT-COMP-2026',
          cnCode: '72083800',
          documentRef: 'MP-RS-D-2026-SYN',
          issuer: 'Synthetic Mill QA',
          issuedAt: ISSUED_AT.toISOString(),
          expiresAt: EXPIRES_AT,
          synthetic: true,
          verified: true,
          provenanceClaims: {
            meltAndPourCountry: 'RS',
            steelInputOriginCountry: 'RS',
          },
        },
      ],
      issuedAt: ISSUED_AT.toISOString(),
      expiresAt: EXPIRES_AT,
      note: 'Synthetic certificate bundle.',
    };

    expect(ComplianceEvidenceResponsePayloadSchema.parse(validResponse).decision).toBe('PROVIDED');
    expect(
      ComplianceEvidenceResponsePayloadSchema.safeParse({
        ...validResponse,
        supplierId: 'Z',
      }).success,
    ).toBe(false);
    expect(
      ComplianceEvidenceResponsePayloadSchema.safeParse({
        ...validResponse,
        extraUnexpectedField: true,
      }).success,
    ).toBe(false);
  });
});

describe('#44 Deterministic Decision-Set & Compliance Hashing + Candidate Binding Validation', () => {
  it('computeComplianceSnapshotHash is order-independent and detects status/update mutations', () => {
    const sumB = makeComplianceSummary('offer-B-B1', 'B', 'PASS');
    const sumD = makeComplianceSummary('offer-D-D1', 'D', 'PASS');

    const h1 = computeComplianceSnapshotHash({
      catalogVersion: '2026.12.05-dev-stub.1',
      complianceByOfferId: { 'offer-B-B1': sumB, 'offer-D-D1': sumD },
      activeRegulatoryUpdateIds: ['SIM-UPD-2', 'SIM-UPD-1'],
    });
    const h2 = computeComplianceSnapshotHash({
      catalogVersion: '2026.12.05-dev-stub.1',
      complianceByOfferId: { 'offer-D-D1': sumD, 'offer-B-B1': sumB },
      activeRegulatoryUpdateIds: ['SIM-UPD-1', 'SIM-UPD-2', 'SIM-UPD-1'],
    });

    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);

    const hBlocked = computeComplianceSnapshotHash({
      catalogVersion: '2026.12.05-dev-stub.1',
      complianceByOfferId: {
        'offer-B-B1': sumB,
        'offer-D-D1': makeComplianceSummary('offer-D-D1', 'D', 'BLOCKED'),
      },
      activeRegulatoryUpdateIds: ['SIM-UPD-1', 'SIM-UPD-2'],
    });
    expect(hBlocked).not.toBe(h1);

    const hUpdated = computeComplianceSnapshotHash({
      catalogVersion: '2026.12.05-dev-stub.1',
      complianceByOfferId: { 'offer-B-B1': sumB, 'offer-D-D1': sumD },
      activeRegulatoryUpdateIds: ['SIM-UPD-1', 'SIM-UPD-2', 'SIM-UPD-3'],
    });
    expect(hUpdated).not.toBe(h1);
  });

  it('computeDecisionCandidateHash is deterministic and key/line-order independent', () => {
    const line1: PlanLine = {
      lineId: 'B1+D1:L1',
      offerId: 'offer-B-B1',
      offerRevision: 2,
      supplierId: 'B',
      lotId: 'B-LOT-2026',
      routeId: 'B1',
      qtyT: 200,
      etaDay: 1,
      deliveredPriceCentsPerT: 82000,
      estimatedCbamCentsPerT: 0,
      lineExCbamCents: 16400000,
      lineCbamCents: 0,
      lineLandedCents: 16400000,
      conditions: { requiresFullLotT: 200, dispatchAfterApproval: true },
      expiresAt: EXPIRES_AT,
      confirmed: true,
      confirmedQtyT: 200,
    };
    const line2: PlanLine = {
      lineId: 'B1+D1:L2',
      offerId: 'offer-D-D1',
      offerRevision: 2,
      supplierId: 'D',
      lotId: 'D-LOT-COMP-2026',
      routeId: 'D1',
      qtyT: 300,
      etaDay: 5,
      deliveredPriceCentsPerT: 69000,
      estimatedCbamCentsPerT: 2500,
      lineExCbamCents: 20700000,
      lineCbamCents: 750000,
      lineLandedCents: 21450000,
      conditions: { firmQuote: true, dispatchAfterApproval: true },
      expiresAt: EXPIRES_AT,
      confirmed: true,
      confirmedQtyT: 300,
    };

    const base = {
      decisionSetId: 'ds-run1-r1',
      candidateId: 'cand-B1+D1',
      revision: 1,
      mode: 'RECOVERY' as const,
      requestId: 'req-po-1042',
      parentOrderId: 'ord-po-1042',
      planKey: 'B1+D1',
      landedCostCents: 37850000,
      offerTermsFingerprint: 'a'.repeat(64),
      complianceSnapshotHash: 'b'.repeat(64),
      complianceStatus: 'PASS' as const,
    };

    const hashA = computeDecisionCandidateHash({ ...base, lines: [line1, line2] });
    const hashB = computeDecisionCandidateHash({ ...base, lines: [line2, line1] });
    expect(hashA).toBe(hashB);
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(computeDecisionCandidateHash({ ...base, revision: 2, lines: [line1, line2] })).not.toBe(hashA);
    expect(
      computeDecisionCandidateHash({
        ...base,
        complianceSnapshotHash: 'c'.repeat(64),
        lines: [line1, line2],
      }),
    ).not.toBe(hashA);
  });

  it('validateDecisionCandidateBindings enforces executability, PASS compliance, expiry, and live 10-term bindings', () => {
    const offerD = makeConfirmedOffer();
    const fp = computeOfferTermsFingerprint([offerD]);
    const lineD: PlanLine = {
      lineId: 'D1:L1',
      offerId: offerD.id,
      offerRevision: offerD.revision,
      supplierId: 'D',
      lotId: offerD.lotId,
      routeId: offerD.routeId,
      qtyT: 300,
      etaDay: offerD.etaDay,
      deliveredPriceCentsPerT: offerD.deliveredPriceCentsPerT,
      estimatedCbamCentsPerT: offerD.estimatedCbamCentsPerT,
      lineExCbamCents: 20700000,
      lineCbamCents: 750000,
      lineLandedCents: 21450000,
      cbamEvidenceStatus: offerD.cbamEvidenceStatus,
      conditions: { ...offerD.conditions },
      expiresAt: offerD.expiresAt,
      confirmed: true,
      confirmedQtyT: 300,
    };

    const candidate: DecisionCandidateDto = {
      candidateId: 'cand-D1',
      decisionSetId: 'ds-1',
      revision: 1,
      planKey: 'D1',
      categories: ['TRUSTED_ALTERNATIVE'],
      plan: {
        planKey: 'D1',
        label: 'D1 300 t',
        isBenchmark: false,
        lines: [lineD],
        exCbamCents: 20700000,
        cbamCents: 750000,
        landedCostCents: 21450000,
        downtimeDays: 0,
        downtimeDayIndices: [],
        downtimeCostCents: 0,
        economicCostCents: 21450000,
        netBenefitVsBenchmarkCents: null,
        minPreArrivalBufferT: 50,
        withinBudget: true,
        continuity: true,
        confirmed: true,
        verdictTag: 'ALTERNATIVE_CONTINUITY',
        dailyTimeline: [],
      },
      confirmationBindings: [],
      offerTermsFingerprint: fp,
      planHash: 'd'.repeat(64),
      complianceSnapshotHash: 'e'.repeat(64),
      complianceStatus: 'PASS',
      requiredRole: 'Aprobator financiar',
      expiresAt: EXPIRES_AT,
      executable: true,
    };

    const offersMap = new Map<string, OfferDto>([[offerD.id, offerD]]);
    const bindings = validateDecisionCandidateBindings(candidate, offersMap, NOW_MS);
    expect(bindings).toHaveLength(1);
    expect(bindings[0]?.confirmedQtyT).toBe(300);

    expect(() =>
      validateDecisionCandidateBindings({ ...candidate, executable: false }, offersMap, NOW_MS),
    ).toThrow(/CANDIDATE_NOT_EXECUTABLE/);
    expect(() =>
      validateDecisionCandidateBindings({ ...candidate, complianceStatus: 'BLOCKED' }, offersMap, NOW_MS),
    ).toThrow(/COMPLIANCE_BLOCKED/);
    expect(() =>
      validateDecisionCandidateBindings(
        candidate,
        offersMap,
        Date.parse('2026-12-05T20:20:00.000Z'),
      ),
    ).toThrow(/QUOTE_EXPIRED/);
    expect(() =>
      validateDecisionCandidateBindings(
        { ...candidate, offerTermsFingerprint: 'f'.repeat(64) },
        offersMap,
        NOW_MS,
      ),
    ).toThrow(/OFFER_TERMS_CHANGED/);
  });
});

describe('#44 Frozen Compliance Schemas, Explicitly Labelled Dev Stubs & Isolated Scenario Fixtures', () => {
  it('validates fixtures/compliance/schemas/rules_catalog.schema.json and rules_catalog.json (UNVERIFIED_DEV_STUB)', () => {
    const schema = loadJson('fixtures/compliance/schemas/rules_catalog.schema.json') as Record<string, unknown>;
    expect(schema.$schema).toContain('2020-12');
    expect(schema.type).toBe('object');

    const catalog = RegulatoryCatalogSchema.parse(loadJson('fixtures/compliance/rules_catalog.json'));
    expect(catalog.verificationStatus).toBe('UNVERIFIED_DEV_STUB');
    expect(catalog.legalDisclaimer).toMatch(/does not certify legal compliance/i);
    expect(catalog.rules.every((r) => r.verificationStatus === 'UNVERIFIED_DEV_STUB')).toBe(true);
    expect(catalog.rules.every((r) => r.cnCodes.includes('72083800'))).toBe(true);
    expect(catalog.rules.every((r) => r.sourceUrl.startsWith('https://eur-lex.europa.eu/'))).toBe(true);

    const domains = new Set(catalog.rules.map((r) => r.domain));
    expect(domains).toEqual(
      new Set([
        'TRADE_RESTRICTIONS_SANCTIONS',
        'MATERIAL_ORIGIN_PROVENANCE',
        'STEEL_MELT_AND_POUR',
        'TECHNICAL_QUALIFICATION',
        'REQUIRED_DOCUMENTATION',
        'CBAM_APPLICABILITY',
      ]),
    );
  });

  it('validates fixtures/compliance/regulatory_replay_updates.json (all simulated: true)', () => {
    const replay = RegulatoryReplayFixtureSchema.parse(
      loadJson('fixtures/compliance/regulatory_replay_updates.json'),
    );
    expect(replay._syntheticNotice).toMatch(/SIMULATED/i);
    expect(replay.updates.every((u) => u.simulated === true)).toBe(true);
    expect(replay.updates.some((u) => u.updateId === 'SIM-UPD-2026-MTC-7208')).toBe(true);
  });

  it('validates fixtures/compliance/supplier_profiles.json (all syntheticHistory: true for B, C, D)', () => {
    const profiles = SupplierProfilesFixtureSchema.parse(
      loadJson('fixtures/compliance/supplier_profiles.json'),
    );
    expect(profiles._syntheticNotice).toMatch(/SYNTHETIC/i);
    expect(profiles.profiles.map((p) => p.supplierId).sort()).toEqual(['B', 'C', 'D']);
    expect(profiles.profiles.every((p) => p.syntheticHistory === true)).toBe(true);
    const profD = profiles.profiles.find((p) => p.supplierId === 'D');
    expect(profD?.previouslyUsed).toBe(true);
    expect(profD?.qualificationStatus).toBe('QUALIFIED');
    expect(profD?.defaultFavorite).toBe(true);
  });

  it('validates demo_recovery_compliance isolated peer overlays and verifies exact B+C2/B+C1/B+D arithmetic', () => {
    const peerB = ScenarioPeerFixtureSchema.parse(
      loadJson('fixtures/scenarios/demo_recovery_compliance/peer_B.json'),
    );
    const peerC = ScenarioPeerFixtureSchema.parse(
      loadJson('fixtures/scenarios/demo_recovery_compliance/peer_C.json'),
    );
    const peerD = ScenarioPeerFixtureSchema.parse(
      loadJson('fixtures/scenarios/demo_recovery_compliance/peer_D.json'),
    );

    const bNegotiated = peerB.privatePolicy.minDeliveredPriceCentsPerT! * 200; // €164,000
    const c1 = peerC.routes.find((r) => r.routeId === 'C1')!;
    const c2 = peerC.routes.find((r) => r.routeId === 'C2')!;
    const d1 = peerD.routes.find((r) => r.routeId === 'D1')!;

    const bPlusC2 = bNegotiated + (c2.indicativeDeliveredPriceCentsPerT + peerC.estimatedCbamCentsPerT) * 300;
    const bPlusC1 = bNegotiated + (c1.indicativeDeliveredPriceCentsPerT + peerC.estimatedCbamCentsPerT) * 300;
    const bPlusD1 = bNegotiated + (d1.indicativeDeliveredPriceCentsPerT + peerD.estimatedCbamCentsPerT) * 300;

    expect(bPlusC2).toBe(37_700_000); // €377,000
    expect(bPlusC1).toBe(36_950_000); // €369,500
    expect(bPlusD1).toBe(37_850_000); // €378,500 (€1,500 above B+C2, within €380,000 budget)

    // Peer D omits lot-specific melt-and-pour in initial discovery, supplies it via A2A evidencePolicy
    expect('meltAndPourCountry' in peerD.cbamEvidence).toBe(false);
    expect(peerD.evidencePolicy.documents.some((d) => d.evidenceType === 'MELT_AND_POUR_CERT')).toBe(true);
    expect(peerD.evidencePolicy.documents.some((d) => d.evidenceType === 'ORIGIN_DECLARATION')).toBe(true);
    expect(
      peerD.evidencePolicy.supplementalDocuments?.some((d) => d.evidenceType === 'MILL_TEST_CERT_EN10204'),
    ).toBe(true);
  });

  it('validates demo_restricted_origin isolated peer overlays (cheapest D1 carries restricted RU melt-and-pour)', () => {
    const peerB = ScenarioPeerFixtureSchema.parse(
      loadJson('fixtures/scenarios/demo_restricted_origin/peer_B.json'),
    );
    ScenarioPeerFixtureSchema.parse(loadJson('fixtures/scenarios/demo_restricted_origin/peer_C.json'));
    const peerD = ScenarioPeerFixtureSchema.parse(
      loadJson('fixtures/scenarios/demo_restricted_origin/peer_D.json'),
    );

    const bNegotiated = peerB.privatePolicy.minDeliveredPriceCentsPerT! * 200;
    const d1 = peerD.routes.find((r) => r.routeId === 'D1')!;
    const bPlusD1 = bNegotiated + (d1.indicativeDeliveredPriceCentsPerT + peerD.estimatedCbamCentsPerT) * 300;

    expect(bPlusD1).toBe(35_450_000); // €354,500 — economically cheapest, must still be BLOCKED
    expect(peerD.cbamEvidence.shipmentOriginCountry).toBe('TR');
    expect(peerD.cbamEvidence.meltAndPourCountry).toBe('RU');
    expect(peerD.cbamEvidence.steelInputOriginCountry).toBe('RU');
  });
});
