import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import {
  EURLEX_OJ_L_RSS_URL,
  buildUnreviewedEurLexAlerts,
  checkEurLexRssUpdates,
  deduplicateEurLexItems,
  filterRelevantEurLexItems,
  parseEurLexRssXml,
} from '@carbonclear/optimizer';
import { createApiApp } from '../../apps/api/src/index.js';
import { openDatabase } from '../../apps/api/src/db/connection.js';
import { createRepository } from '../../apps/api/src/db/repository.js';
import { seedRecoveryBaseline } from '../../apps/api/src/db/seed.js';
import { createMockContextualAssistant, createMockRecoveryWorkflow } from '../../apps/api/src/routes/mock-ports.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const RULES_CATALOG_PATH = resolve(REPO_ROOT, 'fixtures/compliance/rules_catalog.json');

const REALISTIC_EURLEX_XML = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet type="text/xsl" media="screen" href="./../screen-rss.xsl"?>
<rss version="2.0">
<channel xmlns:dc="http://purl.org/dc/elements/1.1/">
   <title>5 - Acts of the Official Journal L</title>
   <pubDate>Sun, 06 Dec 2026 00:06:01 +0100</pubDate>
   <description>Official Journal L series acts.</description>
   <item>
      <title>CELEX:32026R2710: Commission Implementing Regulation (EU) 2026/2710 amending Regulation (EU) 2023/956 on CBAM embedded emissions default values for CN 72083800 hot-rolled steel coils</title>
      <description><![CDATA[<p>Updates 2026 default values &amp; verification guidance for <strong>CN 72083800</strong> flat-rolled steel.</p>]]></description>
      <link>https://eur-lex.europa.eu/./legal-content/AUTO/?uri=CELEX:32026R2710</link>
      <guid>https://eur-lex.europa.eu/./legal-content/AUTO/?uri=CELLAR:11111111-ef84-11f1-a9c0-01aa75ed71a1</guid>
      <category>Lex Alerts</category>
      <pubDate>Fri, 04 Dec 2026 00:00:00 +0100</pubDate>
      <dc:creator>European Commission</dc:creator>
   </item>
   <item>
      <title>CELEX:32026R2710: Duplicate syndication of CBAM CN 72083800 implementing act</title>
      <description/>
      <link>https://eur-lex.europa.eu/legal-content/AUTO/?uri=CELEX:32026R2710</link>
      <guid>https://eur-lex.europa.eu/./legal-content/AUTO/?uri=CELLAR:22222222-ef84-11f1-a9c0-01aa75ed71a1</guid>
      <pubDate>Fri, 04 Dec 2026 00:00:00 +0100</pubDate>
   </item>
   <item>
      <title>CELEX:32026R2711: Council Regulation (EU) 2026/2711 amending Regulation (EU) No 833/2014 concerning restrictive measures on iron and steel products</title>
      <description/>
      <link>https://eur-lex.europa.eu/./legal-content/AUTO/?uri=CELEX:32026R2711</link>
      <guid>https://eur-lex.europa.eu/./legal-content/AUTO/?uri=CELLAR:33333333-ef84-11f1-a9c0-01aa75ed71a1</guid>
      <pubDate>Fri, 04 Dec 2026 00:00:00 +0100</pubDate>
   </item>
   <item>
      <title>CELEX:32026D2712: Commission Implementing Decision (EU) 2026/2712 approving organic citrus fruit labelling templates</title>
      <description>Purely agricultural marketing standards unrelated to metals or carbon border measures.</description>
      <link>https://eur-lex.europa.eu/./legal-content/AUTO/?uri=CELEX:32026D2712</link>
      <guid>https://eur-lex.europa.eu/./legal-content/AUTO/?uri=CELLAR:44444444-ef84-11f1-a9c0-01aa75ed71a1</guid>
      <pubDate>Fri, 04 Dec 2026 00:00:00 +0100</pubDate>
   </item>
   <item>
      <title>CELEX:32026R2713: Commission Implementing Regulation (EU) 2026/2713 adjusting tariff-rate quotas for hot-rolled steel safeguards</title>
      <description>Revises quarterly safeguard quota allocations for steel imports.</description>
      <link>https://eur-lex.europa.eu/./legal-content/AUTO/?uri=CELEX:32026R2713</link>
      <guid>https://eur-lex.europa.eu/./legal-content/AUTO/?uri=CELLAR:55555555-ef84-11f1-a9c0-01aa75ed71a1</guid>
      <pubDate>Thu, 03 Dec 2026 00:00:00 +0100</pubDate>
   </item>
   <item>
      <title>Unsafe link item for CBAM steel</title>
      <description>Should be ignored because scheme is javascript:</description>
      <link>javascript:alert(1)</link>
      <guid>unsafe-guid</guid>
   </item>
