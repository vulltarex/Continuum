import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HttpAgent, type BaseEvent } from '@ag-ui/client';
import type {
  AssistantAskResponse,
  CarbonClearUiState,
  PendingInterruptDto,
} from '@carbonclear/shared';
import { createApiApp, createDefaultDeps, type ApiDeps } from '../../apps/api/src/index.js';
import { startPeerServer, type RunningPeerServer } from '../../apps/peers/src/server.js';

const NOMINAL_NOTICE =
  'Alertă furnizor #1042 (Ucraina): Linia de laminare la cald aferentă PO #1042 (500 t, CN 72083800) s-a oprit complet. Niciuna dintre cele 500 t nu a fost expediată. Confirmarea semnată de eliberare integrală fără penalități (REL-UA-1042-SIGNED) este atașată.';

interface RunResult {
  events: BaseEvent[];
  lastSnapshot: CarbonClearUiState | null;
  interrupt: PendingInterruptDto | null;
  runError: { code?: string; message?: string } | null;
}

async function runLiveAgent(
  apiBaseUrl: string,
  threadId: string,
  runId: string,
  params: Parameters<HttpAgent['runAgent']>[0],
): Promise<RunResult> {
  const agent = new HttpAgent({
    url: `${apiBaseUrl}/ag-ui/run`,
    threadId,
    headers: { Accept: 'text/event-stream' },
  });

  const events: BaseEvent[] = [];
  let lastSnapshot: CarbonClearUiState | null = null;
  let interrupt: PendingInterruptDto | null = null;
  let runError: { code?: string; message?: string } | null = null;

  try {
    await agent.runAgent(
      { runId, ...params },
      {
        onEvent: ({ event }) => {
          events.push(event);
          if (event.type === 'STATE_SNAPSHOT') {
            lastSnapshot = (event as { snapshot: CarbonClearUiState }).snapshot;
          } else if (event.type === 'RUN_FINISHED') {
            const outcome = (
              event as {
                outcome?: {
                  type?: string;
                  interrupts?: Array<{ metadata?: { carbonclear?: PendingInterruptDto } }>;
                };
              }
            ).outcome;
            if (outcome?.type === 'interrupt') {
              interrupt = outcome.interrupts?.[0]?.metadata?.carbonclear ?? null;
            }
          } else if (event.type === 'RUN_ERROR') {
            const errEvt = event as { code?: string; message?: string };
            runError = { code: errEvt.code, message: errEvt.message };
          }
        },
      },
    );
  } catch (err) {
    if (!runError) {
      runError = { message: err instanceof Error ? err.message : String(err) };
    }
  }

  return { events, lastSnapshot, interrupt, runError };
}

