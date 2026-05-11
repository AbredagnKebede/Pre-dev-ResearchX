import type { Redis } from 'ioredis';

import { ConfigService } from '@nestjs/config';

import { ExpertAgentService } from '@backend/modules/ai/services/expert-agent.service';
import { ProjectManagerAIService } from '@backend/modules/ai/services/project-manager-ai.service';
import { IntegrationAIService } from '@backend/modules/ai/services/integration-ai.service';
import { LLMAdapterService } from '@backend/modules/ai/llm/services/llm-adapter.service';
import { LLMResponseCacheService } from '@backend/modules/ai/llm/services/llm-response-cache.service';
import { TokenUsageService } from '@backend/modules/ai/llm/services/token-usage.service';
import { RateLimiterService } from '@backend/modules/ai/llm/services/rate-limiter.service';
import { ModelSelectorService } from '@backend/modules/ai/llm/services/model-selector.service';
import { GeminiProvider } from '@backend/modules/ai/llm/providers/gemini.provider';
import { GroqProvider } from '@backend/modules/ai/llm/providers/groq.provider';
import { OpenRouterProvider } from '@backend/modules/ai/llm/providers/openrouter.provider';
import { KeyPoolConfigLoader } from '@backend/modules/ai/llm/keypool/key-pool.config';
import { LLMKeyPoolService } from '@backend/modules/ai/llm/keypool/key-pool.service';
import { AgentRegistry } from '@backend/modules/ai/agents/agent.registry';
import { AgentInitializerService } from '@backend/modules/ai/agents/agent-initializer.service';
import { PrismaService } from '@backend/common/prisma/prisma.service';
import { RedisService } from '@backend/common/redis/redis.service';
import { ResearchDataRepository } from '@backend/modules/ai/services/repositories/research-data.repository';
import { SynthesisOrchestrator } from '@backend/modules/ai/services/orchestrators/synthesis.orchestrator';
import { BenchmarkScoreService } from '@backend/modules/ai/services/services/benchmark-score.service';
import { ReportFormatter } from '@backend/modules/ai/services/formatters/report.formatter';
import { ProviderCircuitBreaker } from '@backend/modules/ai/llm/utils/circuit-breaker.util';
import { RedisBackedCircuitBreaker } from '@backend/modules/ai/llm/utils/redis-circuit-breaker.util';
import type { ICircuitBreaker } from '@backend/modules/ai/llm/utils/circuit-breaker.interface';
import { ProjectBudgetService } from '@backend/modules/ai/budget/project-budget.service';
import { SourceNormalizerService } from '@backend/modules/ai/retrieval/source-normalizer.service';
import { BraveSearchAdapter } from '@backend/modules/ai/retrieval/adapters/brave-search.adapter';
import { WebContentFetcherAdapter } from '@backend/modules/ai/retrieval/adapters/web-content-fetcher.adapter';
import { RetrievalOrchestrationService } from '@backend/modules/ai/retrieval/retrieval-orchestration.service';

import { FLAGS } from './feature-flags';
import { metrics } from './metrics';
import { createLogger } from './logger';

/**
 * Budget defaults — sized for the v0 baseline observed under the Gemini free
 * tier (~9 tasks × 4 LLM calls each + synthesis 4 calls + benchmark 1 call ≈
 * 41 calls per project). 100 calls / 1.5M tokens leaves ~2.5× headroom for
 * refinements and PDF retries while still capping runaway loops.
 *
 * Override per environment via `BUDGET_LLM_CALLS_DEFAULT` /
 * `BUDGET_TOKENS_DEFAULT`. Per-project overrides go on
 * `research_projects.llm_calls_limit` / `llm_tokens_limit`.
 */
const DEFAULT_BUDGET_LIMITS = {
  llm_calls: parseInt(process.env.BUDGET_LLM_CALLS_DEFAULT || '100', 10),
  tokens: parseInt(process.env.BUDGET_TOKENS_DEFAULT || '1500000', 10),
};

const HARD_BUDGET_LIMITS = {
  llm_calls: parseInt(process.env.BUDGET_LLM_CALLS_HARD || '100', 10),
  tokens: parseInt(process.env.BUDGET_TOKENS_HARD || '1500000', 10),
};

