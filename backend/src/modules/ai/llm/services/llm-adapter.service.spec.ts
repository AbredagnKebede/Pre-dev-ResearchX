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
import { ProviderCircuitBreaker } from '../utils/circuit-breaker.util';
import type { ICircuitBreaker } from '../utils/circuit-breaker.interface';
import { LLMProviderValidationError } from '../errors/llm.errors';

function makeProvider(response: any) {
  return {
    chat: jest.fn().mockResolvedValue(response),
    embed: jest.fn().mockResolvedValue(response),
    checkHealth: jest.fn().mockResolvedValue({ healthy: true }),
  };
}

function makeAdapter(deps?: { providerResponse?: any }) {
  const response = deps?.providerResponse ?? {
    content: 'ok',
    model: 'gemini-1.5-flash',
    provider: 'google',
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
  };

  const tokenUsage = {
    recordUsage: jest.fn().mockResolvedValue(undefined),
  };
  const rateLimiter = {
    acquire: jest.fn().mockResolvedValue(undefined),
    recordRateLimitError: jest.fn().mockResolvedValue(undefined),
  };
  const modelSelector = {
    selectModel: jest.fn().mockReturnValue('gemini-1.5-flash'),
    getLargerModel: jest.fn().mockReturnValue(null),
    getFallbackModel: jest.fn().mockReturnValue(null),
  };

  const adapter = new LLMAdapterService(
    makeProvider(response) as any,
    makeProvider(response) as any,
    makeProvider(response) as any,
    tokenUsage as any,
    rateLimiter as any,
    modelSelector as any,
  );

  return { adapter, tokenUsage, rateLimiter, modelSelector };
}

describe('LLMAdapterService — circuit breaker injection (Step 8)', () => {
  test('defaults to in-process ProviderCircuitBreaker when constructed alone', () => {
    const { adapter } = makeAdapter();
    // Indirect probe: the in-process breaker has getStats(); the Redis variant
    // does not. We avoid asserting on a private field directly.
    const breaker: any = (adapter as any).circuitBreaker;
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
    expect((adapter as any).circuitBreaker).toBe(stub);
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
    } as any);

    expect(isAvailableResolveCount).toBeGreaterThan(0);
    expect(stub.recordSuccess).toHaveBeenCalledWith('google');
  });

  test('chat skips a provider whose breaker reports unavailable (open)', async () => {
    const { adapter } = makeAdapter();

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
    } as any);

    // Google must have been checked + denied; failover path must have moved
    // on to groq (or further), proving the async breaker gate actually short-
    // circuits provider attempts.
    expect(calls[0]).toEqual({ provider: 'google', allowed: false });
    expect(stub.recordSuccess).toHaveBeenCalledWith(expect.not.stringMatching('google'));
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
        new LLMProviderValidationError('google', 'unauthorized', 401),
      );

    const succeedingProvider = makeProvider({
      content: 'ok',
      model: 'm',
      provider: 'groq',
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });

    const tokenUsage = { recordUsage: jest.fn().mockResolvedValue(undefined) };
    const rateLimiter = {
      acquire: jest.fn().mockResolvedValue(undefined),
      recordRateLimitError: jest.fn().mockResolvedValue(undefined),
    };
    const modelSelector = {
      selectModel: jest.fn().mockReturnValue('m'),
      getLargerModel: jest.fn().mockReturnValue(null),
      getFallbackModel: jest.fn().mockReturnValue(null),
    };

    const adapter = new LLMAdapterService(
      failingProvider as any,
      succeedingProvider as any,
      succeedingProvider as any,
      tokenUsage as any,
      rateLimiter as any,
      modelSelector as any,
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
    } as any);

    expect(recordFailure).toHaveBeenCalledWith('google');
    expect(recordSuccess).toHaveBeenCalledWith('groq');
  });
});
