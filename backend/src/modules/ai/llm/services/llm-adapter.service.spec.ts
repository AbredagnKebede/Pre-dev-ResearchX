/**
 * Step 8 regression tests for LLMAdapterService — focused on the async
 * circuit-breaker integration and the `setCircuitBreaker` injection seam.
 *
 * The adapter has a much larger surface (provider failover, model upgrade,
 * embeddings, rate limiting) that is exercised by integration tests; this
 * file pins ONLY the contracts that Step 8 touched, to keep the unit suite
 * tight and avoid coupling to provider mocks.
 */

import { LLMAdapterService } from './llm-adapter.service';
import { LLMResponseCacheService } from './llm-response-cache.service';
import { ProviderCircuitBreaker } from '../utils/circuit-breaker.util';
import type { ICircuitBreaker } from '../utils/circuit-breaker.interface';
import {
  LLMPermanentError,
  LLMProviderValidationError,
  LLMRateLimiterTimeoutError,
  LLMProviderKeysExhaustedError,
} from '../errors/llm.errors';
import { LLMProviderPolicy } from './llm-provider-policy';
import type { GeminiProvider } from '../providers/gemini.provider';
import type { GroqProvider } from '../providers/groq.provider';
import type { OpenRouterProvider } from '../providers/openrouter.provider';
import type { TokenUsageService } from './token-usage.service';
import type { RateLimiterService } from './rate-limiter.service';
import type { ModelSelectorService } from './model-selector.service';
import type { ChatParams, ChatResponse } from '../types/llm.types';

// View of the adapter's private fields the tests reach into via injection seams.
type AdapterInternals = {
  circuitBreaker: ICircuitBreaker;
  budgetService: unknown;
  responseCacheService: unknown;
  providerPolicy: unknown;
  logger: {
    warn: (message: string) => void;
    log: (message: string) => void;
    error: (message: string) => void;
    debug: (message: string) => void;
  };
  providers: Map<string, unknown>;
};

type MockResponse = Partial<Omit<ChatResponse, 'usage'>> & {
  usage?: Partial<ChatResponse['usage']>;
  embeddings?: number[][];
};

function makeProvider(
  response?: MockResponse,
  capabilities: Record<string, boolean> = {}
) {
  return {
    chat: jest.fn().mockResolvedValue(response),
    embed: jest.fn().mockResolvedValue(response),
    getProviderName: jest.fn().mockReturnValue(response?.provider ?? 'google'),
    getCapabilities: jest.fn().mockReturnValue({
      jsonObject: true,
      jsonSchema: true,
      strictJsonSchema: false,
      toolCalls: false,
      ...capabilities,
    }),
    checkHealth: jest.fn().mockResolvedValue({ healthy: true }),
  };
}

function makeAdapter(deps?: {
  providerResponse?: MockResponse;
  tokenUsage?: unknown;
}) {
  const response = deps?.providerResponse ?? {
    content: 'ok',
    model: 'gemini-1.5-flash',
    provider: 'google',
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
  };

  const tokenUsage = (deps?.tokenUsage ?? {
    recordUsage: jest.fn().mockResolvedValue(undefined),
  }) as { recordUsage: jest.Mock };
  const rateLimiter = {
    acquireConcurrency: jest
      .fn()
      .mockResolvedValue({ release: jest.fn().mockResolvedValue(undefined) }),
    acquire: jest.fn().mockResolvedValue(undefined),
    recordRateLimitError: jest.fn().mockResolvedValue(undefined),
  };
  const modelSelector = {
    selectModel: jest.fn().mockReturnValue('gemini-1.5-flash'),
    getLargerModel: jest.fn().mockReturnValue(null),
    getFallbackModel: jest.fn().mockReturnValue(null),
  };

  const googleProvider = makeProvider(response);
  const groqProvider = makeProvider(response, { jsonSchema: false });
  const openrouterProvider = makeProvider(response, { jsonSchema: false });
  const adapter = new LLMAdapterService(
    googleProvider as unknown as GeminiProvider,
    groqProvider as unknown as GroqProvider,
    openrouterProvider as unknown as OpenRouterProvider,
    tokenUsage as unknown as TokenUsageService,
    rateLimiter as unknown as RateLimiterService,
    modelSelector as unknown as ModelSelectorService
  );
  adapter.setProviderPolicy(
    new LLMProviderPolicy({
      LLM_PROVIDER_CHAIN: 'google,groq,openrouter',
    } as NodeJS.ProcessEnv)
  );

  return {
    adapter,
    tokenUsage,
    rateLimiter,
    modelSelector,
    googleProvider,
    groqProvider,
    openrouterProvider,
  };
}

