#!/usr/bin/env node
/**
 * Pre-Freeze Compliance Catalog Validation Gate (#51).
 *
 * Validates:
 *   1. fixtures/compliance/rules_catalog.json (or --catalog=<path>)
 *   2. fixtures/compliance/regulatory_replay_updates.json
 *   3. fixtures/compliance/supplier_profiles.json
 *
 * Reports VERIFIED_PRIMARY_SOURCE vs UNVERIFIED_DEV_STUB counts clearly so research-team
 * verified rules can be dropped into fixtures/compliance/rules_catalog.json with ZERO code changes.
 *
 * Flags:
 *   --strict-verified   Exit 1 if any rule or catalog header remains UNVERIFIED_DEV_STUB.
 *   --catalog=<path>    Validate an alternate catalog JSON file instead of the default path.
 */
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const VALID_DOMAINS = new Set([
  'TRADE_RESTRICTIONS_SANCTIONS',
  'MATERIAL_ORIGIN_PROVENANCE',
  'STEEL_MELT_AND_POUR',
  'TECHNICAL_QUALIFICATION',
  'REQUIRED_DOCUMENTATION',
  'CBAM_APPLICABILITY',
]);

const VALID_EVIDENCE_TYPES = new Set([
  'MILL_TEST_CERT_EN10204',
  'MELT_AND_POUR_CERT',
  'ORIGIN_DECLARATION',
  'CBAM_INSTALLATION_ATTESTATION',
  'TECHNICAL_QUALIFICATION',
]);

const VALID_VERIFICATION = new Set(['UNVERIFIED_DEV_STUB', 'VERIFIED_PRIMARY_SOURCE']);
const VALID_MISSING_STATUS = new Set(['EVIDENCE_REQUESTED', 'REVIEW_REQUIRED']);
const VALID_VIOLATION_STATUS = new Set(['BLOCKED', 'REVIEW_REQUIRED']);
const VALID_QUAL_STATUS = new Set(['QUALIFIED', 'PROVISIONAL', 'EXPIRED', 'UNQUALIFIED']);
const VALID_SUPPLIER_IDS = new Set(['B', 'C', 'D']);

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CN_CODE_RE = /^\d{8}$/;
const COUNTRY_RE = /^[A-Z]{2,3}(?:-[A-Z0-9]{1,8})?$/;

const args = process.argv.slice(2);
const strictVerified = args.includes('--strict-verified');
const catalogArg = args.find((a) => a.startsWith('--catalog='));
const catalogPath = catalogArg
  ? (() => {
      const raw = catalogArg.slice('--catalog='.length);
      return isAbsolute(raw) ? raw : resolve(REPO_ROOT, raw);
    })()
  : resolve(REPO_ROOT, 'fixtures', 'compliance', 'rules_catalog.json');

const replayPath = resolve(REPO_ROOT, 'fixtures', 'compliance', 'regulatory_replay_updates.json');
const profilesPath = resolve(REPO_ROOT, 'fixtures', 'compliance', 'supplier_profiles.json');
const schemaPath = resolve(REPO_ROOT, 'fixtures', 'compliance', 'schemas', 'rules_catalog.schema.json');

const errors = [];

function check(condition, msg) {
  if (!condition) errors.push(msg);
}

function isValidIsoTimestamp(value) {
  if (typeof value !== 'string' || value.length < 16) return false;
  return Number.isFinite(Date.parse(value));
}

