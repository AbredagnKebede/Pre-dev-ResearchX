import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OpenAIProvider } from '../providers/openai.provider';
import { AnthropicProvider } from '../providers/anthropic.provider';
import { GeminiProvider } from '../providers/gemini.provider';
import { LLMProvider } from '../interfaces/llm-provider.interface';
import {
  ChatParams,
  ChatResponse,
  EmbedParams,
  EmbedResponse,
  LLMProviderName,
  ProviderHealth,
} from '../types/llm.types';
import {
  isRetryableError,
  shouldFailover,
  LLMAllProvidersFailedError,
  LLMProviderError,
  LLMValidationError,
} from '../errors/llm.errors';
import { retryWithBackoff } from '../utils/retry.util';
import { UserApiKeyService } from './user-api-key.service';
import { TokenUsageService } from './token-usage.service';
import { ProviderFactoryService } from './provider-factory.service';
import { ModelConfigService } from './model-config.service';

@Injectable()
export class LLMAdapterService {
  private readonly logger = new Logger(LLMAdapterService.name);
  private providers: Map<LLMProviderName, LLMProvider>;
  private readonly fallbackChain: LLMProviderName[] = ['openai', 'anthropic', 'google'];
  private readonly maxRetries = 3;
  private readonly baseDelayMs = 1000;
  private readonly maxDelayMs = 10000;

  constructor(
    private configService: ConfigService,
    openaiProvider: OpenAIProvider,
    anthropicProvider: AnthropicProvider,
    geminiProvider: GeminiProvider,
    private userApiKeyService: UserApiKeyService,
    private tokenUsageService: TokenUsageService,
    private providerFactory: ProviderFactoryService,
    private modelConfigService: ModelConfigService,
  ) {
    this.providers = new Map();
    this.providers.set('openai', openaiProvider);
    this.providers.set('anthropic', anthropicProvider);
    this.providers.set('google', geminiProvider);
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    const primaryProvider = this.getPrimaryProvider();
    const providersToTry = this.buildProviderChain(primaryProvider);

    const errors: Array<{ provider: string; error: Error }> = [];

    for (const providerName of providersToTry) {
      const provider = this.providers.get(providerName);
      if (!provider) {
        this.logger.warn(`Provider ${providerName} not available`);
        continue;
      }

      try {
        const apiKey = await this.getApiKeyForProvider(params.userId, providerName, params.useUserApiKey);
        const providerToUse = apiKey
          ? this.providerFactory.createProvider(providerName, apiKey)
          : provider;

        if (!providerToUse) {
          throw new LLMProviderError(`Provider ${providerName} not available`, providerName);
        }

        if (apiKey && params.userId) {
          await this.userApiKeyService.updateLastUsed(params.userId, providerName);
        }

        const model = await this.modelConfigService.getChatModel(
          providerName,
          params.model,
          params.userId,
        );

        const response = await this.tryChatWithFallback(
          providerToUse,
          { ...params, model },
          providerName,
        );

        await this.recordTokenUsage(params.userId, response, 'chat', !!apiKey);

        if (providerName !== primaryProvider) {
          this.logger.warn(`Used fallback provider ${providerName} instead of ${primaryProvider}`);
        }

        return response;
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        errors.push({ provider: providerName, error: err });

        this.logger.warn(`Provider ${providerName} failed: ${err.message}`);

        if (!shouldFailover(err)) {
          throw err;
        }

        continue;
      }
    }

    throw new LLMAllProvidersFailedError(errors);
  }

  async embed(params: EmbedParams): Promise<EmbedResponse> {
    const primaryProvider = this.getPrimaryProvider();
    const providersToTry = this.buildProviderChain(primaryProvider, true);

    const errors: Array<{ provider: string; error: Error }> = [];

    for (const providerName of providersToTry) {
      const provider = this.providers.get(providerName);
      if (!provider) {
        this.logger.warn(`Provider ${providerName} not available`);
        continue;
      }

      try {
        if (providerName === 'anthropic') {
          this.logger.warn('Anthropic does not support embeddings, skipping');
          continue;
        }

        const apiKey = await this.getApiKeyForProvider(params.userId, providerName, params.useUserApiKey);
        const providerToUse = apiKey
          ? this.providerFactory.createProvider(providerName, apiKey)
          : provider;

        if (!providerToUse) {
          throw new LLMProviderError(`Provider ${providerName} not available`, providerName);
        }

        if (apiKey && params.userId) {
          await this.userApiKeyService.updateLastUsed(params.userId, providerName);
        }

        const model = await this.modelConfigService.getEmbedModel(
          providerName,
          params.model,
          params.userId,
        );

        const response = await retryWithBackoff(
          () => providerToUse.embed({ ...params, model }),
          {
            maxRetries: this.maxRetries,
            baseDelayMs: this.baseDelayMs,
            maxDelayMs: this.maxDelayMs,
            retryablePredicate: isRetryableError,
          },
        );

        await this.recordTokenUsage(params.userId, response, 'embed', !!apiKey);

        if (providerName !== primaryProvider) {
          this.logger.warn(`Used fallback provider ${providerName} instead of ${primaryProvider}`);
        }

        return response;
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        errors.push({ provider: providerName, error: err });

        this.logger.warn(`Provider ${providerName} failed: ${err.message}`);

        if (!shouldFailover(err)) {
          throw err;
        }

        continue;
      }
    }

    throw new LLMAllProvidersFailedError(errors);
  }