describe('LLMAdapterService — circuit breaker injection (Step 8)', () => {
  test('defaults to in-process ProviderCircuitBreaker when constructed alone', () => {
    const { adapter } = makeAdapter();
    // Indirect probe: the in-process breaker has getStats(); the Redis variant
    // does not. We avoid asserting on a private field directly.
    const breaker = (adapter as unknown as AdapterInternals)
      .circuitBreaker as ProviderCircuitBreaker;
    expect(breaker).toBeInstanceOf(ProviderCircuitBreaker);
    expect(typeof breaker.getStats).toBe('function');
  });

  test('setCircuitBreaker swaps the breaker after construction (worker container path)', () => {
    const { adapter } = makeAdapter();

    const stub: ICircuitBreaker = {
      isAvailable: jest.fn().mockResolvedValue(true),
      recordSuccess: jest.fn().mockResolvedValue(undefined),
      recordFailure: jest.fn().mockResolvedValue(undefined),
      getState: jest.fn().mockResolvedValue('closed'),
    };

    adapter.setCircuitBreaker(stub);
    expect((adapter as unknown as AdapterInternals).circuitBreaker).toBe(stub);
  });

  test('chat awaits the injected breaker (async contract)', async () => {
    const { adapter } = makeAdapter();

    let isAvailableResolveCount = 0;
    const stub: ICircuitBreaker = {
      isAvailable: jest.fn().mockImplementation(async () => {
        isAvailableResolveCount++;
        return true;
      }),
      recordSuccess: jest.fn().mockResolvedValue(undefined),
      recordFailure: jest.fn().mockResolvedValue(undefined),
      getState: jest.fn().mockResolvedValue('closed'),
    };
    adapter.setCircuitBreaker(stub);

    await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(isAvailableResolveCount).toBeGreaterThan(0);
    expect(stub.recordSuccess).toHaveBeenCalledWith('google');
  });

  test('chat skips a provider whose breaker reports unavailable (open)', async () => {
    const { adapter } = makeAdapter();
    const incrementMetric = jest.fn();
    adapter.setMetrics({ increment: incrementMetric });

    const calls: Array<{ provider: string; allowed: boolean }> = [];
    const stub: ICircuitBreaker = {
      isAvailable: jest.fn().mockImplementation(async (provider: string) => {
        const allowed = provider !== 'google';
        calls.push({ provider, allowed });
        return allowed;
      }),
      recordSuccess: jest.fn().mockResolvedValue(undefined),
      recordFailure: jest.fn().mockResolvedValue(undefined),
      getState: jest.fn().mockResolvedValue('open'),
    };
    adapter.setCircuitBreaker(stub);

    await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
    });

    // Google must have been checked + denied; failover path must have moved
    // on to groq (or further), proving the async breaker gate actually short-
    // circuits provider attempts.
    expect(calls[0]).toEqual({ provider: 'google', allowed: false });
    expect(stub.recordSuccess).toHaveBeenCalledWith(
      expect.not.stringMatching('google')
    );
    expect(incrementMetric).toHaveBeenCalledWith('llm_provider_skipped_total', {
      provider: 'google',
      to_provider: 'groq',
      primary_provider: 'google',
      reason: 'circuit_open',
    });
  });

  test('chat awaits recordFailure when the provider call throws (failover-able)', async () => {
    // Use a 401 LLMProviderValidationError: `shouldFailover` returns true
    // (auth issue → try another provider) but `isRetryableError` returns
    // false (request itself is broken), so the inner `retryWithBackoff` does
    // NOT introduce 1s/2s/4s exponential delays — keeping this test fast.
    const failingProvider = makeProvider(undefined);
    failingProvider.chat = jest
      .fn()
      .mockRejectedValue(
        new LLMProviderValidationError('google', 'unauthorized', 401)
      );

    const succeedingProvider = makeProvider({
      content: 'ok',
      model: 'm',
      provider: 'groq',
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });

    const tokenUsage = { recordUsage: jest.fn().mockResolvedValue(undefined) };
    const rateLimiter = {
      acquireConcurrency: jest
        .fn()
        .mockResolvedValue({ release: jest.fn().mockResolvedValue(undefined) }),
      acquire: jest.fn().mockResolvedValue(undefined),
      recordRateLimitError: jest.fn().mockResolvedValue(undefined),
    };
    const modelSelector = {
      selectModel: jest.fn().mockReturnValue('m'),
      getLargerModel: jest.fn().mockReturnValue(null),
      getFallbackModel: jest.fn().mockReturnValue(null),
    };

    const adapter = new LLMAdapterService(
      failingProvider as unknown as GeminiProvider,
      succeedingProvider as unknown as GroqProvider,
      succeedingProvider as unknown as OpenRouterProvider,
      tokenUsage as unknown as TokenUsageService,
      rateLimiter as unknown as RateLimiterService,
      modelSelector as unknown as ModelSelectorService
    );
    adapter.setProviderPolicy(
      new LLMProviderPolicy({
        LLM_PROVIDER_CHAIN: 'google,groq,openrouter',
      } as NodeJS.ProcessEnv)
    );

    const recordFailure = jest.fn().mockResolvedValue(undefined);
    const recordSuccess = jest.fn().mockResolvedValue(undefined);
    adapter.setCircuitBreaker({
      isAvailable: async () => true,
      recordSuccess,
      recordFailure,
      getState: async () => 'closed',
    });

    await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(recordFailure).toHaveBeenCalledWith('google');
    expect(recordSuccess).toHaveBeenCalledWith('groq');
  });

  test('fails over when provider concurrency acquisition times out before a chat call', async () => {
    const googleProvider = makeProvider({
      content: 'unused',
      model: 'm',
      provider: 'google',
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
    const groqProvider = makeProvider({
      content: 'ok',
      model: 'm',
      provider: 'groq',
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
    const release = jest.fn().mockResolvedValue(undefined);
    const rateLimiter = {
      acquireConcurrency: jest
        .fn()
        .mockRejectedValueOnce(
          new LLMRateLimiterTimeoutError(
            'google',
            'LLM concurrency acquisition timeout for google tenant project-1'
          )
        )
        .mockResolvedValueOnce({ release }),
      acquire: jest.fn().mockResolvedValue(undefined),
      recordRateLimitError: jest.fn().mockResolvedValue(undefined),
    };
    const adapter = new LLMAdapterService(
      googleProvider as unknown as GeminiProvider,
      groqProvider as unknown as GroqProvider,
      groqProvider as unknown as OpenRouterProvider,
      {
        recordUsage: jest.fn().mockResolvedValue(undefined),
      } as unknown as TokenUsageService,
      rateLimiter as unknown as RateLimiterService,
      {
        selectModel: jest.fn().mockReturnValue('m'),
        getLargerModel: jest.fn().mockReturnValue(null),
        getFallbackModel: jest.fn().mockReturnValue(null),
      } as unknown as ModelSelectorService
    );
    adapter.setProviderPolicy(
      new LLMProviderPolicy({
        LLM_PROVIDER_CHAIN: 'google,groq,openrouter',
      } as NodeJS.ProcessEnv)
    );

    const response = await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      research_project_id: 'project-1',
    });

    expect(response.provider).toBe('groq');
    expect(googleProvider.chat).not.toHaveBeenCalled();
    expect(groqProvider.chat).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe('LLMAdapterService — structured output negotiation (Step T2)', () => {
  test('uses native JSON schema mode when the provider supports it', async () => {
    const { adapter, googleProvider } = makeAdapter();

    const response = await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'ResearchOutput',
          schema: {
            type: 'object',
            properties: { answer: { type: 'string' } },
          },
        },
      },
    });

    expect(googleProvider.chat).toHaveBeenCalledWith(
      expect.objectContaining({
        response_format: expect.objectContaining({ type: 'json_schema' }),
      })
    );
    expect(response.structured_output_mode).toBe('json_schema');
  });

  test('falls back from JSON schema to JSON object when schema mode is preferred', async () => {
    const { adapter, googleProvider, groqProvider } = makeAdapter();
    googleProvider.getCapabilities.mockReturnValue({
      jsonObject: true,
      jsonSchema: false,
      strictJsonSchema: false,
      toolCalls: false,
    });

    const response = await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'ResearchOutput',
          schema: { type: 'object' },
        },
      },
      structured_output: { requirement: 'preferred' },
    });

    expect(googleProvider.chat).toHaveBeenCalledWith(
      expect.objectContaining({ response_format: { type: 'json_object' } })
    );
    expect(groqProvider.chat).not.toHaveBeenCalled();
    expect(response.structured_output_mode).toBe('json_object');
  });

  test('skips providers that cannot satisfy required strict JSON schema', async () => {
    const { adapter, googleProvider, groqProvider, openrouterProvider } =
      makeAdapter();
    googleProvider.getCapabilities.mockReturnValue({
      jsonObject: true,
      jsonSchema: true,
      strictJsonSchema: false,
      toolCalls: false,
    });
    groqProvider.getCapabilities.mockReturnValue({
      jsonObject: true,
      jsonSchema: false,
      strictJsonSchema: false,
      toolCalls: false,
    });
    openrouterProvider.getCapabilities.mockReturnValue({
      jsonObject: true,
      jsonSchema: false,
      strictJsonSchema: false,
      toolCalls: false,
    });

    await expect(
      adapter.chat({
        messages: [{ role: 'user', content: 'hi' }],
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'StrictResearchOutput',
            strict: true,
            schema: { type: 'object' },
          },
        },
        structured_output: { requirement: 'required' },
      })
    ).rejects.toThrow(/strict JSON schema/);

    expect(googleProvider.chat).not.toHaveBeenCalled();
    expect(groqProvider.chat).not.toHaveBeenCalled();
    expect(openrouterProvider.chat).not.toHaveBeenCalled();
  });
});

