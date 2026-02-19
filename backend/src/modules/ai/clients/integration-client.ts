// Load .env if not already loaded (for workers)
import { config } from 'dotenv';
import { resolve } from 'path';
if (!process.env.DATABASE_URL) {
  // Try to load from root .env file
  config({ path: resolve(__dirname, '../../../../.env') });
}

import { ConfigService } from '@nestjs/config';
import { IntegrationAIService } from '../services/integration-ai.service';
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
import { ResearchDataRepository } from '../services/repositories/research-data.repository';
import { SynthesisOrchestrator } from '../services/orchestrators/synthesis.orchestrator';
import { BenchmarkScoreService } from '../services/services/benchmark-score.service';
import { ReportFormatter } from '../services/formatters/report.formatter';

let integrationService: IntegrationAIService | null = null;

/**
 * Initialize Integration AI Service with all dependencies
 * This factory function is used by workers that don't have DI container
 */
async function getIntegrationService(): Promise<IntegrationAIService> {
  if (integrationService) {
    return integrationService;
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

  // Initialize all dependencies for IntegrationAIService
  const dataRepository = new ResearchDataRepository(prismaService);
  const synthesisOrchestrator = new SynthesisOrchestrator(llmAdapterService);
  const benchmarkScoreService = new BenchmarkScoreService(prismaService, llmAdapterService);
  const reportFormatter = new ReportFormatter();

  integrationService = new IntegrationAIService(
    dataRepository,
    synthesisOrchestrator,
    benchmarkScoreService,
    reportFormatter,
  );

  return integrationService;
}

/**
 * Client for workers to call Integration AI Service
 * This allows workers to use backend services without code duplication
 */
export async function callIntegrationAI(researchProjectId: string): Promise<string> {
  const service = await getIntegrationService();
  return await service.synthesizeReport(researchProjectId);
}

/**
 * Client for workers to call Integration AI Service with partial updates
 * Used in refinement flow to combine updated tasks with cached tasks
 */
export async function callIntegrationAIPartial(
  researchProjectId: string,
  updatedTasks: Array<{
    id: string;
    taskId: string;
    taskName: string;
    assignedAgent: string;
    resultData: any;
    markdownReport: string;
  }>,
  cachedTasks: Array<{
    id: string;
    taskId: string;
    taskName: string;
    assignedAgent: string;
    resultData: any;
    markdownReport: string;
  }>,
): Promise<string> {
  const service = await getIntegrationService();
  return await service.synthesizeReportPartial(researchProjectId, updatedTasks, cachedTasks);
}

