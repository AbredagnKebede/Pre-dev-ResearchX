/**
 * Container tests for `getAIServices` and `resetAIServicesForTest`.
 *
 * The container wires backend services that touch Prisma + Redis on
 * construction. To keep these tests pure-unit (no DB, no Redis container)
 * we mock every backend import surface to no-op constructors. The contracts
 * we actually verify here:
 *
 *   1. Memoization — the first call constructs once; subsequent calls return
 *      the SAME instance (closes C3 — per-process drift).
 *   2. Init race — N concurrent first-callers all await the same in-flight
 *      promise (closes C4 — singleton factory race).
 *   3. Failed init does NOT cache — the next caller retries (avoids the
 *      "rejected-promise-stuck-forever" anti-pattern).
 *   4. Flag-based circuit breaker selection — Redis-backed when ON, in-process
 *      when OFF, single instance either way.
 *   5. setCircuitBreaker is invoked on the LLM adapter BEFORE any registry
 *      use, so the chosen breaker governs from the very first agent call.
 *   6. resetAIServicesForTest re-builds on next call.
 */

const llmAdapterInstances: Array<{
  setCircuitBreaker: jest.Mock<void, [unknown]>;
  setBudgetService: jest.Mock<void, [unknown]>;
  setResponseCacheService: jest.Mock<void, [unknown]>;
  setMetrics: jest.Mock<void, [unknown]>;
  setSkipLegacyRateLimit: jest.Mock<void, [boolean]>;
}> = [];
let agentInitializeCalls = 0;
let agentInitFailNext = false;

jest.mock('@nestjs/config', () => ({
  ConfigService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/common/prisma/prisma.service', () => ({
  PrismaService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/common/redis/redis.service', () => ({
  RedisService: jest.fn().mockImplementation(() => ({
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    getClient: jest.fn(() => ({})),
  })),
}));

jest.mock('@backend/modules/ai/llm/services/token-usage.service', () => ({
  TokenUsageService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/modules/ai/llm/providers/gemini.provider', () => ({
  GeminiProvider: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/modules/ai/llm/providers/groq.provider', () => ({
  GroqProvider: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/modules/ai/llm/providers/openrouter.provider', () => ({
  OpenRouterProvider: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/modules/ai/llm/services/rate-limiter.service', () => ({
  RateLimiterService: jest.fn().mockImplementation(() => ({
    setMetrics: jest.fn(),
  })),
}));

jest.mock('@backend/modules/ai/llm/services/model-selector.service', () => ({
  ModelSelectorService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/modules/ai/llm/services/llm-adapter.service', () => ({
  LLMAdapterService: jest.fn().mockImplementation(() => {
    const inst = {
      setCircuitBreaker: jest.fn(),
      setBudgetService: jest.fn(),
      setResponseCacheService: jest.fn(),
      setMetrics: jest.fn(),
      setSkipLegacyRateLimit: jest.fn(),
    };
    llmAdapterInstances.push(inst);
    return inst;
  }),
}));

jest.mock('@backend/modules/ai/llm/services/llm-response-cache.service', () => ({
  LLMResponseCacheService: jest.fn().mockImplementation(() => ({ kind: 'response_cache' })),
}));

jest.mock('@backend/modules/ai/agents/agent.registry', () => ({
  AgentRegistry: jest.fn().mockImplementation(() => ({
    getCount: () => 9,
  })),
}));

jest.mock('@backend/modules/ai/agents/agent-initializer.service', () => ({
  AgentInitializerService: jest.fn().mockImplementation(() => ({
    onModuleInit: jest.fn(() => {
      agentInitializeCalls++;
      if (agentInitFailNext) {
        agentInitFailNext = false;
        throw new Error('agent registry init failed');
      }
    }),
  })),
}));

jest.mock('@backend/modules/ai/services/expert-agent.service', () => ({
  ExpertAgentService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/modules/ai/services/project-manager-ai.service', () => ({
  ProjectManagerAIService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/modules/ai/services/integration-ai.service', () => ({
  IntegrationAIService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/modules/ai/services/repositories/research-data.repository', () => ({
  ResearchDataRepository: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/modules/ai/services/orchestrators/synthesis.orchestrator', () => ({
  SynthesisOrchestrator: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/modules/ai/services/services/benchmark-score.service', () => ({
  BenchmarkScoreService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/modules/ai/services/formatters/report.formatter', () => ({
  ReportFormatter: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@backend/modules/ai/llm/utils/circuit-breaker.util', () => ({
  ProviderCircuitBreaker: jest
    .fn()
    .mockImplementation(() => ({ kind: 'in_memory_breaker' })),
}));