describe('LLMAdapterService — model retry selection', () => {
  test('tries a larger model on provider resource-limit errors before failing over', async () => {
    const { adapter, googleProvider, modelSelector } = makeAdapter();
    googleProvider.chat
      .mockRejectedValueOnce(
        new LLMProviderValidationError('google', 'request too large', 413)
      )
      .mockResolvedValueOnce({
        content: 'ok',
        model: 'gemini-large',
        provider: 'google',
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      });
    modelSelector.getLargerModel.mockReturnValueOnce('gemini-large');

    const response = await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(response.model).toBe('gemini-large');
    expect(googleProvider.chat).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ model: 'gemini-large' })
    );
  });

  test('tries provider fallback model when the selected model is not found', async () => {
    const { adapter, googleProvider, modelSelector } = makeAdapter();
    googleProvider.chat
      .mockRejectedValueOnce(
        new LLMProviderValidationError('google', 'model not found', 404)
      )
      .mockResolvedValueOnce({
        content: 'ok',
        model: 'gemini-fallback',
        provider: 'google',
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      });
    modelSelector.getFallbackModel.mockReturnValueOnce('gemini-fallback');

    const response = await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(response.model).toBe('gemini-fallback');
    expect(googleProvider.chat).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ model: 'gemini-fallback' })
    );
  });
});

