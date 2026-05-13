import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenerativeAI } from '@google/generative-ai';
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
} from '../errors/llm.errors';
import { GEMINI_CHAT, GEMINI_EMBED } from '../constants/model-ids';
import { LLMKeyPoolService } from '../keypool/key-pool.service';
import type { KeyPoolConfig } from '../keypool/key-pool.config';
import type { KeyLease } from '../keypool/key-pool.types';

/**
 * Gemini provider. Routes through `LLMKeyPoolService.withKey` for per-key
 * rotation when the pool is enabled; falls back to the legacy single-client
 * path otherwise so `LLM_KEY_POOL_ENABLED=false` reproduces v0 behavior
 * byte-for-byte.
 *
 * SDK note: `GoogleGenerativeAI` binds the API key at construction. When the
 * pool is enabled we build one client per `KeyDescriptor` upfront and pick
 * the right client by `lease.keyId` per call. This keeps per-key HTTP
 * connection-pool warmth and avoids re-instantiating clients in the hot path.
 */
@Injectable()
export class GeminiProvider implements LLMProvider {
  private readonly logger = new Logger(GeminiProvider.name);

  private readonly legacyClient: GoogleGenerativeAI | null = null;
  private readonly keyClients: Map<string, GoogleGenerativeAI> | null = null;
  private readonly defaultChatModel: string;
  private readonly defaultEmbedModel = GEMINI_EMBED;
  private readonly timeout = 30000;
  private readonly poolEnabled: boolean;

  /**
   * Constructor signature is intentionally decorator-free so the class
   * compiles cleanly under tsconfigs that don't enable
   * `experimentalDecorators` (notably the per-worker tsconfigs). NestJS DI
   * wiring lives in `llm.module.ts` via an explicit factory provider; worker
   * containers pass deps positionally.
   */
  constructor(
    private configService: ConfigService,
    private readonly keyPool?: LLMKeyPoolService,
    keyPoolConfig?: KeyPoolConfig,
  ) {
    this.defaultChatModel =
      this.configService.get<string>('GEMINI_MODEL') || GEMINI_CHAT.FLASH;

    const providerKeys = keyPoolConfig?.providers.get('google')?.keys ?? [];
    this.poolEnabled = Boolean(
      this.keyPool?.isEnabled() && providerKeys.length > 0,
    );

    if (this.poolEnabled) {
      this.keyClients = new Map();
      for (const key of providerKeys) {
        this.keyClients.set(key.id, new GoogleGenerativeAI(key.value));
      }
      this.logger.log(
        `Gemini provider running with KEY POOL (${providerKeys.length} keys)`,
      );
    } else {
      const apiKey = this.configService.get<string>('GEMINI_API_KEY');
      if (!apiKey) {
        this.logger.warn(
          'GEMINI_API_KEY not configured. Gemini provider will be disabled.',
        );
        return;
      }
      this.legacyClient = new GoogleGenerativeAI(apiKey);
    }
  }

  getProviderName(): LLMProviderName {
    return 'google';
  }

  getCapabilities() {
    return {
      jsonObject: true,
      jsonSchema: true,
      strictJsonSchema: false,
      toolCalls: false,
    };
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    const model = params.model || this.defaultChatModel;

    if (this.poolEnabled && this.keyPool && this.keyClients) {
      return this.keyPool.withKey<ChatResponse>(
        'google',
        async (lease) => {
          const response = await this.doChat(this.resolveClient(lease), params, model);
          return { ...response, key_id: lease.keyId };
        },
        {
          model,
          perKeyRpmCap: this.rpmCapFor(model),
          perKeyDailyCap: this.dailyCapFor(model),
        },
      );
    }

    if (!this.legacyClient) {
      throw new LLMProviderError('Gemini client not initialized', 'google');
    }
    return this.doChat(this.legacyClient, params, model);
  }

  async embed(params: EmbedParams): Promise<EmbedResponse> {
    const model = params.model || this.defaultEmbedModel;

    if (this.poolEnabled && this.keyPool && this.keyClients) {
      return this.keyPool.withKey<EmbedResponse>(
        'google',
        async (lease) => {
          const response = await this.doEmbed(this.resolveClient(lease), params, model);
          return { ...response, key_id: lease.keyId };
        },
        {
          model,
          perKeyRpmCap: this.rpmCapFor(model),
          perKeyDailyCap: this.dailyCapFor(model),
        },
      );
    }

    if (!this.legacyClient) {
      throw new LLMProviderError('Gemini client not initialized', 'google');
    }
    return this.doEmbed(this.legacyClient, params, model);
  }

