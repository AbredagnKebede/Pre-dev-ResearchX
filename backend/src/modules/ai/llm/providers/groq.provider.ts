import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { LLMProvider } from '../interfaces/llm-provider.interface';
import {
  ChatParams,
  ChatResponse,
  EmbedResponse,
  LLMProviderName,
} from '../types/llm.types';
import {
  LLMProviderError,
  LLMRateLimitError,
  LLMResourceLimitError,
  LLMServiceUnavailableError,
  LLMTimeoutError,
  LLMValidationError,
  toProviderError,
} from '../errors/llm.errors';
import { GROQ_CHAT } from '../constants/model-ids';
import { LLMKeyPoolService } from '../keypool/key-pool.service';
import type { KeyPoolConfig } from '../keypool/key-pool.config';
import type { KeyLease } from '../keypool/key-pool.types';

/**
 * Groq provider. Pool routing mirrors `GeminiProvider`. The OpenAI SDK binds
 * the API key at constructor time, so when the pool is enabled we build N
 * OpenAI client instances (one per `KeyDescriptor`) — same memory cost as the
 * legacy single client, and we keep per-key HTTP connection pools warm.
 *
 * Deviation from initial design doc: original sketch used a single OpenAI
 * client with per-call `Authorization` header override. Rejected because
 * (a) per-call header override is fragile across OpenAI SDK majors, and
 * (b) N clients give symmetric code with Gemini. Memory cost is trivial.
 */
@Injectable()
export class GroqProvider implements LLMProvider {
  private readonly logger = new Logger(GroqProvider.name);
  private readonly legacyClient: OpenAI | null = null;
  private readonly keyClients: Map<string, OpenAI> | null = null;
  private readonly defaultChatModel: string;
  private readonly timeout = 30000;
  private readonly baseURL = 'https://api.groq.com/openai/v1';
  private readonly poolEnabled: boolean;

  /** See `GeminiProvider` for the rationale behind the decorator-free constructor. */
  constructor(
    private configService: ConfigService,
    private readonly keyPool?: LLMKeyPoolService,
    keyPoolConfig?: KeyPoolConfig
  ) {
    this.defaultChatModel =
      this.configService.get<string>('GROQ_MODEL') || GROQ_CHAT.SMALL;

    const providerKeys = keyPoolConfig?.providers.get('groq')?.keys ?? [];
    this.poolEnabled = Boolean(
      this.keyPool?.isEnabled() && providerKeys.length > 0
    );

    if (this.poolEnabled) {
      this.keyClients = new Map();
      for (const key of providerKeys) {
        this.keyClients.set(key.id, this.buildClient(key.value));
      }
      this.logger.log(
        `Groq provider running with KEY POOL (${providerKeys.length} keys)`
      );
    } else {
      const apiKey = this.configService.get<string>('GROQ_API_KEY');
      if (!apiKey) {
        this.logger.warn(
          'GROQ_API_KEY not configured. Groq provider will be disabled.'
        );
        return;
      }
      this.legacyClient = this.buildClient(apiKey);
    }
  }

  getProviderName(): LLMProviderName {
    return 'groq';
  }

  getCapabilities() {
    return {
      jsonObject: true,
      jsonSchema: false,
      strictJsonSchema: false,
      toolCalls: false,
    };
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    const model = params.model || this.defaultChatModel;

    if (this.poolEnabled && this.keyPool && this.keyClients) {
      return this.keyPool.withKey<ChatResponse>(
        'groq',
        async lease => {
          const response = await this.doChat(
            this.resolveClient(lease),
            params,
            model
          );
          return { ...response, key_id: lease.keyId };
        },
        {
          model,
          perKeyRpmCap: this.rpmCapFor(),
        }
      );
    }

    if (!this.legacyClient) {
      throw new LLMProviderError('Groq client not initialized', 'groq');
    }
    return this.doChat(this.legacyClient, params, model);
  }

  async embed(): Promise<EmbedResponse> {
    throw new LLMProviderError(
      'Groq does not support embeddings. Please use a different provider for embedding operations.',
      'groq',
      501
    );
  }

  async checkHealth(): Promise<{
    healthy: boolean;
    responseTimeMs?: number;
    error?: string;
  }> {
    const client = this.pickHealthCheckClient();
    if (!client) {
      return { healthy: false, error: 'Client not initialized' };
    }

    try {
      const startTime = Date.now();
      await client.chat.completions.create({
        model: this.defaultChatModel,
        messages: [{ role: 'user', content: 'test' }],
        max_tokens: 5,
      });
      const responseTimeMs = Date.now() - startTime;
      return { healthy: true, responseTimeMs };
    } catch (error: unknown) {
      const e = toProviderError(error);
      if (e.status === 401 || e.status === 403) {
        return { healthy: false, error: 'Invalid API key' };
      }
      return {
        healthy: false,
        error: e.message || 'Health check failed',
      };
    }
  }

  // ─── private ─────────────────────────────────────────────────────────────

  private buildClient(apiKey: string): OpenAI {
    return new OpenAI({
      apiKey,
      baseURL: this.baseURL,
      timeout: this.timeout,
      maxRetries: 0,
    });
  }

