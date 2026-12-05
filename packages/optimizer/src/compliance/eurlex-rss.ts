import { createHash } from 'node:crypto';
import type {
  CatalogVerificationStatus,
  RegulatoryAlertDto,
  RegulatoryCatalogMetadata,
} from '@carbonclear/shared';
import { buildCatalogMetadata, loadRegulatoryCatalog } from './catalog-loader.js';

/**
 * Manual, on-demand EUR-Lex Official Journal (L-series) RSS update detection spike (#52).
 *
 * Strict safety & scope invariants:
 * - Manual trigger ONLY (never starts a background polling daemon or timer).
 * - Bounded HTTP timeout (default 5,000 ms via AbortSignal.timeout) and payload size cap (2 MiB).
 * - Pure minimal XML `<item>` parser with zero external XML dependencies.
 * - Explicitly rejects DTD / entity declarations (`<!DOCTYPE`, `<!ENTITY`, etc.) to prevent XXE.
 * - NEVER auto-converts unreviewed legal text into binding executable rules and NEVER writes to
 *   `fixtures/compliance/rules_catalog.json` on disk.
 * - Unreviewed relevant publications emit `REVIEW_REQUIRED` alerts with official EUR-Lex links.
 * - Any timeout, HTTP error, network error, or malformed/unsafe XML falls back cleanly to the
 *   local catalog with honest `FALLBACK_LOCAL_CATALOG` freshness metadata.
 */

export const EURLEX_OJ_L_RSS_URL = 'https://eur-lex.europa.eu/EN/display-feed.rss?rssId=222';
export const DEFAULT_EURLEX_TIMEOUT_MS = 5_000;
export const MAX_EURLEX_XML_BYTES = 2 * 1024 * 1024; // 2 MiB safety cap

export type EurLexSourceMode = 'LIVE_EURLEX_RSS' | 'FALLBACK_LOCAL_CATALOG';

export type EurLexRelevanceTopic =
  | 'STEEL_CN7208'
  | 'TRADE_DEFENSE_SAFEGUARDS'
  | 'EU_SANCTIONS'
  | 'CBAM';

export interface EurLexRssItem {
  title: string;
  link: string;
  guid: string;
  celexId: string | null;
  pubDate: string | null;
  publishedIso: string | null;
  description: string;
  category: string | null;
  creator: string | null;
}

export interface EurLexRelevantItem extends EurLexRssItem {
  matchedTopics: EurLexRelevanceTopic[];
  matchedKeywords: string[];
}

export interface EurLexLocalCatalogFallback {
  catalogVersion: string;
  verificationStatus: CatalogVerificationStatus;
  lastUpdated: string;
  ruleCount: number;
}

export interface EurLexRssCheckResult {
  sourceMode: EurLexSourceMode;
  checkedAt: string;
  feedUrl: string;
  feedTitle: string | null;
  feedPubDate: string | null;
  totalItemsScanned: number;
  deduplicatedCount: number;
  relevantCount: number;
  items: EurLexRelevantItem[];
  alerts: RegulatoryAlertDto[];
  autoRulesCreated: 0;
  summary: string;
  summaryMode: 'LIVE' | 'REPLAY' | 'DETERMINISTIC';
  localCatalogFallback: EurLexLocalCatalogFallback;
  fallbackReason?: string;
}

export interface EurLexSummarizeInput {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
}

export interface CheckEurLexRssOptions {
  feedUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  catalogMetadata?: RegulatoryCatalogMetadata;
  summarize?: (input: EurLexSummarizeInput) => Promise<{ text: string; mode: 'LIVE' | 'REPLAY' }>;
}

const UNSAFE_XML_DECLARATION_RE = /<!(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST)\b/i;
const CELEX_ID_RE = /\bCELEX[:\s]+([A-Z0-9()_-]{5,40})/i;
const URL_CELEX_PARAM_RE = /[?&]uri=CELEX:([A-Z0-9()_%-]{5,60})/i;

