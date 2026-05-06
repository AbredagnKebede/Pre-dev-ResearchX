import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { AgentRegistry } from '../agents/agent.registry';
import { TaskContext, AgentResult } from '../agents/agent.interface';
import { LLMBaseError, isRetryableError as isLLMErrorRetryable } from '../llm/errors/llm.errors';

/**
 * Expert Agent Service — pure execution layer.
 *
 * Routes tasks to the correct expert agent via the Agent Registry, loads
 * project context from DB, and returns the result. ALL state-management
 * (status transitions, result persistence) is the responsibility of the
 * calling worker processor, which uses guarded state-machine transitions.
 */
@Injectable()
export class ExpertAgentService {
  private readonly logger = new Logger(ExpertAgentService.name);

  constructor(
    private readonly agentRegistry: AgentRegistry,
    private readonly prisma: PrismaService,
  ) {}

  async executeTask(task: {
    task_id: string;
    task_name: string;
    assigned_agent: string;
    research_project_id: string;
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
        this.logger.error('Backup agent not found. Using error fallback.');
        return {
          success: false,
          ...this.getFallbackResponse(task.task_name),
          error: {
            code: 'BACKUP_AGENT_NOT_FOUND',
            message: 'Backup agent not found in registry',
            retryable: false,
          },
        };
      }
    }

    this.logger.log(
      `Executing task ${task.task_id} with agent ${agent.name} (${agent.id})`,
    );

    try {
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

      const result = await agent.execute(context);
      const executionTime = Date.now() - startTime;

      this.logger.log(
        `Task ${task.task_id} completed in ${executionTime}ms`,
      );

      return {
        success: true,
        ...result,
      };
    } catch (error) {
      const executionTime = Date.now() - startTime;
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      this.logger.error(
        `Error executing agent ${agent.id} after ${executionTime}ms: ${errorMessage}`,
        error instanceof Error ? error.stack : undefined,
      );

      return {
        success: false,
        ...this.getFallbackResponse(task.task_name),
        error: {
          code: this.classifyErrorCode(error),
          message: errorMessage,
          // instanceof check on the structured hierarchy — no string matching
          retryable: error instanceof Error ? isLLMErrorRetryable(error) : false,
        },
      };
    }
  }

  /**
   * Classify an error into a stable code for observability and DLQ routing.
   * Uses instanceof — adding a new LLMBaseError subclass automatically gets a code.
   */
  private classifyErrorCode(error: unknown): string {
    if (!(error instanceof Error)) return 'AGENT_EXECUTION_FAILED';
    // Import is local so we can use the class names directly
    const name = error.constructor?.name ?? '';
    if (name === 'LLMRateLimitError') return 'LLM_RATE_LIMIT';
    if (name === 'LLMTimeoutError') return 'LLM_TIMEOUT';
    if (name === 'LLMAllProvidersFailedError') return 'LLM_ALL_PROVIDERS_FAILED';
    if (name === 'LLMSchemaValidationError') return 'LLM_SCHEMA_VALIDATION_FAILED';
    if (name === 'LLMOutputValidationError') return 'LLM_OUTPUT_VALIDATION_FAILED';
    if (name === 'LLMProviderValidationError' || name === 'LLMValidationError') return 'LLM_PROVIDER_VALIDATION_FAILED';
    // Step 10 — surface budget exceedance as its own code so reconcilers /
    // dashboards can filter it from generic permanent errors.
    if (name === 'LLMBudgetExceededError') return 'LLM_BUDGET_EXCEEDED';
    if (name === 'LLMPermanentError') return 'LLM_PERMANENT_ERROR';
    if (error instanceof LLMBaseError) return 'LLM_ERROR';
    return 'AGENT_EXECUTION_FAILED';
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

