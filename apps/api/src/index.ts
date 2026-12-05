import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { ContextualAssistantPort, PersistencePort, RecoveryWorkflowPort, SupplierId } from '@carbonclear/shared';
import { openDatabase } from './db/connection.js';
import { createRepository } from './db/repository.js';
import { seedRecoveryBaseline } from './db/seed.js';
import { registerAgUiRoutes } from './routes/agui.js';
import { registerApiRoutes } from './routes/api.js';
import { createMockContextualAssistant, createMockRecoveryWorkflow } from './routes/mock-ports.js';

/**
 * CarbonClear Core Buyer Backend Entrypoint (:4000).
 * Boots SQLite (6 tables + PO #1042 seed), AG-UI 1.0 transport and REST routes around an injected
 * RecoveryWorkflowPort. Defaults to the deterministic mock ports until #12 wires the live
 * orchestrator, agents, PolicyGateway and optimizer through `createApiApp(deps)`.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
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
  applyLocalScenario?: (patch: { peerBMaxT: number | null }) => void;
  resetLocalScenario?: () => void;
  fetchImpl?: typeof fetch;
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
    llmMode: deps.llmMode,
    assistant: deps.assistant,
    ...(deps.applyLocalScenario ? { applyLocalScenario: deps.applyLocalScenario } : {}),
    ...(deps.resetLocalScenario ? { resetLocalScenario: deps.resetLocalScenario } : {}),
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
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

/** Default wiring: real SQLite persistence + deterministic mock workflow & assistant (pre-#12). */
export function createDefaultDeps(env: NodeJS.ProcessEnv = process.env): ApiDeps {
  const db = openDatabase(resolveDbPath(env.SQLITE_DB_PATH));
  seedRecoveryBaseline(db);
  const repository = createRepository(db);
  const workflow = createMockRecoveryWorkflow({ persistence: repository, stepDelayMs: Number(env.MOCK_STEP_DELAY_MS ?? 450) });
  return {
    db,
    repository,
    workflow,
    workflowProvider: 'mock',
    llmMode: 'REPLAY',
    assistant: createMockContextualAssistant(),
    peerUrls: {
      B: env.PEER_B_URL ?? 'http://localhost:4101',
      C: env.PEER_C_URL ?? 'http://localhost:4102',
      D: env.PEER_D_URL ?? 'http://localhost:4103',
    },
    ...(env.CORS_ORIGIN ? { corsOrigin: env.CORS_ORIGIN.split(',').map((s) => s.trim()) } : {}),
    applyLocalScenario: (patch) => workflow.setScenario(patch),
    resetLocalScenario: () => workflow.resetScenario(),
  };
}

const isMainModule = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainModule) {
  const port = Number(process.env.API_PORT ?? process.env.PORT ?? 4000);
  const deps = createDefaultDeps();
  const server = createApiApp(deps).listen(port, () => {
    console.log(`[api] CarbonClear API on http://localhost:${port} (workflow: ${deps.workflowProvider}, LLM: ${deps.llmMode})`);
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