describe('LLMAdapterService — Step 10 concurrency context', () => {
  test('passes tenant and tier context to the concurrency guard before provider call', async () => {
    const { adapter, rateLimiter } = makeAdapter();

    await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      research_project_id: 'project-1',
      tenant_id: 'tenant-1',
      tenant_tier: 'premium',
    });

    expect(rateLimiter.acquireConcurrency).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'google',
        tenantId: 'tenant-1',
        tenantTier: 'premium',
        fallback: false,
      })
    );
  });

  test('marks fallback-provider leases so fallback traffic is capped separately', async () => {
    const { adapter, rateLimiter, googleProvider } = makeAdapter();
    const incrementMetric = jest.fn();
    adapter.setMetrics({ increment: incrementMetric });
    googleProvider.chat.mockRejectedValueOnce(
      new LLMProviderValidationError('google', 'model not found', 404)
    );

    await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      research_project_id: 'project-1',
      tenant_id: 'tenant-1',
      tenant_tier: 'premium',
    });

    expect(rateLimiter.acquireConcurrency).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ provider: 'google', fallback: false })
    );
    expect(rateLimiter.acquireConcurrency).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ provider: 'groq', fallback: true })
    );
    expect(incrementMetric).toHaveBeenCalledWith(
      'llm_provider_failover_total',
      {
        from_provider: 'google',
        to_provider: 'groq',
        primary_provider: 'google',
        reason: 'provider_validation',
      }
    );
    expect(incrementMetric).toHaveBeenCalledWith(
      'llm_provider_fallback_used_total',
      {
        primary_provider: 'google',
        provider: 'groq',
      }
    );
  });
});

describe('LLMAdapterService — Step 20 provider privacy policy', () => {
  test('skips denied providers and does not call them during chat failover', async () => {
    const { adapter, googleProvider, groqProvider, openrouterProvider } =
      makeAdapter();
    const incrementMetric = jest.fn();
    openrouterProvider.chat.mockResolvedValueOnce({
      content: 'ok',
      model: 'openrouter-test',
      provider: 'openrouter',
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
    adapter.setMetrics({ increment: incrementMetric });
    adapter.setProviderPolicy(
      new LLMProviderPolicy({
        LLM_PROVIDER_CHAIN: 'google,groq,openrouter',
        LLM_PROVIDERS_DENIED: 'google,groq',
      } as NodeJS.ProcessEnv)
    );

    const response = await adapter.chat({
      messages: [{ role: 'user', content: 'contact founder@example.com' }],
      research_project_id: 'project-privacy-1',
      tenant_id: 'tenant-privacy-1',
    });

    expect(response.provider).toBe('openrouter');
    expect(response.llm_audit).toMatchObject({
      policy_version: 'llm-provider-privacy-v1',
      selected_provider: 'openrouter',
      raw_prompt_logging_enabled: false,
      cache_hit: false,
    });
    expect(response.llm_audit?.research_project_id_hash).toMatch(
      /^[0-9a-f]{64}$/
    );
    expect(JSON.stringify(response.llm_audit)).not.toContain(
      'founder@example.com'
    );
    expect(googleProvider.chat).not.toHaveBeenCalled();
    expect(groqProvider.chat).not.toHaveBeenCalled();
    expect(openrouterProvider.chat).toHaveBeenCalledTimes(1);
    expect(incrementMetric).toHaveBeenCalledWith('llm_provider_skipped_total', {
      provider: 'google',
      to_provider: 'groq',
      primary_provider: 'openrouter',
      reason: 'policy_denied',
    });
    expect(incrementMetric).toHaveBeenCalledWith('llm_provider_skipped_total', {
      provider: 'groq',
      to_provider: 'openrouter',
      primary_provider: 'openrouter',
      reason: 'policy_denied',
    });
  });

  test('uses the first registered and allowed provider as runtime primary', async () => {
    const { adapter, rateLimiter, googleProvider, groqProvider } =
      makeAdapter();
    adapter.setProviderPolicy(
      new LLMProviderPolicy({
        LLM_PROVIDER_CHAIN: 'openai,google,groq',
      } as NodeJS.ProcessEnv)
    );

    await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      tenant_id: 'tenant-1',
      tenant_tier: 'basic',
    });

    expect(googleProvider.chat).toHaveBeenCalledTimes(1);
    expect(groqProvider.chat).not.toHaveBeenCalled();
    expect(rateLimiter.acquireConcurrency).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'google',
        tenantId: 'tenant-1',
        tenantTier: 'basic',
        fallback: false,
      })
    );
  });

  test('allowlist narrows provider calls and runtime primary', async () => {
    const {
      adapter,
      googleProvider,
      groqProvider,
      openrouterProvider,
      rateLimiter,
    } = makeAdapter();
    const incrementMetric = jest.fn();
    groqProvider.chat.mockResolvedValueOnce({
      content: 'ok',
      model: 'groq-test',
      provider: 'groq',
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
    adapter.setMetrics({ increment: incrementMetric });
    adapter.setProviderPolicy(
      new LLMProviderPolicy({
        LLM_PROVIDER_CHAIN: 'google,groq,openrouter',
        LLM_PROVIDERS_ALLOWED: 'groq',
      } as NodeJS.ProcessEnv)
    );

    const response = await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(response.provider).toBe('groq');
    expect(googleProvider.chat).not.toHaveBeenCalled();
    expect(groqProvider.chat).toHaveBeenCalledTimes(1);
    expect(openrouterProvider.chat).not.toHaveBeenCalled();
    expect(rateLimiter.acquireConcurrency).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'groq', fallback: false })
    );
    expect(incrementMetric).toHaveBeenCalledWith('llm_provider_skipped_total', {
      provider: 'google',
      to_provider: 'groq',
      primary_provider: 'groq',
      reason: 'policy_denied',
    });
  });

  test('caps response cache retention through provider policy', async () => {
    const { adapter } = makeAdapter();
    const cache = new LLMResponseCacheService();
    const setSpy = jest.spyOn(cache, 'set');
    adapter.setResponseCacheService(cache);
    adapter.setProviderPolicy(
      new LLMProviderPolicy({
        LLM_RESPONSE_CACHE_MAX_TTL_SECONDS: '60',
      } as NodeJS.ProcessEnv)
    );

    await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      cache: {
        enabled: true,
        write: true,
        ttlSeconds: 3600,
        schemaVersion: 'schema-v1',
      },
    });

    expect(setSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      60
    );
  });

  test('fails permanently when policy blocks every chat provider', async () => {
    const { adapter, googleProvider, groqProvider, openrouterProvider } =
      makeAdapter();
    adapter.setProviderPolicy(
      new LLMProviderPolicy({
        LLM_PROVIDER_CHAIN: 'google,groq,openrouter',
        LLM_PROVIDERS_DENIED: 'google,groq,openrouter',
      } as NodeJS.ProcessEnv)
    );

    await expect(
      adapter.chat({
        messages: [{ role: 'user', content: 'hi' }],
      })
    ).rejects.toBeInstanceOf(LLMPermanentError);

    expect(googleProvider.chat).not.toHaveBeenCalled();
    expect(groqProvider.chat).not.toHaveBeenCalled();
    expect(openrouterProvider.chat).not.toHaveBeenCalled();
  });
});

