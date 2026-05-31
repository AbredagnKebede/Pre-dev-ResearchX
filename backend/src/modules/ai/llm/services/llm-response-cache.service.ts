import { createHash } from 'crypto';
import type { ChatParams, ChatResponse } from '../types/llm.types';
import type { LLMProviderName } from '../types/llm.types';

export interface LLMResponseCacheKeyParts {
  projectId?: string;
  provider: LLMProviderName;
  model: string;
  params: ChatParams;
  schemaVersion?: string;
  retrievalInputHash?: string;
}

export interface LLMResponseCacheEntry {
  response: ChatResponse;
  expiresAt: number;
}

export interface LLMResponseCacheMetricsSink {
  increment(
    name: string,
    labels?: Record<string, string | number>,
    value?: number
  ): void;
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
  }
  return sorted;
}

function sha256(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalize(value)))
    .digest('hex');
}

function cloneResponse(response: ChatResponse): ChatResponse {
  return JSON.parse(JSON.stringify(response)) as ChatResponse;
}

export class LLMResponseCacheService {
  private readonly cache = new Map<string, LLMResponseCacheEntry>();

  constructor(private readonly metrics?: LLMResponseCacheMetricsSink) {}

  makeCacheKey(parts: LLMResponseCacheKeyParts): string {
    const promptHash = sha256(parts.params.messages);
    const paramsHash = sha256({
      temperature: parts.params.temperature,
      max_tokens: parts.params.max_tokens,
      response_format: parts.params.response_format,
      tools: parts.params.tools,
      tool_choice: parts.params.tool_choice,
      structured_output: parts.params.structured_output,
    });

    return [
      'llm-response',
      parts.projectId ?? 'global',
      parts.provider,
      parts.model,
      promptHash,
      paramsHash,
      parts.schemaVersion ?? 'schema-unversioned',
      parts.retrievalInputHash ?? 'retrieval-none',
    ].join(':');
  }

  get(key: string): ChatResponse | null {
    const entry = this.cache.get(key);
    if (!entry) {
      this.metrics?.increment('llm_response_cache_miss_total', {});
      return null;
    }
    if (entry.expiresAt <= Date.now()) {
      this.cache.delete(key);
      this.metrics?.increment('llm_response_cache_miss_total', {
        reason: 'expired',
      });
      return null;
    }
    this.metrics?.increment('llm_response_cache_hit_total', {});
    return cloneResponse(entry.response);
  }

  set(key: string, response: ChatResponse, ttlSeconds: number): void {
    if (!response.content || response.content.trim().length === 0) {
      this.metrics?.increment('llm_response_cache_skip_total', {
        reason: 'empty_response',
      });
      return;
    }
    this.cache.set(key, {
      response: cloneResponse(response),
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
    this.metrics?.increment('llm_response_cache_write_total', {});
  }
}
