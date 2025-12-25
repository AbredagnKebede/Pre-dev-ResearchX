// Load .env if not already loaded (for workers)
import { config } from 'dotenv';
import { resolve } from 'path';
if (!process.env.DATABASE_URL) {
  // Try to load from root .env file
  config({ path: resolve(__dirname, '../../../../.env') });
}

import { IntegrationAIService } from '../services/integration-ai.service';
import { PrismaService } from '../../../common/prisma/prisma.service';

// Create service instances (for workers to use)
const prismaService = new PrismaService();
const integrationService = new IntegrationAIService(prismaService);

/**
 * Client for workers to call Integration AI Service
 * This allows workers to use backend services without code duplication
 */
export async function callIntegrationAI(researchProjectId: string): Promise<string> {
  return await integrationService.synthesizeReport(researchProjectId);
}

