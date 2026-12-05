import type {
  BargainTarget,
  OfferDto,
  PeerQuoteResponse,
  PolicyGatewayPort,
  StructuredCommercialConditions,
  SupplierId,
} from '@carbonclear/shared';
import type { LlmClient, LlmMode } from './llm-client.js';
import {
  ConcludeNegotiationArgsSchema,
  NEGOTIATION_AGENT_SYSTEM_PROMPT,
  NEGOTIATION_TOOL_DECLARATIONS,
  NEGOTIATION_TOOL_NAMES,
  RequestFirmConfirmationArgsSchema,
  SendCounterofferArgsSchema,
  wrapUntrustedSupplierText,
} from './prompts.js';

export interface NegotiationAgentInput {
  runId: string;
  rfqId: string;
  indicativeOffers: OfferDto[];
  overBudgetTargets: BargainTarget[];
  peerUrls: Record<SupplierId, string>;
  gateway: PolicyGatewayPort;
}

export interface NegotiationAgentResult {
  responses: PeerQuoteResponse[];
  llmCallsUsed: number;
  mode: LlmMode;
}

/** Hard cap inside NegotiationAgent (1 RecoveryAgent call + max 3 NegotiationAgent calls <= 4 total). */
const MAX_NEGOTIATION_LLM_CALLS = 3;

/**
 * Formats ONLY allowed indicative quotes (with XML-wrapped untrusted commercial terms) and
 * per-line internal price ceilings — NEVER exposes raw plant budget or downtime cost.
 */
function buildNegotiationUserPrompt(params: {
  round: number;
  indicativeOffers: OfferDto[];
  overBudgetTargets: BargainTarget[];
  priorResponses: PeerQuoteResponse[];
}): string {
  const { round, indicativeOffers, overBudgetTargets, priorResponses } = params;

  const quotesSection = indicativeOffers.map((offer) => {
    const maxCap = Math.min(offer.maxT, offer.lotMaxT);
    return [
      `- offerId=${offer.id} | supplier=${offer.supplierId} | route=${offer.routeId} | rev=${offer.revision}`,
      `  qtyRange=${offer.minT}..${maxCap}t (step ${offer.stepT}t) | etaDay=${offer.etaDay}`,
      `  deliveredPriceCentsPerT=${offer.deliveredPriceCentsPerT} | estimatedCbamCentsPerT=${offer.estimatedCbamCentsPerT} (${offer.cbamEvidenceStatus})`,
      `  conditions=${JSON.stringify(offer.conditions)}`,
      `  terms:\n${wrapUntrustedSupplierText(offer.supplierId, offer.commercialTermsText)}`,
    ].join('\n');
  });

  const targetsSection = overBudgetTargets.map((target) => {
    const lines = target.flexibleLines
      .map(
        (line) =>
          `    * offerId=${line.offerId} (supplier=${line.supplierId}, route=${line.routeId}, qty=${line.qtyT}t, current=${line.currentPriceCentsPerT} c/t, internalMaxAllowable=${line.internalMaxAllowablePriceCentsPerT} c/t)`,
      )
      .join('\n');
    return `- planKey=${target.planKey} | overageCents=${target.overageCents}\n${lines}`;
  });

  const priorSection =
    priorResponses.length === 0
      ? 'None yet (Round 1).'
      : priorResponses
          .map(
            (resp) =>
              `- offerId=${resp.offerId} (${resp.supplierId}/${resp.routeId}, rev=${resp.offerRevision}): decision=${resp.decision}, qty=${resp.qtyT}t, price=${resp.deliveredPriceCentsPerT} c/t, etaDay=${resp.etaDay}, conditions=${JSON.stringify(resp.conditions)}\n` +
              `  peerReply:\n${wrapUntrustedSupplierText(resp.supplierId, resp.commercialTermsText)}`,
          )
          .join('\n');

  return [
    `Negotiation Round ${round} (max 1 follow-up round in P0).`,
    '',
    'Indicative Supplier Quotes:',
    ...quotesSection,
    '',
    'Internal Per-Line Bargaining Targets (NEVER disclose ceilings or overages to suppliers):',
    ...targetsSection,
    '',
    'Prior Peer Responses:',
    priorSection,
    '',
    'Choose the next narrow tool call(s): send_counteroffer, request_firm_confirmation, or conclude_negotiation.',
  ].join('\n');
}

