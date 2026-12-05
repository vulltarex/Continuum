import type {
  AgentRuntimePort,
  BenchmarkOffer,
  OptimizerPort,
  PersistencePort,
  PolicyGatewayPort,
  RecoveryWorkflowPort,
} from '@carbonclear/shared';

/**
 * Core recovery workflow orchestration (Diagnosis -> Discovery -> Optimization -> Two-phase Bargaining ->
 * Route-specific Confirmation -> Revalidation -> HITL Interrupt handoff).
 * Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
 *
 * File boundary note:
 * - Neon owns apps/api/src/orchestrator/{state-machine.ts,recovery-workflow.ts} and apps/api/src/gateway/**.
 * - Claude 1 Pro owns apps/api/src/{index.ts,db/**,routes/**} and apps/api/src/orchestrator/{rbac.ts,expiry.ts}.
 * Integration happens strictly through RecoveryWorkflowPort, PersistencePort, and WorkflowEventSink.
 */
export function createRecoveryWorkflow(_deps: {
  persistence: PersistencePort;
  optimizer: OptimizerPort;
  gateway: PolicyGatewayPort;
  agents: AgentRuntimePort;
  benchmarkA: BenchmarkOffer;
}): RecoveryWorkflowPort {
  return {
    async runRecovery() {
      throw new Error(
        'TODO(Gemini 4 Neon Ultra): implement core recovery workflow orchestration across agents, gateway, and optimizer',
      );
    },
  };
}
