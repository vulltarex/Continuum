/**
 * Provider-agnostic LLM tool-calling abstraction supporting live Gemini (@google/genai)
 * and explicitly badged REPLAY MODE for deterministic CI & offline backup.
 * Owned by Dev 2 (Issue #3).
 */
export type LlmMode = 'LIVE' | 'REPLAY';

export interface LlmToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface LlmClient {
  readonly mode: LlmMode;
  invokeWithTools(input: {
    systemPrompt: string;
    userPrompt: string;
    toolNames: string[];
  }): Promise<{ toolCalls: LlmToolCall[]; text?: string }>;
}
