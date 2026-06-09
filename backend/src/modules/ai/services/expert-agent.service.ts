import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { AgentRegistry } from '../agents/agent.registry';
import { TaskContext, AgentResult } from '../agents/agent.interface';
import type { AgentExecutionOptions } from '../agents/base/base-expert-agent.interface';
import {
  LLMBaseError,
  isRetryableError as isLLMErrorRetryable,
} from '../llm/errors/llm.errors';
import { RetrievalOrchestrationService } from '../retrieval/retrieval-orchestration.service';
import {
  attachRetrievalAudit,
  validateEvidenceGrounding,
} from '../retrieval/evidence-grounding';
import {
  EvidenceGroundingValidationError,
  RetrievalEvidenceUnavailableError,
} from '../retrieval/retrieval.errors';
import {
  assertAgentAccess,
  resolveTierFromSubscriptions,
} from '../entitlements/agent-entitlements';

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
    private readonly retrievalOrchestrationService?: RetrievalOrchestrationService
  ) {}

  async executeTask(task: {
    task_id: string;
    task_name: string;
    assigned_agent: string;
    research_project_id: string;
  }): Promise<{
    success: boolean;
    result_data: Record<string, unknown>;
    markdown_report: string;
    error?: {
      code: string;
      message: string;
      retryable: boolean;
    };
  }> {
    const startTime = Date.now();
    let resolvedAgentId = task.assigned_agent;

    try {
      const researchProject = await this.prisma.researchProject.findUnique({
        where: { id: task.research_project_id },
        select: {
          id: true,
          ownerId: true,
          title: true,
          description: true,
          industry: true,
          targetLocations: true,
          constraints: true,
          budgetRange: true,
          timelineGoal: true,
          owner: {
            select: {
              subscriptions: {
                where: { status: { in: ['active', 'past_due', 'trial'] } },
                orderBy: { createdAt: 'desc' },
                take: 1,
                select: { tier: true },
              },
            },
          },
        },
      });

      if (!researchProject) {
        throw new Error(
          `Research project not found: ${task.research_project_id}`
        );
      }

      const ownerTier = resolveTierFromSubscriptions(
        researchProject.owner?.subscriptions
      );
      assertAgentAccess(task.assigned_agent, ownerTier);

      let agent = this.agentRegistry.get(task.assigned_agent);

      if (!agent) {
        this.logger.warn(
          `Agent ${task.assigned_agent} not found in registry. Using backup agent.`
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
      resolvedAgentId = agent.id;

      this.logger.log(
        `Executing task ${task.task_id} with agent ${agent.name} (${agent.id})`
      );

      const baseContext = {
        task_id: task.task_id,
        task_name: task.task_name,
        assigned_agent: task.assigned_agent,
        research_project_id: task.research_project_id,
        tenant_id: researchProject.ownerId,
        tenant_tier: ownerTier,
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

      const retrievalResult = this.retrievalOrchestrationService
        ? await this.retrieveIfAvailable(baseContext)
        : undefined;

      const context: TaskContext = {
        ...baseContext,
        ...(retrievalResult
          ? {
              retrieved_evidence: retrievalResult.sources,
              retrieval_meta: retrievalResult.metadata,
            }
          : {}),
      };

      const result = await (
        agent as typeof agent & {
          execute(
            context: TaskContext,
            options?: AgentExecutionOptions
          ): Promise<AgentResult>;
        }
      ).execute(context, {
        qualityRepair: {
          enabled: true,
          maxAttempts: 1,
          minSources: context.retrieved_evidence?.length
            ? Math.min(2, context.retrieved_evidence.length)
            : 0,
        },
      });
      const executionTime = Date.now() - startTime;

      const resultData = retrievalResult
        ? this.validateAndAttachEvidence(result.result_data, retrievalResult)
        : result.result_data;

      this.logger.log(`Task ${task.task_id} completed in ${executionTime}ms`);

      return {
        success: true,
        result_data: resultData,
        markdown_report: result.markdown_report,
      };
    } catch (error) {
      const executionTime = Date.now() - startTime;
      const structuredError = this.findStructuredError(error);
      const errorMessage = structuredError
        ? structuredError.message
        : error instanceof Error
          ? error.message
          : String(error);
      const logErrorMessage =
        error instanceof Error ? error.message : String(error);

      this.logger.error(
        `Error executing agent ${resolvedAgentId} after ${executionTime}ms: ${logErrorMessage}`,
        error instanceof Error ? error.stack : undefined
      );

      return {
        success: false,
        ...this.getFallbackResponse(task.task_name),
        error: {
          code: this.classifyErrorCode(error),
          message: errorMessage,
          // instanceof check on the structured hierarchy — no string matching
          retryable: this.isRetryable(error),
        },
      };
    }
  }

  /**
   * Classify an error into a stable code for observability and DLQ routing.
   * Uses instanceof — adding a new LLMBaseError subclass automatically gets a code.
   */
  private classifyErrorCode(error: unknown): string {
    const structuredError = this.findStructuredError(error);
    if (structuredError) {
      error = structuredError;
    }

    if (!(error instanceof Error)) return 'AGENT_EXECUTION_FAILED';
    // Import is local so we can use the class names directly
    const name = error.constructor?.name ?? '';
    if (name === 'LLMRateLimitError') return 'LLM_RATE_LIMIT';
    if (name === 'LLMTimeoutError') return 'LLM_TIMEOUT';
    if (name === 'LLMAllProvidersFailedError')
      return 'LLM_ALL_PROVIDERS_FAILED';
    if (name === 'LLMSchemaValidationError')
      return 'LLM_SCHEMA_VALIDATION_FAILED';
    if (name === 'LLMOutputValidationError')
      return 'LLM_OUTPUT_VALIDATION_FAILED';
    if (name === 'RetrievalEvidenceUnavailableError')
      return 'RETRIEVAL_EVIDENCE_UNAVAILABLE';
    if (name === 'RetrievalTransientError') return 'RETRIEVAL_TRANSIENT';
    if (name === 'EvidenceGroundingValidationError')
      return 'EVIDENCE_GROUNDING_FAILED';
    if (name === 'AgentEntitlementError') return 'AGENT_ENTITLEMENT_REQUIRED';
    if (name === 'LLMProviderValidationError' || name === 'LLMValidationError')
      return 'LLM_PROVIDER_VALIDATION_FAILED';
    // Step 10 — surface budget exceedance as its own code so reconcilers /
    // dashboards can filter it from generic permanent errors.
    if (name === 'LLMBudgetExceededError') return 'LLM_BUDGET_EXCEEDED';
    if (name === 'LLMPermanentError') return 'LLM_PERMANENT_ERROR';
    if (error instanceof LLMBaseError) return 'LLM_ERROR';
    return 'AGENT_EXECUTION_FAILED';
  }

  private isRetryable(error: unknown): boolean {
    const structuredError = this.findStructuredError(error);
    if (structuredError) {
      return isLLMErrorRetryable(structuredError);
    }

    return error instanceof Error ? isLLMErrorRetryable(error) : false;
  }

  private findStructuredError(error: unknown): Error | undefined {
    let current = error;
    const seen = new Set<unknown>();

    while (current instanceof Error && !seen.has(current)) {
      seen.add(current);
      const name = current.constructor?.name ?? '';
      if (
        current instanceof LLMBaseError ||
        name === 'RetrievalEvidenceUnavailableError' ||
        name === 'EvidenceGroundingValidationError'
      ) {
        return current;
      }
      current = (current as Error & { cause?: unknown }).cause;
    }

    return undefined;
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

  private validateAndAttachEvidence(
    resultData: Record<string, unknown>,
    retrievalResult: Awaited<
      ReturnType<RetrievalOrchestrationService['retrieveForExpertTask']>
    >
  ): Record<string, unknown> {
    const grounding = validateEvidenceGrounding(
      resultData,
      retrievalResult.sources
    );
    if (!grounding.valid) {
      throw new EvidenceGroundingValidationError(
        `Evidence grounding failed: ${grounding.errors.join('; ')}`,
        grounding.errors
      );
    }

    return attachRetrievalAudit(resultData, retrievalResult);
  }

  private async retrieveIfAvailable(
    baseContext: TaskContext & {
      research_project: NonNullable<TaskContext['research_project']>;
    }
  ) {
    if (!this.retrievalOrchestrationService) return undefined;

    const retrievalRequired = process.env.RETRIEVAL_REQUIRED === 'true';
    const maybeConfigurable = this.retrievalOrchestrationService as {
      isConfigured?: () => boolean;
    };
    const isConfigured =
      typeof maybeConfigurable.isConfigured === 'function'
        ? maybeConfigurable.isConfigured()
        : true;

    if (!isConfigured && !retrievalRequired) {
      this.logger.warn(
        'Retrieval provider is not configured; running expert task without verified evidence.'
      );
      return undefined;
    }

    try {
      return await this.retrievalOrchestrationService.retrieveForExpertTask(
        baseContext
      );
    } catch (error) {
      if (
        !retrievalRequired &&
        error instanceof RetrievalEvidenceUnavailableError
      ) {
        this.logger.warn(
          `Retrieval unavailable; running expert task without verified evidence: ${error.message}`
        );
        return undefined;
      }
      throw error;
    }
  }
}