interface RelevancePattern {
  topic: EurLexRelevanceTopic;
  label: string;
  regex: RegExp;
}

const RELEVANCE_PATTERNS: readonly RelevancePattern[] = [
  // Steel / CN 7208
  { topic: 'STEEL_CN7208', label: 'CN 72083800', regex: /\b7208\s*38\s*00\b|\b7208\s*38\b/i },
  { topic: 'STEEL_CN7208', label: 'CN 7208', regex: /\b(?:cn|tariff|heading|subheading)?\s*7208\b/i },
  { topic: 'STEEL_CN7208', label: 'hot-rolled steel', regex: /\bhot[- ]rolled\b.*\bsteel\b|\bsteel\b.*\bhot[- ]rolled\b/i },
  { topic: 'STEEL_CN7208', label: 'flat-rolled steel', regex: /\bflat[- ]rolled\b.*\b(?:iron|steel)\b/i },
  { topic: 'STEEL_CN7208', label: 'iron and steel', regex: /\biron\s+(?:and|or)\s+steel\b/i },
  { topic: 'STEEL_CN7208', label: 'melt and pour', regex: /\bmelt[- ]and[- ]pour\b/i },
  { topic: 'STEEL_CN7208', label: 'steel products', regex: /\bsteel\s+(?:products?|imports?|coils?|sheets?|strip|mills?|safeguard|quotas?)\b/i },

  // Trade defense & steel safeguards
  { topic: 'TRADE_DEFENSE_SAFEGUARDS', label: 'Regulation 2019/159', regex: /\b2019\/159\b/i },
  { topic: 'TRADE_DEFENSE_SAFEGUARDS', label: 'Regulation 2026/1384', regex: /\b2026\/1384\b/i },
  { topic: 'TRADE_DEFENSE_SAFEGUARDS', label: 'steel safeguard', regex: /\bsafeguard\b.*\b(?:steel|iron|tariff|quota)\b|\b(?:steel|iron)\b.*\bsafeguard\b/i },
  { topic: 'TRADE_DEFENSE_SAFEGUARDS', label: 'tariff-rate quota', regex: /\btariff[- ]rate\s+quotas?\b|\btariff\s+quotas?\b.*\b(?:steel|iron|metal)\b/i },
  { topic: 'TRADE_DEFENSE_SAFEGUARDS', label: 'anti-dumping/countervailing steel', regex: /\b(?:anti[- ]dumping|countervailing)\b.*\b(?:steel|iron|7208|hot[- ]rolled|flat[- ]rolled)\b/i },

  // EU sanctions affecting steel imports
  { topic: 'EU_SANCTIONS', label: 'Regulation 833/2014', regex: /\b833\/2014\b/i },
  { topic: 'EU_SANCTIONS', label: 'Article 3g sanctions', regex: /\barticle\s+3g\b.*\b(?:833\/2014|iron|steel|sanctions|restrictive)\b/i },
  { topic: 'EU_SANCTIONS', label: 'restrictive measures (steel/Russia)', regex: /\b(?:restrictive\s+measures|sanctions)\b.*\b(?:steel|iron|russia|belarus|7208|origin)\b/i },

  // CBAM
  { topic: 'CBAM', label: 'CBAM', regex: /\bcbam\b/i },
  { topic: 'CBAM', label: 'Carbon Border Adjustment Mechanism', regex: /\bcarbon\s+border\s+adjustment\b/i },
  { topic: 'CBAM', label: 'Regulation 2023/956', regex: /\b2023\/956\b/i },
  { topic: 'CBAM', label: 'Regulation 2025/2083', regex: /\b2025\/2083\b/i },
  { topic: 'CBAM', label: 'Regulation 2026/1963', regex: /\b2026\/1963\b/i },
  { topic: 'CBAM', label: 'CBAM embedded emissions', regex: /\bembedded\s+emissions\b.*\b(?:cbam|carbon|steel|iron|default\s+values?)\b/i },
];

/**
 * Decodes standard XML/HTML character entities safely without evaluating DTDs.
 */