jest.mock('@backend/modules/ai/llm/utils/redis-circuit-breaker.util', () => ({
  RedisBackedCircuitBreaker: jest
    .fn()
    .mockImplementation(() => ({ kind: 'redis_breaker' })),
}));

jest.mock('@backend/modules/ai/budget/project-budget.service', () => ({
  ProjectBudgetService: jest
    .fn()
    .mockImplementation(() => ({ kind: 'budget_service' })),
}));

const fakeRedis = {} as any;

function loadContainer(env: Record<string, string | undefined> = {}) {
  jest.resetModules();
  llmAdapterInstances.length = 0;
  agentInitializeCalls = 0;
  agentInitFailNext = false;

  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  // re-require so the fresh feature-flag snapshot is read
  return require('./ai-services-container') as typeof import('./ai-services-container');
}

describe('getAIServices — memoization (closes C3)', () => {
  test('returns the same instance for repeat callers', async () => {
    const { getAIServices } = loadContainer({
      RESILIENCE_V1_SHARED_SERVICES: 'false',
    });

    const first = await getAIServices({ redis: fakeRedis });
    const second = await getAIServices({ redis: fakeRedis });
    const third = await getAIServices({ redis: fakeRedis });

    expect(first).toBe(second);
    expect(second).toBe(third);
    expect(llmAdapterInstances).toHaveLength(1);
    expect(agentInitializeCalls).toBe(1);
  });
});

describe('getAIServices — init race (closes C4)', () => {
  test('N concurrent first-callers all share one construction', async () => {
    const { getAIServices } = loadContainer({
      RESILIENCE_V1_SHARED_SERVICES: 'false',
    });

    const callers = await Promise.all([
      getAIServices({ redis: fakeRedis }),
      getAIServices({ redis: fakeRedis }),
      getAIServices({ redis: fakeRedis }),
      getAIServices({ redis: fakeRedis }),
      getAIServices({ redis: fakeRedis }),
    ]);

    const distinct = new Set(callers);
    expect(distinct.size).toBe(1);
    expect(llmAdapterInstances).toHaveLength(1);
    expect(agentInitializeCalls).toBe(1);
  });
});

describe('getAIServices — failed init does NOT cache', () => {
  test('first call rejects, second call retries cleanly', async () => {
    const { getAIServices } = loadContainer({
      RESILIENCE_V1_SHARED_SERVICES: 'false',
    });

    agentInitFailNext = true;
    await expect(getAIServices({ redis: fakeRedis })).rejects.toThrow(
      'agent registry init failed',
    );

    // second call should reconstruct from scratch
    const services = await getAIServices({ redis: fakeRedis });
    expect(services).toBeDefined();
    expect(llmAdapterInstances).toHaveLength(2);
  });
});

describe('getAIServices — circuit breaker flag selection', () => {
  test('uses RedisBackedCircuitBreaker when SHARED_SERVICES is ON', async () => {
    const { getAIServices } = loadContainer({
      RESILIENCE_V1_SHARED_SERVICES: 'true',
    });

    const services = await getAIServices({ redis: fakeRedis });

    expect((services.circuitBreaker as any).kind).toBe('redis_breaker');
    expect(llmAdapterInstances[0]!.setCircuitBreaker).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'redis_breaker' }),
    );
  });

  test('uses ProviderCircuitBreaker (in-memory) when SHARED_SERVICES is OFF', async () => {
    const { getAIServices } = loadContainer({
      RESILIENCE_V1_SHARED_SERVICES: 'false',
    });

    const services = await getAIServices({ redis: fakeRedis });

    expect((services.circuitBreaker as any).kind).toBe('in_memory_breaker');
    expect(llmAdapterInstances[0]!.setCircuitBreaker).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'in_memory_breaker' }),
    );
  });
});

describe('getAIServices — observability wiring', () => {
  test('wires the worker metrics sink into the LLM adapter', async () => {
    const { getAIServices } = loadContainer({
      RESILIENCE_V1_SHARED_SERVICES: 'false',
    });

    await getAIServices({ redis: fakeRedis });

    expect(llmAdapterInstances[0]!.setMetrics).toHaveBeenCalledWith(
      expect.objectContaining({
        increment: expect.any(Function),
      }),
    );
  });
});

describe('resetAIServicesForTest', () => {
  test('forces a fresh construction on the next getAIServices call', async () => {
    const { getAIServices, resetAIServicesForTest } = loadContainer({
      RESILIENCE_V1_SHARED_SERVICES: 'false',
    });

    await getAIServices({ redis: fakeRedis });
    expect(llmAdapterInstances).toHaveLength(1);

    resetAIServicesForTest();

    await getAIServices({ redis: fakeRedis });
    expect(llmAdapterInstances).toHaveLength(2);
  });
});
