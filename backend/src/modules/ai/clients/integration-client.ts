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
import { TokenUsageService } from '../llm/services/token-usage.service';
import { PrismaService } from '../../../common/prisma/prisma.service';

let integrationService: IntegrationAIService | null = null;

/**
 * Initialize Integration AI Service with all dependencies
 * This factory function is used by workers that don't have DI container
 */
function getIntegrationService(): IntegrationAIService {
  if (integrationService) {
    return integrationService;
  }

  const configService = new ConfigService();
  const prismaService = new PrismaService();

  const tokenUsageService = new TokenUsageService(prismaService);
  //const openaiProvider = new OpenAIProvider(configService);
  //const anthropicProvider = new AnthropicProvider(configService);
  const geminiProvider = new GeminiProvider(configService);

  const llmAdapterService = new LLMAdapterService(
    //openaiProvider,
    //anthropicProvider,
    geminiProvider,
    tokenUsageService,
  );

  integrationService = new IntegrationAIService(prismaService, llmAdapterService);

  return integrationService;
}

/**
 * Client for workers to call Integration AI Service
 * This allows workers to use backend services without code duplication
 */
export async function callIntegrationAI(researchProjectId: string): Promise<string> {
  const service = getIntegrationService();
  return await service.synthesizeReport(researchProjectId);
}