export function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Strips CDATA wrappers, decodes entities, removes residual HTML tags, and normalizes whitespace.
 */
export function cleanXmlText(raw: string | null | undefined): string {
  if (!raw) return '';
  const withoutCdata = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  const decoded = decodeXmlEntities(withoutCdata);
  const withoutHtml = decoded.replace(/<[^>]+>/g, ' ');
  return withoutHtml.replace(/[\u00A0\s]+/g, ' ').trim();
}

/**
 * Normalizes a link URL and enforces http(s) scheme so unsafe schemes (`javascript:`, `file:`, etc.)
 * can never appear in citations or alerts.
 */
export function normalizeCitationUrl(rawUrl: string): string | null {
  const cleaned = cleanXmlText(rawUrl);
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Extracts a single child XML tag value from an element fragment, safely handling self-closing tags
 * like `<description/>` and attributes like `<guid isPermaLink="false">...</guid>`.
 */
function extractTagValue(fragment: string, tagName: string): string | null {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `<${escaped}(?:\\s[^>]*)?(?:\\/>|>([\\s\\S]*?)<\\/${escaped}>)`,
    'i',
  );
  const match = pattern.exec(fragment);
  if (!match) return null;
  return match[1] ?? '';
}

export function extractCelexId(title: string, link: string, guid: string): string | null {
  const fromTitle = CELEX_ID_RE.exec(title)?.[1];
  if (fromTitle) return fromTitle.replace(/:$/, '').toUpperCase();

  for (const candidate of [link, guid]) {
    const fromParam = URL_CELEX_PARAM_RE.exec(candidate)?.[1];
    if (fromParam) {
      try {
        return decodeURIComponent(fromParam).toUpperCase();
      } catch {
        return fromParam.toUpperCase();
      }
    }
    const fromText = CELEX_ID_RE.exec(candidate)?.[1];
    if (fromText) return fromText.toUpperCase();
  }
  return null;
}

function parsePubDateToIso(pubDate: string | null): string | null {
  if (!pubDate) return null;
  const ms = Date.parse(pubDate);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

export interface ParsedEurLexFeed {
  feedTitle: string | null;
  feedPubDate: string | null;
  items: EurLexRssItem[];
}

/**
 * Safe minimal RSS 2.0 XML parser tailored for EUR-Lex Official Journal feeds.
 * - Rejects DTD/ENTITY declarations (XXE prevention).
 * - Rejects oversized payloads and non-RSS documents.
 * - Requires zero external XML libraries.
 */
export function parseEurLexRssXml(xml: string): ParsedEurLexFeed {
  if (typeof xml !== 'string' || xml.trim().length === 0) {
    throw new Error('EURLEX_XML_EMPTY: RSS feed response body is empty');
  }
  if (Buffer.byteLength(xml, 'utf8') > MAX_EURLEX_XML_BYTES) {
    throw new Error(`EURLEX_XML_TOO_LARGE: RSS payload exceeds ${MAX_EURLEX_XML_BYTES} bytes`);
  }
  if (UNSAFE_XML_DECLARATION_RE.test(xml)) {
    throw new Error('EURLEX_XML_UNSAFE_DTD: DTD/ENTITY declarations are rejected for XXE safety');
  }

  const channelMatch = /<channel(?:\s[^>]*)?>([\s\S]*?)<\/channel>/i.exec(xml);
  if (!channelMatch) {
    throw new Error('EURLEX_XML_MALFORMED: missing <channel>...</channel> RSS structure');
  }

  const channelBody = channelMatch[1] ?? '';
  const firstItemIdx = channelBody.search(/<item(?:\s[^>]*)?>/i);
  const channelHeader = firstItemIdx >= 0 ? channelBody.slice(0, firstItemIdx) : channelBody;

  const feedTitle = cleanXmlText(extractTagValue(channelHeader, 'title')) || null;
  const feedPubDate = cleanXmlText(extractTagValue(channelHeader, 'pubDate')) || null;

  const itemRegex = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;
  const items: EurLexRssItem[] = [];
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(channelBody)) !== null) {
    const fragment = match[1] ?? '';
    const title = cleanXmlText(extractTagValue(fragment, 'title'));
    const rawLink = extractTagValue(fragment, 'link') ?? '';
    const normalizedLink = normalizeCitationUrl(rawLink);
    const rawGuid = cleanXmlText(extractTagValue(fragment, 'guid'));
    const description = cleanXmlText(extractTagValue(fragment, 'description'));
    const pubDate = cleanXmlText(extractTagValue(fragment, 'pubDate')) || null;
    const category = cleanXmlText(extractTagValue(fragment, 'category')) || null;
    const creator = cleanXmlText(extractTagValue(fragment, 'dc:creator')) || null;

    if (!title || !normalizedLink) {
      continue;
    }

    const guid = rawGuid || normalizedLink;
    const celexId = extractCelexId(title, normalizedLink, guid);

    items.push({
      title,
      link: normalizedLink,
      guid,
      celexId,
      pubDate,
      publishedIso: parsePubDateToIso(pubDate),
      description,
      category,
      creator,
    });
  }

  return { feedTitle, feedPubDate, items };
}

