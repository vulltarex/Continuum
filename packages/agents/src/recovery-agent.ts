import type { DiagnosisOutcome, OrderDto, RequestConfig } from '@carbonclear/shared';
import type { LlmClient } from './llm-client.js';

/**
 * LLM Role 1: RecoveryAgent (2 narrow tools: record_incident_diagnosis, request_human_clarification).
 * Owned by Dev 2 (Issue #3).
 */
export async function runRecoveryAgent(
  _llm: LlmClient,
  _input: { rawNotice: string; order: OrderDto; request: RequestConfig },
): Promise<DiagnosisOutcome> {
  throw new Error('TODO(Issue #3 · Dev 2): implement RecoveryAgent with NEEDS_CLARIFICATION guardrail');
}
