import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import {
  createAgentRuntime,
  createContextualAssistant,
  createLlmClientFromEnv,
} from '@carbonclear/agents';
import {
  createComplianceEngine,
  createSupplierProfileStore,
  deterministicOptimizer,
  loadSupplierProfiles,
  type EurLexSummarizeInput,
} from '@carbonclear/optimizer';
import type {
  BenchmarkOffer,
  ContextualAssistantPort,
  DemoScenarioId,
  PersistencePort,
  RecoveryWorkflowPort,
  SupplierId,
} from '@carbonclear/shared';
import { openDatabase } from './db/connection.js';
import { createRepository } from './db/repository.js';
import { loadBuyerFixture, seedRecoveryBaseline } from './db/seed.js';
import { PolicyGateway } from './gateway/policy-gateway.js';
import { createRecoveryWorkflow } from './orchestrator/recovery-workflow.js';
import { registerAgUiRoutes } from './routes/agui.js';
import { registerApiRoutes } from './routes/api.js';
import { createMockContextualAssistant, createMockRecoveryWorkflow } from './routes/mock-ports.js';

/**
 * CarbonClear Core Buyer Backend Entrypoint (:4000).
 * Boots SQLite (6 tables + PO #1042 seed), AG-UI 1.0 SSE transport, and REST routes wired to the
 * live integrated components (PolicyGateway, RecoveryAgent & NegotiationAgent, ContextualAssistant,
 * deterministicOptimizer, shared workflow orchestrator, and SQLite repository).
 *
 * Retain explicit `WORKFLOW_MODE=mock` opt-in solely for isolated API tests without live peers;
 * default runtime path is strictly `live`.
 * Wired by Gemini 4 Neon Ultra (#12 — Integration Owner) on top of Claude 1 Pro's #14 bootstrap.
 */

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export interface ApiDeps {
  db: DatabaseSync;
  repository: PersistencePort;
  workflow: RecoveryWorkflowPort;
  workflowProvider: 'live' | 'mock';
  llmMode: 'LIVE' | 'REPLAY';
  assistant: ContextualAssistantPort | null;
  peerUrls: Record<SupplierId, string>;
  corsOrigin?: string | string[];
  applyLocalScenario?: (patch: { peerBMaxT?: number | null; scenarioId?: DemoScenarioId }) => void;
  resetLocalScenario?: () => void;
  fetchImpl?: typeof fetch;
  eurLexFeedUrl?: string;
  summarizeEurLex?: (input: EurLexSummarizeInput) => Promise<{ text: string; mode: 'LIVE' | 'REPLAY' }>;
  now?: () => Date;
}

export function createApiApp(deps: ApiDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: deps.corsOrigin ?? ['http://localhost:5173', 'http://127.0.0.1:5173'] }));
  app.use(express.json({ limit: '256kb' }));

  registerAgUiRoutes(app, {
    db: deps.db,
    repository: deps.repository,
    workflow: deps.workflow,
    peerUrls: deps.peerUrls,
    ...(deps.now ? { now: deps.now } : {}),
  });
  registerApiRoutes(app, {
    db: deps.db,
    repository: deps.repository,
    peerUrls: deps.peerUrls,
    workflowProvider: deps.workflowProvider,
    workflow: deps.workflow,
    llmMode: deps.llmMode,
    assistant: deps.assistant,
    ...(deps.applyLocalScenario ? { applyLocalScenario: deps.applyLocalScenario } : {}),
    ...(deps.resetLocalScenario ? { resetLocalScenario: deps.resetLocalScenario } : {}),
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    ...(deps.eurLexFeedUrl ? { eurLexFeedUrl: deps.eurLexFeedUrl } : {}),
    ...(deps.summarizeEurLex ? { summarizeEurLex: deps.summarizeEurLex } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  });

  // Malformed JSON bodies and unexpected errors become structured JSON, never HTML stack traces.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number })?.status ?? 500;
    res.status(status).json({ error: status === 400 ? 'INVALID_JSON' : 'INTERNAL_ERROR' });
  });
  return app;
}

