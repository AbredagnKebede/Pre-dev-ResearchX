import { ProjectManagerAIService } from '../services/project-manager-ai.service';

// Create service instance (for workers to use)
// In a real system, these would be injected via DI, but for workers we create instances
const projectManagerService = new ProjectManagerAIService();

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
  return await projectManagerService.decomposeIntoTasks(idea);
}

