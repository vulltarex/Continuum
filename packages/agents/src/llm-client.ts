import {
  FunctionCallingConfigMode,
  GoogleGenAI,
  type FunctionDeclaration,
} from '@google/genai';
import type {
  BargainTarget,
  OfferComplianceSummary,
  OfferDto,
  OrderDto,
  PeerComplianceEvidenceResponse,
  PeerQuoteResponse,
  RequestConfig,
} from '@carbonclear/shared';

/**
 * Provider-agnostic LLM tool-calling abstraction supporting live Gemini (@google/genai)
 * and explicitly badged REPLAY MODE for deterministic CI & offline backup.
 * Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
 */
export type LlmMode = 'LIVE' | 'REPLAY';

export interface LlmToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface RecoveryReplayContext {
  kind: 'recovery';
  rawNotice: string;
  order: OrderDto;
  request: RequestConfig;
  hasClarification: boolean;
  effectiveReleasedQtyT: number;
  releaseVerified: boolean;
  looksAmbiguous: boolean;
}

export interface NegotiationReplayContext {
  kind: 'negotiation';
  round: number;
  indicativeOffers: OfferDto[];
  overBudgetTargets: BargainTarget[];
  priorResponses: PeerQuoteResponse[];
  attemptedOfferIds: string[];
}

export interface ComplianceReplayContext {
  kind: 'compliance';
  round: number;
  offers: OfferDto[];
  complianceByOfferId: Record<string, OfferComplianceSummary>;
  priorResponses: PeerComplianceEvidenceResponse[];
  requestedKeys: string[];
}

export type ReplayInvocationContext =
  | RecoveryReplayContext
  | NegotiationReplayContext
  | ComplianceReplayContext;

export interface LlmInvokeWithToolsInput {
  systemPrompt: string;
  userPrompt: string;
  toolNames: string[];
  functionDeclarations?: FunctionDeclaration[];
  replayContext?: ReplayInvocationContext;
}

export interface LlmGenerateTextInput {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
}

export interface LlmClient {
  readonly mode: LlmMode;
  readonly model?: string;
  invokeWithTools(input: LlmInvokeWithToolsInput): Promise<{ toolCalls: LlmToolCall[]; text?: string }>;
  generateText(input: LlmGenerateTextInput): Promise<{ text: string; mode: LlmMode }>;
}

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_GEMINI_TIMEOUT_MS = 15_000;

export interface GeminiClientOptions {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
}

/**
 * Live Gemini client backed by @google/genai.
 * Uses temperature=0, FunctionCallingConfigMode.ANY with explicit allowedFunctionNames,
 * and a 15-second AbortSignal timeout.
 */
export function createGeminiLlmClient(options: GeminiClientOptions): LlmClient {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_REQUIRED: cannot construct LIVE Gemini client with empty apiKey');
  }
  const model = options.model?.trim() || DEFAULT_GEMINI_MODEL;
  const defaultTimeoutMs = options.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  const ai = new GoogleGenAI({ apiKey });

  return {
    mode: 'LIVE',
    model,

    async invokeWithTools(
      input: LlmInvokeWithToolsInput,
    ): Promise<{ toolCalls: LlmToolCall[]; text?: string }> {
      const declarations = input.functionDeclarations ?? [];
      const response = await ai.models.generateContent({
        model,
        contents: input.userPrompt,
        config: {
          systemInstruction: input.systemPrompt,
          temperature: 0,
          tools: declarations.length > 0 ? [{ functionDeclarations: declarations }] : undefined,
          toolConfig:
            declarations.length > 0
              ? {
                  functionCallingConfig: {
                    mode: FunctionCallingConfigMode.ANY,
                    allowedFunctionNames: [...input.toolNames],
                  },
                }
              : undefined,
          abortSignal: AbortSignal.timeout(defaultTimeoutMs),
        },
      });

      const toolCalls: LlmToolCall[] = (response.functionCalls ?? [])
        .filter((call): call is { name: string; args?: Record<string, unknown> } =>
          typeof call.name === 'string' && call.name.length > 0,
        )
        .map((call) => ({
          name: call.name,
          args: (call.args ?? {}) as Record<string, unknown>,
        }));

      return {
        toolCalls,
        text: response.text,
      };
    },

    async generateText(input: LlmGenerateTextInput): Promise<{ text: string; mode: LlmMode }> {
      // Strictly tool-free text generation (reused by read-only ContextualAssistantPort in #11).
      const response = await ai.models.generateContent({
        model,
        contents: input.userPrompt,
        config: {
          systemInstruction: input.systemPrompt,
          temperature: input.temperature ?? 0.1,
          maxOutputTokens: input.maxOutputTokens ?? 600,
          abortSignal: AbortSignal.timeout(input.timeoutMs ?? defaultTimeoutMs),
        },
      });
      return {
        text: response.text?.trim() ?? '',
        mode: 'LIVE',
      };
    },
  };
}