describe('LLMAdapterService — embeddings provider observability', () => {
  test('embed skips providers denied by policy before provider calls', async () => {
    const { adapter, googleProvider, groqProvider, openrouterProvider } =
      makeAdapter({
        providerResponse: {
          embeddings: [[0.1]],
          model: 'embedding-model',
          provider: 'openrouter',
          usage: { total_tokens: 3 },
        },
      });
    const incrementMetric = jest.fn();
    adapter.setMetrics({ increment: incrementMetric });
    adapter.setProviderPolicy(
      new LLMProviderPolicy({
        LLM_PROVIDER_CHAIN: 'google,groq,openrouter',
        LLM_PROVIDERS_DENIED: 'google,groq,openrouter',
      } as NodeJS.ProcessEnv)
    );

    await expect(adapter.embed({ input: 'hello' })).rejects.toBeInstanceOf(
      LLMPermanentError
    );

    expect(googleProvider.embed).not.toHaveBeenCalled();
    expect(groqProvider.embed).not.toHaveBeenCalled();
    expect(openrouterProvider.embed).not.toHaveBeenCalled();
    expect(incrementMetric).toHaveBeenCalledWith('llm_provider_skipped_total', {
      provider: 'google',
      to_provider: 'groq',
      primary_provider: 'google',
      reason: 'policy_denied',
    });
  });

  test('embed records failover and fallback metrics', async () => {
    const failingProvider = makeProvider(undefined);
    failingProvider.embed = jest
      .fn()
      .mockRejectedValue(
        new LLMProviderValidationError('google', 'model not found', 404)
      );
    const openrouterProvider = makeProvider({
      embeddings: [[0.1, 0.2]],
      model: 'openrouter-embedding',
      provider: 'openrouter',
      usage: { total_tokens: 8 },
    });
    const tokenUsage = { recordUsage: jest.fn().mockResolvedValue(undefined) };
    const rateLimiter = {
      acquireConcurrency: jest
        .fn()
        .mockResolvedValue({ release: jest.fn().mockResolvedValue(undefined) }),
      acquire: jest.fn().mockResolvedValue(undefined),
      recordRateLimitError: jest.fn().mockResolvedValue(undefined),
    };
    const modelSelector = {
      selectModel: jest.fn().mockReturnValue('unused'),
      getLargerModel: jest.fn().mockReturnValue(null),
      getFallbackModel: jest.fn().mockReturnValue(null),
    };
    const adapter = new LLMAdapterService(
      failingProvider as unknown as GeminiProvider,
      makeProvider(undefined) as unknown as GroqProvider,
      openrouterProvider as unknown as OpenRouterProvider,
      tokenUsage as unknown as TokenUsageService,
      rateLimiter as unknown as RateLimiterService,
      modelSelector as unknown as ModelSelectorService
    );
    adapter.setProviderPolicy(
      new LLMProviderPolicy({
        LLM_PROVIDER_CHAIN: 'google,groq,openrouter',
      } as NodeJS.ProcessEnv)
    );
    const incrementMetric = jest.fn();
    adapter.setMetrics({ increment: incrementMetric });

    const response = await adapter.embed({
      input: 'hello',
      tenant_id: 'tenant-1',
      tenant_tier: 'premium',
    });

    expect(response.provider).toBe('openrouter');
    expect(rateLimiter.acquireConcurrency).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        provider: 'google',
        tenantId: 'tenant-1',
        tenantTier: 'premium',
        fallback: false,
      })
    );
    expect(rateLimiter.acquireConcurrency).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        provider: 'openrouter',
        tenantId: 'tenant-1',
        tenantTier: 'premium',
        fallback: true,
      })
    );
    expect(incrementMetric).toHaveBeenCalledWith(
      'llm_provider_failover_total',
      {
        from_provider: 'google',
        to_provider: 'groq',
        primary_provider: 'google',
        reason: 'provider_validation',
      }
    );
    expect(incrementMetric).toHaveBeenCalledWith('llm_provider_skipped_total', {
      provider: 'groq',
      to_provider: 'openrouter',
      primary_provider: 'google',
      reason: 'embedding_unsupported',
    });
    expect(incrementMetric).toHaveBeenCalledWith(
      'llm_provider_fallback_used_total',
      {
        primary_provider: 'google',
        provider: 'openrouter',
      }
    );
    expect(tokenUsage.recordUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'openrouter',
        operation: 'embed',
        totalTokens: 8,
      })
    );
  });

  test('embed honors the shared circuit breaker before provider calls', async () => {
    const { adapter, googleProvider, openrouterProvider } = makeAdapter({
      providerResponse: {
        embeddings: [[0.1]],
        model: 'openrouter-embedding',
        provider: 'openrouter',
        usage: { total_tokens: 3 },
      },
    });
    const incrementMetric = jest.fn();
    adapter.setMetrics({ increment: incrementMetric });
    adapter.setCircuitBreaker({
      isAvailable: jest
        .fn()
        .mockImplementation(async (provider: string) => provider !== 'google'),
      recordSuccess: jest.fn().mockResolvedValue(undefined),
      recordFailure: jest.fn().mockResolvedValue(undefined),
      getState: jest.fn().mockResolvedValue('open'),
    });

    await adapter.embed({ input: 'hello' });

    expect(googleProvider.embed).not.toHaveBeenCalled();
    expect(openrouterProvider.embed).toHaveBeenCalledTimes(1);
    expect(incrementMetric).toHaveBeenCalledWith('llm_provider_skipped_total', {
      provider: 'google',
      to_provider: 'groq',
      primary_provider: 'google',
      reason: 'circuit_open',
    });
  });
});

