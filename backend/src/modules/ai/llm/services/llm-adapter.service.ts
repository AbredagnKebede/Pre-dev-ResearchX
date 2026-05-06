import { Injectable, Logger } from '@nestjs/common';
//import { OpenAIProvider } from '../providers/openai.provider';
//import { AnthropicProvider } from '../providers/anthropic.provider';
import { GeminiProvider } from '../providers/gemini.provider';
import { GroqProvider } from '../providers/groq.provider';
import { OpenRouterProvider } from '../providers/openrouter.provider';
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
  LLMResourceLimitError,
} from '../errors/llm.errors';
import { retryWithBackoff } from '../utils/retry.util';
import { TokenUsageService } from './token-usage.service';
import { RateLimiterService } from './rate-limiter.service';
import { TokenEstimator } from '../utils/token-estimator.util';
import { ModelSelectorService } from './model-selector.service';
import { ProviderCircuitBreaker } from '../utils/circuit-breaker.util';
import type { ICircuitBreaker } from '../utils/circuit-breaker.interface';
import type { ProjectBudgetService } from '../../budget/project-budget.service';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class LLMAdapterService {
  private readonly logger = new Logger(LLMAdapterService.name);
  private providers: Map<LLMProviderName, LLMProvider>;
  private circuitBreaker: ICircuitBreaker;
  /**
   * Optional Step 10 budget service. Set via `setBudgetService()` from the
   * worker's ai-services-container when `RESILIENCE_V1_BUDGET=true`. When
   * undefined (default / API process), all calls bypass budget enforcement
   * and complete with v0 semantics — preserving the rollback contract.
   */
  private budgetService: ProjectBudgetService | undefined;
  private readonly maxRetries = 3;
  private readonly baseDelayMs = 1000;
  private readonly maxDelayMs = 10000;

  constructor(
    //openaiProvider: OpenAIProvider,
    //anthropicProvider: AnthropicProvider,
    geminiProvider: GeminiProvider,
    groqProvider: GroqProvider,
    openrouterProvider: OpenRouterProvider,
    private tokenUsageService: TokenUsageService,
    private rateLimiter: RateLimiterService,
    private modelSelector: ModelSelectorService,
  ) {
    this.providers = new Map();
    //this.providers.set('openai', openaiProvider);
    //this.providers.set('anthropic', anthropicProvider);
    this.providers.set('google', geminiProvider);
    this.providers.set('groq', groqProvider);
    this.providers.set('openrouter', openrouterProvider);
    // Default to in-process breaker. Workers swap this for the Redis-backed
    // implementation via `setCircuitBreaker()` from the ai-services-container
    // when `RESILIENCE_V1_SHARED_SERVICES` is ON. Setter-injection (rather
    // than constructor-injection with `@Optional()`) keeps this file decorator-
    // metadata-free so the worker tsconfig — which intentionally does not
    // enable `experimentalDecorators` — can still compile it via path alias.
    this.circuitBreaker = new ProviderCircuitBreaker();
  }

  /**
   * Replace the circuit breaker after construction. Used by the worker
   * ai-services-container to swap in a `RedisBackedCircuitBreaker` so all
   * worker processes share a single breaker view in Redis.
   *
   * MUST be called before any `chat()`/`embed()` invocation; otherwise the
   * first calls run against the in-process default and circuit-breaker
   * decisions diverge across processes until the swap lands.
   */
  setCircuitBreaker(circuitBreaker: ICircuitBreaker): void {
    this.circuitBreaker = circuitBreaker;
  }

  /**
   * Wire in the per-project budget service (Step 10). Optional — leaving it
   * unset keeps v0 unbounded behaviour, which is the explicit rollback
   * contract for `RESILIENCE_V1_BUDGET=false`.
   */
  setBudgetService(budgetService: ProjectBudgetService | undefined): void {
    this.budgetService = budgetService;
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    const primaryProvider = this.getPrimaryProvider();
    const providersToTry = this.buildProviderChain(primaryProvider);

    // Estimate tokens before making request
    const estimatedTokens = TokenEstimator.estimateTokens(params.messages);
    this.logger.debug(`Estimated tokens: ${estimatedTokens} for request`);

    // ─── Step 10 — reserve before call, finalize after ───
    // Reservation is two-phase to bound the maximum error from concurrent
    // workers to `estimatedTokens` per slot. The actual usage replaces the
    // estimate on success via finalize; on failure we refund the entire
    // reservation. Sweeper refunds anything orphaned by a worker crash.
    //
    // Skipped when:
    //   - no budget service injected (flag OFF / API process), OR
    //   - the call has no project context (PM AI decomposition for an idea
    //     not yet attached to a project; benchmark scoring runs at the
    //     project level and DOES carry research_project_id).
    const projectId = params.research_project_id;
    const callsReservationId = `call-${uuidv4()}`;
    const tokensReservationId = `tok-${uuidv4()}`;
    let callsReservationLive = false;
    let tokensReservationLive = false;

    if (this.budgetService && projectId) {
      const callsRes = await this.budgetService.reserve(
        projectId,
        'llm_calls',
        1,
        callsReservationId,
      );
      if (!callsRes.ok) {
        // Throw permanent → BullMQ does not retry. Reconciler skips by
        // checking budget_exceeded_at on the project (set by error handler
        // in the worker, see task.processor's error path).
        throw this.budgetService.toRejectionError(projectId, callsRes);
      }
      callsReservationLive = true;

      const tokensRes = await this.budgetService.reserve(
        projectId,
        'tokens',
        estimatedTokens,
        tokensReservationId,
      );
      if (!tokensRes.ok) {
        // Refund the call reservation we just took before throwing — the
        // call never happened so we must not charge for it.
        await this.budgetService
          .finalize(projectId, 'llm_calls', callsReservationId, 0, true)
          .catch(() => undefined);
        throw this.budgetService.toRejectionError(projectId, tokensRes);
      }
      tokensReservationLive = true;
    }

    const errors: Array<{ provider: string; error: Error }> = [];

    const refundReservations = async (): Promise<void> => {
      if (!this.budgetService || !projectId) return;
      const refunds: Array<Promise<unknown>> = [];
      if (callsReservationLive) {
        refunds.push(
          this.budgetService
            .finalize(projectId, 'llm_calls', callsReservationId, 0, true)
            .catch((err) =>
              this.logger.warn(`Failed to refund llm_calls reservation: ${err}`),
            ),
        );
        callsReservationLive = false;
      }
      if (tokensReservationLive) {
        refunds.push(
          this.budgetService
            .finalize(projectId, 'tokens', tokensReservationId, 0, true)
            .catch((err) =>
              this.logger.warn(`Failed to refund tokens reservation: ${err}`),
            ),
        );
        tokensReservationLive = false;
      }
      await Promise.all(refunds);
    };

    for (const providerName of providersToTry) {
      // Circuit breaker: skip providers in cooldown. With the Redis-backed
      // breaker this is now an awaited call; the in-memory variant resolves
      // synchronously so latency is unchanged when the flag is OFF.
      if (!(await this.circuitBreaker.isAvailable(providerName))) {
        this.logger.debug(
          `Skipping provider ${providerName} (circuit open)`,
        );
        errors.push({
          provider: providerName,
          error: new Error('Circuit breaker open — provider in cooldown'),
        });
        continue;
      }

      const provider = this.providers.get(providerName);
      if (!provider) {
        this.logger.warn(`Provider ${providerName} not available`);
        continue;
      }

      // Select appropriate model based on token count
      const selectedModel = this.modelSelector.selectModel(
        providerName,
        estimatedTokens,
        params.model,
      );

      if (!selectedModel) {
        this.logger.warn(
          `No suitable model found for ${providerName} with ${estimatedTokens} tokens. Skipping provider.`,
        );
        continue;
      }

      // Use selected model if different from provided model
      const requestParams = selectedModel !== params.model
        ? { ...params, model: selectedModel }
        : params;

      if (selectedModel !== params.model) {
        this.logger.debug(
          `Selected model ${selectedModel} for ${providerName} (estimated ${estimatedTokens} tokens, requested: ${params.model || 'default'})`,
        );
      }

      try {
        // Acquire rate limit permission before making request
        await this.rateLimiter.acquire(providerName);

        // Step 15 — record start time for LLM span.
        const llmCallStart = Date.now();

        const response = await this.tryChatWithModelRetry(
          provider,
          providerName,
          requestParams,
          selectedModel,
        );

        // Step 15 — emit LLM span attributes via structured log so the
        // pipeline trace is observable without a full OTel collector.
        // Fields match the §7.13.b test matrix requirements.
        this.logger.log(
          JSON.stringify({
            span: 'llm.chat',
            provider: providerName,
            model: response.model,
            tokens: response.usage.total_tokens,
            durationMs: Date.now() - llmCallStart,
            status: 'ok',
            traceContext: params.traceparent ?? null,
          }),
        );

        await this.circuitBreaker.recordSuccess(providerName);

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

        // Step 10 — commit the call reservation and replace the optimistic
        // token estimate with the actual usage. Done AFTER tokenUsageService
        // so the legacy per-tenant tracker stays in sync with the budget.
        if (this.budgetService && projectId) {
          if (callsReservationLive) {
            await this.budgetService
              .finalize(projectId, 'llm_calls', callsReservationId, 1, false)
              .catch((err) => this.logger.warn(`Failed to commit llm_calls reservation: ${err}`));
            callsReservationLive = false;
          }
          if (tokensReservationLive) {
            await this.budgetService
              .finalize(
                projectId,
                'tokens',
                tokensReservationId,
                response.usage.total_tokens,
                false,
              )
              .catch((err) => this.logger.warn(`Failed to commit tokens reservation: ${err}`));
            tokensReservationLive = false;
          }
        }

        return response;
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        errors.push({ provider: providerName, error: err });

        await this.circuitBreaker.recordFailure(providerName);
        this.logger.warn(`Provider ${providerName} failed: ${err.message}`);

        // If it's a rate limit error, record it for cooldown
        if (err.name === 'LLMRateLimitError' || err.message.includes('Rate limit exceeded')) {
          const retryAfter = (err as any).retryAfter;
          await this.rateLimiter.recordRateLimitError(providerName, retryAfter);
        }

        // Log resource limit errors for monitoring
        if (err.name === 'LLMResourceLimitError') {
          const limitType = (err as any).limitType || 'unknown';
          this.logger.warn(
            `Provider ${providerName} resource limit exceeded (${limitType}). Attempting failover...`,
          );
        }

        if (!shouldFailover(err)) {
          this.logger.debug(`Error from ${providerName} is not failover-able, throwing immediately`);
          await refundReservations();
          throw err;
        }

        this.logger.debug(`Attempting failover to next provider after ${providerName} failure`);
        continue;
      }
    }

    // All providers failed — refund the budget reservation so a successful
    // BullMQ retry on a fresh attempt (different sampling/provider) doesn't
    // double-charge the project.
    await refundReservations();
    throw new LLMAllProvidersFailedError(errors);
  }

  /**
   * Try chat request with automatic model upgrade on 413 errors
   * Tries larger model within same provider before failing
   */
  private async tryChatWithModelRetry(
    provider: LLMProvider,
    providerName: LLMProviderName,
    params: ChatParams,
    currentModel: string,
  ): Promise<ChatResponse> {
    let attemptModel = currentModel;
    let lastError: Error | null = null;

    // Try up to 3 model upgrades before giving up
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const requestParams = { ...params, model: attemptModel };

        const response = await retryWithBackoff(
          () => provider.chat(requestParams),
          {
            maxRetries: this.maxRetries,
            baseDelayMs: this.baseDelayMs,
            maxDelayMs: this.maxDelayMs,
            retryablePredicate: isRetryableError,
          },
        );

        if (attempt > 0) {
          this.logger.warn(
            `Successfully used upgraded model ${attemptModel} for ${providerName} after ${attempt} upgrade(s)`,
          );
        }

        return response;
      } catch (error: any) {
        lastError = error instanceof Error ? error : new Error(String(error));

        // Resource limit (413, 402, 409) → try larger model
        const isResourceLimit =
          error instanceof LLMResourceLimitError ||
          error.name === 'LLMResourceLimitError' ||
          error.statusCode === 413 ||
          error.statusCode === 402 ||
          error.statusCode === 409 ||
          error.status === 413 ||
          error.status === 402 ||
          error.status === 409 ||
          (error instanceof Error && error.message?.includes('Request too large')) ||
          (error instanceof Error && error.message?.includes('Insufficient credits')) ||
          (error instanceof Error && error.message?.includes('Quota exceeded'));

        if (isResourceLimit) {
          const largerModel = this.modelSelector.getLargerModel(providerName, attemptModel);
          if (largerModel && largerModel !== attemptModel) {
            this.logger.debug(
              `Model ${attemptModel} failed with resource limit. Trying larger model ${largerModel}...`,
            );
            attemptModel = largerModel;
            continue;
          }
        }

        // 404 model/endpoint not found → try fallback model on same provider
        const isModelNotFound =
          error.statusCode === 404 ||
          error.status === 404 ||
          (error instanceof Error && /no endpoints found|model not found|404/i.test(error.message ?? ''));

        if (isModelNotFound) {
          const fallbackModel = this.modelSelector.getFallbackModel(providerName, attemptModel);
          if (fallbackModel && fallbackModel !== attemptModel) {
            this.logger.warn(
              `Model ${attemptModel} not available (404). Retrying with fallback model ${fallbackModel}...`,
            );
            attemptModel = fallbackModel;
            continue;
          }
        }

        throw lastError;
      }
    }

    // All model upgrade attempts failed
    throw lastError || new Error('All model upgrade attempts failed');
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
        // Skip providers that don't support embeddings
        if (providerName === 'groq') {
          this.logger.debug('Groq does not support embeddings, skipping');
          continue;
        }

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

        // Log resource limit errors for monitoring
        if (err.name === 'LLMResourceLimitError') {
          const limitType = (err as any).limitType || 'unknown';
          this.logger.warn(
            `Provider ${providerName} resource limit exceeded (${limitType}). Attempting failover...`,
          );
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

  /**
   * Build provider failover chain
   * Priority: google (primary) -> groq (first fallback) -> openrouter (last resort)
   * Only includes providers that are actually registered and available
   */
  private buildProviderChain(primary: LLMProviderName): LLMProviderName[] {
    const allProviders: LLMProviderName[] = ['google', 'groq', 'openrouter'];
    
    // Move primary to front
    const chain = [...allProviders];
    const primaryIndex = chain.indexOf(primary);
    if (primaryIndex > 0) {
      chain.splice(primaryIndex, 1);
      chain.unshift(primary);
    }
    
    // Filter to only include providers that are actually registered
    return chain.filter((provider) => this.providers.has(provider));
  }
}