/**
 * Deduplicates parsed EUR-Lex RSS items by CELEX ID (highest confidence), normalized link, or GUID.
 */
export function deduplicateEurLexItems(items: readonly EurLexRssItem[]): EurLexRssItem[] {
  const seenCelex = new Set<string>();
  const seenLinks = new Set<string>();
  const seenGuids = new Set<string>();
  const unique: EurLexRssItem[] = [];

  for (const item of items) {
    const celexKey = item.celexId ? item.celexId.toUpperCase() : null;
    const linkKey = item.link.toLowerCase();
    const guidKey = item.guid.toLowerCase();

    if (
      (celexKey && seenCelex.has(celexKey)) ||
      seenLinks.has(linkKey) ||
      seenGuids.has(guidKey)
    ) {
      continue;
    }

    if (celexKey) seenCelex.add(celexKey);
    seenLinks.add(linkKey);
    seenGuids.add(guidKey);
    unique.push(item);
  }

  return unique;
}

/**
 * Deterministically evaluates whether an EUR-Lex publication is relevant to CN 7208 steel,
 * trade defense/safeguards, EU sanctions (833/2014), or CBAM (2023/956, 2025/2083).
 */
export function filterRelevantEurLexItems(items: readonly EurLexRssItem[]): EurLexRelevantItem[] {
  const relevant: EurLexRelevantItem[] = [];

  for (const item of items) {
    const corpus = `${item.title}\n${item.description}\n${item.category ?? ''}\n${item.creator ?? ''}`;
    const topics = new Set<EurLexRelevanceTopic>();
    const keywords: string[] = [];

    for (const rule of RELEVANCE_PATTERNS) {
      if (rule.regex.test(corpus)) {
        topics.add(rule.topic);
        if (!keywords.includes(rule.label)) {
          keywords.push(rule.label);
        }
      }
    }

    if (topics.size > 0) {
      relevant.push({
        ...item,
        matchedTopics: [...topics],
        matchedKeywords: keywords,
      });
    }
  }

  return relevant;
}

function stableAlertSlug(item: EurLexRelevantItem): string {
  if (item.celexId) {
    return item.celexId.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 48);
  }
  return createHash('sha256').update(item.link).digest('hex').slice(0, 12);
}

/**
 * Converts relevant unreviewed EUR-Lex RSS publications into read-only `REVIEW_REQUIRED`
 * regulatory alerts. NEVER synthesizes or mutates executable compliance rules.
 */
