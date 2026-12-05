import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RegulatoryCatalogSchema,
  RegulatoryReplayFixtureSchema,
  SupplierProfilesFixtureSchema,
  type CatalogVerificationStatus,
  type ComplianceSourceMode,
  type RegulatoryCatalog,
  type RegulatoryCatalogMetadata,
  type RegulatoryUpdateEvent,
  type SupplierId,
  type SupplierProfile,
  type SupplierProfileStorePort,
} from '@carbonclear/shared';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

export const DEFAULT_RULES_CATALOG_PATH = resolve(REPO_ROOT, 'fixtures/compliance/rules_catalog.json');
export const DEFAULT_REPLAY_UPDATES_PATH = resolve(REPO_ROOT, 'fixtures/compliance/regulatory_replay_updates.json');
export const DEFAULT_SUPPLIER_PROFILES_PATH = resolve(REPO_ROOT, 'fixtures/compliance/supplier_profiles.json');

/**
 * Loads and strictly validates a local regulatory rules catalog against RegulatoryCatalogSchema.
 * Never silently upgrades UNVERIFIED_DEV_STUB entries to VERIFIED_PRIMARY_SOURCE.
 */
export function loadRegulatoryCatalog(filePath: string = DEFAULT_RULES_CATALOG_PATH): RegulatoryCatalog {
  const raw = readFileSync(filePath, 'utf8');
  const parsed = RegulatoryCatalogSchema.parse(JSON.parse(raw));
  return {
    schemaVersion: parsed.schemaVersion,
    catalogVersion: parsed.catalogVersion,
    verificationStatus: parsed.verificationStatus,
    lastUpdated: parsed.lastUpdated,
    legalDisclaimer: parsed.legalDisclaimer,
    rules: parsed.rules,
  };
}

/**
 * Loads and validates explicitly simulated mid-flight regulatory replay updates.
 * Rejects any entry that is not structurally valid; preserves simulated flag honestly.
 */
export function loadRegulatoryReplayUpdates(
  filePath: string = DEFAULT_REPLAY_UPDATES_PATH,
): RegulatoryUpdateEvent[] {
  const raw = readFileSync(filePath, 'utf8');
  const parsed = RegulatoryReplayFixtureSchema.parse(JSON.parse(raw));
  return parsed.updates;
}

/**
 * Loads and validates explicitly labelled synthetic supplier qualification & history profiles.
 */
export function loadSupplierProfiles(
  filePath: string = DEFAULT_SUPPLIER_PROFILES_PATH,
): SupplierProfile[] {
  const raw = readFileSync(filePath, 'utf8');
  const parsed = SupplierProfilesFixtureSchema.parse(JSON.parse(raw));
  return parsed.profiles;
}

/**
 * Computes honest catalog metadata. If ANY rule in the catalog is UNVERIFIED_DEV_STUB
 * (or the catalog header itself is UNVERIFIED_DEV_STUB), the overall verification status
 * stays UNVERIFIED_DEV_STUB — never claiming verified legal authority for unverified stubs.
 */
export function buildCatalogMetadata(
  catalog: RegulatoryCatalog,
  sourceModeOverride?: ComplianceSourceMode,
): RegulatoryCatalogMetadata {
  let verifiedRuleCount = 0;
  let unverifiedRuleCount = 0;
  const sourceUrls = new Set<string>();

  for (const rule of catalog.rules) {
    if (rule.verificationStatus === 'VERIFIED_PRIMARY_SOURCE') {
      verifiedRuleCount += 1;
    } else {
      unverifiedRuleCount += 1;
    }
    sourceUrls.add(rule.sourceUrl);
  }

  const verificationStatus: CatalogVerificationStatus =
    catalog.verificationStatus === 'VERIFIED_PRIMARY_SOURCE' && unverifiedRuleCount === 0
      ? 'VERIFIED_PRIMARY_SOURCE'
      : 'UNVERIFIED_DEV_STUB';

  const sourceMode: ComplianceSourceMode =
    sourceModeOverride ??
    (verificationStatus === 'VERIFIED_PRIMARY_SOURCE'
      ? 'LOCAL_CATALOG_VERIFIED'
      : 'LOCAL_CATALOG_STUB');

  return {
    catalogVersion: catalog.catalogVersion,
    verificationStatus,
    lastUpdated: catalog.lastUpdated,
    unverifiedRuleCount,
    verifiedRuleCount,
    sourceMode,
    legalDisclaimer: catalog.legalDisclaimer,
    officialSourceUrls: [...sourceUrls].sort(),
  };
}

/** Creates an immutable read-only SupplierProfileStorePort from loaded or injected profiles. */
export function createSupplierProfileStore(
  profiles: SupplierProfile[] = loadSupplierProfiles(),
): SupplierProfileStorePort {
  const byId = new Map<SupplierId, SupplierProfile>(profiles.map((p) => [p.supplierId, p]));
  return {
    listProfiles(): SupplierProfile[] {
      return [...byId.values()].sort((a, b) => a.supplierId.localeCompare(b.supplierId));
    },
    getProfile(supplierId: SupplierId): SupplierProfile | undefined {
      return byId.get(supplierId);
    },
  };
}