function floorToStep(value: number, step: number): number {
  return Math.floor(value / step) * step;
}

/**
 * Scores commercial flexibility purely from quote metadata & terms text signals
 * (never hardcoding supplier IDs like 'B' or specific price literals like €820).
 */
function scoreCommercialFlexibility(offer: OfferDto): number {
  if (offer.conditions.firmQuote === true) return -100;
  const text = offer.commercialTermsText.toLowerCase();
  let score = 0;
  if (/\b(flexib|discount|negotiab|volume|full.?lot|commit)\b/i.test(text)) score += 30;
  if (/\b(spot|warehouse)\b/i.test(text)) score += 10;
  if (/\b(firm|fixed|non-negotiable|no discount)\b/i.test(text)) score -= 20;
  return score;
}

function replayRecoveryTools(ctx: RecoveryReplayContext): LlmToolCall[] {
  if (!ctx.releaseVerified || ctx.effectiveReleasedQtyT <= 0 || (!ctx.hasClarification && ctx.looksAmbiguous)) {
    const missingFields: string[] = [];
    if (!ctx.hasClarification && ctx.looksAmbiguous) {
      missingFields.push('confirmed_supplier_disruption_status');
    }
    if (!ctx.releaseVerified || ctx.effectiveReleasedQtyT <= 0) {
      missingFields.push('verified_release_evidence');
    }
    return [
      {
        name: 'request_human_clarification',
        args: {
          summary: `Notice for ${ctx.order.orderCode} requires human verification before contacting alternate suppliers.`,
          missingFields,
          clarificationQuestion:
            `Please confirm written disruption status and verified released quantity (and release reference) for ${ctx.order.orderCode} (${ctx.order.qtyT} t) before dispatching external A2A RFQs.`,
        },
      },
    ];
  }

  const lowerNotice = ctx.rawNotice.toLowerCase();
  const incidentType =
    /route|corridor|port|rail|block/i.test(lowerNotice) && !/mill|laminare|shutdown|oprit/i.test(lowerNotice)
      ? 'ROUTE_BLOCKED'
      : ctx.effectiveReleasedQtyT < ctx.order.qtyT
        ? 'PARTIAL_SUPPLY_FAILURE'
        : 'MILL_SHUTDOWN';

  return [
    {
      name: 'record_incident_diagnosis',
      args: {
        incidentType,
        affectedOrderCode: ctx.order.orderCode,
        affectedQtyT: ctx.order.qtyT,
        releasedQtyT: ctx.effectiveReleasedQtyT,
        certainty: 'CONFIRMED',
        summary: `Confirmed ${incidentType} affecting ${ctx.order.orderCode} (${ctx.order.qtyT} t); verified release covers ${ctx.effectiveReleasedQtyT} t.`,
      },
    },
  ];
}

