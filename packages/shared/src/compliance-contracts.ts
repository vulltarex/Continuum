import { z } from 'zod';
import { EvidenceDocumentWireSchema, EvidenceTypeSchema } from './a2a-contracts.js';
import { parseExpiryTimestampMs } from './validation.js';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const CN_CODE_REGEX = /^\d{8}$/;
const COUNTRY_CODE_REGEX = /^[A-Z]{2,3}(?:-[A-Z0-9]{1,8})?$/;
const SAFE_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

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

const HttpsUrlSchema = z
  .string()
  .url()
  .refine((u) => u.startsWith('https://'), 'Official sourceUrl must use https://');

export const CatalogVerificationStatusSchema = z.enum([
  'UNVERIFIED_DEV_STUB',
  'VERIFIED_PRIMARY_SOURCE',
]);

export const ComplianceCheckDomainSchema = z.enum([
  'TRADE_RESTRICTIONS_SANCTIONS',
  'MATERIAL_ORIGIN_PROVENANCE',
  'STEEL_MELT_AND_POUR',
  'TECHNICAL_QUALIFICATION',
  'REQUIRED_DOCUMENTATION',
  'CBAM_APPLICABILITY',
]);

export const OriginRestrictionRuleSchema = z
  .object({
    restrictedMeltAndPourCountries: z.array(z.string().regex(COUNTRY_CODE_REGEX)).optional(),
    restrictedSteelInputCountries: z.array(z.string().regex(COUNTRY_CODE_REGEX)).optional(),
    restrictedCustomsOriginCountries: z.array(z.string().regex(COUNTRY_CODE_REGEX)).optional(),
    restrictedShipmentOriginCountries: z.array(z.string().regex(COUNTRY_CODE_REGEX)).optional(),
    exemptEuFreeCirculation: z.boolean().optional(),
    note: z.string().max(400).optional(),
  })
  .strict();

export const RegulatoryRuleSchema = z
  .object({
    ruleId: z.string().regex(SAFE_ID_REGEX),
    title: z.string().min(1).max(200),
    domain: ComplianceCheckDomainSchema,
    regulationId: z.string().min(1).max(120),
    celexId: z.string().min(1).max(64).optional(),
    articleRef: z.string().min(1).max(120),
    annexRef: z.string().min(1).max(120).optional(),
    publicationDate: z.string().regex(ISO_DATE_REGEX),
    applicableDate: z.string().regex(ISO_DATE_REGEX),
    cnCodes: z.array(z.string().regex(CN_CODE_REGEX)).min(1),
    originRestriction: OriginRestrictionRuleSchema.optional(),
    requiredEvidence: z.array(EvidenceTypeSchema),
    missingEvidenceStatus: z.enum(['EVIDENCE_REQUESTED', 'REVIEW_REQUIRED']),
    violationStatus: z.enum(['BLOCKED', 'REVIEW_REQUIRED']),
    sourceUrl: HttpsUrlSchema,
    verificationStatus: CatalogVerificationStatusSchema,
    notes: z.string().max(600).optional(),
  })
  .strict();

export const RegulatoryCatalogSchema = z
  .object({
    _syntheticNotice: z.string().min(1).optional(),
    schemaVersion: z.string().min(1).max(32),
    catalogVersion: z.string().min(1).max(64),
    verificationStatus: CatalogVerificationStatusSchema,
    lastUpdated: StrictIsoTimestampSchema,
    legalDisclaimer: z.string().min(10).max(800),
    rules: z.array(RegulatoryRuleSchema).min(1),
  })
  .strict();

export const RegulatoryUpdateEventSchema = z
  .object({
    updateId: z.string().regex(SAFE_ID_REGEX),
    simulated: z.boolean(),
    label: z.string().min(1).max(200),
    summary: z.string().min(1).max(600),
    regulationId: z.string().min(1).max(120),
    celexId: z.string().min(1).max(64).optional(),
    articleRef: z.string().min(1).max(120),
    effectiveDate: z.string().regex(ISO_DATE_REGEX),
    publishedAt: StrictIsoTimestampSchema,
    sourceUrl: HttpsUrlSchema,
    affectedCnCodes: z.array(z.string().regex(CN_CODE_REGEX)).min(1),
    targetSupplierIds: z.array(z.enum(['B', 'C', 'D'])).optional(),
    rulePatch: RegulatoryRuleSchema,
    invalidationReason: z.string().min(1).max(400),
  })
  .strict();