</channel>
</rss>`;

const IRRELEVANT_ONLY_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
   <title>5 - Acts of the Official Journal L</title>
   <item>
      <title>CELEX:32026D2799: Commission Decision on marine fisheries quota monitoring in the Baltic Sea</title>
      <description/>
      <link>https://eur-lex.europa.eu/./legal-content/AUTO/?uri=CELEX:32026D2799</link>
      <guid>guid-fisheries-1</guid>
      <pubDate>Fri, 04 Dec 2026 00:00:00 +0100</pubDate>
   </item>
</channel>
</rss>`;

const XXE_DTD_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE rss [
  <!ENTITY xxe SYSTEM "file:///etc/passwd">
]>
<rss version="2.0"><channel><title>&xxe;</title><item><title>CBAM 7208</title><link>https://eur-lex.europa.eu/a</link></item></channel></rss>`;

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

describe('EUR-Lex OJ-L RSS manual update spike (#52)', () => {
  it('parses EUR-Lex RSS XML (incl. self-closing <description/> & CDATA), normalizes links, deduplicates by CELEX, and filters steel/CBAM/sanctions/safeguards relevance', () => {
    const parsed = parseEurLexRssXml(REALISTIC_EURLEX_XML);
    expect(parsed.feedTitle).toBe('5 - Acts of the Official Journal L');
    // Unsafe javascript: item is dropped during parsing; 5 valid http(s) items remain
    expect(parsed.items).toHaveLength(5);
    expect(parsed.items[0]!.link).toBe('https://eur-lex.europa.eu/legal-content/AUTO/?uri=CELEX:32026R2710');
    expect(parsed.items[0]!.description).toContain('CN 72083800');
    expect(parsed.items[0]!.description).not.toContain('<strong>');
    expect(parsed.items[2]!.description).toBe(''); // self-closing <description/>

    const deduped = deduplicateEurLexItems(parsed.items);
    expect(deduped).toHaveLength(4);
    expect(deduped.map((i) => i.celexId)).toEqual(['32026R2710', '32026R2711', '32026D2712', '32026R2713']);

    const relevant = filterRelevantEurLexItems(deduped);
    expect(relevant).toHaveLength(3);
    expect(relevant.map((i) => i.celexId)).toEqual(['32026R2710', '32026R2711', '32026R2713']);
    expect(relevant[0]!.matchedTopics).toEqual(expect.arrayContaining(['STEEL_CN7208', 'CBAM']));
    expect(relevant[1]!.matchedTopics).toEqual(expect.arrayContaining(['STEEL_CN7208', 'EU_SANCTIONS']));
    expect(relevant[2]!.matchedTopics).toEqual(expect.arrayContaining(['STEEL_CN7208', 'TRADE_DEFENSE_SAFEGUARDS']));
  });

  it('emits REVIEW_REQUIRED alerts without mutating rules_catalog.json on disk or creating executable rules', async () => {
    const catalogHashBefore = sha256File(RULES_CATALOG_PATH);
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(REALISTIC_EURLEX_XML, { status: 200, headers: { 'Content-Type': 'application/xml' } }),
    );

    const result = await checkEurLexRssUpdates({
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-06T01:15:00.000Z'),
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0]![0]).toBe(EURLEX_OJ_L_RSS_URL);
    expect(result.sourceMode).toBe('LIVE_EURLEX_RSS');
    expect(result.checkedAt).toBe('2026-12-06T01:15:00.000Z');
    expect(result.totalItemsScanned).toBe(5);
    expect(result.deduplicatedCount).toBe(4);
    expect(result.relevantCount).toBe(3);
    expect(result.autoRulesCreated).toBe(0);
    expect(result.summaryMode).toBe('DETERMINISTIC');
    expect(result.alerts).toHaveLength(3);

    for (const alert of result.alerts) {
      expect(alert.resolutionStatus).toBe('REVIEW_REQUIRED');
      expect(alert.simulated).toBe(false);
      expect(alert.sourceUrl.startsWith('https://eur-lex.europa.eu/')).toBe(true);
      expect(alert.missingRequirement).toMatch(/human.*review/i);
      expect(alert.agentAction).toMatch(/no executable compliance rule/i);
    }

    // Safety invariant: rules_catalog.json on disk is untouched byte-for-byte
    expect(sha256File(RULES_CATALOG_PATH)).toBe(catalogHashBefore);
  });

  it('returns zero alerts with honest LIVE_EURLEX_RSS status when feed has only irrelevant items', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(IRRELEVANT_ONLY_XML, { status: 200, headers: { 'Content-Type': 'application/xml' } }),
    );

    const result = await checkEurLexRssUpdates({
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-06T01:15:00.000Z'),
    });

    expect(result.sourceMode).toBe('LIVE_EURLEX_RSS');
    expect(result.deduplicatedCount).toBe(1);
    expect(result.relevantCount).toBe(0);
    expect(result.alerts).toEqual([]);
    expect(result.autoRulesCreated).toBe(0);
    expect(result.summary).toMatch(/no new steel/i);
  });

  it('rejects DTD / XXE XML payloads safely and falls back cleanly to local catalog', async () => {
    expect(() => parseEurLexRssXml(XXE_DTD_XML)).toThrow(/EURLEX_XML_UNSAFE_DTD/);

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(XXE_DTD_XML, { status: 200, headers: { 'Content-Type': 'application/xml' } }),
    );
    const result = await checkEurLexRssUpdates({ fetchImpl: mockFetch });

    expect(result.sourceMode).toBe('FALLBACK_LOCAL_CATALOG');
    expect(result.fallbackReason).toMatch(/EURLEX_XML_UNSAFE_DTD/);
    expect(result.alerts).toEqual([]);
    expect(result.autoRulesCreated).toBe(0);
    expect(result.localCatalogFallback.ruleCount).toBeGreaterThan(0);
  });

  it('falls back cleanly on malformed XML, HTTP 503, and timeout errors without throwing', async () => {
    const malformedFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('<html><body>Maintenance page</body></html>', { status: 200 }),
    );
    const malformedRes = await checkEurLexRssUpdates({ fetchImpl: malformedFetch });
    expect(malformedRes.sourceMode).toBe('FALLBACK_LOCAL_CATALOG');
    expect(malformedRes.fallbackReason).toMatch(/EURLEX_XML_MALFORMED/);

    const httpErrFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('Service Unavailable', { status: 503, statusText: 'Service Unavailable' }),
    );
    const httpErrRes = await checkEurLexRssUpdates({ fetchImpl: httpErrFetch });
    expect(httpErrRes.sourceMode).toBe('FALLBACK_LOCAL_CATALOG');
    expect(httpErrRes.fallbackReason).toMatch(/503/);

    const timeoutErr = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    const timeoutFetch = vi.fn<typeof fetch>().mockRejectedValue(timeoutErr);
    const timeoutRes = await checkEurLexRssUpdates({ fetchImpl: timeoutFetch, timeoutMs: 250 });
    expect(timeoutRes.sourceMode).toBe('FALLBACK_LOCAL_CATALOG');
    expect(timeoutRes.fallbackReason).toMatch(/timed out/i);
    expect(timeoutRes.autoRulesCreated).toBe(0);
  });

  it('uses optional read-only summarize callback when relevant items exist and falls back gracefully if summarize throws', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(REALISTIC_EURLEX_XML, { status: 200 }),
    );
    const summarizeOk = vi.fn().mockResolvedValue({
      text: '3 relevant OJ-L acts (CBAM, 833/2014, steel safeguards) flagged for human review; no rules auto-created.',
      mode: 'LIVE' as const,
    });

    const okRes = await checkEurLexRssUpdates({ fetchImpl: mockFetch, summarize: summarizeOk });
    expect(summarizeOk).toHaveBeenCalledTimes(1);
    expect(okRes.summaryMode).toBe('LIVE');
    expect(okRes.summary).toContain('flagged for human review');

    const summarizeFail = vi.fn().mockRejectedValue(new Error('Gemini rate limit'));
    const failRes = await checkEurLexRssUpdates({ fetchImpl: mockFetch, summarize: summarizeFail });
    expect(failRes.sourceMode).toBe('LIVE_EURLEX_RSS');
    expect(failRes.summaryMode).toBe('DETERMINISTIC');
    expect(failRes.relevantCount).toBe(3);
  });

  it('exposes POST /api/compliance/check-eurlex-updates with audit logging and safe fallback', async () => {
    const db = openDatabase(':memory:');
    seedRecoveryBaseline(db);
    const repository = createRepository(db);
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(REALISTIC_EURLEX_XML, { status: 200, headers: { 'Content-Type': 'application/xml' } }),
    );

    const app = createApiApp({
      db,
      repository,
      workflow: createMockRecoveryWorkflow({ persistence: repository, stepDelayMs: 0 }),
      workflowProvider: 'mock',
      llmMode: 'REPLAY',
      assistant: createMockContextualAssistant(),
      peerUrls: { B: 'http://127.0.0.1:4101', C: 'http://127.0.0.1:4102', D: 'http://127.0.0.1:4103' },
      fetchImpl: mockFetch,
    });

    const server: Server = await new Promise((resolveServer) => {
      const s = app.listen(0, '127.0.0.1', () => resolveServer(s));
    });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const res = await fetch(`${baseUrl}/api/compliance/check-eurlex-updates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        sourceMode: string;
        relevantCount: number;
        autoRulesCreated: number;
        alerts: Array<{ resolutionStatus: string }>;
      };
      expect(body.sourceMode).toBe('LIVE_EURLEX_RSS');
      expect(body.relevantCount).toBe(3);
      expect(body.autoRulesCreated).toBe(0);
      expect(body.alerts.every((a) => a.resolutionStatus === 'REVIEW_REQUIRED')).toBe(true);

      const auditRows = db.prepare(`SELECT event_type FROM audit_log WHERE event_type = 'EURLEX_RSS_CHECK'`).all();
      expect(auditRows).toHaveLength(1);
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
      db.close();
    }
  });

  it('builds stable alert IDs per CELEX item across repeated manual checks', () => {
    const parsed = parseEurLexRssXml(REALISTIC_EURLEX_XML);
    const relevant = filterRelevantEurLexItems(deduplicateEurLexItems(parsed.items));
    const alertsA = buildUnreviewedEurLexAlerts(relevant, '2026-12-06T01:00:00.000Z');
    const alertsB = buildUnreviewedEurLexAlerts(relevant, '2026-12-06T02:00:00.000Z');
    expect(alertsA.map((a) => a.alertId)).toEqual(alertsB.map((a) => a.alertId));
    expect(alertsA[0]!.alertId).toBe('eurlex-rss-32026R2710');
  });
});