/**
 * Bag of AI services constructed exactly once per worker process. Holding all
 * four services in one object guarantees they share:
 *   - one LLMAdapterService instance (and so one circuit breaker view),
 *   - one AgentRegistry,
 *   - one RateLimiterService,
 *   - one ProviderCircuitBreaker / RedisBackedCircuitBreaker.
 *
 * Closes Component Review C3 (per-process drift) and C4 (singleton factory
 * race during concurrent first-callers).
 */
export interface AIServices {
  llmAdapter: LLMAdapterService;
  projectManagerAI: ProjectManagerAIService;
  integrationAI: IntegrationAIService;
  expertAgentService: ExpertAgentService;
  registry: AgentRegistry;
  rateLimiter: RateLimiterService;
  circuitBreaker: ICircuitBreaker;
  /**
   * Step 10 — present only when `RESILIENCE_V1_BUDGET=true`. Workers that
   * need to drive the sweeper read this directly; LLM enforcement happens
   * inside `LLMAdapterService` via the setter wired below.
   */
  budgetService: ProjectBudgetService | undefined;
  prisma: PrismaService;
  redisService: RedisService;
}

export interface AIServicesDeps {
  /**
   * The shared ioredis connection the worker process already owns. The
   * RedisBackedCircuitBreaker reuses this connection rather than opening a
   * new socket per service to keep the file-descriptor count flat.
   */
  redis: Redis;
}

// initPromise is THE memoization. The first caller's promise is cached so
// concurrent first-callers all await the same construction — the C4 finding
// in the Component Review is exactly: two concurrent callers each running the
// initializer in parallel and clobbering each other's state.
let initPromise: Promise<AIServices> | null = null;

const containerLogger = createLogger('ai-services-container');

/**
 * Returns the per-process AI services bag. First call constructs everything
 * (Prisma, Redis-backed circuit breaker, providers, LLM adapter, registry,
 * agent initializer, project manager / integration / expert services).
 * Subsequent calls return the same instances.
 *
 * Reads `FLAGS.SHARED_SERVICES` once: when ON we use the Redis-backed
 * circuit breaker (cross-process state); when OFF we use the in-memory
 * variant for parity with v0 behaviour. Either way the rest of the bag is
 * shared across the process.
 */