function validateRule(rule, label) {
  check(rule && typeof rule === 'object', `${label}: rule must be an object`);
  if (!rule || typeof rule !== 'object') return;
  check(typeof rule.ruleId === 'string' && SAFE_ID_RE.test(rule.ruleId), `${label}: invalid ruleId`);
  check(typeof rule.title === 'string' && rule.title.trim().length > 0, `${label}: missing title`);
  check(VALID_DOMAINS.has(rule.domain), `${label}: invalid domain "${String(rule.domain)}"`);
  check(
    typeof rule.regulationId === 'string' && rule.regulationId.trim().length > 0,
    `${label}: missing regulationId`,
  );
  check(
    typeof rule.articleRef === 'string' && rule.articleRef.trim().length > 0,
    `${label}: missing articleRef`,
  );
  check(
    typeof rule.publicationDate === 'string' && ISO_DATE_RE.test(rule.publicationDate),
    `${label}: invalid publicationDate`,
  );
  check(
    typeof rule.applicableDate === 'string' && ISO_DATE_RE.test(rule.applicableDate),
    `${label}: invalid applicableDate`,
  );
  check(
    Array.isArray(rule.cnCodes) &&
      rule.cnCodes.length > 0 &&
      rule.cnCodes.every((c) => typeof c === 'string' && CN_CODE_RE.test(c)),
    `${label}: cnCodes must be a non-empty array of 8-digit CN codes`,
  );
  check(
    Array.isArray(rule.requiredEvidence) &&
      rule.requiredEvidence.every((e) => VALID_EVIDENCE_TYPES.has(e)),
    `${label}: requiredEvidence contains invalid EvidenceType`,
  );
  check(
    VALID_MISSING_STATUS.has(rule.missingEvidenceStatus),
    `${label}: invalid missingEvidenceStatus "${String(rule.missingEvidenceStatus)}"`,
  );
  check(
    VALID_VIOLATION_STATUS.has(rule.violationStatus),
    `${label}: invalid violationStatus "${String(rule.violationStatus)}"`,
  );
  check(
    typeof rule.sourceUrl === 'string' && rule.sourceUrl.startsWith('https://'),
    `${label}: sourceUrl must start with https://`,
  );
  check(
    VALID_VERIFICATION.has(rule.verificationStatus),
    `${label}: invalid verificationStatus "${String(rule.verificationStatus)}"`,
  );
}

// 1. Validate schema file exists and parses cleanly
const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
check(typeof schema.$schema === 'string' && schema.type === 'object', 'rules_catalog.schema.json invalid');

// 2. Validate rules catalog
const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
check(typeof catalog.schemaVersion === 'string' && catalog.schemaVersion.length > 0, 'catalog.schemaVersion missing');
check(typeof catalog.catalogVersion === 'string' && catalog.catalogVersion.length > 0, 'catalog.catalogVersion missing');
check(VALID_VERIFICATION.has(catalog.verificationStatus), `catalog.verificationStatus invalid: ${String(catalog.verificationStatus)}`);
check(isValidIsoTimestamp(catalog.lastUpdated), `catalog.lastUpdated invalid: ${String(catalog.lastUpdated)}`);
check(typeof catalog.legalDisclaimer === 'string' && catalog.legalDisclaimer.length >= 10, 'catalog.legalDisclaimer missing');
check(Array.isArray(catalog.rules) && catalog.rules.length > 0, 'catalog.rules must be non-empty');

const ruleIds = new Set();
let verifiedCount = 0;
let unverifiedCount = 0;
const sourceUrls = new Set();

if (Array.isArray(catalog.rules)) {
  catalog.rules.forEach((rule, idx) => {
    const label = `catalog.rules[${idx}] (${rule?.ruleId ?? 'unknown'})`;
    validateRule(rule, label);
    if (rule?.ruleId) {
      check(!ruleIds.has(rule.ruleId), `${label}: duplicate ruleId "${rule.ruleId}"`);
      ruleIds.add(rule.ruleId);
    }
    if (rule?.verificationStatus === 'VERIFIED_PRIMARY_SOURCE') verifiedCount += 1;
    else unverifiedCount += 1;
    if (typeof rule?.sourceUrl === 'string') sourceUrls.add(rule.sourceUrl);
  });
}

if (catalog.verificationStatus === 'VERIFIED_PRIMARY_SOURCE' && unverifiedCount > 0) {
  errors.push(
    `Catalog header claims VERIFIED_PRIMARY_SOURCE while ${unverifiedCount} rule(s) remain UNVERIFIED_DEV_STUB`,
  );
}