export function buildUnreviewedEurLexAlerts(
  relevantItems: readonly EurLexRelevantItem[],
  checkedAtIso: string,
): RegulatoryAlertDto[] {
  return relevantItems.map((item) => {
    const slug = stableAlertSlug(item);
    const effectiveDate = item.publishedIso ? item.publishedIso.slice(0, 10) : checkedAtIso.slice(0, 10);
    const topicLabel = item.matchedTopics.join(', ');
    const regulationLabel = item.celexId
      ? `${item.celexId} — ${item.title.replace(/^CELEX:[^:\s]+:\s*/i, '').slice(0, 140)}`
      : item.title.slice(0, 160);

    return {
      alertId: `eurlex-rss-${slug}`,
      ruleId: `eurlex-unreviewed-${slug}`,
      regulationId: regulationLabel,
      articleRef: `EUR-Lex OJ L RSS (${topicLabel})`,
      effectiveDate,
      sourceUrl: item.link,
      affectedOfferIds: [],
      affectedSupplierIds: [],
      missingRequirement:
        'Unreviewed Official Journal publication — human legal & compliance catalog review required before any binding rule update.',
      agentAction:
        'Detected via manual EUR-Lex RSS check and flagged as REVIEW_REQUIRED. No executable compliance rule was auto-created or modified.',
      resolutionStatus: 'REVIEW_REQUIRED',
      eligibilityImpact: `Matched topics: ${item.matchedKeywords.join(', ')}. Review applicability to CN 7208 / EU steel procurement.`,
      simulated: false,
      verificationStatus: 'UNVERIFIED_DEV_STUB',
      createdAt: checkedAtIso,
    };
  });
}

function resolveLocalCatalogFallback(
  provided?: RegulatoryCatalogMetadata,
): EurLexLocalCatalogFallback {
  if (provided) {
    return {
      catalogVersion: provided.catalogVersion,
      verificationStatus: provided.verificationStatus,
      lastUpdated: provided.lastUpdated,
      ruleCount: provided.verifiedRuleCount + provided.unverifiedRuleCount,
    };
  }
  const catalog = loadRegulatoryCatalog();
  const meta = buildCatalogMetadata(catalog);
  return {
    catalogVersion: meta.catalogVersion,
    verificationStatus: meta.verificationStatus,
    lastUpdated: meta.lastUpdated,
    ruleCount: catalog.rules.length,
  };
}

function buildDeterministicSummary(
  sourceMode: EurLexSourceMode,
  totalScanned: number,
  relevantItems: readonly EurLexRelevantItem[],
  localFallback: EurLexLocalCatalogFallback,
  fallbackReason?: string,
): string {
  if (sourceMode === 'FALLBACK_LOCAL_CATALOG') {
    return `Live EUR-Lex RSS check unavailable (${fallbackReason ?? 'fetch failed'}). Safely using local compliance catalog ${localFallback.catalogVersion} (${localFallback.ruleCount} rules, ${localFallback.verificationStatus}).`;
  }
  if (relevantItems.length === 0) {
    return `Checked live EUR-Lex Official Journal L RSS (${totalScanned} publication(s) scanned): no new steel (CN 7208), trade defense, sanctions (833/2014), or CBAM items detected. Local catalog ${localFallback.catalogVersion} remains active.`;
  }
  const refs = relevantItems
    .slice(0, 3)
    .map((item) => `${item.celexId ?? 'OJ-L'} [${item.matchedTopics.join('/')}]`)
    .join('; ');
  const extra = relevantItems.length > 3 ? ` (+${relevantItems.length - 3} more)` : '';
  return `Checked live EUR-Lex Official Journal L RSS (${totalScanned} scanned): ${relevantItems.length} relevant publication(s) flagged for REVIEW_REQUIRED (${refs}${extra}). Zero executable rules auto-created; human review required.`;
}

function formatErrorReason(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return `EUR-Lex RSS request timed out (${err.message || err.name})`;
    }
    return err.message;
  }
  return String(err);
}

/**
 * Performs a single manual, bounded-timeout EUR-Lex RSS update check with automatic safe fallback
 * to the local compliance catalog on any transport, HTTP, timeout, or XML safety failure.
 */
