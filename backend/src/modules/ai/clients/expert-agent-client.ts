import { ExpertAgentService } from '../services/expert-agent.service';

// Create service instance (for workers to use)
const expertAgentService = new ExpertAgentService();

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
  return await expertAgentService.executeTask(task);
}

