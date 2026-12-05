import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { BenchmarkOffer, OfferConditions, OfferDto, RequestConfig, SupplierId } from '@carbonclear/shared';

/**
 * Test-only helpers that turn the frozen V4 peer fixtures into OfferDto objects, the way
 * the PolicyGateway would after A2A discovery. Fixtures are read-only.
 */

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export function loadJson<T>(relPath: string): T {
  return JSON.parse(readFileSync(`${ROOT}${relPath}`, 'utf8')) as T;
}

interface PeerFixture {
  supplierId: SupplierId;
  supplierName: string;
  lotId: string;
  lotMaxT: number;
  cbamEvidenceStatus: OfferDto['cbamEvidenceStatus'];
  estimatedCbamCentsPerT: number;
  cbamEvidence: Record<string, unknown>;
  commercialTermsText: string;
  privatePolicy: { negotiable: boolean };
  routes: Array<{
    routeId: string;
    label: string;
    etaDay: number;
    minT: number;
    maxT: number;
    stepT: number;
    indicativeDeliveredPriceCentsPerT: number;
    open: boolean;
  }>;
}

const buyer = loadJson<{ request: RequestConfig; benchmarkA: BenchmarkOffer }>('fixtures/buyer_fixture.json');
export const REQUEST: RequestConfig = buyer.request;
export const BENCHMARK_A: BenchmarkOffer = buyer.benchmarkA;
export const EXPECTED = loadJson<any>('fixtures/expected_results.json');
export const PEERS: PeerFixture[] = (['B', 'C', 'D'] as const).map((id) =>
  loadJson<PeerFixture>(`fixtures/peers/peer_${id}.json`),
);

export const ISSUED_AT = '2026-12-05T12:00:00.000Z';
export const EXPIRES_AT = '2026-12-05T12:15:00.000Z';
/** Single test clock: 5 minutes after issue, quotes still valid. */
export const NOW_ISO = '2026-12-05T12:05:00.000Z';

export interface OfferBuildOptions {
  /** Post-bargain B price (e.g. 82000) with revision 2 and the full-lot condition. */
  bPriceCentsPerT?: number;
  /** Override peer B lot capacity (edge case B max = 150 t). */
  bMaxT?: number;
  /** Mark every offer CONFIRMED at the given per-route quantity (route id -> qty). */
  confirmedQty?: Record<string, number>;
}

export function buildOffers(opts: OfferBuildOptions = {}): OfferDto[] {
  const offers: OfferDto[] = [];
  for (const peer of PEERS) {
    const lotMaxT = peer.supplierId === 'B' && opts.bMaxT !== undefined ? opts.bMaxT : peer.lotMaxT;
    for (const r of peer.routes) {
      if (!r.open) continue;
      const bargained = peer.supplierId === 'B' && opts.bPriceCentsPerT !== undefined;
      const revision = bargained ? 2 : 1;
      const conditions: OfferConditions = peer.privatePolicy.negotiable
        ? bargained
          ? { requiresFullLotT: 200, dispatchAfterApproval: true }
          : {}
        : { firmQuote: true };
      const confirmed = opts.confirmedQty?.[r.routeId];
      offers.push({
        id: `offer-run1-${peer.supplierId}-${r.routeId}-r${revision}`,
        runId: 'run-1',
        rfqId: 'rfq-1042',
        supplierId: peer.supplierId,
        supplierName: peer.supplierName,
        lotId: peer.lotId,
        lotMaxT,
        routeId: r.routeId,
        routeLabel: r.label,
        revision,
        minT: r.minT,
        maxT: Math.min(r.maxT, lotMaxT),
        stepT: r.stepT,
        confirmedQtyT: confirmed ?? null,
        etaDay: r.etaDay,
        deliveredPriceCentsPerT: bargained ? opts.bPriceCentsPerT! : r.indicativeDeliveredPriceCentsPerT,
        estimatedCbamCentsPerT: peer.estimatedCbamCentsPerT,
        cbamEvidenceStatus: peer.cbamEvidenceStatus,
        cbamEvidence: peer.cbamEvidence,
        commercialTermsText: peer.commercialTermsText,
        conditions,
        status: confirmed !== undefined ? 'CONFIRMED' : bargained ? 'COUNTERED' : 'INDICATIVE',
        issuedAt: ISSUED_AT,
        expiresAt: EXPIRES_AT,
        sourcePeerUrl: `http://localhost:410${peer.supplierId === 'B' ? 1 : peer.supplierId === 'C' ? 2 : 3}`,
      });
    }
  }
  return offers;
}

export function withRequest(overrides: Partial<RequestConfig>): RequestConfig {
  return { ...REQUEST, ...overrides };
}