export async function checkEurLexRssUpdates(
  options: CheckEurLexRssOptions = {},
): Promise<EurLexRssCheckResult> {
  const feedUrl = options.feedUrl ?? EURLEX_OJ_L_RSS_URL;
  const timeoutMs = Math.max(100, Math.min(options.timeoutMs ?? DEFAULT_EURLEX_TIMEOUT_MS, 15_000));
  const fetchImpl = options.fetchImpl ?? fetch;
  const checkedAt = (options.now?.() ?? new Date()).toISOString();
  const localCatalogFallback = resolveLocalCatalogFallback(options.catalogMetadata);

  const fallbackResult = (fallbackReason: string): EurLexRssCheckResult => ({
    sourceMode: 'FALLBACK_LOCAL_CATALOG',
    checkedAt,
    feedUrl,
    feedTitle: null,
    feedPubDate: null,
    totalItemsScanned: 0,
    deduplicatedCount: 0,
    relevantCount: 0,
    items: [],
    alerts: [],
    autoRulesCreated: 0,
    summary: buildDeterministicSummary('FALLBACK_LOCAL_CATALOG', 0, [], localCatalogFallback, fallbackReason),
    summaryMode: 'DETERMINISTIC',
    localCatalogFallback,
    fallbackReason,
  });

  let xmlText: string;
  try {
    const response = await fetchImpl(feedUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.1',
        'User-Agent': 'CarbonClear-Continuum/1.0 (+manual-eurlex-rss-check)',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return fallbackResult(`EUR-Lex RSS returned HTTP ${response.status} ${response.statusText}`.trim());
    }

    xmlText = await response.text();
  } catch (err) {
    return fallbackResult(formatErrorReason(err));
  }

  let parsed: ParsedEurLexFeed;
  try {
    parsed = parseEurLexRssXml(xmlText);
  } catch (err) {
    return fallbackResult(formatErrorReason(err));
  }

  const deduped = deduplicateEurLexItems(parsed.items);
  const relevantItems = filterRelevantEurLexItems(deduped);
  const alerts = buildUnreviewedEurLexAlerts(relevantItems, checkedAt);

  let summary = buildDeterministicSummary(
    'LIVE_EURLEX_RSS',
    deduped.length,
    relevantItems,
    localCatalogFallback,
  );
  let summaryMode: 'LIVE' | 'REPLAY' | 'DETERMINISTIC' = 'DETERMINISTIC';

  if (relevantItems.length > 0 && options.summarize) {
    try {
      const compactList = relevantItems
        .slice(0, 5)
        .map(
          (item, idx) =>
            `${idx + 1}. ${item.celexId ?? 'NO-CELEX'} | ${item.pubDate ?? 'unknown date'} | Topics: ${item.matchedTopics.join(', ')} | Title: ${item.title} | URL: ${item.link}`,
        )
        .join('\n');

      const llmRes = await options.summarize({
        systemPrompt:
          'You are a read-only EU trade compliance analyst for CarbonClear/Continuum. Summarize only the provided EUR-Lex RSS items in 2 concise sentences. State explicitly that these are unreviewed publications requiring human compliance review and that no executable rules were auto-created. Never invent facts, articles, or legal advice.',
        userPrompt: `Live EUR-Lex Official Journal L RSS check (${checkedAt}) found ${relevantItems.length} relevant item(s) out of ${deduped.length} scanned:\n${compactList}`,
        temperature: 0,
        maxOutputTokens: 220,
        timeoutMs: 5_000,
      });

      const trimmed = llmRes.text.trim();
      if (trimmed.length > 0) {
        summary = trimmed;
        summaryMode = llmRes.mode;
      }
    } catch {
      // Optional read-only summary never breaks the check; keep deterministic summary.
    }
  }

  return {
    sourceMode: 'LIVE_EURLEX_RSS',
    checkedAt,
    feedUrl,
    feedTitle: parsed.feedTitle,
    feedPubDate: parsed.feedPubDate,
    totalItemsScanned: parsed.items.length,
    deduplicatedCount: deduped.length,
    relevantCount: relevantItems.length,
    items: relevantItems,
    alerts,
    autoRulesCreated: 0,
    summary,
    summaryMode,
    localCatalogFallback,
  };
}
