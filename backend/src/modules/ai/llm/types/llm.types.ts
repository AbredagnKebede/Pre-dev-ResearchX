export type LLMProviderName =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'groq'
  | 'openrouter';

export type MessageRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: MessageRole;
  content: string;
}

export interface JsonSchemaResponseFormat {
  type: 'json_schema';
  json_schema: {
    name: string;
    schema: Record<string, unknown>;
    strict?: boolean;
  };
}

export type ChatResponseFormat =
  | { type: 'json_object' }
  | { type: 'text' }
  | JsonSchemaResponseFormat;

export interface ChatTool {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters: Record<string, unknown>;
  };
}

export type ChatToolChoice =
  | 'auto'
  | 'none'
  | {
      type: 'function';
      function: { name: string };
    };

export type StructuredOutputRequirement = 'preferred' | 'required';

export type StructuredOutputMode =
  | 'text'
  | 'json_object'
  | 'json_schema'
  | 'tool_calls'
  | 'prompt_fallback';

export interface ChatParams {
  messages: ChatMessage[];
  model?: string;
  temperature?: number;
  max_tokens?: number;
  response_format?: ChatResponseFormat;
  tools?: ChatTool[];
  tool_choice?: ChatToolChoice;
  structured_output?: {
    requirement?: StructuredOutputRequirement;
  };
  timeout?: number; // Optional timeout in milliseconds (overrides provider default)
  /**
   * `ProjectBudgetService` per call. Research-pipeline calls must provide
   * this once a project exists; health checks and global admin calls may omit
   * it and bypass budget enforcement.
   */
  research_project_id?: string;
  /**
   * Tenant fairness context used by the distributed LLM concurrency guard.
   * `tenant_id` should be server-derived, never trusted from client input.
   */
  tenant_id?: string;
  tenant_tier?: string;
  /**
   * payload. Emitted on every LLM span log entry so traces can be correlated
   * across the API, workers, and LLM providers without a full OTel collector.
   */
  traceparent?: string;
  cache?: {
    enabled?: boolean;
    /**
     * Writes are caller-controlled because only the caller knows whether the
     * response passed parse/schema/safety validation. Adapter-level cache
     * reads are safe; adapter-level writes must be explicitly requested.
     */
    write?: boolean;
    ttlSeconds?: number;
    schemaVersion?: string;
    retrievalInputHash?: string;
    unsafe?: boolean;
  };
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
  /**
   * Identifier of the API key that fulfilled this request. Only populated
   * when the request was leased through `LLMKeyPoolService.withKey`; absent
   * when the legacy single-client path was used. Carries the SHA-256 prefix
   * `key_id` (not the raw key value) so it is safe to log and emit as a
   * metric label.
   */
  key_id?: string;
  structured_output_mode?: StructuredOutputMode;
  llm_audit?: LLMAuditMetadata;
  tool_calls?: Array<{
    id?: string;
    type: 'function';
    function: {
      name: string;
      arguments: string;
    };
  }>;
  finish_reason?: string;
}

export interface LLMAuditMetadata {
  policy_version: string;
  provider_chain: LLMProviderName[];
  allowed_providers: LLMProviderName[] | 'chain';
  denied_providers: LLMProviderName[];
  audit_redaction_enabled: boolean;
  raw_prompt_logging_enabled: false;
  response_cache_max_ttl_seconds: number;
  retention: {
    raw_prompt_logs: 'disabled';
    raw_output_logs: 'disabled';
    response_cache: 'ttl_capped_in_process';
    provider_audit: 'metadata_only';
  };
  selected_provider: LLMProviderName;
  selected_model: string;
  research_project_id_hash: string | null;
  tenant_id_hash: string | null;
  trace_context: string | null;
  input_message_count: number;
  input_character_count: number;
  structured_output_mode: StructuredOutputMode | null;
  cache_hit: boolean;
  response_cache_ttl_seconds: number | null;
}

export interface EmbedParams {
  input: string | string[];
  model?: string;
  tenant_id?: string;
  tenant_tier?: string;
}

export interface EmbedResponse {
  embeddings: number[][];
  usage: { total_tokens: number };
  model: string;
  provider: LLMProviderName;
  /** See `ChatResponse.key_id` — same semantics for the embed path. */
  key_id?: string;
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
