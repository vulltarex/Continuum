import type {
  ComplianceScreeningResult,
  EvidenceType,
  OfferComplianceSummary,
  OfferDto,
  PeerComplianceEvidenceResponse,
  PolicyGatewayPort,
  RequestConfig,
} from '@carbonclear/shared';
import type { LlmClient } from './llm-client.js';
import {
  COMPLIANCE_AGENT_SYSTEM_PROMPT,
  COMPLIANCE_TOOL_DECLARATIONS,
  COMPLIANCE_TOOL_NAMES,
  ConcludeComplianceScreeningArgsSchema,
  RequestSupplierEvidenceArgsSchema,
  wrapUntrustedSupplierText,
} from './prompts.js';

export interface ComplianceAgentInput {
  runId: string;
  rfqId: string;
  request: RequestConfig;
  offers: OfferDto[];
  complianceByOfferId: Record<string, OfferComplianceSummary>;
  gateway: PolicyGatewayPort;
}

/** Hard caps to keep compliance evidence screening bounded, fast, and cost-controlled. */
const MAX_COMPLIANCE_ROUNDS = 2;
const MAX_COMPLIANCE_LLM_CALLS = 2;

function isEvidenceActionable(summary: OfferComplianceSummary | undefined): summary is OfferComplianceSummary {
  if (!summary) return false;
  return (
    (summary.overallStatus === 'EVIDENCE_REQUESTED' || summary.overallStatus === 'REVIEW_REQUIRED') &&
    summary.missingEvidence.length > 0
  );
}

function buildComplianceUserPrompt(params: {
  round: number;
  request: RequestConfig;
  offers: OfferDto[];
  complianceByOfferId: Record<string, OfferComplianceSummary>;
  priorResponses: PeerComplianceEvidenceResponse[];
}): string {
  const { round, request, offers, complianceByOfferId, priorResponses } = params;

  const offerLines = offers.map((offer) => {
    const summary = complianceByOfferId[offer.id];
    const status = summary?.overallStatus ?? 'UNRESOLVED';
    const missing = summary?.missingEvidence.join(', ') || 'none';
    return [
      `- offerId=${offer.id} | supplier=${offer.supplierId} | route=${offer.routeId} | lot=${offer.lotId} | rev=${offer.revision}`,
      `  deterministicStatus=${status} | missingEvidence=[${missing}]`,
      `  deterministicSummary=${summary?.summary ?? 'No summary available.'}`,
      `  supplierTerms:\n${wrapUntrustedSupplierText(offer.supplierId, offer.commercialTermsText)}`,
    ].join('\n');
  });

  const priorLines =
    priorResponses.length === 0
      ? 'None yet (Round 1).'
      : priorResponses
          .map(
            (resp) =>
              `- offerId=${resp.offerId} (${resp.supplierId}, lot=${resp.lotId}): decision=${resp.decision}, documents=${resp.evidenceBundle.length}\n` +
              (resp.note ? `  supplierNote:\n${wrapUntrustedSupplierText(resp.supplierId, resp.note)}` : ''),
          )
          .join('\n');

  return [
    `Compliance Evidence Screening Round ${round} of ${MAX_COMPLIANCE_ROUNDS} for CN ${request.cnCode}.`,
    'Remember: NEVER decide PASS/BLOCKED yourself. Only request missing evidence for EVIDENCE_REQUESTED / REVIEW_REQUIRED offers, or conclude screening.',
    '',
    'Deterministic Screening Summary by Offer:',
    ...offerLines,
    '',
    'Prior A2A Evidence Responses:',
    priorLines,
    '',
    'Select narrow tool call(s): request_supplier_evidence or conclude_compliance_screening.',
  ].join('\n');
}

/**
 * Bounded LLM ComplianceAgent (max 2 rounds, max 2 LLM calls).
 *
 * Strict authority boundary:
 * - May inspect deterministic compliance gaps and call `request_supplier_evidence` via PolicyGateway
 *   for offers currently in `EVIDENCE_REQUESTED` or `REVIEW_REQUIRED` status.
 * - NEVER dispatches requests for `BLOCKED` or already-`PASS` offers.
 * - NEVER determines legal `PASS` or `BLOCKED` eligibility — all returned evidence MUST be
 *   re-evaluated by the deterministic ComplianceEnginePort.
 */