  async checkHealth(): Promise<{ healthy: boolean; responseTimeMs?: number; error?: string }> {
    const client = this.pickHealthCheckClient();
    if (!client) {
      return { healthy: false, error: 'Client not initialized' };
    }

    try {
      const startTime = Date.now();
      const model = client.getGenerativeModel({ model: GEMINI_CHAT.FLASH });
      await model.generateContent('test');
      const responseTimeMs = Date.now() - startTime;
      return { healthy: true, responseTimeMs };
    } catch (error: any) {
      if (error.status === 401 || error.status === 403) {
        return { healthy: false, error: 'Invalid API key' };
      }
      return {
        healthy: false,
        error: error.message || 'Health check failed',
      };
    }
  }

  // ─── private ─────────────────────────────────────────────────────────────

  /**
   * Resolves the per-key SDK client for the lease. Throws if the leased
   * key_id is absent from the local client map — this can only happen if the
   * pool config diverged from the provider at runtime, which we treat as
   * unrecoverable rather than silently falling back to the legacy client
   * (the legacy client may not even exist when the pool is enabled).
   */
  private resolveClient(lease: KeyLease): GoogleGenerativeAI {
    const client = this.keyClients?.get(lease.keyId);
    if (!client) {
      throw new LLMProviderError(
        `Gemini client for leased key_id ${lease.keyId} is missing — provider/pool config drift`,
        'google',
      );
    }
    return client;
  }

  private pickHealthCheckClient(): GoogleGenerativeAI | null {
    if (this.legacyClient) return this.legacyClient;
    const first = this.keyClients?.values().next();
    return first && !first.done ? first.value : null;
  }

  private async doChat(
    client: GoogleGenerativeAI,
    params: ChatParams,
    model: string,
  ): Promise<ChatResponse> {
    const timeout = params.timeout || this.timeout;

    try {
      const genModel = client.getGenerativeModel({ model });

      const systemMessage = params.messages.find((msg) => msg.role === 'system');
      const conversationMessages = params.messages.filter((msg) => msg.role !== 'system');

      let prompt = '';
      if (systemMessage) {
        prompt += `System: ${systemMessage.content}\n\n`;
      }
      conversationMessages.forEach((msg) => {
        prompt += `${msg.role === 'assistant' ? 'Assistant' : 'User'}: ${msg.content}\n\n`;
      });

      const generationConfig: any = {};
      if (params.temperature !== undefined) {
        generationConfig.temperature = params.temperature;
      }
      if (params.max_tokens) {
        generationConfig.maxOutputTokens = params.max_tokens;
      }
      if (params.response_format?.type === 'json_object') {
        generationConfig.responseMimeType = 'application/json';
      }
      if (params.response_format?.type === 'json_schema') {
        generationConfig.responseMimeType = 'application/json';
        generationConfig.responseSchema = params.response_format.json_schema.schema;
      }

      // Race the SDK call against a manual timeout. The setTimeout MUST be
      // cleared on the winning branch — leaving it pending leaks a Node timer
      // (visible as Jest's "did not exit gracefully" warning) and prolongs
      // process shutdown by `timeout` ms. The SDK itself doesn't expose an
      // AbortController, so we can only stop the timer, not the in-flight HTTP.
      let timeoutHandle: NodeJS.Timeout | undefined;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(
          () => reject(new Error('Request timeout')),
          timeout,
        );
      });

      let result: any;
      try {
        result = await Promise.race([
          genModel.generateContent({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig,
          }),
          timeoutPromise,
        ]);
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      }

      if (!result || !result.response) {
        throw new LLMProviderError('Invalid response from Gemini API', 'google');
      }

      const response = result.response;

      let content = '';
      try {
        const candidates = response.candidates || [];
        if (candidates.length > 0 && candidates[0]?.content?.parts) {
          const parts = candidates[0].content.parts || [];
          content = parts.map((p: any) => p.text || '').join('');
        }
        if (!content && typeof response.text === 'function') {
          content = response.text() || '';
        } else if (!content && typeof response.text === 'string') {
          content = response.text;
        }
      } catch (err: any) {
        this.logger.warn(`Error extracting content: ${err.message}`);
        try {
          if (response.text && typeof response.text === 'function') {
            content = response.text();
          }
        } catch {
          content = '';
        }
      }

