import type { DiagnosisOutcome, OrderDto, RequestConfig } from '@carbonclear/shared';
import type { LlmClient } from './llm-client.js';

/**
 * LLM Role 1: RecoveryAgent (2 narrow tools: record_incident_diagnosis, request_human_clarification).
 * Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
 */
export async function runRecoveryAgent(
  _llm: LlmClient,
  _input: { rawNotice: string; order: OrderDto; request: RequestConfig },
): Promise<DiagnosisOutcome> {
  throw new Error('TODO(Gemini 4 Neon Ultra): implement RecoveryAgent with NEEDS_CLARIFICATION guardrail');
}