export async function runComplianceAgent(
  llm: LlmClient,
  input: ComplianceAgentInput,
): Promise<ComplianceScreeningResult> {
  const { runId, request, offers, complianceByOfferId, gateway } = input;

  if (!gateway.requestComplianceEvidence) {
    return {
      responses: [],
      llmCallsUsed: 0,
      mode: llm.mode,
      requestedOfferIds: [],
      summary: 'PolicyGateway does not expose requestComplianceEvidence; skipped evidence retrieval.',
    };
  }

  const actionableOffers = offers.filter((offer) => isEvidenceActionable(complianceByOfferId[offer.id]));
  if (actionableOffers.length === 0) {
    return {
      responses: [],
      llmCallsUsed: 0,
      mode: llm.mode,
      requestedOfferIds: [],
      summary: 'No offers require compliance evidence retrieval.',
    };
  }

  const offerById = new Map<string, OfferDto>(offers.map((o) => [o.id, o]));
  const responses: PeerComplianceEvidenceResponse[] = [];
  const requestedOfferIds = new Set<string>();
  const requestedPairKeys = new Set<string>();
  let llmCallsUsed = 0;
  let finalSummary = '';

  for (
    let round = 1;
    round <= MAX_COMPLIANCE_ROUNDS && llmCallsUsed < MAX_COMPLIANCE_LLM_CALLS;
    round += 1
  ) {
    const userPrompt = buildComplianceUserPrompt({
      round,
      request,
      offers,
      complianceByOfferId,
      priorResponses: responses,
    });

    llmCallsUsed += 1;
    const llmResult = await llm.invokeWithTools({
      systemPrompt: COMPLIANCE_AGENT_SYSTEM_PROMPT,
      userPrompt,
      toolNames: [...COMPLIANCE_TOOL_NAMES],
      functionDeclarations: COMPLIANCE_TOOL_DECLARATIONS,
      replayContext: {
        kind: 'compliance',
        round,
        offers,
        complianceByOfferId,
        priorResponses: [...responses],
        requestedKeys: [...requestedPairKeys],
      },
    });

    if (llmResult.toolCalls.length === 0) {
      break;
    }

    let concluded = false;
    let executedGatewayAction = false;

    for (const call of llmResult.toolCalls) {
      if (call.name === 'conclude_compliance_screening') {
        const parsed = ConcludeComplianceScreeningArgsSchema.safeParse(call.args);
        if (parsed.success) {
          finalSummary = parsed.data.summary;
          concluded = true;
        }
        continue;
      }

      if (call.name === 'request_supplier_evidence') {
        const parsed = RequestSupplierEvidenceArgsSchema.safeParse(call.args);
        if (!parsed.success) continue;

        const args = parsed.data;
        const offer = offerById.get(args.offerId);
        const complianceSummary = complianceByOfferId[args.offerId];
        // Strict guardrail: never allow hallucinated offerIds or requests against BLOCKED / PASS offers.
        if (!offer || !isEvidenceActionable(complianceSummary)) {
          continue;
        }

        const allowedMissing = new Set<EvidenceType>(complianceSummary.missingEvidence);
        const filteredTypes = [...new Set(args.requestedEvidenceTypes)].filter(
          (evType) => allowedMissing.has(evType) && !requestedPairKeys.has(`${offer.id}|${evType}`),
        );
        if (filteredTypes.length === 0) {
          continue;
        }

        for (const evType of filteredTypes) {
          requestedPairKeys.add(`${offer.id}|${evType}`);
        }
        requestedOfferIds.add(offer.id);
        executedGatewayAction = true;

        try {
          const peerResponse = await gateway.requestComplianceEvidence({
            runId,
            offerId: offer.id,
            cnCode: request.cnCode,
            requestedEvidenceTypes: filteredTypes,
            internalRationale: args.internalRationale,
          });
          responses.push(peerResponse);
        } catch {
          // Per-peer A2A failure keeps the offer non-approvable under deterministic re-evaluation
          // without aborting evidence collection for other offers.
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
    requestedOfferIds: [...requestedOfferIds],
    summary:
      finalSummary ||
      `Dispatched compliance evidence requests for ${requestedOfferIds.size} offer(s); collected ${responses.length} peer response(s) for deterministic re-evaluation.`,
  };
}
