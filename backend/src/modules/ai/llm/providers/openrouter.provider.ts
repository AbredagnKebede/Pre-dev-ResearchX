import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { LLMProvider } from '../interfaces/llm-provider.interface';
import {
  ChatParams,
  ChatResponse,
  EmbedParams,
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
import { OPENROUTER_CHAT, OPENROUTER_EMBED } from '../constants/model-ids';
import { LLMKeyPoolService } from '../keypool/key-pool.service';
import type { KeyPoolConfig } from '../keypool/key-pool.config';
import type { KeyLease } from '../keypool/key-pool.types';

/**
 * OpenRouter provider. Pool routing mirrors `GeminiProvider`/`GroqProvider`.
 * OpenRouter's free-tier limits are 20 RPM and 50 RPD per key (across all
 * `:free` models), so the pool enforces both caps when active.
 */
@Injectable()
export class OpenRouterProvider implements LLMProvider {
  private readonly logger = new Logger(OpenRouterProvider.name);
  private readonly legacyClient: OpenAI | null = null;
  private readonly keyClients: Map<string, OpenAI> | null = null;
  private readonly defaultChatModel: string;
  private readonly defaultEmbedModel = OPENROUTER_EMBED;
  private readonly timeout = 30000;
  private readonly baseURL = 'https://openrouter.ai/api/v1';
  private readonly httpReferer?: string;
  private readonly xTitle?: string;
  private readonly poolEnabled: boolean;

  /** See `GeminiProvider` for the rationale behind the decorator-free constructor. */
  constructor(
    private configService: ConfigService,
    private readonly keyPool?: LLMKeyPoolService,
    keyPoolConfig?: KeyPoolConfig
  ) {
    this.defaultChatModel =
      this.configService.get<string>('OPENROUTER_MODEL') ||
      OPENROUTER_CHAT.SMALL;
    this.httpReferer = this.configService.get<string>(
      'OPENROUTER_HTTP_REFERER'
    );
    this.xTitle =
      this.configService.get<string>('OPENROUTER_X_TITLE') || 'ResearchX';

    const providerKeys = keyPoolConfig?.providers.get('openrouter')?.keys ?? [];
    this.poolEnabled = Boolean(
      this.keyPool?.isEnabled() && providerKeys.length > 0
    );

    if (this.poolEnabled) {
      this.keyClients = new Map();
      for (const key of providerKeys) {
        this.keyClients.set(key.id, this.buildClient(key.value));
      }
      this.logger.log(
        `OpenRouter provider running with KEY POOL (${providerKeys.length} keys)`
      );
    } else {
      const apiKey = this.configService.get<string>('OPENROUTER_API_KEY');
      if (!apiKey) {
        this.logger.warn(
          'OPENROUTER_API_KEY not configured. OpenRouter provider will be disabled.'
        );
        return;
      }
      this.legacyClient = this.buildClient(apiKey);
    }
  }

  getProviderName(): LLMProviderName {
    return 'openrouter';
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
        'openrouter',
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
          perKeyRpmCap: this.rpmCapFor(model),
          perKeyDailyCap: this.dailyCapFor(model),
        }
      );
    }

    if (!this.legacyClient) {
      throw new LLMProviderError(
        'OpenRouter client not initialized',
        'openrouter'
      );
    }
    return this.doChat(this.legacyClient, params, model);
  }

  async embed(params: EmbedParams): Promise<EmbedResponse> {
    const model = params.model || this.defaultEmbedModel;

    if (this.poolEnabled && this.keyPool && this.keyClients) {
      return this.keyPool.withKey<EmbedResponse>(
        'openrouter',
        async lease => {
          const response = await this.doEmbed(
            this.resolveClient(lease),
            params,
            model
          );
          return { ...response, key_id: lease.keyId };
        },
        {
          model,
          perKeyRpmCap: this.rpmCapFor(model),
          perKeyDailyCap: this.dailyCapFor(model),
        }
      );
    }

    if (!this.legacyClient) {
      throw new LLMProviderError(
        'OpenRouter client not initialized',
        'openrouter'
      );
    }
    return this.doEmbed(this.legacyClient, params, model);
  }

  async checkHealth(): Promise<{
    healthy: boolean;
    responseTimeMs?: number;
    error?: string;
  }> {
    const apiKey = this.pickHealthCheckApiKey();
    if (!apiKey) {
      return { healthy: false, error: 'API key not configured' };
    }

    try {
      const startTime = Date.now();
      const response = await fetch(`${this.baseURL}/key`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          ...(this.httpReferer && { 'HTTP-Referer': this.httpReferer }),
          ...(this.xTitle && { 'X-Title': this.xTitle }),
        },
      });

      if (!response.ok) {
        return {
          healthy: false,
          error: `Health check failed: ${response.status} ${response.statusText}`,
        };
      }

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
      defaultHeaders: {
        ...(this.httpReferer && { 'HTTP-Referer': this.httpReferer }),
        ...(this.xTitle && { 'X-Title': this.xTitle }),
      },
    });
  }

  private resolveClient(lease: KeyLease): OpenAI {
    const client = this.keyClients?.get(lease.keyId);
    if (!client) {
      throw new LLMProviderError(
        `OpenRouter client for leased key_id ${lease.keyId} is missing — provider/pool config drift`,
        'openrouter'
      );
    }
    return client;
  }

  /**
   * Health check hits OpenRouter's `/key` introspection endpoint, which we
   * call via raw `fetch` (not the SDK) so we need the actual key string.
   * Prefer the legacy key (matches v0 behavior); fall back to any leased
   * descriptor's value when pool is enabled and the legacy slot is empty.
   */
  private pickHealthCheckApiKey(): string | undefined {
    const legacyApiKey = this.configService.get<string>('OPENROUTER_API_KEY');
    if (legacyApiKey) return legacyApiKey;
    const firstClient = this.keyClients?.values().next();
    if (firstClient && !firstClient.done) {
      return (firstClient.value as unknown as { apiKey?: string }).apiKey;
    }
    return undefined;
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
        throw new LLMProviderError(
          'No choices returned from OpenRouter API',
          'openrouter'
        );
      }

      const content = response.choices[0]?.message?.content || '';
      const usage = response.usage;
      if (!content) {
        this.logger.warn('Empty content returned from OpenRouter API');
      }

      return {
        content,
        usage: {
          prompt_tokens: usage?.prompt_tokens || 0,
          completion_tokens: usage?.completion_tokens || 0,
          total_tokens: usage?.total_tokens || 0,
        },
        model: response.model,
        provider: 'openrouter',
        tool_calls: response.choices[0]?.message
          ?.tool_calls as ChatResponse['tool_calls'],
        finish_reason: response.choices[0]?.finish_reason ?? undefined,
      };
    } catch (error: unknown) {
      if (timeoutId) clearTimeout(timeoutId);
      throw this.handleError(error, params.timeout);
    }
  }

  private async doEmbed(
    client: OpenAI,
    params: EmbedParams,
    model: string
  ): Promise<EmbedResponse> {
    try {
      const input = Array.isArray(params.input) ? params.input : [params.input];

      const response = await client.embeddings.create({ model, input });

      if (!response.data || response.data.length === 0) {
        throw new LLMProviderError(
          'No embeddings returned from OpenRouter API',
          'openrouter'
        );
      }

      const embeddings = response.data.map(item => {
        if (!item.embedding || item.embedding.length === 0) {
          throw new LLMProviderError(
            'Empty embedding returned from OpenRouter API',
            'openrouter'
          );
        }
        return item.embedding;
      });

      const usage = response.usage;
      return {
        embeddings,
        usage: { total_tokens: usage?.total_tokens || 0 },
        model: response.model,
        provider: 'openrouter',
      };
    } catch (error: unknown) {
      throw this.handleError(error);
    }
  }

  /**
   * Per-key RPM cap. OpenRouter free tier is 20 RPM per key across all
   * `:free` models. 0.8 safety → 16 effective.
   *
   * Non-free models are pay-per-token with no strict RPM cap — we return a
   * high default (200) so the pool effectively passes through, while still
   * having SOME ceiling to detect runaway traffic.
   */
  private rpmCapFor(model: string): number {
    if (model.endsWith(':free')) return 16;
    return 200;
  }

  /**
   * Per-key daily cap. OpenRouter free tier is 50 RPD per key — the bottleneck
   * on this provider. 0.8 safety → 40 effective. Non-free models: no daily cap.
   */
  private dailyCapFor(model: string): number | undefined {
    if (model.endsWith(':free')) return 40;
    return undefined;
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
      return new LLMTimeoutError('openrouter', effectiveTimeout, cause);
    }

    if (e.status === 429) {
      const retryAfter = e.response?.headers?.['retry-after'];
      const retryAfterSeconds = retryAfter
        ? parseInt(retryAfter, 10)
        : undefined;
      return new LLMRateLimitError('openrouter', retryAfterSeconds, cause);
    }

    if (e.status === 402) {
      return new LLMResourceLimitError('openrouter', 'credits', 402, cause);
    }

    if (e.status === 413) {
      const isTokenLimit =
        e.message?.includes('token') ||
        e.message?.includes('TPM') ||
        e.message?.includes('size');
      return new LLMResourceLimitError(
        'openrouter',
        isTokenLimit ? 'tokens' : 'size',
        413,
        cause
      );
    }

    if (e.status === 504)
      return new LLMTimeoutError('openrouter', effectiveTimeout, cause);
    if (e.status === 503 || e.status === 502 || e.status === 500) {
      return new LLMServiceUnavailableError('openrouter', cause);
    }
    if (e.status === 409)
      return new LLMResourceLimitError('openrouter', 'quota', 409, cause);
    if (e.status !== undefined && e.status >= 400 && e.status < 500) {
      return new LLMValidationError(
        'openrouter',
        e.message || 'Validation error',
        e.status,
        cause
      );
    }

    return new LLMProviderError(
      e.message || 'Unknown error',
      'openrouter',
      e.status,
      cause
    );
  }
}
