/**
 * A2A v1.0 Express server (@a2a-js/sdk@1.3.0: agentCardHandler + jsonRpcHandler).
 * Exposes /.well-known/agent-card.json and POST /a2a/jsonrpc for a single isolated peer.
 * Owned by Dev 2 (Issue #3).
 */
export async function startPeerServer(peerId: 'B' | 'C' | 'D'): Promise<void> {
  throw new Error(`TODO(Issue #3 · Dev 2): boot @a2a-js/sdk server for isolated peer ${peerId}`);
}