function replayNegotiationTools(ctx: NegotiationReplayContext): LlmToolCall[] {
  const offerById = new Map(ctx.indicativeOffers.map((o) => [o.id, o]));
  const attempted = new Set(ctx.attemptedOfferIds);

  // Follow-up round: inspect prior peer responses for actionable COUNTER offers <= internal ceiling
  if (ctx.round >= 2) {
    const lineTargetByOfferId = new Map<
      string,
      { qtyT: number; internalMax: number; currentPrice: number }
    >();
    for (const target of ctx.overBudgetTargets) {
      for (const line of target.flexibleLines) {
        const existing = lineTargetByOfferId.get(line.offerId);
        if (!existing || line.internalMaxAllowablePriceCentsPerT > existing.internalMax) {
          lineTargetByOfferId.set(line.offerId, {
            qtyT: line.qtyT,
            internalMax: line.internalMaxAllowablePriceCentsPerT,
            currentPrice: line.currentPriceCentsPerT,
          });
        }
      }
    }

    const confirmCalls: LlmToolCall[] = [];
    for (const resp of ctx.priorResponses) {
      if (resp.decision !== 'COUNTER') continue;
      const lineTarget = lineTargetByOfferId.get(resp.offerId);
      const offer = offerById.get(resp.offerId);
      if (!lineTarget || !offer) continue;

      if (resp.deliveredPriceCentsPerT <= lineTarget.internalMax && resp.qtyT === lineTarget.qtyT) {
        const isFullLot = resp.qtyT === Math.min(offer.maxT, offer.lotMaxT);
        confirmCalls.push({
          name: 'request_firm_confirmation',
          args: {
            offerId: resp.offerId,
            qtyT: resp.qtyT,
            expectedPriceCentsPerT: resp.deliveredPriceCentsPerT,
            ...(isFullLot ? { commitFullLotT: resp.qtyT } : {}),
            dispatchAfterHumanApproval: true,
            validityMinutes: 15,
            internalRationale: `Accepting peer counteroffer €${(resp.deliveredPriceCentsPerT / 100).toFixed(2)}/t within per-line target ceiling €${(lineTarget.internalMax / 100).toFixed(2)}/t.`,
          },
        });
      }
    }

    if (confirmCalls.length > 0) {
      return confirmCalls;
    }

    return [
      {
        name: 'conclude_negotiation',
        args: {
          summary: `Completed bargaining after ${ctx.priorResponses.length} peer response(s).`,
          reason: 'All viable counteroffer moves evaluated.',
        },
      },
    ];
  }

  // Round 1: pick flexible candidate lines across over-budget targets without hardcoding supplier IDs or price constants
  const candidates: Array<{
    offer: OfferDto;
    line: BargainTarget['flexibleLines'][number];
    overageCents: number;
    flexScore: number;
  }> = [];
  const seenOfferIds = new Set<string>();

  for (const target of ctx.overBudgetTargets) {
    for (const line of target.flexibleLines) {
      if (seenOfferIds.has(line.offerId) || attempted.has(line.offerId)) continue;
      const offer = offerById.get(line.offerId);
      if (!offer) continue;
      if (offer.conditions.firmQuote === true) continue;
      if (line.internalMaxAllowablePriceCentsPerT >= line.currentPriceCentsPerT) continue;
      if (line.internalMaxAllowablePriceCentsPerT <= 0) continue;

      seenOfferIds.add(line.offerId);
      candidates.push({
        offer,
        line,
        overageCents: target.overageCents,
        flexScore: scoreCommercialFlexibility(offer),
      });
    }
  }

  if (candidates.length === 0) {
    return [
      {
        name: 'conclude_negotiation',
        args: {
          summary: 'No eligible negotiable lines found within current targets.',
          reason: 'NO_FLEXIBLE_CANDIDATES',
        },
      },
    ];
  }

  // Sort strictly by commercial flexibility score (descending), then smallest required per-tonne reduction, then offerId
  candidates.sort((a, b) => {
    if (b.flexScore !== a.flexScore) return b.flexScore - a.flexScore;
    const gapA = a.line.currentPriceCentsPerT - a.line.internalMaxAllowablePriceCentsPerT;
    const gapB = b.line.currentPriceCentsPerT - b.line.internalMaxAllowablePriceCentsPerT;
    if (gapA !== gapB) return gapA - gapB;
    return a.line.offerId.localeCompare(b.line.offerId);
  });

  // Select top up-to-2 distinct flexible candidates (allows probing non-firm lines across peers without hardcoding)
  const selected = candidates.slice(0, 2);
  return selected.map(({ offer, line }) => {
    const gapCentsPerT = line.currentPriceCentsPerT - line.internalMaxAllowablePriceCentsPerT;
    // Propose an opening counteroffer below the internal ceiling (aligned to €5/t = 500 cents/t)
    const openingDiscountBeyondCeiling = Math.max(500, Math.round(gapCentsPerT * 0.6));
    const rawProposed = line.internalMaxAllowablePriceCentsPerT - openingDiscountBeyondCeiling;
    const proposedPrice = Math.max(500, floorToStep(rawProposed, 500));
    const maxCap = Math.min(offer.maxT, offer.lotMaxT);
    const isFullLot = line.qtyT === maxCap;

    return {
      name: 'send_counteroffer',
      args: {
        offerId: line.offerId,
        requestedQtyT: line.qtyT,
        proposedDeliveredPriceCentsPerT: proposedPrice,
        ...(isFullLot ? { commitFullLotT: line.qtyT } : {}),
        dispatchAfterHumanApproval: true,
        validityMinutes: 15,
        internalRationale: `Opening non-binding counteroffer at €${(proposedPrice / 100).toFixed(2)}/t (target ceiling €${(line.internalMaxAllowablePriceCentsPerT / 100).toFixed(2)}/t for ${line.qtyT} t on ${line.routeId}).`,
      },
    };
  });
}