describe('Live Cross-Component Stack Wiring (#12 — Gemini 4 Neon Ultra)', () => {
  let peerB: RunningPeerServer;
  let peerC: RunningPeerServer;
  let peerD: RunningPeerServer;
  let deps: ApiDeps;
  let apiServer: Server;
  let apiBaseUrl: string;

  beforeAll(async () => {
    [peerB, peerC, peerD] = await Promise.all([
      startPeerServer('B', { port: 0 }),
      startPeerServer('C', { port: 0 }),
      startPeerServer('D', { port: 0 }),
    ]);

    deps = createDefaultDeps({
      SQLITE_DB_PATH: ':memory:',
      LLM_MODE: 'replay',
      PEER_B_URL: peerB.baseUrl,
      PEER_C_URL: peerC.baseUrl,
      PEER_D_URL: peerD.baseUrl,
    });

    const app = createApiApp(deps);
    apiServer = app.listen(0, '127.0.0.1');
    await once(apiServer, 'listening');
    const addr = apiServer.address() as AddressInfo;
    apiBaseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    deps.db.close();
    await Promise.all([peerB.close(), peerC.close(), peerD.close()]);
  });

  beforeEach(async () => {
    const resetRes = await fetch(`${apiBaseUrl}/api/dev/reset`, { method: 'POST' });
    expect(resetRes.status).toBe(200);
  });

  it('defaults to live workflow wiring and reports all 3 real A2A peer AgentCards healthy', async () => {
    expect(deps.workflowProvider).toBe('live');

    const res = await fetch(`${apiBaseUrl}/api/health`);
    expect(res.status).toBe(200);
    const health = (await res.json()) as {
      ok: boolean;
      sqlite: string;
      workflowProvider: string;
      llmMode: string;
      assistantAvailable: boolean;
      peers: Record<'B' | 'C' | 'D', { url: string; reachable: boolean }>;
    };

    expect(health.ok).toBe(true);
    expect(health.sqlite).toBe('ok');
    expect(health.workflowProvider).toBe('live');
    expect(health.llmMode).toBe('REPLAY');
    expect(health.assistantAvailable).toBe(true);
    expect(health.peers.B.reachable).toBe(true);
    expect(health.peers.C.reachable).toBe(true);
    expect(health.peers.D.reachable).toBe(true);

    // Explicit WORKFLOW_MODE=mock opt-in still works for isolated tests
    const mockDeps = createDefaultDeps({ SQLITE_DB_PATH: ':memory:', WORKFLOW_MODE: 'mock' });
    expect(mockDeps.workflowProvider).toBe('mock');
    mockDeps.db.close();
  });

  it('executes live PO #1042 recovery (B1+C2 €377k, 0d downtime, CBAM flip, RBAC gate, HITL commit, F5 reload & Ask CarbonClear)', async () => {
    const threadId = 'thread-live-po1042';
    const run = await runLiveAgent(apiBaseUrl, threadId, 'run-live-1', {
      forwardedProps: {
        workflowMode: 'RECOVERY',
        actorRole: 'Aprobator financiar',
        rawNotice: NOMINAL_NOTICE,
      },
    });

    expect(run.runError).toBeNull();
    expect(run.interrupt).not.toBeNull();
    expect(run.interrupt?.reason).toBe('hitl_plan_approval');
    expect(run.interrupt?.requiredRole).toBe('Aprobator financiar');
    expect(run.interrupt?.landedCostCents).toBe(37700000);

    // Simulated F5 reload before approval via GET /api/state
    const reloadBeforeRes = await fetch(`${apiBaseUrl}/api/state?threadId=${threadId}`);
    expect(reloadBeforeRes.status).toBe(200);
    const stateBefore = (await reloadBeforeRes.json()) as CarbonClearUiState;

    expect(stateBefore.workflowMode).toBe('RECOVERY');
    expect(stateBefore.workflowState).toBe('AWAITING_APPROVAL');
    expect(stateBefore.initialOrder?.orderCode).toBe('PO-1042');
    expect(stateBefore.initialOrder?.status).toBe('AT_RISK');
    expect(stateBefore.benchmarkA).not.toBeNull();
    expect(stateBefore.benchmarkA?.economicCostCents).toBe(66500000);
    expect(stateBefore.winningPlan?.planKey).toBe('B1+C2');
    expect(stateBefore.winningPlan?.landedCostCents).toBe(37700000);
    expect(stateBefore.winningPlan?.downtimeDays).toBe(0);
    expect(stateBefore.winningPlan?.confirmed).toBe(true);
    expect(stateBefore.negotiatedSavingsCents).toBe(800000);
    expect(stateBefore.netEconomicBenefitVsACents).toBe(28800000);
    expect(stateBefore.cbamComparison?.cbamFlipDetected).toBe(true);
    expect(stateBefore.a2aTranscript.length).toBeGreaterThanOrEqual(6);
    expect(stateBefore.pendingInterrupt?.id).toBe(run.interrupt?.id);

    // Server-side RBAC: Achizitor cannot approve €377,000 (> €200,000)
    const denied = await runLiveAgent(apiBaseUrl, threadId, 'run-live-1-deny', {
      resume: [
        {
          interruptId: run.interrupt!.id,
          status: 'resolved',
          payload: {
            decision: 'APPROVED',
            idempotencyKey: 'idem-achizitor-deny',
            actorId: 'achizitor-demo',
            actorRole: 'Achizitor',
            expectedRevision: run.interrupt!.revision!,
            expectedPlanHash: run.interrupt!.planHash!,
          },
        },
      ],
    });
    expect(denied.runError?.code).toBe('ROLE_LIMIT_EXCEEDED');

    // Aprobator financiar commits atomically -> 2 local POs created + PO-1042 RECOVERY_AUTHORIZED_LOCAL
    const approved = await runLiveAgent(apiBaseUrl, threadId, 'run-live-1-approve', {
      resume: [
        {
          interruptId: run.interrupt!.id,
          status: 'resolved',
          payload: {
            decision: 'APPROVED',
            idempotencyKey: 'idem-aprobator-commit',
            actorId: 'aprobator-demo',
            actorRole: 'Aprobator financiar',
            expectedRevision: run.interrupt!.revision!,
            expectedPlanHash: run.interrupt!.planHash!,
          },
        },
      ],
    });
    expect(approved.runError).toBeNull();

    // Simulated F5 reload after approval
    const reloadAfterRes = await fetch(`${apiBaseUrl}/api/state?threadId=${threadId}`);
    const stateAfter = (await reloadAfterRes.json()) as CarbonClearUiState;
    expect(stateAfter.workflowState).toBe('COMMITTED_LOCAL');
    expect(stateAfter.pendingInterrupt).toBeNull();
    expect(stateAfter.initialOrder?.status).toBe('RECOVERY_AUTHORIZED_LOCAL');
    expect(stateAfter.createdLocalOrders).toHaveLength(2);
    expect(stateAfter.createdLocalOrders.map((o) => `${o.supplierId}:${o.routeId}:${o.qtyT}`)).toEqual([
      'B:B1:200',
      'C:C2:300',
    ]);

    // Live Ask CarbonClear grounded in committed state
    const askRes = await fetch(`${apiBaseUrl}/api/assistant/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        threadId,
        question: 'Explain why B1+C2 won over B1+D1 and how much negotiation saved.',
      }),
    });
    expect(askRes.status).toBe(200);
    const askJson = (await askRes.json()) as AssistantAskResponse;
    expect(askJson.readOnly).toBe(true);
    expect(askJson.mode).toBe('REPLAY');
    expect(askJson.citations.some((c) => c.id === 'B1+C2')).toBe(true);
  });

  it('executes live CN 72083800 Initial Sourcing end-to-end (Achizitor approval, parentOrderId=null)', async () => {
    const createReqRes = await fetch(`${apiBaseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workflowMode: 'SOURCING',
        presetId: 'hrc-250t-scheduled',
      }),
    });
    expect(createReqRes.status).toBe(201);
    const created = (await createReqRes.json()) as {
      request: { id: string };
      threadId: string;
    };

    const run = await runLiveAgent(apiBaseUrl, created.threadId, 'run-src-live-1', {
      forwardedProps: {
        workflowMode: 'SOURCING',
        requestId: created.request.id,
        actorRole: 'Achizitor',
      },
    });

    expect(run.runError).toBeNull();
    expect(run.interrupt?.reason).toBe('hitl_plan_approval');
    expect(run.interrupt?.requiredRole).toBe('Achizitor');

    const approve = await runLiveAgent(apiBaseUrl, created.threadId, 'run-src-live-approve', {
      resume: [
        {
          interruptId: run.interrupt!.id,
          status: 'resolved',
          payload: {
            decision: 'APPROVED',
            idempotencyKey: 'idem-src-achizitor-1',
            actorId: 'achizitor-demo',
            actorRole: 'Achizitor',
            expectedRevision: run.interrupt!.revision!,
            expectedPlanHash: run.interrupt!.planHash!,
          },
        },
      ],
    });
    expect(approve.runError).toBeNull();

    const stateRes = await fetch(`${apiBaseUrl}/api/state?threadId=${created.threadId}`);
    const state = (await stateRes.json()) as CarbonClearUiState;
    expect(state.workflowMode).toBe('SOURCING');
    expect(state.workflowState).toBe('COMMITTED_LOCAL');
    expect(state.initialOrder).toBeNull();
    expect(state.benchmarkA).toBeNull();
    expect(state.netEconomicBenefitVsACents).toBeNull();
    expect(state.createdLocalOrders.length).toBeGreaterThanOrEqual(1);
    expect(state.createdLocalOrders.every((o) => o.parentOrderId === null)).toBe(true);
    expect(state.createdLocalOrders.reduce((sum, o) => sum + o.qtyT, 0)).toBe(250);
  });

  it('forwards live Q&A scenario overrides (€370k budget & peerBMaxT=150) across processes and resets cleanly', async () => {
    // 1. €370k budget -> B1+C1 (€369.5k, 2d downtime)
    const sc1 = await fetch(`${apiBaseUrl}/api/dev/scenario`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ budgetCents: 37000000 }),
    });
    expect(sc1.status).toBe(200);

    const run370 = await runLiveAgent(apiBaseUrl, 'thread-qa-370k', 'run-qa-370k', {
      forwardedProps: {
        workflowMode: 'RECOVERY',
        actorRole: 'Aprobator financiar',
        rawNotice: NOMINAL_NOTICE,
      },
    });
    expect(run370.runError).toBeNull();
    expect(run370.lastSnapshot?.winningPlan?.planKey).toBe('B1+C1');
    expect(run370.lastSnapshot?.winningPlan?.landedCostCents).toBe(36950000);
    expect(run370.lastSnapshot?.winningPlan?.downtimeDays).toBe(2);

    // 2. Peer B max = 150 t forwarded to real Peer B /dev/override -> C1+D1_300_200 (€351.5k, 3d downtime)
    const sc2 = await fetch(`${apiBaseUrl}/api/dev/scenario`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ budgetCents: 38000000, peerBMaxT: 150 }),
    });
    expect(sc2.status).toBe(200);
    const sc2Json = (await sc2.json()) as { peerOverride: string };
    expect(sc2Json.peerOverride).toBe('forwarded');

    const runB150 = await runLiveAgent(apiBaseUrl, 'thread-qa-b150', 'run-qa-b150', {
      forwardedProps: {
        workflowMode: 'RECOVERY',
        actorRole: 'Aprobator financiar',
        rawNotice: NOMINAL_NOTICE,
      },
    });
    expect(runB150.runError).toBeNull();
    expect(runB150.lastSnapshot?.winningPlan?.planKey).toMatch(/^C1\+D1/);
    expect(
      runB150.lastSnapshot?.winningPlan?.lines.map((l) => `${l.supplierId}:${l.routeId}:${l.qtyT}`),
    ).toEqual(['C:C1:300', 'D:D1:200']);
    expect(runB150.lastSnapshot?.winningPlan?.landedCostCents).toBe(35150000);
    expect(runB150.lastSnapshot?.winningPlan?.downtimeDays).toBe(3);

    // 3. Reset restores both SQLite and Peer B activeLotMaxT = 200
    const resetRes = await fetch(`${apiBaseUrl}/api/dev/reset`, { method: 'POST' });
    const resetJson = (await resetRes.json()) as { ok: boolean; peerReset: string };
    expect(resetJson.ok).toBe(true);
    expect(resetJson.peerReset).toBe('forwarded');

    const peerBHealth = (await (await fetch(`${peerB.baseUrl}/health`)).json()) as {
      activeLotMaxT: number;
    };
    expect(peerBHealth.activeLotMaxT).toBe(200);
  });
});