      let usageMetadata: any = null;
      try {
        if (result.usageMetadata && typeof result.usageMetadata !== 'function') {
          usageMetadata = result.usageMetadata;
        } else if (response.usageMetadata && typeof response.usageMetadata !== 'function') {
          usageMetadata = response.usageMetadata;
        } else if (response && 'usageMetadata' in response) {
          const um = (response as any).usageMetadata;
          if (um && typeof um !== 'function') {
            usageMetadata = um;
          }
        }
      } catch (err: any) {
        this.logger.debug(`Could not extract usage metadata: ${err.message}, using defaults`);
      }

      let modelName = model;
      try {
        if (response.model) modelName = response.model;
        else if (result.model) modelName = result.model;
      } catch {
        /* keep default */
      }

      return {
        content,
        usage: {
          prompt_tokens: usageMetadata?.promptTokenCount || usageMetadata?.promptTokens || 0,
          completion_tokens:
            usageMetadata?.candidatesTokenCount || usageMetadata?.completionTokens || 0,
          total_tokens: usageMetadata?.totalTokenCount || usageMetadata?.totalTokens || 0,
        },
        model: modelName,
        provider: 'google',
        finish_reason: response.candidates?.[0]?.finishReason,
      };
    } catch (error: any) {
      if (error.message?.includes('usageMetadata')) {
        this.logger.error(
          `UsageMetadata error details: ${JSON.stringify({
            message: error.message,
            stack: error.stack,
            errorType: error.constructor?.name,
            hasResponse: !!error.response,
            errorKeys: error ? Object.keys(error) : [],
          })}`,
        );
      }
      throw this.handleError(error, timeout);
    }
  }

  /**
   * Gemini's `batchEmbedContents` accepts up to 100 inputs per request. We
   * split larger arrays into 100-sized sub-batches; each sub-batch is one HTTP
   * round-trip (vs. one per input in the legacy loop). For single-input calls
   * we keep the `embedContent` path to avoid the marginal overhead of wrapping
   * one item in a batch request — and because the chat/RAG query path is
   * exclusively single-input.
   *
   * Note: `usage.total_tokens` is a placeholder. The Gemini embed API does
   * not return token usage; we previously used `embedding.length` (the vector
   * dimension count), which is structurally wrong but kept here for output
   * shape compatibility with the legacy implementation and downstream
   * accounting.
   */
  private static readonly GEMINI_BATCH_EMBED_MAX = 100;

  private async doEmbed(
    client: GoogleGenerativeAI,
    params: EmbedParams,
    model: string,
  ): Promise<EmbedResponse> {
    try {
      const embedModel = client.getGenerativeModel({ model });
      const inputs = Array.isArray(params.input) ? params.input : [params.input];

      if (inputs.length === 0) {
        return { embeddings: [], usage: { total_tokens: 0 }, model, provider: 'google' };
      }

      if (inputs.length === 1) {
        const embedding = await this.runWithTimeout(
          embedModel.embedContent({
            content: { parts: [{ text: inputs[0]! }], role: 'user' },
          }),
        );
        const values = embedding.embedding?.values || [];
        return {
          embeddings: [values],
          usage: { total_tokens: values.length || 0 },
          model,
          provider: 'google',
        };
      }

      const embeddings: number[][] = [];
      let totalTokens = 0;

      for (let i = 0; i < inputs.length; i += GeminiProvider.GEMINI_BATCH_EMBED_MAX) {
        const slice = inputs.slice(i, i + GeminiProvider.GEMINI_BATCH_EMBED_MAX);
        const result = await this.runWithTimeout(
          embedModel.batchEmbedContents({
            requests: slice.map((text) => ({
              content: { parts: [{ text }], role: 'user' },
            })),
          }),
        );
        const batchEmbeddings = result.embeddings ?? [];
        for (const e of batchEmbeddings) {
          const values = e?.values || [];
          embeddings.push(values);
          totalTokens += values.length || 0;
        }
      }

      return {
        embeddings,
        usage: { total_tokens: totalTokens },
        model,
        provider: 'google',
      };
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  /**
   * Races an SDK promise against a manual timeout. The setTimeout MUST be
   * cleared on the winning branch — leaving it pending leaks a Node timer
   * (visible as Jest's "did not exit gracefully" warning) and prolongs
   * process shutdown by `timeout` ms. Mirrors the pattern used in `doChat`.
   */
  private async runWithTimeout<T>(promise: Promise<T>): Promise<T> {
    let timeoutHandle: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => reject(new Error('Request timeout')), this.timeout);
    });
    try {
      return (await Promise.race([promise, timeoutPromise])) as T;
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }

  /**
   * Per-key per-model RPM cap. Values derived from Google's published free-tier
   * limits (per Google Cloud project) with a 0.8 safety multiplier:
   *   - gemini-2.5-flash: 10 RPM → 8 effective
   *   - gemini-2.5-pro:    5 RPM → 4 effective
   *   - embeddings:      100 RPM → 80 effective
   * Unknown models default to the most conservative tier (4 RPM) to avoid
   * accidentally over-driving an unmapped model.
   */
  private rpmCapFor(model: string): number {
    if (model.startsWith('gemini-2.5-flash') || model.startsWith('gemini-2.0-flash')) return 8;
    if (model.startsWith('gemini-2.5-pro') || model.startsWith('gemini-1.5-pro')) return 4;
    if (model.startsWith('gemini-embedding') || model.startsWith('text-embedding')) return 80;
    return 4;
  }

  /**
   * Per-key per-model daily cap (requests per day), 0.8 of upstream RPD:
   *   - gemini-2.5-flash: 250 RPD → 200
   *   - gemini-2.5-pro:   100 RPD → 80
   *   - embeddings:      1000 RPD → 800
   */
  private dailyCapFor(model: string): number | undefined {
    if (model.startsWith('gemini-2.5-flash') || model.startsWith('gemini-2.0-flash')) return 200;
    if (model.startsWith('gemini-2.5-pro') || model.startsWith('gemini-1.5-pro')) return 80;
    if (model.startsWith('gemini-embedding') || model.startsWith('text-embedding')) return 800;
    return undefined;
  }

  private handleError(error: any, timeout?: number): Error {
    const effectiveTimeout = timeout || this.timeout;
    const errorMessage = error.message?.toLowerCase() || '';
    const errorCode = error.code?.toLowerCase() || '';

    const isNetworkError =
      errorCode === 'econnaborted' ||
      errorCode === 'econnrefused' ||
      errorCode === 'enotfound' ||
      errorCode === 'etimedout' ||
      errorCode === 'econnreset' ||
      errorMessage.includes('fetch failed') ||
      errorMessage.includes('network') ||
      errorMessage.includes('timeout') ||
      errorMessage.includes('connection') ||
      errorMessage.includes('econnrefused') ||
      errorMessage.includes('enotfound') ||
      errorMessage.includes('etimedout');

    if (isNetworkError) {
      if (
        errorCode === 'econnaborted' ||
        errorCode === 'etimedout' ||
        errorMessage.includes('timeout')
      ) {
        return new LLMTimeoutError('google', effectiveTimeout, error);
      }
      return new LLMServiceUnavailableError('google', error);
    }

    if (error.status === 429) {
      const retryAfter = error.response?.headers?.['retry-after'];
      return new LLMRateLimitError('google', retryAfter ? parseInt(retryAfter) : undefined, error);
    }

    if (error.status === 413) {
      const isTokenLimit =
        error.message?.includes('token') ||
        error.message?.includes('TPM') ||
        error.message?.includes('size');
      return new LLMResourceLimitError(
        'google',
        isTokenLimit ? 'tokens' : 'size',
        413,
        error,
      );
    }

    if (error.status === 504) {
      return new LLMTimeoutError('google', effectiveTimeout, error);
    }

    if (error.status === 503 || error.status === 502 || error.status === 500) {
      return new LLMServiceUnavailableError('google', error);
    }

    if (error.status === 409) {
      return new LLMResourceLimitError('google', 'quota', 409, error);
    }

    if (error.status >= 400 && error.status < 500) {
      return new LLMValidationError(
        'google',
        error.message || 'Validation error',
        error.status,
        error,
      );
    }

    return new LLMProviderError(
      error.message || 'Unknown error',
      'google',
      error.status,
      error,
    );
  }
}
