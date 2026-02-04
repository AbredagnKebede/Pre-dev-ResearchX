import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { AgentRegistry } from '../agents/agent.registry';
import { TaskContext, AgentResult } from '../agents/agent.interface';

/**
 * Expert Agent Service
 * Routes tasks to appropriate expert agents using the Agent Registry
 * Manages database operations for task execution and result storage
 */
@Injectable()
export class ExpertAgentService {
  private readonly logger = new Logger(ExpertAgentService.name);

  constructor(
    private readonly agentRegistry: AgentRegistry,
    private readonly prisma: PrismaService,
  ) {}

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
    task_row_id?: string;
  }): Promise<{
    success: boolean;
    result_data: Record<string, any>;
    markdown_report: string;
    error?: {
      code: string;
      message: string;
      retryable: boolean;
    };
  }> {
    const startTime = Date.now();
    let agent = this.agentRegistry.get(task.assigned_agent);

    if (!agent) {
      this.logger.warn(
        `Agent ${task.assigned_agent} not found in registry. Using backup agent.`,
      );
      agent = this.agentRegistry.get('backup_agent');
      if (!agent) {
        this.logger.error(
          `Backup agent not found. Using error fallback.`,
        );
        return {
          success: false,
          ...this.getFallbackResponse(task.task_name, task.task_row_id),
          error: {
            code: 'BACKUP_AGENT_NOT_FOUND',
            message: `Backup agent not found in registry`,
            retryable: false,
          },
        };
      }
    }

    this.logger.log(
      `Executing task ${task.task_id} with agent ${agent.name} (${agent.id})`,
    );

    // Update task status to 'processing' if task_row_id is provided
    if (task.task_row_id) {
      try {
        await this.prisma.researchTask.update({
          where: { id: task.task_row_id },
          data: {
            status: 'processing',
            startedAt: new Date(),
          },
        });
      } catch (error) {
        this.logger.warn(
          `Failed to update task status: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    try {
      // Load research project context
      const researchProject = await this.prisma.researchProject.findUnique({
        where: { id: task.research_project_id },
        select: {
          id: true,
          title: true,
          description: true,
          industry: true,
          targetLocations: true,
          constraints: true,
          budgetRange: true,
          timelineGoal: true,
        },
      });

      if (!researchProject) {
        throw new Error(
          `Research project not found: ${task.research_project_id}`,
        );
      }

      const context: TaskContext = {
        task_id: task.task_id,
        task_name: task.task_name,
        assigned_agent: task.assigned_agent,
        research_project_id: task.research_project_id,
        research_project: {
          title: researchProject.title,
          description: researchProject.description,
          industry: researchProject.industry || undefined,
          targetLocations: researchProject.targetLocations || undefined,
          constraints: researchProject.constraints || undefined,
          budgetRange: researchProject.budgetRange || undefined,
          timelineGoal: researchProject.timelineGoal || undefined,
        },
      };

      // Execute agent
      const result = await agent.execute(context);
      const executionTime = Date.now() - startTime;

      // Store results in database if task_row_id is provided
      if (task.task_row_id) {
        try {
          await this.prisma.researchTask.update({
            where: { id: task.task_row_id },
            data: {
              status: 'completed',
              completedAt: new Date(),
              executionTimeMs: executionTime,
              resultData: result.result_data as any,
              markdownReport: result.markdown_report,
            },
          });
          this.logger.log(
            `Task ${task.task_id} completed and stored in database (${executionTime}ms)`,
          );
        } catch (error) {
          this.logger.error(
            `Failed to store task results: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }

      return {
        success: true,
        ...result,
      };
    } catch (error) {
      const executionTime = Date.now() - startTime;
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      this.logger.error(
        `Error executing agent ${agent.id}: ${errorMessage}`,
        error instanceof Error ? error.stack : undefined,
      );

      // Update task status to 'failed' if task_row_id is provided
      if (task.task_row_id) {
        try {
          await this.prisma.researchTask.update({
            where: { id: task.task_row_id },
            data: {
              status: 'failed',
              completedAt: new Date(),
              executionTimeMs: executionTime,
              errorMessage: errorMessage,
            },
          });
        } catch (dbError) {
          this.logger.error(
            `Failed to update task status to failed: ${dbError instanceof Error ? dbError.message : String(dbError)}`,
          );
        }
      }

      const fallback = this.getFallbackResponse(task.task_name, task.task_row_id);
      return {
        success: false,
        ...fallback,
        error: {
          code: this.classifyErrorCode(errorMessage),
          message: errorMessage,
          retryable: this.isRetryableError(errorMessage),
        },
      };
    }
  }

  private isRetryableError(message: string): boolean {
    const m = message.toLowerCase();
    return (
      m.includes('timed out') ||
      m.includes('timeout') ||
      m.includes('rate limit') ||
      m.includes('too many requests') ||
      m.includes('temporarily') ||
      m.includes('unavailable') ||
      m.includes('network')
    );
  }

  private classifyErrorCode(message: string): string {
    const m = message.toLowerCase();
    if (m.includes('rate limit') || m.includes('too many requests')) {
      return 'LLM_RATE_LIMIT';
    }
    if (m.includes('timed out') || m.includes('timeout')) {
      return 'LLM_TIMEOUT';
    }
    if (m.includes('all llm providers failed')) {
      return 'LLM_ALL_PROVIDERS_FAILED';
    }
    if (m.includes('validation failed')) {
      return 'LLM_RESPONSE_VALIDATION_FAILED';
    }
    return 'AGENT_EXECUTION_FAILED';
  }

  private getFallbackResponse(
    taskName: string,
    taskRowId?: string,
  ): AgentResult {
    const fallbackResult: AgentResult = {
      result_data: {
        error: 'Agent execution failed',
        task_name: taskName,
      },
      markdown_report: `# ${taskName}\n\n## Error\nAgent execution failed. Please retry or contact support.`,
    };

    // Store fallback result in database if task_row_id is provided
    if (taskRowId) {
      this.prisma.researchTask
        .update({
          where: { id: taskRowId },
          data: {
            status: 'failed',
            completedAt: new Date(),
            resultData: fallbackResult.result_data as any,
            markdownReport: fallbackResult.markdown_report,
            errorMessage: 'Agent execution failed - fallback response used',
          },
        })
        .catch((error) => {
          this.logger.error(
            `Failed to store fallback result: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
    }

    return fallbackResult;
  }
}