  private resolveClient(lease: KeyLease): OpenAI {
    const client = this.keyClients?.get(lease.keyId);
    if (!client) {
      throw new LLMProviderError(
        `Groq client for leased key_id ${lease.keyId} is missing — provider/pool config drift`,
        'groq'
      );
    }
    return client;
  }

  private pickHealthCheckClient(): OpenAI | null {
    if (this.legacyClient) return this.legacyClient;
    const first = this.keyClients?.values().next();
    return first && !first.done ? first.value : null;
  }

  private async doChat(
    client: OpenAI,
    params: ChatParams,
    model: string
  ): Promise<ChatResponse> {
    const timeout = params.timeout || this.timeout;
    const controller = params.timeout ? new AbortController() : undefined;
    const timeoutId = params.timeout
      ? setTimeout(() => controller?.abort(), timeout)
      : undefined;

    try {
      const response = await client.chat.completions.create(
        {
          model,
          messages: params.messages.map(msg => ({
            role: msg.role,
            content: msg.content,
          })),
          temperature: params.temperature,
          max_tokens: params.max_tokens,
          response_format:
            params.response_format as OpenAI.Chat.Completions.ChatCompletionCreateParams['response_format'],
          tools: params.tools as OpenAI.Chat.Completions.ChatCompletionTool[],
          tool_choice:
            params.tool_choice as OpenAI.Chat.Completions.ChatCompletionToolChoiceOption,
        },
        { signal: controller?.signal }
      );

      if (timeoutId) clearTimeout(timeoutId);

      if (!response.choices || response.choices.length === 0) {
        throw new LLMProviderError('No choices returned from Groq API', 'groq');
      }

      const content = response.choices[0]?.message?.content || '';
      const usage = response.usage;
      if (!content) {
        this.logger.warn('Empty content returned from Groq API');
      }

      return {
        content,
        usage: {
          prompt_tokens: usage?.prompt_tokens || 0,
          completion_tokens: usage?.completion_tokens || 0,
          total_tokens: usage?.total_tokens || 0,
        },
        model: response.model,
        provider: 'groq',
        tool_calls: response.choices[0]?.message
          ?.tool_calls as ChatResponse['tool_calls'],
        finish_reason: response.choices[0]?.finish_reason ?? undefined,
      };
    } catch (error: unknown) {
      if (timeoutId) clearTimeout(timeoutId);
      throw this.handleError(error, params.timeout);
    }
  }

  /**
   * Per-key RPM cap. Groq's free-tier RPM cap is account-wide (30 across all
   * models, not per-model), so the per-key cap is a flat 24 = floor(30 × 0.8)
   * regardless of model.
   */
  private rpmCapFor(): number {
    return 24;
  }

  private handleError(error: unknown, timeout?: number): Error {
    const e = toProviderError(error);
    const cause = error instanceof Error ? error : undefined;
    const effectiveTimeout = timeout || this.timeout;

    if (
      e.code === 'ECONNABORTED' ||
      e.code === 'ETIMEDOUT' ||
      e.message?.includes('timeout') ||
      e.message?.toLowerCase().includes('timed out') ||
      e.name === 'AbortError'
    ) {
      return new LLMTimeoutError('groq', effectiveTimeout, cause);
    }

    if (e.status === 429) {
      const retryAfter =
        e.response?.headers?.['retry-after'] ||
        e.response?.headers?.['x-ratelimit-reset-requests'];
      const retryAfterSeconds = retryAfter
        ? this.parseRetryAfter(retryAfter)
        : undefined;
      return new LLMRateLimitError('groq', retryAfterSeconds, cause);
    }

    if (e.status === 413) {
      const isTokenLimit =
        e.message?.includes('TPM') ||
        e.message?.includes('tokens per minute') ||
        e.message?.includes('token');
      return new LLMResourceLimitError(
        'groq',
        isTokenLimit ? 'tokens' : 'size',
        413,
        cause
      );
    }

    if (e.status === 504)
      return new LLMTimeoutError('groq', effectiveTimeout, cause);
    if (e.status === 503 || e.status === 502 || e.status === 500) {
      return new LLMServiceUnavailableError('groq', cause);
    }
    if (e.status === 409)
      return new LLMResourceLimitError('groq', 'quota', 409, cause);
    if (e.status !== undefined && e.status >= 400 && e.status < 500) {
      return new LLMValidationError(
        'groq',
        e.message || 'Validation error',
        e.status,
        cause
      );
    }

    return new LLMProviderError(
      e.message || 'Unknown error',
      'groq',
      e.status,
      cause
    );
  }

  private parseRetryAfter(retryAfter: string | number): number | undefined {
    if (typeof retryAfter === 'number') return retryAfter;
    const str = String(retryAfter).trim();
    const match = str.match(/^(\d+)([smh])?$/i);
    if (!match || !match[1]) return undefined;
    const value = parseInt(match[1], 10);
    const unit = match[2]?.toLowerCase();
    switch (unit) {
      case 's':
        return value;
      case 'm':
        return value * 60;
      case 'h':
        return value * 3600;
      default:
        return value;
    }
  }
}