  async checkHealth(): Promise<ProviderHealth[]> {
    const healthChecks = await Promise.all(
      Array.from(this.providers.entries()).map(async ([name, provider]): Promise<ProviderHealth> => {
        try {
          const health = await provider.checkHealth();
          return {
            provider: name,
            status: health.healthy ? ('healthy' as const) : ('down' as const),
            lastChecked: new Date(),
            responseTimeMs: health.responseTimeMs,
            error: health.error,
          };
        } catch (error) {
          return {
            provider: name,
            status: 'down' as const,
            lastChecked: new Date(),
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }),
    );

    return healthChecks;
  }


  private async getApiKeyForProvider(
    userId: string | undefined,
    provider: LLMProviderName,
    useUserApiKey?: boolean,
  ): Promise<string | null> {
    if (!userId || !useUserApiKey) {
      return null;
    }

    return this.userApiKeyService.getApiKey(userId, provider);
  }

  private async recordTokenUsage(
    userId: string | undefined,
    response: ChatResponse | EmbedResponse,
    operation: 'chat' | 'embed',
    usedUserApiKey: boolean,
  ): Promise<void> {
    if (operation === 'chat') {
      const chatResponse = response as ChatResponse;
      await this.tokenUsageService.recordUsage({
        userId,
        provider: chatResponse.provider,
        model: chatResponse.model,
        operation: 'chat',
        promptTokens: chatResponse.usage.prompt_tokens,
        completionTokens: chatResponse.usage.completion_tokens,
        totalTokens: chatResponse.usage.total_tokens,
        usedUserApiKey,
      });
    } else {
      const embedResponse = response as EmbedResponse;
      await this.tokenUsageService.recordUsage({
        userId,
        provider: embedResponse.provider,
        model: embedResponse.model,
        operation: 'embed',
        promptTokens: embedResponse.usage.total_tokens,
        totalTokens: embedResponse.usage.total_tokens,
        usedUserApiKey,
      });
    }
  }

  private getPrimaryProvider(): LLMProviderName {
    const configured = this.configService.get<string>('LLM_PRIMARY_PROVIDER');
    if (configured && ['openai', 'anthropic', 'google'].includes(configured)) {
      return configured as LLMProviderName;
    }
    return 'openai';
  }

  private buildProviderChain(primary: LLMProviderName, forEmbeddings = false): LLMProviderName[] {
    const chain: LLMProviderName[] = [primary];

    for (const provider of this.fallbackChain) {
      if (provider !== primary && (!forEmbeddings || provider !== 'anthropic')) {
        chain.push(provider);
      }
    }

    return chain;
  }

  private async tryChatWithFallback(
    provider: LLMProvider,
    params: ChatParams,
    providerName: LLMProviderName,
  ): Promise<ChatResponse> {
    const modelsToTry = [params.model!];
    const fallbackModels = this.modelConfigService.getFallbackModels(providerName);
    modelsToTry.push(...fallbackModels);

    let lastError: Error | undefined;

    for (const model of modelsToTry) {
      try {
        return await retryWithBackoff(
          () => provider.chat({ ...params, model }),
          {
            maxRetries: this.maxRetries,
            baseDelayMs: this.baseDelayMs,
            maxDelayMs: this.maxDelayMs,
            retryablePredicate: isRetryableError,
          },
        );
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        lastError = err;

        if (err instanceof LLMValidationError && err.statusCode === 404) {
          this.logger.warn(`Model ${model} not available, trying fallback`);
          continue;
        }

        if (!shouldFailover(err)) {
          throw err;
        }

        continue;
      }
    }

    throw lastError || new LLMProviderError('All models failed', providerName);
  }
}