export function resolveDbPath(raw: string | undefined): string {
  const value = raw && raw.trim() ? raw.trim() : './data/carbonclear.db';
  if (value === ':memory:' || isAbsolute(value)) return value;
  return resolve(REPO_ROOT, value);
}

/**
 * Default runtime wiring: real SQLite persistence, live PolicyGateway (A2A v1.0),
 * deterministicOptimizer, RecoveryAgent + NegotiationAgent, ContextualAssistant, and
 * shared Sourcing/Recovery workflow orchestrator.
 *
 * Set `WORKFLOW_MODE=mock` explicitly only for isolated API testing without peer servers.
 */
export function createDefaultDeps(env: NodeJS.ProcessEnv = process.env): ApiDeps {
  const db = openDatabase(resolveDbPath(env.SQLITE_DB_PATH));
  seedRecoveryBaseline(db);
  const repository = createRepository(db);
  const peerUrls: Record<SupplierId, string> = {
    B: env.PEER_B_URL ?? 'http://localhost:4101',
    C: env.PEER_C_URL ?? 'http://localhost:4102',
    D: env.PEER_D_URL ?? 'http://localhost:4103',
  };
  const corsOrigin = env.CORS_ORIGIN
    ? env.CORS_ORIGIN.split(',').map((s) => s.trim())
    : undefined;

  if ((env.WORKFLOW_MODE ?? 'live').trim().toLowerCase() === 'mock') {
    const mockWorkflow = createMockRecoveryWorkflow({
      persistence: repository,
      stepDelayMs: Number(env.MOCK_STEP_DELAY_MS ?? 450),
    });
    return {
      db,
      repository,
      workflow: mockWorkflow,
      workflowProvider: 'mock',
      llmMode: 'REPLAY',
      assistant: createMockContextualAssistant(),
      peerUrls,
      ...(corsOrigin ? { corsOrigin } : {}),
      applyLocalScenario: (patch) => mockWorkflow.setScenario(patch),
      resetLocalScenario: () => mockWorkflow.resetScenario(),
    };
  }

  const llm = createLlmClientFromEnv(env);
  const gateway = new PolicyGateway();
  const agents = createAgentRuntime(llm);
  const assistant = createContextualAssistant(llm);
  const benchmarkA = loadBuyerFixture().benchmarkA as unknown as BenchmarkOffer;
  const complianceEngine = createComplianceEngine();
  const supplierProfileStore = createSupplierProfileStore(loadSupplierProfiles());
  let activeScenarioId: DemoScenarioId = 'v4_frozen';

  const workflow = createRecoveryWorkflow({
    persistence: repository,
    optimizer: deterministicOptimizer,
    gateway,
    agents,
    benchmarkA,
    complianceEngine,
    supplierProfileStore,
    getActiveScenarioId: () => activeScenarioId,
    llmMode: llm.mode,
  });

  return {
    db,
    repository,
    workflow,
    workflowProvider: 'live',
    llmMode: llm.mode,
    assistant,
    peerUrls,
    ...(llm.mode === 'LIVE' ? { summarizeEurLex: (input: EurLexSummarizeInput) => llm.generateText(input) } : {}),
    ...(corsOrigin ? { corsOrigin } : {}),
    applyLocalScenario: (patch) => {
      if (patch.scenarioId) {
        activeScenarioId = patch.scenarioId;
      }
    },
    resetLocalScenario: () => {
      activeScenarioId = 'v4_frozen';
    },
  };
}

const isMainModule =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainModule) {
  const port = Number(process.env.API_PORT ?? process.env.PORT ?? 4000);
  const deps = createDefaultDeps();
  const server = createApiApp(deps).listen(port, () => {
    console.log(
      `[api] CarbonClear API on http://localhost:${port} (workflow: ${deps.workflowProvider}, LLM: ${deps.llmMode})`,
    );
  });
  const shutdown = () => {
    server.close(() => {
      deps.db.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
