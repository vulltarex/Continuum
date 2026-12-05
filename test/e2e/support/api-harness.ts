/**
 * #19 stage 2 harness (claude-2): boots the production API wiring (createDefaultDeps, live workflow,
 * REPLAY LLM, file-backed SQLite) against real A2A peers on ephemeral ports, and drives it through
 * the real AG-UI HttpAgent over SSE. The env passed to createDefaultDeps is built here, never read
 * from process.env, so no key or .env value can leak into a test run.
 */
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpAgent, type BaseEvent } from '@ag-ui/client';
import type {
  BuyerPreferences,
  CarbonClearUiState,
  DemoRole,
  DemoScenarioId,
  PendingInterruptDto,
  SupplierId,
} from '@carbonclear/shared';
import { createApiApp, createDefaultDeps, type ApiDeps } from '../../../apps/api/src/index.js';
import { startPeerServer, type RunningPeerServer } from '../../../apps/peers/src/server.js';

export interface SseRun {
  events: BaseEvent[];
  types: string[];
  snapshot: CarbonClearUiState | null;
  interrupt: PendingInterruptDto | null;
  runError: { code?: string; message?: string } | null;
  custom: Array<{ name: string; value: unknown }>;
}

export interface ApiInstance {
  deps: ApiDeps;
  baseUrl: string;
  close(): Promise<void>;
}

export interface E2eStack {
  peers: Record<SupplierId, RunningPeerServer>;
  dbPath: string;
  api: ApiInstance;
  /** Simulates an API process restart on the same SQLite file (hard F5 after a crash/redeploy). */
  restartApi(): Promise<ApiInstance>;
  close(): Promise<void>;
}

async function bootApi(dbPath: string, peers: Record<SupplierId, RunningPeerServer>): Promise<ApiInstance> {
  const deps = createDefaultDeps({
    SQLITE_DB_PATH: dbPath,
    LLM_MODE: 'replay',
    PEER_B_URL: peers.B.baseUrl,
    PEER_C_URL: peers.C.baseUrl,
    PEER_D_URL: peers.D.baseUrl,
  });
  const server: Server = createApiApp(deps).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return {
    deps,
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      deps.db.close();
    },
  };
}

export async function startE2eStack(): Promise<E2eStack> {
  const [B, C, D] = await Promise.all([
    startPeerServer('B', { port: 0 }),
    startPeerServer('C', { port: 0 }),
    startPeerServer('D', { port: 0 }),
  ]);
  const peers = { B, C, D };
  const tmpRoot = mkdtempSync(join(tmpdir(), 'carbonclear-e2e-http-'));
  const dbPath = join(tmpRoot, 'carbonclear.sqlite');
  const stack: E2eStack = {
    peers,
    dbPath,
    api: await bootApi(dbPath, peers),
    async restartApi() {
      await stack.api.close();
      stack.api = await bootApi(dbPath, peers);
      return stack.api;
    },
    async close() {
      await stack.api.close();
      await Promise.all(Object.values(peers).map((p) => p.close()));
      rmSync(tmpRoot, { recursive: true, force: true });
    },
  };
  return stack;
}

/** POST /api/dev/reset wipes SQLite back to the PO-1042 seed; peers C/D are reset directly too. */
export async function resetStack(stack: E2eStack): Promise<void> {
  const res = await fetch(`${stack.api.baseUrl}/api/dev/reset`, { method: 'POST' });
  if (!res.ok) throw new Error(`reset failed: ${res.status}`);
  await Promise.all(Object.values(stack.peers).map((p) => fetch(`${p.baseUrl}/dev/reset`, { method: 'POST' })));
}

export async function runSse(
  baseUrl: string,
  threadId: string,
  runId: string,
  params: Omit<Parameters<HttpAgent['runAgent']>[0], 'runId'> = {},
): Promise<SseRun> {
  const agent = new HttpAgent({ url: `${baseUrl}/ag-ui/run`, threadId, headers: { Accept: 'text/event-stream' } });
  const out: SseRun = { events: [], types: [], snapshot: null, interrupt: null, runError: null, custom: [] };
  try {
    await agent.runAgent(
      { runId, ...params },
      {
        onEvent: ({ event }) => {
          out.events.push(event);
          out.types.push(event.type);
          const e = event as Record<string, any>;
          if (event.type === 'STATE_SNAPSHOT') out.snapshot = e.snapshot as CarbonClearUiState;
          if (event.type === 'CUSTOM') out.custom.push({ name: e.name, value: e.value });
          if (event.type === 'RUN_ERROR') out.runError = { code: e.code, message: e.message };
          if (event.type === 'RUN_FINISHED' && e.outcome?.type === 'interrupt') {
            out.interrupt = e.outcome.interrupts?.[0]?.metadata?.carbonclear ?? null;
          }
        },
      },
    );
  } catch (err) {
    // HttpAgent rejects on RUN_ERROR; the structured code was already captured from the event.
    if (!out.runError) out.runError = { message: err instanceof Error ? err.message : String(err) };
  }
  return out;
}

