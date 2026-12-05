import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Role, type AgentCard, type Message } from '@a2a-js/sdk';
import {
  AgentEvent,
  DefaultRequestHandler,
  InMemoryTaskStore,
  type AgentExecutor,
  type ExecutionEventBus,
  type RequestContext,
} from '@a2a-js/sdk/server';
import { agentCardHandler, jsonRpcHandler, UserBuilder } from '@a2a-js/sdk/server/express';
import {
  OutboundA2aPayloadSchema,
  ScenarioPeerFixtureSchema,
  type DemoScenarioId,
  type SupplierId,
} from '@carbonclear/shared';
import {
  applyPeerOverride,
  createPeerRuntimeState,
  evaluatePeerConfirmation,
  evaluatePeerCounteroffer,
  evaluatePeerDiscovery,
  evaluatePeerEvidenceRequest,
  resetPeerRuntimeState,
  type PeerEvidenceBehavior,
  type PeerFixtureConfig,
  type PeerRuntimeState,
} from './policy-engine.js';

export interface StartPeerServerOptions {
  /** Override listen port (use 0 for ephemeral test port). Defaults to PEER_<ID>_PORT env var or fixture port. */
  port?: number;
  /** Bind host. Defaults to 127.0.0.1. */
  host?: string;
  /** Optional clock provider for deterministic tests. */
  now?: () => Date;
}