export function getAIServices(deps: AIServicesDeps): Promise<AIServices> {
  if (!initPromise) {
    initPromise = buildAIServices(deps).catch((error) => {
      // Reset on failure so the next caller retries instead of caching a
      // rejected promise forever (a NestJS-style anti-pattern that has
      // bitten this repo before — see refinement.processor v0).
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}

/**
 * Test helper. NOT for production use. Resets the memoization so a fresh
 * container can be constructed (e.g. after mocking process.env flags or
 * resetting Jest modules).
 */
export function resetAIServicesForTest(): void {
  initPromise = null;
}

async function buildAIServices(deps: AIServicesDeps): Promise<AIServices> {
  const startedAt = Date.now();
  containerLogger.info('Constructing AI services container', {
    pid: process.pid,
    sharedServicesFlag: FLAGS.SHARED_SERVICES,
  });

  const configService = new ConfigService();
  const prismaService = new PrismaService();
  const redisService = new RedisService();
  await redisService.onModuleInit();

  const tokenUsageService = new TokenUsageService(prismaService);

  // Construct the multi-key rotation pool once and pass it to every provider.
  // When `LLM_KEY_POOL_ENABLED=false` (the default), each provider falls back
  // to its legacy single-client path — zero behaviour change vs v0.
  const keyPoolConfig = KeyPoolConfigLoader.load(process.env);
  const keyPoolService = new LLMKeyPoolService({
    redis: redisService.getClient(),
    config: keyPoolConfig,
    metrics: {
      increment: (name, labels, value) => metrics.increment(name, labels, value),
      setGauge: (name, value, labels) => metrics.setGauge(name, value, labels),
    },
  });

  const geminiProvider = new GeminiProvider(configService, keyPoolService, keyPoolConfig);
  const groqProvider = new GroqProvider(configService, keyPoolService, keyPoolConfig);
  const openrouterProvider = new OpenRouterProvider(configService, keyPoolService, keyPoolConfig);
  const rateLimiter = new RateLimiterService(redisService, configService);
  rateLimiter.setMetrics({
    increment: (name, labels, value) => metrics.increment(name, labels, value),
    setGauge: (name, value, labels) => metrics.setGauge(name, value, labels),
  });
  const modelSelector = new ModelSelectorService();

  // Flag-gated breaker selection. With SHARED_SERVICES=true we get the
  // distributed view; with =false we keep v0 in-memory behaviour for the
  // 48h staging burn-in window per the DoD in 00_overview.md.
  const circuitBreaker: ICircuitBreaker = FLAGS.SHARED_SERVICES
    ? new RedisBackedCircuitBreaker(deps.redis, {
        metrics: {
          increment: (name, labels, value) => metrics.increment(name, labels, value),
          setGauge: (name, value, labels) => metrics.setGauge(name, value, labels),
        },
      })
    : new ProviderCircuitBreaker();

  const llmAdapter = new LLMAdapterService(
    geminiProvider,
    groqProvider,
    openrouterProvider,
    tokenUsageService,
    rateLimiter,
    modelSelector,
  );
  // Setter-inject the chosen breaker BEFORE any agent/registry hits the
  // adapter. Crucially the AgentInitializer below stays synchronous so this
  // ordering is enforced by control flow.
  llmAdapter.setCircuitBreaker(circuitBreaker);
  llmAdapter.setResponseCacheService(
    new LLMResponseCacheService({
      increment: (name, labels, value) => metrics.increment(name, labels, value),
    }),
  );
  llmAdapter.setMetrics({
    increment: (name, labels, value) => metrics.increment(name, labels, value),
  });

  // Opt out of the legacy per-provider RPM gate when the pool is active AND
  // `LLM_KEY_POOL_AGGREGATE_GUARD=false`. Default (guard=true) keeps both gates
  // applied — the conservative configuration for the 48h soak window.
  const aggregateGuard =
    (process.env.LLM_KEY_POOL_AGGREGATE_GUARD ?? 'true').toLowerCase() === 'true';
  llmAdapter.setSkipLegacyRateLimit(keyPoolService.isEnabled() && !aggregateGuard);

  // Step 10 — wire per-project budget enforcement when the flag is ON.
  // Sharing the same ioredis connection as the circuit breaker keeps the FD
  // count flat and means both Step 8 + Step 10 fail-OPEN identically when
  // Redis is degraded (the adapter just bypasses budget if reserve throws).
  const budgetService: ProjectBudgetService | undefined = FLAGS.BUDGET
    ? new ProjectBudgetService({
        redis: deps.redis,
        defaultLimits: DEFAULT_BUDGET_LIMITS,
        hardLimits: HARD_BUDGET_LIMITS,
        metrics: {
          increment: (name, labels, value) => metrics.increment(name, labels, value),
          setGauge: (name, value, labels) => metrics.setGauge(name, value, labels),
        },
      })
    : undefined;
  llmAdapter.setBudgetService(budgetService);

  const registry = new AgentRegistry();
  const agentInitializer = new AgentInitializerService(registry, llmAdapter);
  agentInitializer.onModuleInit();

  const sourceNormalizer = new SourceNormalizerService();
  const retrievalService = new RetrievalOrchestrationService(
    sourceNormalizer,
    new BraveSearchAdapter(configService),
    new WebContentFetcherAdapter(configService),
    configService,
  );
  const expertAgentService = new ExpertAgentService(
    registry,
    prismaService,
    retrievalService,
  );
  const projectManagerAI = new ProjectManagerAIService(llmAdapter, registry);

  const dataRepository = new ResearchDataRepository(prismaService);
  const synthesisOrchestrator = new SynthesisOrchestrator(llmAdapter);
  const benchmarkScoreService = new BenchmarkScoreService(prismaService, llmAdapter);
  const reportFormatter = new ReportFormatter();
  const integrationAI = new IntegrationAIService(
    dataRepository,
    synthesisOrchestrator,
    benchmarkScoreService,
    reportFormatter,
  );

  const elapsedMs = Date.now() - startedAt;
  containerLogger.info('AI services container ready', {
    pid: process.pid,
    elapsedMs,
    circuitBreakerKind: FLAGS.SHARED_SERVICES ? 'redis' : 'in_memory',
    agentCount: registry.getCount(),
  });
  metrics.setGauge('ai_services_init_seconds', elapsedMs / 1000, {
    pid: process.pid,
  });

  return {
    llmAdapter,
    projectManagerAI,
    integrationAI,
    expertAgentService,
    registry,
    rateLimiter,
    circuitBreaker,
    budgetService,
    prisma: prismaService,
    redisService,
  };
}
