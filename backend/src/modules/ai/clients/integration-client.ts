// Load .env if not already loaded (for workers)
import { config } from 'dotenv';
import { resolve } from 'path';
if (!process.env.DATABASE_URL) {
  config({ path: resolve(__dirname, '../../../../.env') });
}

import { ConfigService } from '@nestjs/config';
import { IntegrationAIService } from '../services/integration-ai.service';
import { LLMAdapterService } from '../llm/services/llm-adapter.service';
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
import type { SynthesisReportResult } from '../services/types/integration-ai.types';

// See expert-agent-client.ts for the rationale behind the injection seam.
let injectedIntegrationService: IntegrationAIService | null = null;
let lazyIntegrationService: IntegrationAIService | null = null;

export function setIntegrationAIService(service: IntegrationAIService | null): void {
  injectedIntegrationService = service;
}

async function getIntegrationService(): Promise<IntegrationAIService> {
  if (injectedIntegrationService) return injectedIntegrationService;
  if (lazyIntegrationService) return lazyIntegrationService;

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

  const dataRepository = new ResearchDataRepository(prismaService);
  const synthesisOrchestrator = new SynthesisOrchestrator(llmAdapterService);
  const benchmarkScoreService = new BenchmarkScoreService(
    prismaService,
    llmAdapterService,
  );
  const reportFormatter = new ReportFormatter();

  lazyIntegrationService = new IntegrationAIService(
    dataRepository,
    synthesisOrchestrator,
    benchmarkScoreService,
    reportFormatter,
  );

  return lazyIntegrationService;
}

export async function callIntegrationAI(researchProjectId: string): Promise<string> {
  return (await callIntegrationAIWithMetadata(researchProjectId)).markdownReport;
}

export async function callIntegrationAIWithMetadata(
  researchProjectId: string,
): Promise<SynthesisReportResult> {
  const service = await getIntegrationService();
  return await service.synthesizeReportDetailed(researchProjectId);
}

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
  return (await callIntegrationAIPartialWithMetadata(
    researchProjectId,
    updatedTasks,
    cachedTasks,
  )).markdownReport;
}

export async function callIntegrationAIPartialWithMetadata(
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
): Promise<SynthesisReportResult> {
  const service = await getIntegrationService();
  return await service.synthesizeReportPartialDetailed(
    researchProjectId,
    updatedTasks,
    cachedTasks,
  );
}