describe('LLMAdapterService — provider health', () => {
  test('reports healthy and failed provider health checks without leaking prompts', async () => {
    const { adapter, googleProvider, groqProvider } = makeAdapter();
    googleProvider.checkHealth.mockResolvedValueOnce({
      healthy: true,
      responseTimeMs: 12,
    });
    groqProvider.checkHealth.mockRejectedValueOnce(
      new Error('health check failed')
    );

    const health = await adapter.checkHealth();

    expect(health).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: 'google',
          status: 'healthy',
          responseTimeMs: 12,
        }),
        expect.objectContaining({
          provider: 'groq',
          status: 'down',
          error: 'health check failed',
        }),
      ])
    );
  });

  test('does not call health checks for providers blocked by policy', async () => {
    const { adapter, googleProvider, groqProvider, openrouterProvider } =
      makeAdapter();
    adapter.setProviderPolicy(
      new LLMProviderPolicy({
        LLM_PROVIDER_CHAIN: 'google,groq,openrouter',
        LLM_PROVIDERS_DENIED: 'google,openrouter',
      } as NodeJS.ProcessEnv)
    );

    const health = await adapter.checkHealth();

    expect(health.map(entry => entry.provider)).toEqual(['groq']);
    expect(googleProvider.checkHealth).not.toHaveBeenCalled();
    expect(groqProvider.checkHealth).toHaveBeenCalledTimes(1);
    expect(openrouterProvider.checkHealth).not.toHaveBeenCalled();
  });
});

