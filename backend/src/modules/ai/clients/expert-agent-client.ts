// Load .env if not already loaded (for workers)
import { config } from 'dotenv';
import { resolve } from 'path';
if (!process.env.DATABASE_URL) {
  config({ path: resolve(__dirname, '../../../../.env') });
}

import { ConfigService } from '@nestjs/config';
import { ExpertAgentService } from '../services/expert-agent.service';
import { LLMAdapterService } from '../llm/services/llm-adapter.service';
import { GeminiProvider } from '../llm/providers/gemini.provider';
import { GroqProvider } from '../llm/providers/groq.provider';
import { OpenRouterProvider } from '../llm/providers/openrouter.provider';
import { TokenUsageService } from '../llm/services/token-usage.service';
import { RateLimiterService } from '../llm/services/rate-limiter.service';
import { ModelSelectorService } from '../llm/services/model-selector.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { RedisService } from '../../../common/redis/redis.service';
import { AgentRegistry } from '../agents/agent.registry';
import { AgentInitializerService } from '../agents/agent-initializer.service';
import { SourceNormalizerService } from '../retrieval/source-normalizer.service';
import { BraveSearchAdapter } from '../retrieval/adapters/brave-search.adapter';
import { WebContentFetcherAdapter } from '../retrieval/adapters/web-content-fetcher.adapter';
import { RetrievalOrchestrationService } from '../retrieval/retrieval-orchestration.service';

// -----------------------------------------------------------------------------
// When `RESILIENCE_V1_SHARED_SERVICES` is ON the worker bootstrap constructs
// a single ai-services-container and registers its ExpertAgentService here
// via `setExpertAgentService(...)`. Subsequent calls to `callExpertAgent(...)`
// route to the shared instance, guaranteeing one LLMAdapterService + one
// circuit breaker per worker process across all three legacy clients.
//
// When the flag is OFF, the bootstrap never calls the setter and we fall
// through to the legacy lazy factory below — preserving v0 behaviour byte-
// for-byte during the staging burn-in.
// -----------------------------------------------------------------------------

let injectedExpertAgentService: ExpertAgentService | null = null;
let lazyExpertAgentService: ExpertAgentService | null = null;

export function setExpertAgentService(
  service: ExpertAgentService | null
): void {
  injectedExpertAgentService = service;
}

async function getExpertAgentService(): Promise<ExpertAgentService> {
  if (injectedExpertAgentService) return injectedExpertAgentService;
  if (lazyExpertAgentService) return lazyExpertAgentService;

  const configService = new ConfigService();
  const prismaService = new PrismaService();
  const redisService = new RedisService();

  await redisService.onModuleInit();

  const tokenUsageService = new TokenUsageService(prismaService);
  const geminiProvider = new GeminiProvider(configService);
  const groqProvider = new GroqProvider(configService);
  const openrouterProvider = new OpenRouterProvider(configService);
  const rateLimiter = new RateLimiterService(redisService, configService);
  const modelSelector = new ModelSelectorService();

  const llmAdapterService = new LLMAdapterService(
    geminiProvider,
    groqProvider,
    openrouterProvider,
    tokenUsageService,
    rateLimiter,
    modelSelector
  );

  const agentRegistry = new AgentRegistry();
  const agentInitializer = new AgentInitializerService(
    agentRegistry,
    llmAdapterService
  );
  agentInitializer.onModuleInit();

  const sourceNormalizer = new SourceNormalizerService();
  const retrievalService = new RetrievalOrchestrationService(
    sourceNormalizer,
    new BraveSearchAdapter(configService),
    new WebContentFetcherAdapter(configService),
    configService
  );
  lazyExpertAgentService = new ExpertAgentService(
    agentRegistry,
    prismaService,
    retrievalService
  );
  return lazyExpertAgentService;
}

/**
 * Worker entry point for executing an expert agent task.
 *
 * Routes to the shared ai-services-container instance when the worker has
 * registered one via `setExpertAgentService`; otherwise lazily constructs
 * the v0 per-client instance.
 */
export async function callExpertAgent(task: {
  task_id: string;
  task_name: string;
  assigned_agent: string;
  research_project_id: string;
}): Promise<{
  success: boolean;
  result_data: Record<string, unknown>;
  markdown_report: string;
  error?: {
    code: string;
    message: string;
    retryable: boolean;
  };
}> {
  const service = await getExpertAgentService();
  return await service.executeTask(task);
}
