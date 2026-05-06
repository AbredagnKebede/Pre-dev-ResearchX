export type LLMProviderName = 'openai' | 'anthropic' | 'google' | 'groq' | 'openrouter';

export type MessageRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: MessageRole;
  content: string;
}

export interface ChatParams {
  messages: ChatMessage[];
  model?: string;
  temperature?: number;
  max_tokens?: number;
  response_format?: { type: 'json_object' } | { type: 'text' };
  timeout?: number; // Optional timeout in milliseconds (overrides provider default)
  /**
   * `ProjectBudgetService` per call. When omitted (e.g. PM AI / health
   * checks running outside a project context), the adapter skips budget
   * enforcement and the call is "free" from the budget's perspective.
   */
  research_project_id?: string;
  /**
   * payload. Emitted on every LLM span log entry so traces can be correlated
   * across the API, workers, and LLM providers without a full OTel collector.
   */
  traceparent?: string;
}

export interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface ChatResponse {
  content: string;
  usage: TokenUsage;
  model: string;
  provider: LLMProviderName;
}

export interface EmbedParams {
  input: string | string[];
  model?: string;
}

export interface EmbedResponse {
  embeddings: number[][];
  usage: { total_tokens: number };
  model: string;
  provider: LLMProviderName;
}

export interface ProviderConfig {
  enabled: boolean;
  apiKey: string;
  defaultChatModel: string;
  defaultEmbedModel?: string;
  timeout: number;
  maxRetries: number;
}

export interface ProviderHealth {
  provider: LLMProviderName;
  status: 'healthy' | 'degraded' | 'down';
  lastChecked: Date;
  responseTimeMs?: number;
  error?: string;
}

export interface RetryOptions {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  retryablePredicate: (error: Error) => boolean;
}