describe('LLMAdapterService — response cache (Step T6)', () => {
  test('repeated identical chat uses cache and does not call provider twice', async () => {
    const { adapter, googleProvider, tokenUsage, rateLimiter } = makeAdapter();
    adapter.setResponseCacheService(new LLMResponseCacheService());

    const request: ChatParams = {
      messages: [{ role: 'user', content: 'hi' }],
      response_format: { type: 'json_object' },
      cache: {
        enabled: true,
        write: true,
        schemaVersion: 'schema-v1',
        retrievalInputHash: 'retrieval-v1',
      },
    };

    await adapter.chat(request);
    await adapter.chat(request);

    expect(googleProvider.chat).toHaveBeenCalledTimes(1);
    expect(rateLimiter.acquire).toHaveBeenCalledTimes(1);
    expect(tokenUsage.recordUsage).toHaveBeenCalledTimes(1);
  });

  test('does not write cache unless caller explicitly allows post-validation cache write', async () => {
    const { adapter } = makeAdapter();
    const cache = new LLMResponseCacheService();
    const setSpy = jest.spyOn(cache, 'set');
    adapter.setResponseCacheService(cache);

    await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      cache: {
        enabled: true,
        schemaVersion: 'schema-v1',
      },
    });

    expect(setSpy).not.toHaveBeenCalled();
  });

  test('does not read or write cache when caller marks output unsafe', async () => {
    const { adapter, googleProvider } = makeAdapter();
    const cache = new LLMResponseCacheService();
    const getSpy = jest.spyOn(cache, 'get');
    const setSpy = jest.spyOn(cache, 'set');
    adapter.setResponseCacheService(cache);

    await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      cache: {
        enabled: true,
        unsafe: true,
        schemaVersion: 'schema-v1',
      },
    });

    expect(googleProvider.chat).toHaveBeenCalledTimes(1);
    expect(getSpy).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
  });
});

describe('LLMAdapterService — legacy rate-limit gate (PR 4)', () => {
  test('default behaviour: applies legacy `rateLimiter.acquire` on chat()', async () => {
    const { adapter, rateLimiter } = makeAdapter();

    await adapter.chat({ messages: [{ role: 'user', content: 'hi' }] });

    expect(rateLimiter.acquire).toHaveBeenCalledTimes(1);
    expect(rateLimiter.acquire).toHaveBeenCalledWith('google');
  });

  test('setSkipLegacyRateLimit(true) bypasses the legacy gate on chat()', async () => {
    const { adapter, rateLimiter } = makeAdapter();
    adapter.setSkipLegacyRateLimit(true);

    await adapter.chat({ messages: [{ role: 'user', content: 'hi' }] });

    expect(rateLimiter.acquire).not.toHaveBeenCalled();
    // Concurrency control is a separate, complementary gate and MUST stay active.
    expect(rateLimiter.acquireConcurrency).toHaveBeenCalledTimes(1);
  });

  test('setSkipLegacyRateLimit(true) bypasses the legacy gate on embed()', async () => {
    const { adapter, rateLimiter } = makeAdapter({
      providerResponse: {
        embeddings: [[0.1, 0.2]],
        model: 'gemini-embedding-001',
        provider: 'google',
        usage: { total_tokens: 5 },
      },
    });
    adapter.setSkipLegacyRateLimit(true);

    await adapter.embed({ input: 'hi' });

    expect(rateLimiter.acquire).not.toHaveBeenCalled();
    expect(rateLimiter.acquireConcurrency).toHaveBeenCalledTimes(1);
  });

  test('toggling back to false restores the legacy gate', async () => {
    const { adapter, rateLimiter } = makeAdapter();
    adapter.setSkipLegacyRateLimit(true);
    await adapter.chat({ messages: [{ role: 'user', content: 'hi' }] });
    expect(rateLimiter.acquire).not.toHaveBeenCalled();

    adapter.setSkipLegacyRateLimit(false);
    await adapter.chat({ messages: [{ role: 'user', content: 'hi' }] });
    expect(rateLimiter.acquire).toHaveBeenCalledTimes(1);
  });
});

describe('LLMAdapterService — per-key cost emission (PR 5)', () => {
  test('emits `llm_keypool_tokens_total` when provider response carries `key_id`', async () => {
    const { adapter } = makeAdapter({
      providerResponse: {
        content: 'ok',
        model: 'gemini-2.5-flash',
        provider: 'google',
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
        key_id: 'abc12345',
      },
    });

    const calls: Array<{
      name: string;
      labels?: Record<string, unknown>;
      value?: number;
    }> = [];
    adapter.setMetrics({
      increment: (name, labels, value) => calls.push({ name, labels, value }),
    });

    await adapter.chat({ messages: [{ role: 'user', content: 'hi' }] });

    const tokenMetrics = calls.filter(
      c => c.name === 'llm_keypool_tokens_total'
    );
    expect(tokenMetrics).toHaveLength(1);
    expect(tokenMetrics[0]!.labels).toEqual({
      provider: 'google',
      key_id: 'abc12345',
      model: 'gemini-2.5-flash',
      op: 'chat',
    });
    expect(tokenMetrics[0]!.value).toBe(30);
  });

  test('persists `keyId` to TokenUsageService when the pool leased a key', async () => {
    const recordUsage = jest.fn().mockResolvedValue(undefined);
    const { adapter } = makeAdapter({
      providerResponse: {
        content: 'ok',
        model: 'gemini-2.5-flash',
        provider: 'google',
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
        key_id: 'abc12345',
      },
      tokenUsage: { recordUsage },
    });

    await adapter.chat({ messages: [{ role: 'user', content: 'hi' }] });

    expect(recordUsage).toHaveBeenCalledTimes(1);
    expect(recordUsage.mock.calls[0]![0]).toMatchObject({
      provider: 'google',
      model: 'gemini-2.5-flash',
      operation: 'chat',
      totalTokens: 30,
      keyId: 'abc12345',
    });
  });

  test('persists undefined `keyId` on the legacy single-client path', async () => {
    const recordUsage = jest.fn().mockResolvedValue(undefined);
    const { adapter } = makeAdapter({ tokenUsage: { recordUsage } });

    await adapter.chat({ messages: [{ role: 'user', content: 'hi' }] });

    expect(recordUsage).toHaveBeenCalledTimes(1);
    expect(recordUsage.mock.calls[0]![0].keyId).toBeUndefined();
  });

  test('does NOT emit per-key metric when response lacks `key_id` (legacy path)', async () => {
    const { adapter } = makeAdapter();
    const calls: Array<{ name: string }> = [];
    adapter.setMetrics({
      increment: name => calls.push({ name }),
    });

    await adapter.chat({ messages: [{ role: 'user', content: 'hi' }] });

    expect(
      calls.find(c => c.name === 'llm_keypool_tokens_total')
    ).toBeUndefined();
  });

  test('emits per-key metric on the embed path too', async () => {
    const { adapter } = makeAdapter({
      providerResponse: {
        embeddings: [[0.1, 0.2]],
        model: 'gemini-embedding-001',
        provider: 'google',
        usage: { total_tokens: 5 },
        key_id: 'xyz98765',
      },
    });
    const calls: Array<{
      name: string;
      labels?: Record<string, unknown>;
      value?: number;
    }> = [];
    adapter.setMetrics({
      increment: (name, labels, value) => calls.push({ name, labels, value }),
    });

    await adapter.embed({ input: 'hi' });

    const tokenMetrics = calls.filter(
      c => c.name === 'llm_keypool_tokens_total'
    );
    expect(tokenMetrics).toHaveLength(1);
    expect(tokenMetrics[0]!.labels).toEqual({
      provider: 'google',
      key_id: 'xyz98765',
      model: 'gemini-embedding-001',
      op: 'embed',
    });
    expect(tokenMetrics[0]!.value).toBe(5);
  });
});