export const RegulatoryReplayFixtureSchema = z
  .object({
    _syntheticNotice: z.string().min(1),
    schemaVersion: z.string().min(1).max(32),
    updates: z.array(RegulatoryUpdateEventSchema).min(1),
  })
  .strict();

export const SupplierProfileSchema = z
  .object({
    supplierId: z.enum(['B', 'C', 'D']),
    supplierName: z.string().min(1).max(160),
    syntheticHistory: z.literal(true),
    registrationCountry: z.string().regex(COUNTRY_CODE_REGEX),
    previouslyUsed: z.boolean(),
    completedOrdersCount: z.number().int().min(0),
    deliveredTonnageT: z.number().int().min(0),
    historicallyConforming: z.boolean(),
    conformingGradeRange: z.string().min(1).max(120).optional(),
    onTimeDeliveryRatePct: z.number().min(0).max(100),
    qualificationStatus: z.enum(['QUALIFIED', 'PROVISIONAL', 'EXPIRED', 'UNQUALIFIED']),
    lastVerifiedAt: StrictIsoTimestampSchema,
    qualificationExpiresAt: StrictIsoTimestampSchema.nullable().optional(),
    documentsOnFile: z.array(EvidenceDocumentWireSchema),
    defaultFavorite: z.boolean(),
    historySummary: z.string().min(1).max(400),
  })
  .strict();

export const SupplierProfilesFixtureSchema = z
  .object({
    _syntheticNotice: z.string().min(1),
    schemaVersion: z.string().min(1).max(32),
    profiles: z.array(SupplierProfileSchema).min(1),
  })
  .strict();

export const ScenarioPeerFixtureSchema = z
  .object({
    _syntheticNotice: z.string().min(1),
    scenarioId: z.enum(['demo_recovery_compliance', 'demo_restricted_origin']),
    supplierId: z.enum(['B', 'C', 'D']),
    supplierName: z.string().min(1).max(160),
    port: z.number().int().positive(),
    cnCode: z.string().regex(CN_CODE_REGEX),
    lotId: z.string().regex(SAFE_ID_REGEX),
    lotMaxT: z.number().int().positive(),
    cbamEvidenceStatus: z.enum(['EU_FREE_CIRCULATION', 'VERIFIED_SIMULATED', 'DEFAULT_UNVERIFIED']),
    estimatedCbamCentsPerT: z.number().int().min(0),
    cbamEvidence: z.record(z.unknown()),
    routes: z
      .array(
        z
          .object({
            routeId: z.string().min(1).max(32),
            label: z.string().min(1).max(160),
            etaDay: z.number().int().min(0),
            minT: z.number().int().positive(),
            maxT: z.number().int().positive(),
            stepT: z.number().int().positive(),
            indicativeDeliveredPriceCentsPerT: z.number().int().positive(),
            open: z.boolean(),
          })
          .strict(),
      )
      .min(1),
    commercialTermsText: z.string().min(1),
    privatePolicy: z
      .object({
        negotiable: z.boolean(),
        minDeliveredPriceCentsPerT: z.number().int().positive().optional(),
        requiresFullLotT: z.number().int().positive().optional(),
        dispatchOnlyAfterHumanApproval: z.boolean().optional(),
        counterOfferStepCentsPerT: z.number().int().positive().optional(),
        firmQuoteReason: z.string().optional(),
      })
      .strict(),
    evidencePolicy: z
      .object({
        defaultDecision: z.enum(['PROVIDED', 'PARTIAL', 'UNAVAILABLE', 'REFUSED']),
        documents: z.array(EvidenceDocumentWireSchema),
        supplementalDocuments: z.array(EvidenceDocumentWireSchema).optional(),
        note: z.string().max(400).optional(),
      })
      .strict(),
  })
  .strict();

export type RegulatoryCatalogFixture = z.infer<typeof RegulatoryCatalogSchema>;
export type RegulatoryReplayFixture = z.infer<typeof RegulatoryReplayFixtureSchema>;
export type SupplierProfilesFixture = z.infer<typeof SupplierProfilesFixtureSchema>;
export type ScenarioPeerFixture = z.infer<typeof ScenarioPeerFixtureSchema>;
