import type { ConfirmOfferInput, CounterofferInput, PeerQuoteResponse } from '@carbonclear/shared';

/**
 * Private commercial policy evaluator for an isolated supplier peer process.
 * Peer B: conditional discount (min €820/t for full 200 t lot, dispatch only after approval).
 * Peers C & D: FIRM_QUOTE rejection on discount counteroffers; firm confirmation on published rates.
 * Owned by Dev 2 (Issue #3).
 */
export function evaluatePeerCounteroffer(
  _peerConfig: Record<string, unknown>,
  _input: CounterofferInput,
): PeerQuoteResponse {
  throw new Error('TODO(Issue #3 · Dev 2): implement isolated peer commercial policy');
}

export function evaluatePeerConfirmation(
  _peerConfig: Record<string, unknown>,
  _input: ConfirmOfferInput,
): PeerQuoteResponse {
  throw new Error('TODO(Issue #3 · Dev 2): implement isolated peer firm confirmation with 15-min TTL');
}
