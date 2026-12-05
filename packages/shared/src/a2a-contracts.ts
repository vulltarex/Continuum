import { z } from 'zod';

/** Forbidden tokens that MUST NEVER appear in any outbound A2A payload. */
export const FORBIDDEN_OUTBOUND_TOKENS = [
  'budget',
  'budgetcents',
  '380000',
  '38000000',
  '370000',
  '37000000',
  'downtime',
  '80000',
  '8000000',
  'internalceiling',
  'internal_ceiling',
  'internalmaxallowable',
  '83500',
  'rival',
  'competitor',
] as const;

export const RfqDiscoveryPayloadSchema = z
  .object({
    type: z.literal('rfq.discovery'),
    commandId: z.string().min(1),
    rfqId: z.string().min(1),
    cnCode: z.string().min(8),
    materialSpec: z.string().min(1),
    qtyT: z.number().int().positive(),
    deliveryWindow: z.object({
      maxEtaDay: z.number().int().min(1),
    }),
    destinationRegion: z.string().min(1),
    nonBinding: z.literal(true),
  })
  .strict();

export const QuoteOptionSchema = z.object({
  routeId: z.string().min(1),
  etaDay: z.number().int().min(0),
  minT: z.number().int().positive(),
  maxT: z.number().int().positive(),
  stepT: z.number().int().positive(),
  deliveredPriceCentsPerT: z.number().int().positive(),
  estimatedCbamCentsPerT: z.number().int().min(0),
  cbamEvidenceStatus: z.enum([
    'EU_FREE_CIRCULATION',
    'VERIFIED_SIMULATED',
    'DEFAULT_UNVERIFIED',
  ]),
  cbamEvidenceRef: z.record(z.unknown()),
});

export const QuoteIndicativePayloadSchema = z
  .object({
    type: z.literal('quote.indicative'),
    commandId: z.string().min(1),
    rfqId: z.string().min(1),
    supplierId: z.enum(['B', 'C', 'D']),
    lotId: z.string().min(1),
    lotMaxT: z.number().int().positive(),
    options: z.array(QuoteOptionSchema).min(1),
    commercialTermsText: z.string(),
    expiresAt: z.string().datetime(),
  })
  .strict();

export const QuoteCounterofferPayloadSchema = z
  .object({
    type: z.literal('quote.counteroffer'),
    commandId: z.string().min(1),
    rfqId: z.string().min(1),
    routeId: z.string().min(1),
    requestedQtyT: z.number().int().positive(),
    proposedDeliveredPriceCentsPerT: z.number().int().positive(),
    proposedConditions: z.array(z.string()),
    nonBinding: z.literal(true),
    justification: z.string().min(1),
  })
  .strict();

export const QuoteConfirmPayloadSchema = z
  .object({
    type: z.literal('quote.confirm'),
    commandId: z.string().min(1),
    rfqId: z.string().min(1),
    routeId: z.string().min(1),
    qtyT: z.number().int().positive(),
    expectedPriceCentsPerT: z.number().int().positive(),
    dispatchAfterHumanApproval: z.literal(true),
  })
  .strict();

export const QuoteResponsePayloadSchema = z
  .object({
    type: z.literal('quote.response'),
    commandId: z.string().min(1),
    rfqId: z.string().min(1),
    supplierId: z.enum(['B', 'C', 'D']),
    routeId: z.string().min(1),
    decision: z.enum(['CONFIRMED', 'COUNTER', 'REJECTED', 'FIRM_QUOTE']),
    qtyT: z.number().int().positive(),
    deliveredPriceCentsPerT: z.number().int().positive(),
    estimatedCbamCentsPerT: z.number().int().min(0),
    conditions: z.object({
      requiresFullLotT: z.number().int().positive().optional(),
      dispatchAfterApproval: z.boolean().optional(),
      firmQuote: z.boolean().optional(),
    }),
    commercialTermsText: z.string(),
    expiresAt: z.string().datetime(),
  })
  .strict();

export type RfqDiscoveryInput = z.infer<typeof RfqDiscoveryPayloadSchema>;
export type QuoteIndicativePayload = z.infer<typeof QuoteIndicativePayloadSchema>;
export type CounterofferInput = z.infer<typeof QuoteCounterofferPayloadSchema>;
export type ConfirmOfferInput = z.infer<typeof QuoteConfirmPayloadSchema>;
export type PeerQuoteResponse = z.infer<typeof QuoteResponsePayloadSchema>;

/** Deterministic runtime leak guard used by PolicyGateway before every A2A SendMessage. */
export function assertNoOutboundPolicyLeak(payload: unknown): void {
  const serialized = JSON.stringify(payload).toLowerCase();
  for (const token of FORBIDDEN_OUTBOUND_TOKENS) {
    if (serialized.includes(token)) {
      throw new Error(`POLICY_LEAK_BLOCKED: outbound A2A payload matched forbidden token "${token}"`);
    }
  }
}
