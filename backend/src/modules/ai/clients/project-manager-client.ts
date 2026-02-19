// Load .env if not already loaded (for workers)
import { config } from 'dotenv';
import { resolve } from 'path';
if (!process.env.DATABASE_URL) {
  // Try to load from root .env file
  config({ path: resolve(__dirname, '../../../../.env') });
}

import { ConfigService } from '@nestjs/config';
import { ProjectManagerAIService } from '../services/project-manager-ai.service';
import { LLMAdapterService } from '../llm/services/llm-adapter.service';
//import { OpenAIProvider } from '../llm/providers/openai.provider';
//import { AnthropicProvider } from '../llm/providers/anthropic.provider';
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

let projectManagerService: ProjectManagerAIService | null = null;

/**
 * Initialize Project Manager AI Service with all dependencies
 * This factory function is used by workers that don't have DI container
 */
async function getProjectManagerService(): Promise<ProjectManagerAIService> {
  if (projectManagerService) {
    return projectManagerService;
  }

  const configService = new ConfigService();
  const prismaService = new PrismaService();
  const redisService = new RedisService();
  
  // Initialize Redis service (onModuleInit equivalent for standalone usage)
  await redisService.onModuleInit();

  const tokenUsageService = new TokenUsageService(prismaService);
  //const openaiProvider = new OpenAIProvider(configService);
  //const anthropicProvider = new AnthropicProvider(configService);
  const geminiProvider = new GeminiProvider(configService);
  const groqProvider = new GroqProvider(configService);
  const openrouterProvider = new OpenRouterProvider(configService);
  const rateLimiter = new RateLimiterService(redisService, configService);
  const modelSelector = new ModelSelectorService();

  const llmAdapterService = new LLMAdapterService(
    //openaiProvider,
    //anthropicProvider,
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

  projectManagerService = new ProjectManagerAIService(llmAdapterService, agentRegistry);

  return projectManagerService;
}

/**
 * Client for workers to call Project Manager AI Service
 * This allows workers to use backend services without code duplication
 */
export async function callProjectManagerAI(idea: {
  title: string;
  description: string;
  industry?: string;
}): Promise<Array<{
  task_id: string;
  task_name: string;
  assigned_agent: string;
}>> {
  const service = await getProjectManagerService();
  return await service.decomposeIntoTasks(idea);
}