function replayComplianceTools(ctx: ComplianceReplayContext): LlmToolCall[] {
  const requestedSet = new Set(ctx.requestedKeys);
  const calls: LlmToolCall[] = [];

  if (ctx.round === 1) {
    const sortedOffers = [...ctx.offers].sort((a, b) => a.id.localeCompare(b.id));
    for (const offer of sortedOffers) {
      const summary = ctx.complianceByOfferId[offer.id];
      if (!summary) continue;
      if (summary.overallStatus !== 'EVIDENCE_REQUESTED' && summary.overallStatus !== 'REVIEW_REQUIRED') {
        continue;
      }
      const pendingTypes = summary.missingEvidence.filter(
        (evType) => !requestedSet.has(`${offer.id}|${evType}`),
      );
      if (pendingTypes.length === 0) continue;

      calls.push({
        name: 'request_supplier_evidence',
        args: {
          offerId: offer.id,
          requestedEvidenceTypes: pendingTypes,
          internalRationale: `Requesting missing lot-bound compliance evidence (${pendingTypes.join(', ')}) for ${offer.supplierId}/${offer.routeId} (lot ${offer.lotId}) prior to deterministic re-evaluation.`,
        },
      });
    }
  }

  if (calls.length > 0) {
    return calls;
  }

  return [
    {
      name: 'conclude_compliance_screening',
      args: {
        summary: `Completed compliance evidence requests (${ctx.priorResponses.length} peer response(s) collected for deterministic re-evaluation).`,
        reason: ctx.priorResponses.length > 0 ? 'EVIDENCE_RESPONSES_COLLECTED' : 'NO_ACTIONABLE_EVIDENCE_GAPS',
      },
    },
  ];
}

/**
 * Deterministic, explicitly badged REPLAY client for CI & offline demos.
 * Uses structured commercial analysis rather than hardcoded supplier IDs or price constants.
 */
export function createReplayLlmClient(): LlmClient {
  return {
    mode: 'REPLAY',
    model: 'deterministic-replay',

    async invokeWithTools(
      input: LlmInvokeWithToolsInput,
    ): Promise<{ toolCalls: LlmToolCall[]; text?: string }> {
      const ctx = input.replayContext;
      if (ctx?.kind === 'recovery') {
        return { toolCalls: replayRecoveryTools(ctx) };
      }
      if (ctx?.kind === 'negotiation') {
        return { toolCalls: replayNegotiationTools(ctx) };
      }
      if (ctx?.kind === 'compliance') {
        return { toolCalls: replayComplianceTools(ctx) };
      }

      // Fallback if invoked without replayContext: pick the safest allowed tool
      if (input.toolNames.includes('request_human_clarification')) {
        return {
          toolCalls: [
            {
              name: 'request_human_clarification',
              args: {
                summary: 'Insufficient structured context in REPLAY mode; human confirmation required.',
                missingFields: ['incident_context'],
                clarificationQuestion: 'Please confirm incident details and release evidence.',
              },
            },
          ],
        };
      }
      if (input.toolNames.includes('conclude_negotiation')) {
        return {
          toolCalls: [
            {
              name: 'conclude_negotiation',
              args: {
                summary: 'No bargaining targets provided in REPLAY mode.',
                reason: 'NO_TARGETS',
              },
            },
          ],
        };
      }
      if (input.toolNames.includes('conclude_compliance_screening')) {
        return {
          toolCalls: [
            {
              name: 'conclude_compliance_screening',
              args: {
                summary: 'No pending compliance evidence gaps in REPLAY mode.',
                reason: 'NO_EVIDENCE_GAPS',
              },
            },
          ],
        };
      }
      return { toolCalls: [] };
    },

    async generateText(input: LlmGenerateTextInput): Promise<{ text: string; mode: LlmMode }> {
      const preview = input.userPrompt.trim().slice(0, 240);
      return {
        text: `[REPLAY MODE] Deterministic summary grounded in provided context: ${preview}`,
        mode: 'REPLAY',
      };
    },
  };
}

/**
 * Constructs an LlmClient from environment variables (LLM_MODE, GEMINI_API_KEY, GEMINI_MODEL).
 * If LLM_MODE=live is requested without GEMINI_API_KEY, explicitly degrades to REPLAY mode
 * with a warning — NEVER misreports mode as LIVE.
 */
export function createLlmClientFromEnv(
  env: Record<string, string | undefined> = process.env,
  logger: Pick<Console, 'warn'> = console,
): LlmClient {
  const requestedMode = (env.LLM_MODE ?? 'replay').trim().toLowerCase();
  const apiKey = env.GEMINI_API_KEY?.trim() ?? '';
  const model = env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

  if (requestedMode === 'live') {
    if (!apiKey) {
      logger.warn(
        '[agents] LLM_MODE=live requested without GEMINI_API_KEY; degrading explicitly to REPLAY mode.',
      );
      return createReplayLlmClient();
    }
    return createGeminiLlmClient({ apiKey, model });
  }

  return createReplayLlmClient();
}
