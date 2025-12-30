import { Injectable, Logger } from '@nestjs/common';
import { AgentRegistry } from '../agents/agent.registry';
import { TaskContext, AgentResult } from '../agents/agent.interface';

/**
 * Expert Agent Service
 * Routes tasks to appropriate expert agents using the Agent Registry
 */
@Injectable()
export class ExpertAgentService {
  private readonly logger = new Logger(ExpertAgentService.name);

  constructor(private readonly agentRegistry: AgentRegistry) {}

  /**
   * Execute expert agent task
   * @param task Task information
   * @returns Structured result data and markdown report
   */
  async executeTask(task: {
    task_id: string;
    task_name: string;
    assigned_agent: string;
    research_project_id: string;
  }): Promise<{
    result_data: Record<string, any>;
    markdown_report: string;
  }> {
    const agent = this.agentRegistry.get(task.assigned_agent);

    if (!agent) {
      this.logger.error(
        `Agent ${task.assigned_agent} not found in registry. Using fallback.`,
      );
      return this.getFallbackResponse(task.task_name);
    }

    this.logger.log(
      `Executing task ${task.task_id} with agent ${agent.name} (${agent.id})`,
    );

    try {
      const context: TaskContext = {
        task_id: task.task_id,
        task_name: task.task_name,
        assigned_agent: task.assigned_agent,
        research_project_id: task.research_project_id,
      };

      const result = await agent.execute(context);
      return result;
    } catch (error) {
      this.logger.error(
        `Error executing agent ${agent.id}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return this.getFallbackResponse(task.task_name);
    }
  }

  private getFallbackResponse(taskName: string): AgentResult {
    return {
      result_data: {
        error: 'Agent execution failed',
        task_name: taskName,
      },
      markdown_report: `# ${taskName}\n\n## Error\nAgent execution failed. Please retry or contact support.`,
    };
  }
}