export interface RunningPeerServer {
  readonly peerId: SupplierId;
  readonly port: number;
  readonly baseUrl: string;
  readonly agentCardUrl: string;
  readonly jsonRpcUrl: string;
  readonly server: Server;
  readonly state: PeerRuntimeState;
  close(): Promise<void>;
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const ALLOWED_SCENARIO_IDS: ReadonlySet<DemoScenarioId> = new Set([
  'v4_frozen',
  'demo_recovery_compliance',
  'demo_restricted_origin',
]);

/**
 * Loads ONLY this peer's isolated fixture file (fixtures/peers/peer_<ID>.json).
 * Never reads buyer fixtures or sibling peer fixtures.
 */
export function loadIsolatedPeerFixture(peerId: SupplierId): PeerFixtureConfig {
  const fixturePath = resolve(repoRoot, 'fixtures', 'peers', `peer_${peerId}.json`);
  const raw = readFileSync(fixturePath, 'utf8');
  const parsed = JSON.parse(raw) as PeerFixtureConfig;
  if (parsed.supplierId !== peerId) {
    throw new Error(`Peer fixture mismatch: expected supplierId=${peerId}, got ${String(parsed.supplierId)}`);
  }
  return { ...parsed, scenarioId: 'v4_frozen' };
}

/**
 * Loads ONLY this peer's isolated scenario fixture from a strictly allowlisted DemoScenarioId.
 * Zero path traversal; never reads buyer fixtures, compliance catalog, or sibling peer files.
 */
export function loadIsolatedPeerScenarioFixture(
  peerId: SupplierId,
  scenarioId: DemoScenarioId,
): PeerFixtureConfig {
  if (!ALLOWED_SCENARIO_IDS.has(scenarioId)) {
    throw new Error(`INVALID_SCENARIO: unsupported scenarioId "${String(scenarioId)}"`);
  }
  if (scenarioId === 'v4_frozen') {
    return loadIsolatedPeerFixture(peerId);
  }
  const fixturePath = resolve(repoRoot, 'fixtures', 'scenarios', scenarioId, `peer_${peerId}.json`);
  const raw = readFileSync(fixturePath, 'utf8');
  const parsed = ScenarioPeerFixtureSchema.parse(JSON.parse(raw));
  if (parsed.supplierId !== peerId || parsed.scenarioId !== scenarioId) {
    throw new Error(
      `Scenario fixture mismatch: expected (${peerId}, ${scenarioId}), got (${parsed.supplierId}, ${parsed.scenarioId})`,
    );
  }
  return parsed;
}

function buildPeerAgentCard(config: PeerFixtureConfig, baseUrl: string): AgentCard {
  const jsonRpcUrl = `${baseUrl}/a2a/jsonrpc`;
  return {
    name: config.supplierName,
    description: `Isolated CarbonClear A2A v1.0 supplier peer (${config.supplierId}) quoting CN ${config.cnCode}.`,
    supportedInterfaces: [
      {
        url: jsonRpcUrl,
        protocolBinding: 'JSONRPC',
        protocolVersion: '1.0',
        tenant: '',
      },
    ],
    provider: {
      organization: config.supplierName,
      url: baseUrl,
    },
    version: '1.0.0',
    capabilities: {
      streaming: false,
      pushNotifications: false,
      extensions: [],
      extendedAgentCard: false,
    },
    securitySchemes: {},
    securityRequirements: [],
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json'],
    skills: [
      {
        id: `quote-${config.supplierId.toLowerCase()}`,
        name: 'Steel Supply Quoting, Compliance Evidence & Non-Binding Negotiation',
        description: `Handles rfq.discovery, quote.counteroffer, quote.confirm, and compliance.evidence_request for CN ${config.cnCode}.`,
        tags: ['procurement', 'steel', 'cbam', 'compliance', `cn-${config.cnCode}`],
        examples: [
          'rfq.discovery',
          'quote.counteroffer',
          'quote.confirm',
          'compliance.evidence_request',
        ],
        inputModes: ['application/json'],
        outputModes: ['application/json'],
        securityRequirements: [],
      },
    ],
    signatures: [],
  };
}

function extractInboundDataPayload(message: Message): unknown {
  for (const part of message.parts) {
    if (part.content?.$case === 'data') {
      return part.content.value;
    }
    if (part.content?.$case === 'text') {
      try {
        return JSON.parse(part.content.value);
      } catch {
        // ignore non-JSON text part
      }
    }
  }
  throw new Error('A2A_INVALID_PAYLOAD: message contains no structured JSON data part');
}

function createPeerExecutor(state: PeerRuntimeState, nowFn: () => Date): AgentExecutor {
  return {
    async execute(requestContext: RequestContext, eventBus: ExecutionEventBus): Promise<void> {
      const rawPayload = extractInboundDataPayload(requestContext.userMessage);
      const parsed = OutboundA2aPayloadSchema.parse(rawPayload);
      const now = nowFn();

      let responsePayload: unknown;
      switch (parsed.type) {
        case 'rfq.discovery':
          responsePayload = evaluatePeerDiscovery(state, parsed, now);
          break;
        case 'quote.counteroffer':
          responsePayload = evaluatePeerCounteroffer(state, parsed, now);
          break;
        case 'quote.confirm':
          responsePayload = evaluatePeerConfirmation(state, parsed, now);
          break;
        case 'compliance.evidence_request':
          responsePayload = evaluatePeerEvidenceRequest(state, parsed, now);
          break;
      }

      const replyMessage: Message = {
        messageId: randomUUID(),
        contextId: requestContext.contextId,
        taskId: '',
        role: Role.ROLE_AGENT,
        parts: [
          {
            content: { $case: 'data', value: responsePayload },
            mediaType: 'application/json',
            filename: '',
            metadata: undefined,
          },
        ],
        metadata: undefined,
        extensions: [],
        referenceTaskIds: [],
      };

      eventBus.publish(AgentEvent.message(replyMessage));
      eventBus.finished();
    },

    async cancelTask(_taskId: string, eventBus: ExecutionEventBus): Promise<void> {
      eventBus.finished();
    },
  };
}

function resolvePeerPort(peerId: SupplierId, config: PeerFixtureConfig, explicitPort?: number): number {
  if (explicitPort !== undefined) {
    return explicitPort;
  }
  const envKey = `PEER_${peerId}_PORT`;
  const envRaw = process.env[envKey];
  if (envRaw !== undefined && envRaw.trim().length > 0) {
    const parsed = Number(envRaw);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return config.port;
}

/**
 * Boots an isolated A2A v1.0 Express server (@a2a-js/sdk@1.3.0) for a single supplier peer (B, C, or D).
 * Exposes:
 *  - GET /.well-known/agent-card.json (A2A v1.0 AgentCard, cache maxAge: 0)
 *  - POST /a2a/jsonrpc (A2A v1.0 JSON-RPC SendMessage handler; no global express.json ahead of it)
 *  - GET /health
 *  - POST /dev/override ({ lotMaxT?: number }) & POST /dev/reset (localhost Q&A harness; never exposes privatePolicy)
 */
export async function startPeerServer(
  peerId: SupplierId,
  options: StartPeerServerOptions = {},
): Promise<RunningPeerServer> {
  const config = loadIsolatedPeerFixture(peerId);
  const state = createPeerRuntimeState(config);
  const host = options.host ?? '127.0.0.1';
  const requestedPort = resolvePeerPort(peerId, config, options.port);
  const nowFn = options.now ?? (() => new Date());

  // Bind socket first so ephemeral port 0 resolves before building AgentCard supportedInterfaces URL.
  const server = createServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(requestedPort, host, () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const addr = server.address() as AddressInfo;
  const actualPort = addr.port;
  const baseUrl = `http://${host === '0.0.0.0' ? 'localhost' : host}:${actualPort}`;
  const agentCard = buildPeerAgentCard(config, baseUrl);
  const taskStore = new InMemoryTaskStore();
  const executor = createPeerExecutor(state, nowFn);
  const requestHandler = new DefaultRequestHandler(agentCard, taskStore, executor);

  const app = express();

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      peerId: state.config.supplierId,
      supplierName: state.config.supplierName,
      cnCode: state.config.cnCode,
      activeLotMaxT: state.activeLotMaxT,
      activeScenarioId: state.activeScenarioId,
      evidenceBehavior: state.evidenceBehavior,
      protocol: 'A2A v1.0',
    });
  });

  app.use(
    '/.well-known/agent-card.json',
    agentCardHandler({
      agentCardProvider: requestHandler,
      cache: { maxAge: 0 },
    }),
  );

  // Mount jsonRpcHandler WITHOUT global express.json() ahead of it so @a2a-js/sdk contentTypeGuard works cleanly.
  app.use(
    '/a2a/jsonrpc',
    jsonRpcHandler({
      requestHandler,
      userBuilder: UserBuilder.noAuthentication,
    }),
  );

  // Localhost Q&A harness endpoints (never expose privatePolicy).
  app.post('/dev/override', express.json(), (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        lotMaxT?: number;
        scenarioId?: DemoScenarioId;
        evidenceBehavior?: PeerEvidenceBehavior;
      };
      const scenarioConfig =
        body.scenarioId !== undefined
          ? loadIsolatedPeerScenarioFixture(peerId, body.scenarioId)
          : undefined;
      const updated = applyPeerOverride(state, {
        ...(body.lotMaxT !== undefined ? { lotMaxT: body.lotMaxT } : {}),
        ...(body.scenarioId !== undefined ? { scenarioId: body.scenarioId } : {}),
        ...(scenarioConfig !== undefined ? { scenarioConfig } : {}),
        ...(body.evidenceBehavior !== undefined ? { evidenceBehavior: body.evidenceBehavior } : {}),
      });
      res.json({
        ok: true,
        peerId: state.config.supplierId,
        activeLotMaxT: updated.activeLotMaxT,
        activeScenarioId: updated.activeScenarioId,
        evidenceBehavior: updated.evidenceBehavior,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/dev/reset', express.json(), (_req, res) => {
    const restored = resetPeerRuntimeState(state);
    res.json({
      ok: true,
      peerId: state.config.supplierId,
      activeLotMaxT: restored.activeLotMaxT,
      activeScenarioId: restored.activeScenarioId,
      evidenceBehavior: restored.evidenceBehavior,
    });
  });

  server.on('request', app);

  return {
    peerId,
    port: actualPort,
    baseUrl,
    agentCardUrl: `${baseUrl}/.well-known/agent-card.json`,
    jsonRpcUrl: `${baseUrl}/a2a/jsonrpc`,
    server,
    state,
    close(): Promise<void> {
      return new Promise((resolveClose, rejectClose) => {
        server.close((err) => {
          if (err) rejectClose(err);
          else resolveClose();
        });
      });
    },
  };
}
