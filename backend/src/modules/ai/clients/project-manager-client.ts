// Load .env if not already loaded (for workers)
import { config } from 'dotenv';
import { resolve } from 'path';
if (!process.env.DATABASE_URL) {
  config({ path: resolve(__dirname, '../../../../.env') });
}

import { ConfigService } from '@nestjs/config';
import { ProjectManagerAIService } from '../services/project-manager-ai.service';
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

// See expert-agent-client.ts for the rationale behind the injection seam.
let injectedProjectManagerService: ProjectManagerAIService | null = null;
let lazyProjectManagerService: ProjectManagerAIService | null = null;

export function setProjectManagerAIService(
  service: ProjectManagerAIService | null,
): void {
  injectedProjectManagerService = service;
}

async function getProjectManagerService(): Promise<ProjectManagerAIService> {
  if (injectedProjectManagerService) return injectedProjectManagerService;
  if (lazyProjectManagerService) return lazyProjectManagerService;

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
    modelSelector,
  );

  const agentRegistry = new AgentRegistry();
  const agentInitializer = new AgentInitializerService(
    agentRegistry,
    llmAdapterService,
  );
  agentInitializer.onModuleInit();

  lazyProjectManagerService = new ProjectManagerAIService(
    llmAdapterService,
    agentRegistry,
  );
  return lazyProjectManagerService;
}

export async function callProjectManagerAI(idea: {
  researchProjectId?: string;
  tenantId?: string;
  subscriptionTier?: string;
  title: string;
  description: string;
  industry?: string;
  implementationIntent?: string;
}): Promise<
  Array<{
    task_id: string;
    task_name: string;
    assigned_agent: string;
    // Step 11: closed-enum coverage tags (always present, may be empty for
    // legacy paths until the COVERAGE flag flips on).
    coverage_tags: string[];
  }>
> {
  const service = await getProjectManagerService();
  return await service.decomposeIntoTasks(idea);
}