describe('LLMAdapterService — llm.chat span enrichment (PR 6)', () => {
  test('success span carries `keyId` when the pool leased a key', async () => {
    const { adapter } = makeAdapter({
      providerResponse: {
        content: 'ok',
        model: 'gemini-2.5-flash',
        provider: 'google',
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
        key_id: 'abc12345',
      },
    });
    const logs: string[] = [];
    const origLog = (adapter as unknown as AdapterInternals).logger.log.bind(
      (adapter as unknown as AdapterInternals).logger
    );
    (adapter as unknown as AdapterInternals).logger.log = (msg: string) => {
      logs.push(msg);
      origLog(msg);
    };

    await adapter.chat({ messages: [{ role: 'user', content: 'hi' }] });

    const spanLog = logs.find(
      l => l.includes('"span":"llm.chat"') && l.includes('"status":"ok"')
    );
    expect(spanLog).toBeDefined();
    expect(spanLog).toContain('"keyId":"abc12345"');
  });

  test('success span omits `keyId` field on the legacy single-client path', async () => {
    const { adapter } = makeAdapter();
    const logs: string[] = [];
    const origLog = (adapter as unknown as AdapterInternals).logger.log.bind(
      (adapter as unknown as AdapterInternals).logger
    );
    (adapter as unknown as AdapterInternals).logger.log = (msg: string) => {
      logs.push(msg);
      origLog(msg);
    };

    await adapter.chat({ messages: [{ role: 'user', content: 'hi' }] });

    const spanLog = logs.find(
      l => l.includes('"span":"llm.chat"') && l.includes('"status":"ok"')
    );
    expect(spanLog).toBeDefined();
    expect(spanLog).not.toContain('"keyId"');
  });

  test('error span carries `keyPoolExhausted:true` when all keys are exhausted', async () => {
    const exhausted = new LLMProviderKeysExhaustedError(
      'google',
      {
        provider: 'google',
        total: 5,
        available: 0,
        cooling: 3,
        long_cool: 2,
        revoked: 0,
      },
      45
    );

    const { adapter } = makeAdapter();
    // Replace the google provider with one that throws the exhaustion error.
    (adapter as unknown as AdapterInternals).providers.set('google', {
      getProviderName: () => 'google',
      getCapabilities: () => ({
        chat: true,
        embed: true,
        jsonSchema: true,
        toolCalling: true,
        structuredOutput: true,
      }),
      chat: jest.fn().mockRejectedValue(exhausted),
      embed: jest.fn(),
      checkHealth: jest.fn().mockResolvedValue({ healthy: true }),
    });

    const logs: string[] = [];
    const origLog = (adapter as unknown as AdapterInternals).logger.log.bind(
      (adapter as unknown as AdapterInternals).logger
    );
    (adapter as unknown as AdapterInternals).logger.log = (msg: string) => {
      logs.push(msg);
      origLog(msg);
    };

    try {
      await adapter.chat({
        messages: [{ role: 'user', content: 'hi' }],
      });
    } catch {
      /* expected — provider chain may fail over to others which also error */
    }

    const exhaustedSpan = logs.find(
      l =>
        l.includes('"span":"llm.chat"') &&
        l.includes('"status":"error"') &&
        l.includes('"keyPoolExhausted":true')
    );
    expect(exhaustedSpan).toBeDefined();
    expect(exhaustedSpan).toContain('"keyPoolSnapshot"');
  });
});
