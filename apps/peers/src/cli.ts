/**
 * Launches one isolated A2A v1.0 supplier peer process (B :4101, C :4102, or D :4103).
 * Loads ONLY fixtures/peers/peer_<ID>.json. Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
 */
import { startPeerServer } from './server.js';

const idx = process.argv.indexOf('--peer');
const peerId = (idx >= 0 ? process.argv[idx + 1] : process.env.PEER_ID) as 'B' | 'C' | 'D' | undefined;

if (!peerId || !['B', 'C', 'D'].includes(peerId)) {
  console.error('Usage: tsx src/cli.ts --peer <B|C|D>');
  process.exit(1);
}

startPeerServer(peerId)
  .then((running) => {
    console.log(
      `[peer-${running.peerId}] A2A v1.0 server listening on ${running.baseUrl} (card: ${running.agentCardUrl})`,
    );

    const shutdown = (signal: string) => {
      console.log(`[peer-${running.peerId}] Received ${signal}, shutting down...`);
      void running.close().finally(() => process.exit(0));
    };

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  })
  .catch((err) => {
    console.error(`[peer-${peerId}] fatal startup error:`, err);
    process.exit(1);
  });
