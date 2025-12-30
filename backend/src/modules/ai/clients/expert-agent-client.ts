// Load .env if not already loaded (for workers)
import { config } from 'dotenv';
import { resolve } from 'path';
if (!process.env.DATABASE_URL) {
  // Try to load from root .env file
  config({ path: resolve(__dirname, '../../../../.env') });
}

import { ExpertAgentService } from '../services/expert-agent.service';
import { AgentRegistry } from '../agents/agent.registry';
import { AgentInitializerService } from '../agents/agent-initializer.service';

let expertAgentService: ExpertAgentService | null = null;

/**
 * Initialize Expert Agent Service with all dependencies
 * This factory function is used by workers that don't have DI container
 */
function getExpertAgentService(): ExpertAgentService {
  if (expertAgentService) {
    return expertAgentService;
  }

  const agentRegistry = new AgentRegistry();
  const agentInitializer = new AgentInitializerService(agentRegistry);
  agentInitializer.onModuleInit();

  expertAgentService = new ExpertAgentService(agentRegistry);

  return expertAgentService;
}

/**
 * Client for workers to call Expert Agent Service
 * This allows workers to use backend services without code duplication
 */
export async function callExpertAgent(task: {
  task_id: string;
  task_name: string;
  assigned_agent: string;
  research_project_id: string;
}): Promise<{
  result_data: Record<string, any>;
  markdown_report: string;
}> {
  const service = getExpertAgentService();
  return await service.executeTask(task);
}

