/**
 * Provider-agnostic LLM tool-calling abstraction supporting live Gemini (@google/genai)
 * and explicitly badged REPLAY MODE for deterministic CI & offline backup.
 * Owned by Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems).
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