export function approvalResume(
  interrupt: PendingInterruptDto,
  actor: { actorId: string; actorRole: DemoRole },
  idempotencyKey: string,
  status: 'resolved' | 'cancelled' = 'resolved',
  binding?: {
    decisionSetId?: string;
    selectedCandidateId?: string;
    expectedComplianceSnapshotHash?: string;
    expectedRevision?: number;
    expectedPlanHash?: string;
  },
) {
  const decisionSetId = binding?.decisionSetId ?? interrupt.decisionSetId;
  const selectedCandidateId = binding?.selectedCandidateId ?? interrupt.selectedCandidateId ?? undefined;
  const expectedComplianceSnapshotHash =
    binding?.expectedComplianceSnapshotHash ?? interrupt.complianceSnapshotHash;
  return {
    resume: [
      {
        interruptId: interrupt.id,
        status,
        payload: {
          decision: 'APPROVED' as const,
          idempotencyKey,
          ...actor,
          expectedRevision: binding?.expectedRevision ?? interrupt.revision!,
          expectedPlanHash: binding?.expectedPlanHash ?? interrupt.planHash!,
          ...(decisionSetId ? { decisionSetId } : {}),
          ...(selectedCandidateId ? { selectedCandidateId } : {}),
          ...(expectedComplianceSnapshotHash ? { expectedComplianceSnapshotHash } : {}),
        },
      },
    ],
  };
}

export async function setScenario(
  stack: E2eStack,
  patch: { budgetCents?: number; peerBMaxT?: number | null; scenarioId?: DemoScenarioId },
) {
  return postJson(stack.api.baseUrl, '/api/dev/scenario', patch);
}

export async function setPreferences(
  baseUrl: string,
  payload: BuyerPreferences & { threadId?: string },
) {
  return postJson(baseUrl, '/api/preferences', payload);
}

export async function selectCandidate(
  baseUrl: string,
  threadId: string,
  payload: { decisionSetId: string; candidateId: string; expectedRevision: number; actorId?: string },
) {
  return postJson(baseUrl, `/api/runs/${encodeURIComponent(threadId)}/select-candidate`, payload);
}

export async function triggerRegulatoryReplay(
  baseUrl: string,
  threadId: string,
  updateId?: string,
) {
  return postJson(baseUrl, '/api/dev/regulatory-replay', {
    threadId,
    ...(updateId ? { updateId } : {}),
  });
}

export function localOrderRows(api: ApiInstance) {
  return api.deps.db
    .prepare(
      `SELECT id, order_code, supplier_id, route_id, qty_t, total_landed_cents, status
       FROM orders WHERE status = 'CREATED_LOCAL' ORDER BY supplier_id, route_id`,
    )
    .all() as Array<{
    id: string;
    order_code: string;
    supplier_id: string;
    route_id: string | null;
    qty_t: number;
    total_landed_cents: number;
    status: string;
  }>;
}

export async function getState(baseUrl: string, threadId: string): Promise<CarbonClearUiState> {
  const res = await fetch(`${baseUrl}/api/state?threadId=${encodeURIComponent(threadId)}`);
  if (!res.ok) throw new Error(`GET /api/state failed: ${res.status}`);
  return (await res.json()) as CarbonClearUiState;
}

export async function postJson(baseUrl: string, path: string, body: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as any };
}

/** Row counts straight from the API's SQLite handle: the ground truth behind every HTTP answer. */
export function dbCounts(api: ApiInstance) {
  const n = (sql: string) => (api.deps.db.prepare(sql).get() as { n: number }).n;
  return {
    requests: n('SELECT COUNT(*) AS n FROM requests'),
    offers: n('SELECT COUNT(*) AS n FROM offers'),
    plans: n('SELECT COUNT(*) AS n FROM recovery_plans'),
    localOrders: n(`SELECT COUNT(*) AS n FROM orders WHERE status = 'CREATED_LOCAL'`),
    approvals: n('SELECT COUNT(*) AS n FROM approvals'),
  };
}