// 3. Validate regulatory replay updates
const replay = JSON.parse(readFileSync(replayPath, 'utf8'));
check(Array.isArray(replay.updates) && replay.updates.length > 0, 'regulatory_replay_updates.json: updates must be non-empty');
if (Array.isArray(replay.updates)) {
  replay.updates.forEach((upd, idx) => {
    const label = `replay.updates[${idx}] (${upd?.updateId ?? 'unknown'})`;
    check(typeof upd.updateId === 'string' && SAFE_ID_RE.test(upd.updateId), `${label}: invalid updateId`);
    check(upd.simulated === true, `${label}: simulated must be explicitly true for replay fixtures`);
    check(typeof upd.sourceUrl === 'string' && upd.sourceUrl.startsWith('https://'), `${label}: sourceUrl must start with https://`);
    check(typeof upd.effectiveDate === 'string' && ISO_DATE_RE.test(upd.effectiveDate), `${label}: invalid effectiveDate`);
    check(isValidIsoTimestamp(upd.publishedAt), `${label}: invalid publishedAt`);
    check(
      Array.isArray(upd.affectedCnCodes) && upd.affectedCnCodes.every((c) => CN_CODE_RE.test(c)),
      `${label}: invalid affectedCnCodes`,
    );
    validateRule(upd.rulePatch, `${label}.rulePatch`);
  });
}

// 4. Validate supplier profiles
const profilesFixture = JSON.parse(readFileSync(profilesPath, 'utf8'));
check(Array.isArray(profilesFixture.profiles) && profilesFixture.profiles.length > 0, 'supplier_profiles.json: profiles must be non-empty');
const seenSuppliers = new Set();
if (Array.isArray(profilesFixture.profiles)) {
  profilesFixture.profiles.forEach((p, idx) => {
    const label = `supplier_profiles[${idx}] (${p?.supplierId ?? 'unknown'})`;
    check(VALID_SUPPLIER_IDS.has(p.supplierId), `${label}: invalid supplierId`);
    seenSuppliers.add(p.supplierId);
    check(p.syntheticHistory === true, `${label}: syntheticHistory must be explicitly true`);
    check(typeof p.registrationCountry === 'string' && COUNTRY_RE.test(p.registrationCountry), `${label}: invalid registrationCountry`);
    check(VALID_QUAL_STATUS.has(p.qualificationStatus), `${label}: invalid qualificationStatus`);
    check(isValidIsoTimestamp(p.lastVerifiedAt), `${label}: invalid lastVerifiedAt`);
    check(Array.isArray(p.documentsOnFile), `${label}: documentsOnFile must be an array`);
  });
}
for (const reqSup of ['B', 'C', 'D']) {
  check(seenSuppliers.has(reqSup), `supplier_profiles.json missing profile for supplier ${reqSup}`);
}

// 5. Strict verification gate (--strict-verified)
const effectiveVerification =
  catalog.verificationStatus === 'VERIFIED_PRIMARY_SOURCE' && unverifiedCount === 0
    ? 'VERIFIED_PRIMARY_SOURCE'
    : 'UNVERIFIED_DEV_STUB';

if (strictVerified && effectiveVerification !== 'VERIFIED_PRIMARY_SOURCE') {
  errors.push(
    `STRICT_VERIFIED_FAILED: ${unverifiedCount} rule(s) remain UNVERIFIED_DEV_STUB (catalog status: ${catalog.verificationStatus})`,
  );
}

// Print clear summary report
console.log('=== CarbonClear Compliance Catalog Validation Report ===');
console.log(`Catalog file       : ${catalogPath}`);
console.log(`Catalog version    : ${catalog.catalogVersion}`);
console.log(`Verification state : ${effectiveVerification}`);
console.log(`Rules verified     : ${verifiedCount} VERIFIED_PRIMARY_SOURCE | ${unverifiedCount} UNVERIFIED_DEV_STUB (total ${catalog.rules?.length ?? 0})`);
console.log(`Official sources   : ${[...sourceUrls].join(', ')}`);
console.log(`Replay updates     : ${replay.updates?.length ?? 0} (all simulated=true)`);
console.log(`Supplier profiles  : ${profilesFixture.profiles?.length ?? 0} (${[...seenSuppliers].sort().join(', ')}; all syntheticHistory=true)`);

if (errors.length > 0) {
  console.error('\nFAIL: Compliance catalog validation failed:');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `\nOK: Compliance catalog, replay updates, and supplier profiles passed validation (${effectiveVerification}).`,
);
