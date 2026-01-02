import { Injectable, Logger } from '@nestjs/common';
//import { OpenAIProvider } from '../providers/openai.provider';
//import { AnthropicProvider } from '../providers/anthropic.provider';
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
} from '../errors/llm.errors';
import { retryWithBackoff } from '../utils/retry.util';
import { TokenUsageService } from './token-usage.service';
import { RateLimiterService } from './rate-limiter.service';

@Injectable()
export class LLMAdapterService {
  private readonly logger = new Logger(LLMAdapterService.name);
  private providers: Map<LLMProviderName, LLMProvider>;
  //private readonly fallbackChain: LLMProviderName[] = ['openai', 'anthropic', 'google'];
  private readonly maxRetries = 3;
  private readonly baseDelayMs = 1000;
  private readonly maxDelayMs = 10000;

  constructor(
    //openaiProvider: OpenAIProvider,
    //anthropicProvider: AnthropicProvider,
    geminiProvider: GeminiProvider,
    private tokenUsageService: TokenUsageService,
    private rateLimiter: RateLimiterService,
  ) {
    this.providers = new Map();
    //this.providers.set('openai', openaiProvider);
    //this.providers.set('anthropic', anthropicProvider);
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
        // Acquire rate limit permission before making request
        await this.rateLimiter.acquire(providerName);
        
        const response = await retryWithBackoff(
          () => provider.chat(params),
          {
            maxRetries: this.maxRetries,
            baseDelayMs: this.baseDelayMs,
            maxDelayMs: this.maxDelayMs,
            retryablePredicate: isRetryableError,
          },
        );

        if (providerName !== primaryProvider) {
          this.logger.warn(`Used fallback provider ${providerName} instead of ${primaryProvider}`);
        }

        await this.tokenUsageService.recordUsage({
          provider: response.provider,
          model: response.model,
          operation: 'chat',
          promptTokens: response.usage.prompt_tokens,
          completionTokens: response.usage.completion_tokens,
          totalTokens: response.usage.total_tokens,
        });

        return response;
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        errors.push({ provider: providerName, error: err });

        this.logger.warn(`Provider ${providerName} failed: ${err.message}`);

        // If it's a rate limit error, record it for cooldown
        if (err.name === 'LLMRateLimitError' || err.message.includes('Rate limit exceeded')) {
          const retryAfter = (err as any).retryAfter;
          await this.rateLimiter.recordRateLimitError(providerName, retryAfter);
        }

        if (!shouldFailover(err)) {
          this.logger.debug(`Error from ${providerName} is not failover-able, throwing immediately`);
          throw err;
        }

        this.logger.debug(`Attempting failover to next provider after ${providerName} failure`);
        continue;
      }
    }

    throw new LLMAllProvidersFailedError(errors);
  }

  async embed(params: EmbedParams): Promise<EmbedResponse> {
    const primaryProvider = this.getPrimaryProvider();
    //const providersToTry = this.buildProviderChain(primaryProvider, true);
    const providersToTry = this.buildProviderChain(primaryProvider);
    const errors: Array<{ provider: string; error: Error }> = [];

    for (const providerName of providersToTry) {
      const provider = this.providers.get(providerName);
      if (!provider) {
        this.logger.warn(`Provider ${providerName} not available`);
        continue;
      }

      try {
        /*
        if (providerName === 'anthropic') {
          this.logger.warn('Anthropic does not support embeddings, skipping');
          continue;
        } */

        // Acquire rate limit permission before making request
        await this.rateLimiter.acquire(providerName);

        const response = await retryWithBackoff(
          () => provider.embed(params),
          {
            maxRetries: this.maxRetries,
            baseDelayMs: this.baseDelayMs,
            maxDelayMs: this.maxDelayMs,
            retryablePredicate: isRetryableError,
          },
        );

        if (providerName !== primaryProvider) {
          this.logger.warn(`Used fallback provider ${providerName} instead of ${primaryProvider}`);
        }

        await this.tokenUsageService.recordUsage({
          provider: response.provider,
          model: response.model,
          operation: 'embed',
          promptTokens: response.usage.total_tokens,
          totalTokens: response.usage.total_tokens,
        });

        return response;
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        errors.push({ provider: providerName, error: err });

        this.logger.warn(`Provider ${providerName} failed: ${err.message}`);

        // If it's a rate limit error, record it for cooldown
        if (err.name === 'LLMRateLimitError' || err.message.includes('Rate limit exceeded')) {
          const retryAfter = (err as any).retryAfter;
          await this.rateLimiter.recordRateLimitError(providerName, retryAfter);
        }

        if (!shouldFailover(err)) {
          this.logger.debug(`Error from ${providerName} is not failover-able, throwing immediately`);
          throw err;
        }

        this.logger.debug(`Attempting failover to next provider after ${providerName} failure`);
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

  private getPrimaryProvider(): LLMProviderName {
    return 'google';
  }

  private buildProviderChain(primary: LLMProviderName): LLMProviderName[] {
    return [primary];
  }
}
