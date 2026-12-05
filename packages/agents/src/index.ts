import type { AgentRuntimePort } from '@carbonclear/shared';
import { runComplianceAgent } from './compliance-agent.js';
import type { LlmClient } from './llm-client.js';
import { runNegotiationAgent } from './negotiation-agent.js';
import { runRecoveryAgent } from './recovery-agent.js';

export * from './llm-client.js';
export * from './prompts.js';
export * from './recovery-agent.js';
export * from './negotiation-agent.js';
export * from './compliance-agent.js';
export * from './contextual-assistant.js';

/**
 * Creates the bounded AgentRuntimePort (RecoveryAgent + ComplianceAgent + NegotiationAgent)
 * backed by the provided LIVE or REPLAY LlmClient.
 */
export function createAgentRuntime(llm: LlmClient): AgentRuntimePort {
  return {
    diagnoseIncident(input) {
      return runRecoveryAgent(llm, input);
    },
    runComplianceScreening(input) {
      return runComplianceAgent(llm, input);
    },
    runBargaining(input) {
      return runNegotiationAgent(llm, input);
    },
  };
}
