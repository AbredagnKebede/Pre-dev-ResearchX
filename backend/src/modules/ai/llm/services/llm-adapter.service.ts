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
  StructuredOutputMode,
} from '../types/llm.types';
import {
  isRetryableError,
  shouldFailover,
  LLMAllProvidersFailedError,
  LLMRateLimitError,
  LLMResourceLimitError,
  LLMPermanentError,
  LLMProviderKeysExhaustedError,
  toProviderError,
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
import { LLMResponseCacheService } from './llm-response-cache.service';
import {
  recordProviderFailover,
  recordProviderFallbackUsed,
  recordProviderSkipped,
} from './llm-observability.metrics';
import type { LLMAdapterMetrics } from './llm-observability.metrics';
import { LLMProviderPolicy } from './llm-provider-policy';

interface NegotiatedChatRequest {
  params: ChatParams;
  mode: StructuredOutputMode;
  skipReason?: string;
}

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
  private responseCacheService: LLMResponseCacheService | undefined;
  private metrics: LLMAdapterMetrics | undefined;
  private providerPolicy: LLMProviderPolicy;
  /**
   * When TRUE, the adapter skips `rateLimiter.acquire(provider)` because the
   * multi-key rotation pool fully owns per-key RPM enforcement. Set via
   * `setSkipLegacyRateLimit()` from the module factory / worker bootstrap
   * after computing `keyPool.isEnabled() && LLM_KEY_POOL_AGGREGATE_GUARD=false`.
   *
   * Defaults to FALSE so the legacy per-provider RPM bucket continues to
   * apply in every context that hasn't been explicitly opted out — the v0
   * rollback contract.
   */
  private skipLegacyRateLimit = false;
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
    private modelSelector: ModelSelectorService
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
    this.providerPolicy = new LLMProviderPolicy();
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

  setResponseCacheService(
    responseCacheService: LLMResponseCacheService | undefined
  ): void {
    this.responseCacheService = responseCacheService;
  }

  setMetrics(metrics: LLMAdapterMetrics | undefined): void {
    this.metrics = metrics;
  }

  /**
   * Opt out of the legacy per-provider RPM gate. Call with `true` ONLY when
   * the multi-key rotation pool is fully owning rate-limit enforcement
   * (i.e. `LLM_KEY_POOL_ENABLED=true && LLM_KEY_POOL_AGGREGATE_GUARD=false`).
   *
   * Leaving this `false` (the default) keeps the v0 behaviour: the adapter
   * applies its provider-level RPM bucket before every call regardless of
   * what the pool is doing. This is the safe configuration for the first
   * 48h of pool rollout per the architecture doc's soak plan.
   *
   * Per-tenant concurrency control (`rateLimiter.acquireConcurrency`) is
   * NOT affected — that's a separate, complementary gate.
   */
  setSkipLegacyRateLimit(active: boolean): void {
    this.skipLegacyRateLimit = active;
  }

  setProviderPolicy(providerPolicy: LLMProviderPolicy): void {
    this.providerPolicy = providerPolicy;
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    const providersToTry = this.buildProviderChain();
    if (providersToTry.length === 0) {
      throw new LLMPermanentError(
        'LLM provider policy selected no registered providers'
      );
    }
    const primaryProvider = this.resolvePrimaryProvider(providersToTry);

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
    //   - the call has no project context (health checks / global admin calls).
    // Research-pipeline calls after project creation must carry
    // `research_project_id`; Step 9 test coverage guards PM, synthesis, and
    // benchmark paths specifically.
    const projectId = params.research_project_id;
    const callsReservationId = `call-${uuidv4()}`;
    const tokensReservationId = `tok-${uuidv4()}`;
    let callsReservationLive = false;
    let tokensReservationLive = false;

    const reserveReservations = async (): Promise<void> => {
      if (
        !this.budgetService ||
        !projectId ||
        callsReservationLive ||
        tokensReservationLive
      ) {
        return;
      }
      const callsRes = await this.budgetService.reserve(
        projectId,
        'llm_calls',
        1,
        callsReservationId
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
        tokensReservationId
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
    };

    const errors: Array<{ provider: string; error: Error }> = [];

    const refundReservations = async (): Promise<void> => {
      if (!this.budgetService || !projectId) return;
      const refunds: Array<Promise<unknown>> = [];
      if (callsReservationLive) {
        refunds.push(
          this.budgetService
            .finalize(projectId, 'llm_calls', callsReservationId, 0, true)
            .catch(err =>
              this.logger.warn(`Failed to refund llm_calls reservation: ${err}`)
            )
        );
        callsReservationLive = false;
      }
      if (tokensReservationLive) {
        refunds.push(
          this.budgetService
            .finalize(projectId, 'tokens', tokensReservationId, 0, true)
            .catch(err =>
              this.logger.warn(`Failed to refund tokens reservation: ${err}`)
            )
        );
        tokensReservationLive = false;
      }
      await Promise.all(refunds);
    };

    for (const providerName of providersToTry) {
      const policyDecision = this.providerPolicy.evaluateProvider(providerName);
      if (!policyDecision.allowed) {
        this.logger.warn(
          `Skipping provider ${providerName} due to LLM provider policy (${policyDecision.reason})`
        );
        recordProviderSkipped(this.metrics, {
          providersToTry,
          provider: providerName,
          primaryProvider,
          reason: 'policy_denied',
        });
        errors.push({
          provider: providerName,
          error: new Error(
            `LLM provider policy denied ${providerName}: ${policyDecision.reason}`
          ),
        });
        continue;
      }

      // Circuit breaker: skip providers in cooldown. With the Redis-backed
      // breaker this is now an awaited call; the in-memory variant resolves
      // synchronously so latency is unchanged when the flag is OFF.
      if (!(await this.circuitBreaker.isAvailable(providerName))) {
        this.logger.debug(`Skipping provider ${providerName} (circuit open)`);
        recordProviderSkipped(this.metrics, {
          providersToTry,
          provider: providerName,
          primaryProvider,
          reason: 'circuit_open',
        });
        errors.push({
          provider: providerName,
          error: new Error('Circuit breaker open — provider in cooldown'),
        });
        continue;
      }

      const provider = this.providers.get(providerName);
      if (!provider) {
        this.logger.warn(`Provider ${providerName} not available`);
        recordProviderSkipped(this.metrics, {
          providersToTry,
          provider: providerName,
          primaryProvider,
          reason: 'provider_unavailable',
        });
        continue;
      }

      // Select appropriate model based on token count
      const isStructuredRequest =
        params.response_format?.type === 'json_object' ||
        params.response_format?.type === 'json_schema';

      const selectedModel = this.modelSelector.selectModel(
        providerName,
        estimatedTokens,
        params.model,
        { structured: isStructuredRequest }
      );

      if (!selectedModel) {
        this.logger.warn(
          `No suitable model found for ${providerName} with ${estimatedTokens} tokens. Skipping provider.`
        );
        recordProviderSkipped(this.metrics, {
          providersToTry,
          provider: providerName,
          primaryProvider,
          reason: 'no_model',
        });
        continue;
      }

      // Use selected model if different from provided model
      const requestParams =
        selectedModel !== params.model
          ? { ...params, model: selectedModel }
          : params;

      const negotiated = this.negotiateStructuredOutput(
        provider,
        requestParams
      );
      if (negotiated.skipReason) {
        this.logger.warn(
          `Skipping provider ${providerName}: ${negotiated.skipReason}`
        );
        recordProviderSkipped(this.metrics, {
          providersToTry,
          provider: providerName,
          primaryProvider,
          reason: 'capability_unsupported',
        });
        errors.push({
          provider: providerName,
          error: new Error(negotiated.skipReason),
        });
        continue;
      }

      if (selectedModel !== params.model) {
        this.logger.debug(
          `Selected model ${selectedModel} for ${providerName} (estimated ${estimatedTokens} tokens, requested: ${params.model || 'default'})`
        );
      }

      let concurrencyLease: { release: () => Promise<void> } | undefined;
      try {
        const cacheEnabled =
          params.cache?.enabled === true && params.cache.unsafe !== true;
        const responseCacheTtlSeconds = cacheEnabled
          ? this.providerPolicy.capResponseCacheTtlSeconds(
              params.cache?.ttlSeconds
            )
          : null;
        const cacheKey =
          cacheEnabled && this.responseCacheService
            ? this.responseCacheService.makeCacheKey({
                projectId,
                provider: providerName,
                model: selectedModel,
                params: negotiated.params,
                schemaVersion: params.cache?.schemaVersion,
                retrievalInputHash: params.cache?.retrievalInputHash,
              })
            : null;
        if (cacheKey) {
          const cached = this.responseCacheService?.get(cacheKey);
          if (cached) {
            this.logger.debug(
              `LLM response cache hit for ${providerName}/${selectedModel}`
            );
            return {
              ...cached,
              llm_audit: this.providerPolicy.buildAuditMetadata({
                params,
                selectedProvider: providerName,
                selectedModel: cached.model,
                structuredOutputMode:
                  cached.structured_output_mode ?? negotiated.mode,
                cacheHit: true,
                responseCacheTtlSeconds: responseCacheTtlSeconds ?? undefined,
              }),
            };
          }
        }

        await reserveReservations();

        concurrencyLease = await this.rateLimiter.acquireConcurrency({
          provider: providerName,
          tenantId: params.tenant_id ?? projectId,
          tenantTier: params.tenant_tier,
          fallback: providerName !== primaryProvider,
        });

        // Skip the legacy per-provider RPM gate when the multi-key rotation
        // pool owns rate limiting (see `setSkipLegacyRateLimit`). The pool's
        // per-key buckets inside `provider.chat()` are the binding constraint
        // in that configuration.
        if (!this.skipLegacyRateLimit) {
          await this.rateLimiter.acquire(providerName);
        }

        // Step 15 — record start time for LLM span.
        const llmCallStart = Date.now();

        const response = await this.tryChatWithModelRetry(
          provider,
          providerName,
          negotiated.params,
          selectedModel
        );
        const responseWithStructuredMode: ChatResponse = {
          ...response,
          structured_output_mode: negotiated.mode,
          llm_audit: this.providerPolicy.buildAuditMetadata({
            params,
            selectedProvider: providerName,
            selectedModel: response.model,
            structuredOutputMode: negotiated.mode,
            cacheHit: false,
            responseCacheTtlSeconds: responseCacheTtlSeconds ?? undefined,
          }),
        };

        // Step 15 — emit LLM span attributes via structured log so the
        // pipeline trace is observable without a full OTel collector.
        // Fields match the §7.13.b test matrix requirements.
        //
        // `keyId` is emitted as a top-level field (not inside `audit`) so the
        // log shipper can index it as a first-class dimension for the
        // "spend / errors / latency per key" dashboards.
        this.logger.log(
          JSON.stringify({
            span: 'llm.chat',
            provider: providerName,
            model: responseWithStructuredMode.model,
            tokens: responseWithStructuredMode.usage.total_tokens,
            durationMs: Date.now() - llmCallStart,
            status: 'ok',
            traceContext: params.traceparent ?? null,
            structuredOutputMode: negotiated.mode,
            ...(responseWithStructuredMode.key_id
              ? { keyId: responseWithStructuredMode.key_id }
              : {}),
            audit: this.providerPolicy.redactAuditMetadata(
              responseWithStructuredMode.llm_audit!
            ),
          })
        );

        await this.circuitBreaker.recordSuccess(providerName);

        if (providerName !== primaryProvider) {
          recordProviderFallbackUsed(this.metrics, {
            primaryProvider,
            provider: providerName,
          });
          this.logger.warn(
            `Used fallback provider ${providerName} instead of ${primaryProvider}`
          );
        }

        await this.tokenUsageService.recordUsage({
          provider: responseWithStructuredMode.provider,
          model: responseWithStructuredMode.model,
          operation: 'chat',
          promptTokens: responseWithStructuredMode.usage.prompt_tokens,
          completionTokens: responseWithStructuredMode.usage.completion_tokens,
          totalTokens: responseWithStructuredMode.usage.total_tokens,
          keyId: responseWithStructuredMode.key_id,
        });

        // Per-key cost emission: complements the persisted `key_id` column
        // above. The metric channel is the real-time dashboard; the column
        // is the historical-query channel (`SELECT key_id, SUM(total_tokens)
        // ... WHERE created_at > ...`). Both are only populated when the
        // pool actually leased a key — the legacy single-client path leaves
        // `key_id` undefined on both sides.
        if (responseWithStructuredMode.key_id) {
          this.metrics?.increment(
            'llm_keypool_tokens_total',
            {
              provider: responseWithStructuredMode.provider,
              key_id: responseWithStructuredMode.key_id,
              model: responseWithStructuredMode.model,
              op: 'chat',
            },
            responseWithStructuredMode.usage.total_tokens
          );
        }

        if (
          cacheKey &&
          params.cache?.write === true &&
          params.cache?.unsafe !== true &&
          responseCacheTtlSeconds !== null &&
          responseCacheTtlSeconds > 0
        ) {
          this.responseCacheService?.set(
            cacheKey,
            responseWithStructuredMode,
            responseCacheTtlSeconds
          );
        }

        // Step 10 — commit the call reservation and replace the optimistic
        // token estimate with the actual usage. Done AFTER tokenUsageService
        // so the legacy per-tenant tracker stays in sync with the budget.
        if (this.budgetService && projectId) {
          if (callsReservationLive) {
            await this.budgetService
              .finalize(projectId, 'llm_calls', callsReservationId, 1, false)
              .catch(err =>
                this.logger.warn(
                  `Failed to commit llm_calls reservation: ${err}`
                )
              );
            callsReservationLive = false;
          }
          if (tokensReservationLive) {
            await this.budgetService
              .finalize(
                projectId,
                'tokens',
                tokensReservationId,
                responseWithStructuredMode.usage.total_tokens,
                false
              )
              .catch(err =>
                this.logger.warn(`Failed to commit tokens reservation: ${err}`)
              );
            tokensReservationLive = false;
          }
        }

        return responseWithStructuredMode;
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        errors.push({ provider: providerName, error: err });

        await this.circuitBreaker.recordFailure(providerName);
        this.logger.warn(
          `Provider ${providerName} failed: ${this.providerPolicy.sanitizeProviderError(err.message)}`
        );

        // Structured error span — paired with the success span above so a
        // single log stream filter (`span:llm.chat`) captures the full chat
        // lifecycle. `keyPoolExhausted` is the explicit signal asked for by
        // §5 Step 4: distinguishes "single transient 429" from "all keys
        // cooling at once," which routes very differently in alerting.
        //
        // We deliberately do NOT include `durationMs` here because the LLM
        // call may have failed before the start-time clock was captured
        // (e.g. on `acquire`/`acquireConcurrency` rejection). Latency-on-
        // failure is better measured by the BullMQ job duration than by a
        // per-provider span clock that has multiple "started" definitions.
        this.logger.log(
          JSON.stringify({
            span: 'llm.chat',
            provider: providerName,
            model: selectedModel,
            status: 'error',
            errorName: err.name,
            traceContext: params.traceparent ?? null,
            keyPoolExhausted: err instanceof LLMProviderKeysExhaustedError,
            ...(err instanceof LLMProviderKeysExhaustedError
              ? { keyPoolSnapshot: err.snapshot }
              : {}),
          })
        );

        if (
          err.name === 'LLMRateLimitError' ||
          err.message.includes('Rate limit exceeded')
        ) {
          const retryAfter =
            err instanceof LLMRateLimitError ? err.retryAfter : undefined;
          await this.rateLimiter.recordRateLimitError(providerName, retryAfter);
        }

        // Log resource limit errors for monitoring
        if (err.name === 'LLMResourceLimitError') {
          const limitType =
            err instanceof LLMResourceLimitError ? err.limitType : 'unknown';
          this.logger.warn(
            `Provider ${providerName} resource limit exceeded (${limitType}). Attempting failover...`
          );
        }

        if (!shouldFailover(err)) {
          this.logger.debug(
            `Error from ${providerName} is not failover-able, throwing immediately`
          );
          await refundReservations();
          throw err;
        }

        recordProviderFailover(this.metrics, {
          providersToTry,
          fromProvider: providerName,
          primaryProvider,
          error: err,
        });
        this.logger.debug(
          `Attempting failover to next provider after ${providerName} failure`
        );
        continue;
      } finally {
        await concurrencyLease
          ?.release()
          .catch(releaseError =>
            this.logger.warn(
              `Failed to release LLM concurrency lease: ${releaseError}`
            )
          );
      }
    }

    // All providers failed — refund the budget reservation so a successful
    // BullMQ retry on a fresh attempt (different sampling/provider) doesn't
    // double-charge the project.
    await refundReservations();
    if (
      errors.length > 0 &&
      errors.every(({ error }) =>
        error.message.startsWith('LLM provider policy denied')
      )
    ) {
      throw new LLMPermanentError(
        'All LLM providers are blocked by provider policy'
      );
    }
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
    currentModel: string
  ): Promise<ChatResponse> {
    let attemptModel = currentModel;
    let lastError: Error | null = null;

    // Try up to 3 model upgrades before giving up
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        // Strip the adapter-level `cache` directive before forwarding to the
        // provider — it controls adapter caching, not the provider request.
        const providerParams: ChatParams = { ...params };
        delete providerParams.cache;
        const requestParams = { ...providerParams, model: attemptModel };

        const response = await retryWithBackoff(
          () => provider.chat(requestParams),
          {
            maxRetries: this.maxRetries,
            baseDelayMs: this.baseDelayMs,
            maxDelayMs: this.maxDelayMs,
            retryablePredicate: isRetryableError,
          }
        );

        if (attempt > 0) {
          this.logger.warn(
            `Successfully used upgraded model ${attemptModel} for ${providerName} after ${attempt} upgrade(s)`
          );
        }

        return response;
      } catch (error: unknown) {
        lastError = error instanceof Error ? error : new Error(String(error));
        const e = toProviderError(error);

        // Resource limit (413, 402, 409) → try larger model
        const isResourceLimit =
          error instanceof LLMResourceLimitError ||
          e.name === 'LLMResourceLimitError' ||
          e.statusCode === 413 ||
          e.statusCode === 402 ||
          e.statusCode === 409 ||
          e.status === 413 ||
          e.status === 402 ||
          e.status === 409 ||
          (error instanceof Error &&
            error.message?.includes('Request too large')) ||
          (error instanceof Error &&
            error.message?.includes('Insufficient credits')) ||
          (error instanceof Error && error.message?.includes('Quota exceeded'));

        if (isResourceLimit) {
          const largerModel = this.modelSelector.getLargerModel(
            providerName,
            attemptModel
          );
          if (largerModel && largerModel !== attemptModel) {
            this.logger.debug(
              `Model ${attemptModel} failed with resource limit. Trying larger model ${largerModel}...`
            );
            attemptModel = largerModel;
            continue;
          }
        }

        // 404 model/endpoint not found → try fallback model on same provider
        const isModelNotFound =
          e.statusCode === 404 ||
          e.status === 404 ||
          (error instanceof Error &&
            /no endpoints found|model not found|404/i.test(
              error.message ?? ''
            ));

        if (isModelNotFound) {
          const fallbackModel = this.modelSelector.getFallbackModel(
            providerName,
            attemptModel
          );
          if (fallbackModel && fallbackModel !== attemptModel) {
            this.logger.warn(
              `Model ${attemptModel} not available (404). Retrying with fallback model ${fallbackModel}...`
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

  private negotiateStructuredOutput(
    provider: LLMProvider,
    params: ChatParams
  ): NegotiatedChatRequest {
    const capabilities = provider.getCapabilities();
    const requirement = params.structured_output?.requirement ?? 'preferred';
    const requiresNative = requirement === 'required';
    const hasTools = (params.tools?.length ?? 0) > 0;
    let nextParams: ChatParams = { ...params };
    let mode: StructuredOutputMode =
      params.response_format?.type === 'text' ? 'text' : 'prompt_fallback';

    if (hasTools) {
      if (capabilities.toolCalls) {
        mode = 'tool_calls';
      } else if (requiresNative) {
        return {
          params,
          mode: 'prompt_fallback',
          skipReason: `${provider.getProviderName()} does not support tool calls required by request`,
        };
      } else {
        // Provider can't do tool calls: drop tools so the request degrades to a
        // prompt-only fallback instead of erroring at the provider.
        const rest: ChatParams = { ...nextParams };
        delete rest.tools;
        delete rest.tool_choice;
        nextParams = rest;
        mode = 'prompt_fallback';
      }
    }

    const responseFormat = nextParams.response_format;
    if (!responseFormat || responseFormat.type === 'text') {
      return {
        params: nextParams,
        mode,
      };
    }

    if (responseFormat.type === 'json_object') {
      if (capabilities.jsonObject) {
        return { params: nextParams, mode: 'json_object' };
      }
      if (requiresNative) {
        return {
          params,
          mode: 'prompt_fallback',
          skipReason: `${provider.getProviderName()} does not support JSON object mode required by request`,
        };
      }
      const rest: ChatParams = { ...nextParams };
      delete rest.response_format;
      return { params: rest, mode: 'prompt_fallback' };
    }

    if (responseFormat.type === 'json_schema') {
      const strictRequired = responseFormat.json_schema.strict === true;
      if (
        capabilities.jsonSchema &&
        (!strictRequired || capabilities.strictJsonSchema)
      ) {
        return { params: nextParams, mode: 'json_schema' };
      }
      if (requiresNative) {
        const strictReason =
          strictRequired && !capabilities.strictJsonSchema
            ? 'strict JSON schema'
            : 'JSON schema';
        return {
          params,
          mode: 'prompt_fallback',
          skipReason: `${provider.getProviderName()} does not support ${strictReason} required by request`,
        };
      }
      if (capabilities.jsonObject) {
        return {
          params: {
            ...nextParams,
            response_format: { type: 'json_object' },
          },
          mode: 'json_object',
        };
      }
      const rest: ChatParams = { ...nextParams };
      delete rest.response_format;
      return { params: rest, mode: 'prompt_fallback' };
    }

    return {
      params: nextParams,
      mode,
    };
  }

  async embed(params: EmbedParams): Promise<EmbedResponse> {
    //const providersToTry = this.buildProviderChain(primaryProvider, true);
    const providersToTry = this.buildProviderChain();
    if (providersToTry.length === 0) {
      throw new LLMPermanentError(
        'LLM provider policy selected no registered embedding providers'
      );
    }
    const primaryProvider = this.resolvePrimaryProvider(providersToTry);
    const errors: Array<{ provider: string; error: Error }> = [];

    for (const providerName of providersToTry) {
      const policyDecision = this.providerPolicy.evaluateProvider(providerName);
      if (!policyDecision.allowed) {
        this.logger.warn(
          `Skipping provider ${providerName} for embeddings due to LLM provider policy (${policyDecision.reason})`
        );
        recordProviderSkipped(this.metrics, {
          providersToTry,
          provider: providerName,
          primaryProvider,
          reason: 'policy_denied',
        });
        errors.push({
          provider: providerName,
          error: new Error(
            `LLM provider policy denied ${providerName}: ${policyDecision.reason}`
          ),
        });
        continue;
      }

      if (!(await this.circuitBreaker.isAvailable(providerName))) {
        this.logger.debug(
          `Skipping provider ${providerName} for embeddings (circuit open)`
        );
        recordProviderSkipped(this.metrics, {
          providersToTry,
          provider: providerName,
          primaryProvider,
          reason: 'circuit_open',
        });
        errors.push({
          provider: providerName,
          error: new Error('Circuit breaker open — provider in cooldown'),
        });
        continue;
      }

      const provider = this.providers.get(providerName);
      if (!provider) {
        this.logger.warn(`Provider ${providerName} not available`);
        recordProviderSkipped(this.metrics, {
          providersToTry,
          provider: providerName,
          primaryProvider,
          reason: 'provider_unavailable',
        });
        continue;
      }

      let concurrencyLease: { release: () => Promise<void> } | undefined;
      try {
        // Skip providers that don't support embeddings
        if (providerName === 'groq') {
          this.logger.debug('Groq does not support embeddings, skipping');
          recordProviderSkipped(this.metrics, {
            providersToTry,
            provider: providerName,
            primaryProvider,
            reason: 'embedding_unsupported',
          });
          continue;
        }

        concurrencyLease = await this.rateLimiter.acquireConcurrency({
          provider: providerName,
          tenantId: params.tenant_id,
          tenantTier: params.tenant_tier,
          fallback: providerName !== primaryProvider,
        });

        // See `chat()` for the rationale on the legacy-RPM gate skip.
        if (!this.skipLegacyRateLimit) {
          await this.rateLimiter.acquire(providerName);
        }

        const response = await retryWithBackoff(() => provider.embed(params), {
          maxRetries: this.maxRetries,
          baseDelayMs: this.baseDelayMs,
          maxDelayMs: this.maxDelayMs,
          retryablePredicate: isRetryableError,
        });

        if (providerName !== primaryProvider) {
          recordProviderFallbackUsed(this.metrics, {
            primaryProvider,
            provider: providerName,
          });
          this.logger.warn(
            `Used fallback provider ${providerName} instead of ${primaryProvider}`
          );
        }

        await this.tokenUsageService.recordUsage({
          provider: response.provider,
          model: response.model,
          operation: 'embed',
          promptTokens: response.usage.total_tokens,
          totalTokens: response.usage.total_tokens,
          keyId: response.key_id,
        });

        // Per-key cost emission for the embed path — see chat() above.
        if (response.key_id) {
          this.metrics?.increment(
            'llm_keypool_tokens_total',
            {
              provider: response.provider,
              key_id: response.key_id,
              model: response.model,
              op: 'embed',
            },
            response.usage.total_tokens
          );
        }

        return response;
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        errors.push({ provider: providerName, error: err });

        this.logger.warn(
          `Provider ${providerName} failed: ${this.providerPolicy.sanitizeProviderError(err.message)}`
        );

        // Structured error span for the embed path — symmetric with the
        // chat path above so a single `span:llm.chat` filter is NOT used
        // for embed; alerting rules can scope by `span:llm.embed`.
        this.logger.log(
          JSON.stringify({
            span: 'llm.embed',
            provider: providerName,
            status: 'error',
            errorName: err.name,
            keyPoolExhausted: err instanceof LLMProviderKeysExhaustedError,
            ...(err instanceof LLMProviderKeysExhaustedError
              ? { keyPoolSnapshot: err.snapshot }
              : {}),
          })
        );

        if (
          err.name === 'LLMRateLimitError' ||
          err.message.includes('Rate limit exceeded')
        ) {
          const retryAfter =
            err instanceof LLMRateLimitError ? err.retryAfter : undefined;
          await this.rateLimiter.recordRateLimitError(providerName, retryAfter);
        }

        // Log resource limit errors for monitoring
        if (err.name === 'LLMResourceLimitError') {
          const limitType =
            err instanceof LLMResourceLimitError ? err.limitType : 'unknown';
          this.logger.warn(
            `Provider ${providerName} resource limit exceeded (${limitType}). Attempting failover...`
          );
        }

        if (!shouldFailover(err)) {
          this.logger.debug(
            `Error from ${providerName} is not failover-able, throwing immediately`
          );
          throw err;
        }

        recordProviderFailover(this.metrics, {
          providersToTry,
          fromProvider: providerName,
          primaryProvider,
          error: err,
        });
        this.logger.debug(
          `Attempting failover to next provider after ${providerName} failure`
        );
        continue;
      } finally {
        await concurrencyLease
          ?.release()
          .catch(releaseError =>
            this.logger.warn(
              `Failed to release LLM concurrency lease: ${releaseError}`
            )
          );
      }
    }

    if (
      errors.length > 0 &&
      errors.every(({ error }) =>
        error.message.startsWith('LLM provider policy denied')
      )
    ) {
      throw new LLMPermanentError(
        'All embedding providers are blocked by provider policy'
      );
    }
    throw new LLMAllProvidersFailedError(errors);
  }

  async checkHealth(): Promise<ProviderHealth[]> {
    const providersToCheck = this.buildProviderChain().filter(
      providerName => this.providerPolicy.evaluateProvider(providerName).allowed
    );
    const healthChecks = await Promise.all(
      providersToCheck.map(async (name): Promise<ProviderHealth> => {
        const provider = this.providers.get(name)!;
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
      })
    );

    return healthChecks;
  }

  private resolvePrimaryProvider(
    providersToTry: LLMProviderName[]
  ): LLMProviderName {
    return (
      providersToTry.find(
        provider => this.providerPolicy.evaluateProvider(provider).allowed
      ) ?? providersToTry[0]!
    );
  }

  /**
   * Build provider failover chain
   * Priority defaults to google -> groq -> openrouter, but can be narrowed or
   * reordered by `LLM_PROVIDER_CHAIN`. Provider policy is still checked again
   * inside the call loop so denylist decisions are visible in metrics/audit.
   */
  private buildProviderChain(): LLMProviderName[] {
    const allProviders = this.providerPolicy.getProviderChain();

    return allProviders.filter(provider => this.providers.has(provider));
  }
}
