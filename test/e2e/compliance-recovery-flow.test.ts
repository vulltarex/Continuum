import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approvalResume,
  dbCounts,
  getState,
  localOrderRows,
  postJson,
  resetStack,
  runSse,
  selectCandidate,
  setPreferences,
  setScenario,
  startE2eStack,
  triggerRegulatoryReplay,
  type E2eStack,
} from './support/api-harness.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CFO = { actorId: 'cfo-continuum', actorRole: 'Aprobator financiar' as const };
const NOMINAL_NOTICE =
  'Alertă furnizor #1042 (Ucraina): Linia de laminare la cald aferentă PO #1042 (500 t, CN 72083800) s-a oprit complet. Confirmarea semnată de eliberare integrală fără penalități (REL-UA-1042-SIGNED) este atașată.';

describe('Continuum P0 19-Point Compliance, Multi-Candidate HITL & Replay E2E Acceptance Suite (#51)', () => {
  let stack: E2eStack;

  beforeAll(async () => {
    stack = await startE2eStack();
  }, 30_000);

  afterAll(async () => {
    await stack?.close();
  });

  beforeEach(async () => {
    await resetStack(stack);
  });

  it('Tests #1 & #2: demo_restricted_origin blocks cheapest Peer D (€354.5k) even when marked Favorite', async () => {
    const scen = await setScenario(stack, { scenarioId: 'demo_restricted_origin' });
    expect(scen.status).toBe(200);
    await setPreferences(stack.api.baseUrl, { favoriteSupplierIds: ['D'], trustedOnly: false });

    const run = await runSse(stack.api.baseUrl, 'thr-e2e-restricted', 'run-e2e-restricted', {
      forwardedProps: {
        workflowMode: 'RECOVERY',
        scenarioId: 'demo_restricted_origin',
        actorRole: 'Aprobator financiar',
        rawNotice: NOMINAL_NOTICE,
        favoriteSupplierIds: ['D'],
      },
    });

    expect(run.runError).toBeNull();
    expect(run.interrupt?.reason).toBe('hitl_plan_approval');

    const state = await getState(stack.api.baseUrl, 'thr-e2e-restricted');
    const offerD = state.offers.find((o) => o.supplierId === 'D')!;
    expect(offerD).toBeDefined();
    expect(state.complianceByOfferId?.[offerD.id]?.overallStatus).toBe('BLOCKED');
    expect(state.decisionSet?.candidates.map((c) => c.planKey)).toEqual(['B1+C2', 'B1+C1']);
    expect(
      state.decisionSet?.candidates.some((c) => c.plan.lines.some((l) => l.supplierId === 'D')),
    ).toBe(false);
    expect(state.winningPlan?.planKey).toBe('B1+C2');
  });

  it('Tests #3, #4, #7, #8 & #17: demo_recovery_compliance retrieves real A2A evidence, unlocks B1+D1 distinct from B1+C2, enforces complete 500t plans, and passes anti-leak checks', async () => {
    await setScenario(stack, { scenarioId: 'demo_recovery_compliance' });
    await setPreferences(stack.api.baseUrl, { favoriteSupplierIds: ['D'], trustedOnly: false });

    const run = await runSse(stack.api.baseUrl, 'thr-e2e-comp', 'run-e2e-comp', {
      forwardedProps: {
        workflowMode: 'RECOVERY',
        scenarioId: 'demo_recovery_compliance',
        actorRole: 'Aprobator financiar',
        rawNotice: NOMINAL_NOTICE,
        favoriteSupplierIds: ['D'],
      },
    });

    expect(run.runError).toBeNull();
    expect(run.interrupt?.reason).toBe('hitl_plan_approval');

    const state = await getState(stack.api.baseUrl, 'thr-e2e-comp');
    const offerD = state.offers.find((o) => o.supplierId === 'D')!;

    // #3: Real A2A compliance.evidence_request dispatched to Peer D
    const evOutbound = state.a2aTranscript.filter(
      (e) => e.direction === 'OUTBOUND' && e.messageType.includes('EVIDENCE'),
    );
    expect(evOutbound.length).toBeGreaterThanOrEqual(1);
    expect(evOutbound.some((e) => e.peerId === 'D')).toBe(true);

    // #4 & #8: Valid evidence unblocks D -> PASS; B1+D1 (€378.5k, Trusted) differs from B1+C2 (€377k, Recommended)
    expect(state.complianceByOfferId?.[offerD.id]?.overallStatus).toBe('PASS');
    const ds = state.decisionSet!;
    expect(ds.status).toBe('OPEN');
    expect(ds.candidates.every((c) => c.executable)).toBe(true);
    const candBC2 = ds.candidates.find((c) => c.planKey === 'B1+C2')!;
    const candBD1 = ds.candidates.find((c) => c.planKey === 'B1+D1')!;
    expect(candBC2).toBeDefined();
    expect(candBD1).toBeDefined();
    expect(candBC2.plan.landedCostCents).toBe(37_700_000);
    expect(candBD1.plan.landedCostCents).toBe(37_850_000);
    expect(candBD1.categories).toContain('TRUSTED_ALTERNATIVE');
    expect(candBC2.candidateId).not.toBe(candBD1.candidateId);

    // #7: Every executable candidate supplies the complete 500 t demand (no partial single offer approvable)
    for (const cand of ds.candidates) {
      const totalQty = cand.plan.lines.reduce((s, l) => s + l.qtyT, 0);
      expect(totalQty).toBe(500);
    }

    // #17: Anti-leak across ALL outbound A2A messages (RFQ, counteroffer, confirm, evidence request)
    const outboundEntries = state.a2aTranscript.filter((e) => e.direction === 'OUTBOUND');
    expect(outboundEntries.length).toBeGreaterThanOrEqual(4);
    for (const entry of outboundEntries) {
      expect(entry.leakCheckPassed).toBe(true);
      const wire = JSON.stringify((entry.redactedPayload as Record<string, unknown>).wirePayload ?? entry.redactedPayload);
      expect(wire).not.toMatch(/380000|8000000|\bbudget\b|\bdowntime\b|internalRationale/i);
    }
  });

  it('Tests #5 & #6: invalid, stale, mismatched-lot, and refused A2A evidence leave Peer D visible in offers but non-approvable', async () => {
    const behaviors = ['provide_invalid', 'provide_stale', 'provide_mismatched_lot', 'refuse'] as const;

    for (const behavior of behaviors) {
      await resetStack(stack);
      await setScenario(stack, { scenarioId: 'demo_recovery_compliance' });
      const ov = await fetch(`${stack.peers.D.baseUrl}/dev/override`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarioId: 'demo_recovery_compliance', evidenceBehavior: behavior }),
      });
      expect(ov.status).toBe(200);

      const threadId = `thr-fault-${behavior}`;
      const run = await runSse(stack.api.baseUrl, threadId, `run-fault-${behavior}`, {
        forwardedProps: {
          workflowMode: 'RECOVERY',
          scenarioId: 'demo_recovery_compliance',
          actorRole: 'Aprobator financiar',
          rawNotice: NOMINAL_NOTICE,
          favoriteSupplierIds: ['D'],
        },
      });
      expect(run.runError).toBeNull();

      const state = await getState(stack.api.baseUrl, threadId);
      const offerD = state.offers.find((o) => o.supplierId === 'D');
      expect(offerD).toBeDefined();
      expect(state.complianceByOfferId?.[offerD!.id]?.overallStatus).not.toBe('PASS');
      expect(state.complianceByOfferId?.[offerD!.id]?.approvable).toBe(false);
      expect(
        state.decisionSet?.candidates.some(
          (c) => c.executable && c.plan.lines.some((l) => l.supplierId === 'D'),
        ),
      ).toBe(false);
    }
  });

  it('Tests #9, #10, #11, #13 & #16: selecting B1+D1 updates pending interrupt, approves ONLY B1+D1 local POs, replays idempotently, and survives F5 + hard API restart', async () => {
    await setScenario(stack, { scenarioId: 'demo_recovery_compliance' });

    const threadId = 'thr-e2e-select-commit';
    const run = await runSse(stack.api.baseUrl, threadId, 'run-e2e-select-commit', {
      forwardedProps: {
        workflowMode: 'RECOVERY',
        scenarioId: 'demo_recovery_compliance',
        actorRole: 'Aprobator financiar',
        rawNotice: NOMINAL_NOTICE,
        favoriteSupplierIds: ['D'],
      },
    });
    expect(run.interrupt).not.toBeNull();

    const beforeSelect = await getState(stack.api.baseUrl, threadId);
    const ds = beforeSelect.decisionSet!;
    const candBD1 = ds.candidates.find((c) => c.planKey === 'B1+D1')!;
    expect(candBD1).toBeDefined();

    // #9: Select B1+D1 via REST API -> backend selectedCandidateId agrees
    const selRes = await selectCandidate(stack.api.baseUrl, threadId, {
      decisionSetId: ds.decisionSetId,
      candidateId: candBD1.candidateId,
      expectedRevision: ds.revision,
      actorId: CFO.actorId,
    });
    expect(selRes.status).toBe(200);
    expect(selRes.json.state.selectedCandidateId).toBe(candBD1.candidateId);

    // #10: GET /api/state updates pending approval payload/binding to B1+D1
    const afterSelect = await getState(stack.api.baseUrl, threadId);
    expect(afterSelect.selectedCandidateId).toBe(candBD1.candidateId);
    expect(afterSelect.pendingInterrupt?.selectedCandidateId).toBe(candBD1.candidateId);
    expect(afterSelect.pendingInterrupt?.planHash).toBe(candBD1.planHash);
    expect(afterSelect.pendingInterrupt?.landedCostCents).toBe(37_850_000);
    expect(afterSelect.pendingInterrupt?.requiredRole).toBe('Aprobator financiar');

    // #11: Approving B1+D1 creates ONLY B1 (200t) and D1 (300t) local POs — NEVER C2!
    const approve = await runSse(
      stack.api.baseUrl,
      threadId,
      'run-e2e-approve-bd1',
      approvalResume(afterSelect.pendingInterrupt!, CFO, 'idem-bd1-1'),
    );
    expect(approve.runError).toBeNull();

    const orders = localOrderRows(stack.api);
    expect(orders).toHaveLength(2);
    expect(orders.map((o) => `${o.supplier_id}:${o.route_id}:${o.qty_t}`)).toEqual([
      'B:B1:200',
      'D:D1:300',
    ]);
    expect(orders.some((o) => o.supplier_id === 'C')).toBe(false);

    // #13: Idempotent retry replays cleanly with zero duplicate POs
    const retry = await runSse(
      stack.api.baseUrl,
      threadId,
      'run-e2e-approve-bd1-retry',
      approvalResume(afterSelect.pendingInterrupt!, CFO, 'idem-bd1-1'),
    );
    expect(retry.runError).toBeNull();
    expect(dbCounts(stack.api).localOrders).toBe(2);

    // #16: Browser refresh (GET /api/state) AND hard API process restart restore exact state & POs
    const beforeRestart = await getState(stack.api.baseUrl, threadId);
    expect(beforeRestart.workflowState).toBe('COMMITTED_LOCAL');
    expect(beforeRestart.decisionSet?.status).toBe('COMMITTED');
    expect(beforeRestart.decisionSet?.committedCandidateId).toBe(candBD1.candidateId);
    expect(beforeRestart.createdLocalOrders).toHaveLength(2);

    await stack.restartApi();
    const afterRestart = await getState(stack.api.baseUrl, threadId);
    expect(afterRestart.workflowState).toBe('COMMITTED_LOCAL');
    expect(afterRestart.selectedCandidateId).toBe(candBD1.candidateId);
    expect(afterRestart.decisionSet?.committedCandidateId).toBe(candBD1.candidateId);
    expect(afterRestart.createdLocalOrders.map((o) => `${o.supplierId}:${o.routeId}:${o.qtyT}`)).toEqual([
      'B:B1:200',
      'D:D1:300',
    ]);
    expect(dbCounts(stack.api).localOrders).toBe(2);
  });

  it('Test #12: two concurrent approvals targeting different candidates (B1+C2 vs B1+D1) produce strictly ONE commitment and strictly 2 local POs', async () => {
    await setScenario(stack, { scenarioId: 'demo_recovery_compliance' });
    const threadId = 'thr-e2e-concurrency';
    await runSse(stack.api.baseUrl, threadId, 'run-e2e-conc-init', {
      forwardedProps: {
        workflowMode: 'RECOVERY',
        scenarioId: 'demo_recovery_compliance',
        actorRole: 'Aprobator financiar',
        rawNotice: NOMINAL_NOTICE,
        favoriteSupplierIds: ['D'],
      },
    });

    const state = await getState(stack.api.baseUrl, threadId);
    const interrupt = state.pendingInterrupt!;
    const ds = state.decisionSet!;
    const candBC2 = ds.candidates.find((c) => c.planKey === 'B1+C2')!;
    const candBD1 = ds.candidates.find((c) => c.planKey === 'B1+D1')!;

    const [resA, resB] = await Promise.all([
      runSse(
        stack.api.baseUrl,
        threadId,
        'run-conc-a',
        approvalResume(interrupt, CFO, 'idem-conc-bc2', 'resolved', {
          selectedCandidateId: candBC2.candidateId,
          expectedPlanHash: candBC2.planHash,
        }),
      ),
      runSse(
        stack.api.baseUrl,
        threadId,
        'run-conc-b',
        approvalResume(interrupt, CFO, 'idem-conc-bd1', 'resolved', {
          selectedCandidateId: candBD1.candidateId,
          expectedPlanHash: candBD1.planHash,
        }),
      ),
    ]);

    const succeeded = [resA, resB].filter((r) => r.runError === null);
    const failed = [resA, resB].filter((r) => r.runError !== null);
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(dbCounts(stack.api).localOrders).toBe(2);
    expect(dbCounts(stack.api).approvals).toBe(1);
  });

  it('Test #14: expired confirmations (POST /api/dev/expire-offers) cannot be approved', async () => {
    await setScenario(stack, { scenarioId: 'demo_recovery_compliance' });
    const threadId = 'thr-e2e-expire';
    await runSse(stack.api.baseUrl, threadId, 'run-e2e-expire-init', {
      forwardedProps: {
        workflowMode: 'RECOVERY',
        scenarioId: 'demo_recovery_compliance',
        actorRole: 'Aprobator financiar',
        rawNotice: NOMINAL_NOTICE,
      },
    });

    const before = await getState(stack.api.baseUrl, threadId);
    const exp = await postJson(stack.api.baseUrl, '/api/dev/expire-offers', { threadId });
    expect(exp.status).toBe(200);

    const attempt = await runSse(
      stack.api.baseUrl,
      threadId,
      'run-e2e-expire-approve',
      approvalResume(before.pendingInterrupt!, CFO, 'idem-expired-1'),
    );
    expect(attempt.runError?.code).toBe('QUOTE_EXPIRED');
    expect(dbCounts(stack.api).localOrders).toBe(0);
  });

  it('Test #15: mid-flight simulated regulatory replay invalidates rev-1 approval, fetches supplemental A2A evidence, and publishes rev-2', async () => {
    await setScenario(stack, { scenarioId: 'demo_recovery_compliance' });
    const threadId = 'thr-e2e-replay';
    await runSse(stack.api.baseUrl, threadId, 'run-e2e-replay-init', {
      forwardedProps: {
        workflowMode: 'RECOVERY',
        scenarioId: 'demo_recovery_compliance',
        actorRole: 'Aprobator financiar',
        rawNotice: NOMINAL_NOTICE,
        favoriteSupplierIds: ['D'],
      },
    });

    const rev1State = await getState(stack.api.baseUrl, threadId);
    const rev1Interrupt = rev1State.pendingInterrupt!;
    expect(rev1Interrupt.revision).toBe(1);

    // Trigger simulated regulatory update replay via REST API
    const replayRes = await triggerRegulatoryReplay(
      stack.api.baseUrl,
      threadId,
      'SIM-UPD-2026-MTC-7208',
    );
    expect(replayRes.status).toBe(200);
    expect(replayRes.json.simulated).toBe(true);
    expect(replayRes.json.status).toBe('UPDATED');

    // Old rev-1 approval attempt MUST be rejected server-side!
    const staleApprove = await runSse(
      stack.api.baseUrl,
      threadId,
      'run-e2e-stale-rev1',
      approvalResume(rev1Interrupt, CFO, 'idem-stale-rev1'),
    );
    expect(staleApprove.runError).not.toBeNull();
    expect(dbCounts(stack.api).localOrders).toBe(0);

    // Fresh rev-2 state has updated complianceSnapshotHash, simulated alert, and approves cleanly
    const rev2State = await getState(stack.api.baseUrl, threadId);
    expect(rev2State.revision).toBe(2);
    expect(rev2State.pendingInterrupt?.revision).toBe(2);
    expect(rev2State.decisionSet?.complianceSnapshotHash).not.toBe(
      rev1State.decisionSet?.complianceSnapshotHash,
    );
    expect(rev2State.regulatoryAlerts?.some((a) => a.simulated === true)).toBe(true);

    const freshApprove = await runSse(
      stack.api.baseUrl,
      threadId,
      'run-e2e-approve-rev2',
      approvalResume(rev2State.pendingInterrupt!, CFO, 'idem-fresh-rev2'),
    );
    expect(freshApprove.runError).toBeNull();
    expect(dbCounts(stack.api).localOrders).toBe(2);
  });

  it('Tests #18 & #19: frozen V4 baseline parity (€377k, 0d, -€8k savings, +€288k net benefit) and catalog validation gate exit 0', async () => {
    // After resetStack in beforeEach, activeScenarioId is v4_frozen -> exact V4 nominal numbers
    const threadId = 'thr-e2e-v4-parity';
    const run = await runSse(stack.api.baseUrl, threadId, 'run-e2e-v4-parity', {
      forwardedProps: {
        workflowMode: 'RECOVERY',
        actorRole: 'Aprobator financiar',
        rawNotice: NOMINAL_NOTICE,
      },
    });
    expect(run.runError).toBeNull();

    const state = await getState(stack.api.baseUrl, threadId);
    expect(state.winningPlan?.planKey).toBe('B1+C2');
    expect(state.winningPlan?.landedCostCents).toBe(37_700_000);
    expect(state.winningPlan?.downtimeDays).toBe(0);
    expect(state.negotiatedSavingsCents).toBe(800_000);
    expect(state.netEconomicBenefitVsACents).toBe(28_800_000);

    // Pre-freeze compliance catalog validation gate exits 0
    const catalogOut = execFileSync(process.execPath, [
      resolve(REPO_ROOT, 'tools/validate_compliance_catalog.mjs'),
    ]).toString('utf8');
    expect(catalogOut).toContain('OK: Compliance catalog, replay updates, and supplier profiles passed validation');
  });
});
