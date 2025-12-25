import { Injectable } from '@nestjs/common';

/**
 * Mock Project Manager AI Service
 * Returns hardcoded task list for testing
 */
@Injectable()
export class ProjectManagerAIService {
  /**
   * Analyze idea and decompose into tasks
   * @param idea Idea submission data
   * @returns Array of tasks to be executed
   */
  async decomposeIntoTasks(_idea: {
    title: string;
    description: string;
    industry?: string;
  }): Promise<Array<{
    task_id: string;
    task_name: string;
    assigned_agent: string;
  }>> {
    // Mock: Return hardcoded task list
    // In real implementation, this would call LLM to analyze and decompose
    return [
      {
        task_id: 'ST-001',
        task_name: 'Market Intelligence Analysis',
        assigned_agent: 'market_intelligence_ai',
      },
      {
        task_id: 'ST-002',
        task_name: 'Financial Feasibility Study',
        assigned_agent: 'finance_ai',
      },
      {
        task_id: 'ST-003',
        task_name: 'Technical Feasibility Assessment',
        assigned_agent: 'engineering_ai',
      },
    ];
  }
}