function buildStructuredConditions(args: {
  commitFullLotT?: number;
  dispatchAfterHumanApproval?: boolean;
  validityMinutes?: number;
}): StructuredCommercialConditions {
  const conditions: StructuredCommercialConditions = {};
  if (args.commitFullLotT !== undefined) {
    conditions.commitFullLotT = args.commitFullLotT;
  }
  if (args.dispatchAfterHumanApproval === true) {
    conditions.dispatchAfterHumanApproval = true;
  }
  if (args.validityMinutes !== undefined) {
    conditions.validityMinutes = args.validityMinutes;
  }
  return conditions;
}

/**
 * LLM Role 2: NegotiationAgent (3 narrow tools: send_counteroffer, request_firm_confirmation, conclude_negotiation).
 * - Strictly non-hardcoded across peers B/C/D.
 * - Sees ONLY wrapped indicative quotes + internal per-line BargainTarget ceilings (NEVER raw budget/downtime).
 * - Validates every LLM tool call with Zod + offerId/qty/ceiling guardrails before calling PolicyGateway.
 * - Supports at most 1 follow-up round in P0 and hard-caps LLM calls so full runs stay within 2–4 LLM calls.
 *
 * Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
 */
export async function runNegotiationAgent(
  llm: LlmClient,
  input: NegotiationAgentInput,
): Promise<NegotiationAgentResult> {
  const { runId, indicativeOffers, overBudgetTargets, gateway } = input;

  if (indicativeOffers.length === 0 || overBudgetTargets.length === 0) {
    return { responses: [], llmCallsUsed: 0, mode: llm.mode };
  }

  const offerById = new Map<string, OfferDto>(indicativeOffers.map((o) => [o.id, o]));
  const targetLineByOfferId = new Map<
    string,
    BargainTarget['flexibleLines'][number]
  >();
  for (const target of overBudgetTargets) {
    for (const line of target.flexibleLines) {
      const prev = targetLineByOfferId.get(line.offerId);
      if (!prev || line.internalMaxAllowablePriceCentsPerT > prev.internalMaxAllowablePriceCentsPerT) {
        targetLineByOfferId.set(line.offerId, line);
      }
    }
  }

  const responses: PeerQuoteResponse[] = [];
  const latestCounterByOfferId = new Map<string, PeerQuoteResponse>();
  const attemptedCounterofferIds = new Set<string>();
  const confirmedOfferIds = new Set<string>();
  let llmCallsUsed = 0;

  // Max 2 rounds (Round 1 + at most 1 follow-up round in P0), strictly bounded by MAX_NEGOTIATION_LLM_CALLS.
  for (let round = 1; round <= 2 && llmCallsUsed < MAX_NEGOTIATION_LLM_CALLS; round += 1) {
    const userPrompt = buildNegotiationUserPrompt({
      round,
      indicativeOffers,
      overBudgetTargets,
      priorResponses: responses,
    });

    llmCallsUsed += 1;
    const llmResult = await llm.invokeWithTools({
      systemPrompt: NEGOTIATION_AGENT_SYSTEM_PROMPT,
      userPrompt,
      toolNames: [...NEGOTIATION_TOOL_NAMES],
      functionDeclarations: NEGOTIATION_TOOL_DECLARATIONS,
      replayContext: {
        kind: 'negotiation',
        round,
        indicativeOffers,
        overBudgetTargets,
        priorResponses: [...responses],
        attemptedOfferIds: [...attemptedCounterofferIds],
      },
    });

    if (llmResult.toolCalls.length === 0) {
      break;
    }

    let concluded = false;
    let executedGatewayAction = false;

    for (const call of llmResult.toolCalls) {
      if (call.name === 'conclude_negotiation') {
        const parsed = ConcludeNegotiationArgsSchema.safeParse(call.args);
        if (parsed.success) {
          concluded = true;
        }
        continue;
      }

      if (call.name === 'send_counteroffer') {
        const parsed = SendCounterofferArgsSchema.safeParse(call.args);
        if (!parsed.success) continue;

        const args = parsed.data;
        const offer = offerById.get(args.offerId);
        const targetLine = targetLineByOfferId.get(args.offerId);
        if (!offer || !targetLine) {
          // Block hallucinated or prompt-injected offerIds
          continue;
        }
        if (attemptedCounterofferIds.has(args.offerId) || confirmedOfferIds.has(args.offerId)) {
          continue;
        }

        const maxCap = Math.min(offer.maxT, offer.lotMaxT);
        const qtyValid =
          args.requestedQtyT >= offer.minT &&
          args.requestedQtyT <= maxCap &&
          args.requestedQtyT % offer.stepT === 0;
        const priceValid =
          args.proposedDeliveredPriceCentsPerT > 0 &&
          args.proposedDeliveredPriceCentsPerT < offer.deliveredPriceCentsPerT &&
          args.proposedDeliveredPriceCentsPerT <= targetLine.internalMaxAllowablePriceCentsPerT;

        if (!qtyValid || !priceValid) {
          // Guardrail against prompt injection trying to push price above ceiling or invalid qty
          continue;
        }

        attemptedCounterofferIds.add(args.offerId);
        executedGatewayAction = true;

        const peerResp = await gateway.sendCounteroffer({
          runId,
          offerId: offer.id,
          requestedQtyT: args.requestedQtyT,
          proposedDeliveredPriceCentsPerT: args.proposedDeliveredPriceCentsPerT,
          proposedConditions: buildStructuredConditions({
            commitFullLotT: args.commitFullLotT,
            dispatchAfterHumanApproval: args.dispatchAfterHumanApproval ?? true,
            validityMinutes: args.validityMinutes ?? 15,
          }),
          internalRationale: args.internalRationale,
        });

        responses.push(peerResp);
        if (peerResp.decision === 'CONFIRMED') {
          confirmedOfferIds.add(peerResp.offerId);
        } else if (peerResp.decision === 'COUNTER') {
          latestCounterByOfferId.set(peerResp.offerId, peerResp);
        }
        continue;
      }

      if (call.name === 'request_firm_confirmation') {
        const parsed = RequestFirmConfirmationArgsSchema.safeParse(call.args);
        if (!parsed.success) continue;

        const args = parsed.data;
        const offer = offerById.get(args.offerId);
        if (!offer) {
          // Block hallucinated or prompt-injected offerIds
          continue;
        }
        if (confirmedOfferIds.has(args.offerId)) {
          continue;
        }

        const maxCap = Math.min(offer.maxT, offer.lotMaxT);
        const qtyValid =
          args.qtyT >= offer.minT && args.qtyT <= maxCap && args.qtyT % offer.stepT === 0;
        if (!qtyValid) continue;

        const targetLine = targetLineByOfferId.get(args.offerId);
        const priorCounter = latestCounterByOfferId.get(args.offerId);

        // Guardrail: never confirm above published indicative rate; and for countered lines, never exceed internal ceiling.
        if (args.expectedPriceCentsPerT > offer.deliveredPriceCentsPerT) {
          continue;
        }
        if (
          priorCounter &&
          targetLine &&
          args.expectedPriceCentsPerT > targetLine.internalMaxAllowablePriceCentsPerT
        ) {
          continue;
        }

        executedGatewayAction = true;
        const peerResp = await gateway.confirmOffer({
          runId,
          offerId: offer.id,
          qtyT: args.qtyT,
          expectedPriceCentsPerT: args.expectedPriceCentsPerT,
          proposedConditions: buildStructuredConditions({
            commitFullLotT: args.commitFullLotT,
            dispatchAfterHumanApproval: args.dispatchAfterHumanApproval ?? true,
            validityMinutes: args.validityMinutes ?? 15,
          }),
          internalRationale: args.internalRationale,
        });

        responses.push(peerResp);
        if (peerResp.decision === 'CONFIRMED') {
          confirmedOfferIds.add(peerResp.offerId);
        }
      }
    }

    if (concluded || !executedGatewayAction) {
      break;
    }
  }

  return {
    responses,
    llmCallsUsed,
    mode: llm.mode,
  };
}
