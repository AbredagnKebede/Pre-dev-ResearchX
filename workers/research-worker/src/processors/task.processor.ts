import { config } from 'dotenv';

import { createHash } from 'crypto';
import { resolve } from 'path';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { FLAGS } from '@workers/shared/feature-flags';
import { TaskJobPayloadSchema } from '@workers/shared/schemas/job-payload.schemas';
import { QUEUE_NAMES } from '@backend/common/queues/queue-names';
import {
  buildQueueOutboxPayload,
  createQueueOutboxEvent,
} from '@backend/common/outbox/outbox-events';
import {
  createQualityFindings,
  scoreOutput,
  type QualityResult,
} from '@backend/modules/ai/agents/quality/quality-scorer';
import { callExpertAgent } from '@backend/modules/ai/clients/expert-agent-client';
import { SafetyService } from '@backend/modules/ai/safety/safety.service';
import type { Prisma } from '@prisma/client';
import { getWorkerPrisma, getWorkerRedisConnection } from '@workers/shared/dependencies';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { publishProgressUpdate } from '@workers/shared/progress';
import {
  transitionTask,
  transitionProject,
  claimOrReclaimTask,
  claimWorkflowStep,
  MAX_TASK_ATTEMPTS,
  transitionWorkflowStep,
  type WorkflowStepClaimResult,
  WORKFLOW_STEP_TYPES,
} from '@workers/shared/state-machine';
import { runWithWorkflowStepHeartbeat } from '@workers/shared/workflow-step-heartbeat';
import { Job } from 'bullmq';

const prisma = getWorkerPrisma();

const redisConnection = getWorkerRedisConnection();
const logger = createLogger('task-processor');
const safetyService = new SafetyService();

const SYNTHESIS_ATTEMPTS = parseInt(process.env.SYNTHESIS_JOB_ATTEMPTS || '3', 10);
const SYNTHESIS_BACKOFF_DELAY_MS = parseInt(process.env.SYNTHESIS_BACKOFF_DELAY_MS || '30000', 10);
const SYNTHESIS_MIN_RATIO = Number(process.env.RESEARCH_SYNTHESIS_MIN_RATIO ?? '0.6');

/**
 * Minimum completed tasks before synthesis may run.
 * Single-task projects require that lone task; multi-task projects use
 * `RESEARCH_SYNTHESIS_MIN_RATIO` so one Brave timeout cannot discard the rest.
 */
export function computeSynthesisQuorum(total: number): number {
  if (total <= 1) return total;
  return Math.max(1, Math.ceil(total * SYNTHESIS_MIN_RATIO));
}

function workflowStepsEnabled(): boolean {
  return FLAGS.WORKFLOW_SHADOW || FLAGS.WORKFLOW_CUTOVER;
}

function checksumJson(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex');
}

async function claimTaskExecutionStep(args: {
  researchProjectId: string;
  taskRowId: string;
  jobId: string;
  correlationId?: string;
  jobLogger: ReturnType<typeof logger.child>;
}): Promise<boolean> {
  if (!workflowStepsEnabled()) return true;

  try {
    const claim = await claimWorkflowStep(prisma as any, {
      researchProjectId: args.researchProjectId,
      stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
      stepKey: args.taskRowId,
      jobId: args.jobId,
      maxAttempts: MAX_TASK_ATTEMPTS,
      correlationId: args.correlationId,
      phase: 'processing',
    });
    metrics.increment('workflow_step_claim_total', {
      step_type: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
      claimed: String(claim.claimed),
      mode: FLAGS.WORKFLOW_CUTOVER ? 'cutover' : 'shadow',
    });

    if (!claim.claimed && FLAGS.WORKFLOW_CUTOVER) {
      args.jobLogger.info('Skipping task because workflow step is not claimable', {
        reason: claim.reason,
        status: claim.status,
      });
      return false;
    }
  } catch (error) {
    metrics.increment('workflow_step_shadow_error_total', {
      step_type: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
    });
    if (FLAGS.WORKFLOW_CUTOVER) throw error;
    args.jobLogger.warn('Workflow task step shadow claim failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return true;
}

async function transitionTaskWorkflowStep(args: {
  researchProjectId: string;
  taskRowId: string;
  stepType: typeof WORKFLOW_STEP_TYPES.TASK_EXECUTION | typeof WORKFLOW_STEP_TYPES.QUALITY_GATE;
  toStatus: 'completed' | 'failed' | 'pending';
  outputChecksum?: string;
  failureCode?: string;
  failureMessage?: string;
  fromStatus?: string | string[];
  jobLogger: ReturnType<typeof logger.child>;
}): Promise<void> {
  if (!workflowStepsEnabled()) return;

  try {
    await transitionWorkflowStep(
      prisma as any,
      args.researchProjectId,
      args.stepType,
      args.taskRowId,
      args.fromStatus ?? 'processing',
      args.toStatus,
      {
        currentJobId: null,
        outputChecksum: args.outputChecksum,
        failureCode: args.failureCode,
        failureMessage: args.failureMessage,
        lastHeartbeatAt: new Date(),
      },
    );
  } catch (error) {
    metrics.increment('workflow_step_shadow_error_total', {
      step_type: args.stepType,
    });
    if (FLAGS.WORKFLOW_CUTOVER) throw error;
    args.jobLogger.warn('Workflow task step shadow transition failed', {
      stepType: args.stepType,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function claimQualityGateStep(args: {
  researchProjectId: string;
  taskRowId: string;
  jobId: string;
  correlationId?: string;
  jobLogger: ReturnType<typeof logger.child>;
}): Promise<WorkflowStepClaimResult> {
  if (!workflowStepsEnabled()) {
    return { claimed: true, stepId: 'workflow-disabled', attemptsMade: 0 };
  }

  try {
    const claim = await claimWorkflowStep(prisma as any, {
      researchProjectId: args.researchProjectId,
      stepType: WORKFLOW_STEP_TYPES.QUALITY_GATE,
      stepKey: args.taskRowId,
      jobId: `${args.jobId}:quality`,
      maxAttempts: MAX_TASK_ATTEMPTS,
      correlationId: args.correlationId,
      phase: 'processing',
    });
    metrics.increment('workflow_step_claim_total', {
      step_type: WORKFLOW_STEP_TYPES.QUALITY_GATE,
      claimed: String(claim.claimed),
      mode: FLAGS.WORKFLOW_CUTOVER ? 'cutover' : 'shadow',
    });
    return claim;
  } catch (error) {
    metrics.increment('workflow_step_shadow_error_total', {
      step_type: WORKFLOW_STEP_TYPES.QUALITY_GATE,
    });
    if (FLAGS.WORKFLOW_CUTOVER) throw error;
    args.jobLogger.warn('Workflow quality step shadow claim failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    return { claimed: true, stepId: 'shadow-error', attemptsMade: 0 };
  }
}

class RetryableTaskAttemptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetryableTaskAttemptError';
  }
}

function isFinalBullMqAttempt(job: Job): boolean {
  const attempts = job.opts.attempts ?? 1;
  const currentAttempt = (job.attemptsMade ?? 0) + 1;
  return currentAttempt >= attempts;
}

type TaskAttemptFailureCause =
  | 'provider_timeout'
  | 'rate_limit'
  | 'malformed_output'
  | 'quality_gate_failed'
  | 'budget_exceeded'
  | 'worker_crash_reclaim'
  | 'agent_execution_failed';

function classifyAgentFailureCause(code?: string): TaskAttemptFailureCause {
  switch (code) {
    case 'LLM_TIMEOUT':
    case 'LLM_ALL_PROVIDERS_FAILED':
      return 'provider_timeout';
    case 'LLM_RATE_LIMIT':
      return 'rate_limit';
    case 'LLM_OUTPUT_VALIDATION_FAILED':
    case 'LLM_SCHEMA_VALIDATION_FAILED':
    case 'EVIDENCE_GROUNDING_FAILED':
    case 'RETRIEVAL_EVIDENCE_UNAVAILABLE':
    case 'RETRIEVAL_TRANSIENT':
    case 'RETRIEVAL_SEARCH_TRANSIENT':
      return 'malformed_output';
    case 'LLM_BUDGET_EXCEEDED':
      return 'budget_exceeded';
    default:
      return 'agent_execution_failed';
  }
}

/**
 * Unified fan-in: evaluate project state after every terminal task transition.
 *
 * Handles both initial runs and refinements. The refinement_version_id
 * determines which set of tasks to evaluate:
 *   - null → initial run tasks (refinementVersionId IS NULL)
 *   - value → refinement tasks (refinementVersionId = value)
 *
 * Three possible outcomes:
 *   1. Completed tasks meet synthesis quorum → enqueue synthesis (may be degraded)
 *   2. No tasks in-flight AND completed below quorum → project → failed
 *   3. Tasks still in-flight → do nothing (wait for them)
 */
async function evaluateProjectState(
  researchProjectId: string,
  refinementVersionId?: string,
  correlationId?: string,
  db: typeof prisma = prisma,
): Promise<'synthesis_enqueued' | 'project_failed' | 'waiting'> {
  const isRefinement = !!refinementVersionId;
  const stateLogger = logger.child({
    correlationId,
    researchProjectId,
  });

  // Scope the query to either refinement tasks or initial-run tasks
  const taskFilter = isRefinement
    ? { researchProjectId, refinementVersionId }
    : { researchProjectId, refinementVersionId: null };

  const tasks = await db.researchTask.findMany({
    where: taskFilter,
    select: { id: true, status: true },
  });

  const inFlight = tasks.filter(
    (t) => t.status === 'pending' || t.status === 'processing',
  );
  const failed = tasks.filter((t) => t.status === 'failed');
  const completed = tasks.filter((t) => t.status === 'completed');

  if (workflowStepsEnabled()) {
    await (db as any).researchWorkflow.updateMany({
      where: { researchProjectId },
      data: {
        totalTasks: tasks.length,
        terminalTasks: failed.length + completed.length,
        phase: isRefinement ? 'refining' : 'processing',
      },
    }).catch((error: unknown) => {
      metrics.increment('workflow_step_shadow_error_total', {
        step_type: 'aggregate',
      });
      if (FLAGS.WORKFLOW_CUTOVER) throw error;
      stateLogger.warn('Workflow aggregate shadow update failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  if (inFlight.length > 0) {
    return 'waiting';
  }

  const total = tasks.length;
  const quorum = computeSynthesisQuorum(total);
  const meetsQuorum = completed.length >= quorum && completed.length > 0;

  if (meetsQuorum) {
    const degraded = failed.length > 0;
    if (degraded) {
      metrics.increment('pipeline_completed_total', { status: 'partial' });
      stateLogger.warn('Project proceeding to synthesis with partial results', {
        completedTasks: completed.length,
        failedTasks: failed.length,
        totalTasks: total,
        quorum,
        refinementVersionId,
      });
    }

    if (isRefinement) {
      stateLogger.info('Refinement tasks met quorum, enqueuing synthesis', {
        completedTasks: completed.length,
        totalTasks: total,
        refinementVersionId,
      });

      await createQueueOutboxEvent(db as any, {
        idempotencyKey: `synthesis-refine-${refinementVersionId}`,
        aggregateType: 'report_version',
        aggregateId: refinementVersionId,
        metadata: { correlation_id: correlationId },
        payload: buildQueueOutboxPayload(
          QUEUE_NAMES.RESEARCH_SYNTHESIS,
          'synthesize-report',
          {
            job_id: `synthesis-refine-${refinementVersionId}`,
            correlation_id: correlationId,
            research_project_id: researchProjectId,
            report_version_id: refinementVersionId,
            is_refinement: true,
            is_degraded: degraded,
            failed_task_count: failed.length,
          },
          {
            jobId: `synthesis-refine-${refinementVersionId}`,
            attempts: SYNTHESIS_ATTEMPTS,
            backoff: {
              type: 'exponential',
              delay: SYNTHESIS_BACKOFF_DELAY_MS,
            },
            removeOnComplete: 50,
            removeOnFail: 100,
          },
        ),
      });
    } else {
      stateLogger.info('Research tasks met quorum, enqueuing synthesis', {
        completedTasks: completed.length,
        totalTasks: total,
      });

      await createQueueOutboxEvent(db as any, {
        idempotencyKey: `synthesis-${researchProjectId}`,
        aggregateType: 'research_project',
        aggregateId: researchProjectId,
        metadata: { correlation_id: correlationId },
        payload: buildQueueOutboxPayload(
          QUEUE_NAMES.RESEARCH_SYNTHESIS,
          'synthesize-report',
          {
            job_id: `synthesis-${researchProjectId}`,
            correlation_id: correlationId,
            research_project_id: researchProjectId,
            report_version_number: 1,
            is_degraded: degraded,
            failed_task_count: failed.length,
          },
          {
            jobId: `synthesis-${researchProjectId}`,
            attempts: SYNTHESIS_ATTEMPTS,
            backoff: {
              type: 'exponential',
              delay: SYNTHESIS_BACKOFF_DELAY_MS,
            },
            removeOnComplete: 50,
            removeOnFail: 100,
          },
        ),
      });
    }

    return 'synthesis_enqueued';
  }

  if (total > 0 && inFlight.length === 0) {
    const projectFromStatus = isRefinement ? 'refining' : 'processing';
    const result = await transitionProject(
      db as any,
      researchProjectId,
      projectFromStatus,
      'failed',
      { completedAt: new Date() },
    );

    if (result.transitioned) {
      if (workflowStepsEnabled()) {
        await (db as any).researchWorkflow.updateMany({
          where: { researchProjectId },
          data: { phase: 'failed' },
        }).catch((error: unknown) => {
          metrics.increment('workflow_step_shadow_error_total', {
            step_type: 'aggregate',
          });
          if (FLAGS.WORKFLOW_CUTOVER) throw error;
          stateLogger.warn('Workflow failed phase shadow update failed', {
            error: error instanceof Error ? error.message : String(error),
          });
        });
      }
      metrics.increment('pipeline_completed_total', { status: 'failed' });
      stateLogger.warn('Project failed: completed tasks below synthesis quorum', {
        completedTasks: completed.length,
        failedTasks: failed.length,
        totalTasks: total,
        quorum,
        refinementVersionId,
      });
      await publishProgressUpdate(prisma, redisConnection, researchProjectId);
    }
    return 'project_failed';
  }

  return 'waiting';
}

/**
 * Process research task job.
 *
 * Uses guarded state transitions to prevent double-starts and race conditions.
 * After task reaches a terminal state, evaluates the project to trigger
 * synthesis or propagate failure.
 */
export async function processTask(job: Job) {
  // Validate payload upfront — corrupted jobs fail fast instead of corrupting state
  const payload = TaskJobPayloadSchema.parse(job.data);
  const { correlation_id, research_project_id, task_row_id, task_id, assigned_agent } = payload;
  const jobLogger = logger.child({
    correlationId: correlation_id,
    researchProjectId: research_project_id,
    taskId: task_id,
    jobId: String(job.id ?? payload.job_id ?? ''),
  });

  jobLogger.info('Processing research task', {
    attempt: (job.attemptsMade ?? 0) + 1,
    maxAttempts: MAX_TASK_ATTEMPTS,
  });

  const jobBullMQId = String(job.id ?? payload.job_id ?? task_row_id);
  const workflowClaimed = await claimTaskExecutionStep({
    researchProjectId: research_project_id,
    taskRowId: task_row_id,
    jobId: jobBullMQId,
    correlationId: correlation_id,
    jobLogger,
  });
  if (!workflowClaimed) {
    return { task_id, status: 'workflow_step_not_claimed', skipped: true };
  }

  // CAS claim: handles normal delivery, stalled re-delivery, and BullMQ retries
  // safely without double-execution. See state-machine.claimOrReclaimTask.
  const claim = await claimOrReclaimTask(prisma, task_row_id, jobBullMQId);

  if (!claim.claimed) {
    if (claim.reason === 'not_found') {
      jobLogger.warn('Task not found, skipping stale job', { taskRowId: task_row_id });
      return { task_id, status: 'not_found', skipped: true };
    }
    if (claim.reason === 'terminal_status') {
      const status = claim.status === 'failed' ? 'already_failed' : 'already_completed';
      jobLogger.info('Task already terminal, skipping stale or duplicate job', {
        status: claim.status,
      });
      await transitionTaskWorkflowStep({
        researchProjectId: research_project_id,
        taskRowId: task_row_id,
        stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
        toStatus: claim.status === 'failed' ? 'failed' : 'completed',
        fromStatus: ['pending', 'processing'],
        failureCode: claim.status === 'failed' ? 'legacy_task_terminal_failed' : undefined,
        jobLogger,
      });
      return { task_id, status, skipped: true };
    }
    if (claim.reason === 'max_attempts_exceeded') {
      jobLogger.error('Task exceeded max attempt cap, marking failed', {
        attemptsMade: claim.attemptsMade,
        maxAttempts: MAX_TASK_ATTEMPTS,
      });
      await transitionTask(prisma, task_row_id, ['pending', 'processing', 'failed'], 'failed', {
        errorMessage: `Exceeded max attempts (${MAX_TASK_ATTEMPTS})`,
        completedAt: new Date(),
      }).catch(() => {/* already failed — safe to ignore */});
      await evaluateProjectState(research_project_id, payload.refinement_version_id, correlation_id);
      return { task_id, status: 'failed', reason: 'max_attempts_exceeded' };
    }
    // lost_cas: another concurrent worker won the race — let it proceed
    jobLogger.info('Another worker claimed this task (CAS lost), skipping', {
      taskRowId: task_row_id,
    });
    return { task_id, status: 'skipped', skipped: true, reason: 'lost_cas' };
  }

  jobLogger.info('Task claimed', { attemptsMade: claim.attemptsMade });

  await publishProgressUpdate(prisma, redisConnection, research_project_id);

  try {
    const startTime = Date.now();
    const agentResult = await runWithWorkflowStepHeartbeat({
      enabled: workflowStepsEnabled(),
      prisma,
      researchProjectId: research_project_id,
      stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
      stepKey: task_row_id,
      jobId: jobBullMQId,
      logger: jobLogger,
      operation: () =>
        callExpertAgent({
          task_id: task_id,
          task_name: payload.task_name || task_id,
          assigned_agent: assigned_agent,
          research_project_id: research_project_id,
        }),
    });

    const executionTimeMs = Date.now() - startTime;
    const isSuccess = agentResult.success === true;
    let finalTaskStatus: 'completed' | 'failed' = isSuccess ? 'completed' : 'failed';
    let projectOutcome: 'synthesis_enqueued' | 'project_failed' | 'waiting' | undefined;

    if (isSuccess) {
      const outputSafety = safetyService.checkAgentOutput({
        markdownReport: agentResult.markdown_report ?? '',
        resultData:
          typeof agentResult.result_data === 'object' && agentResult.result_data !== null
            ? (agentResult.result_data)
            : {},
      });
      if (outputSafety.action === 'block') {
        const errorMessage = outputSafety.userMessage ?? 'Agent output failed safety review.';
        await transitionTask(prisma, task_row_id, 'processing', 'failed', {
          completedAt: new Date(),
          executionTimeMs,
          errorMessage,
          safetyMetadata: outputSafety.metadata,
        });
        metrics.increment('task_output_safety_blocked_total', { agent: assigned_agent });
        await transitionTaskWorkflowStep({
          researchProjectId: research_project_id,
          taskRowId: task_row_id,
          stepType: WORKFLOW_STEP_TYPES.QUALITY_GATE,
          toStatus: 'failed',
          fromStatus: ['pending', 'processing'],
          failureCode: 'output_safety_blocked',
          failureMessage: errorMessage,
          jobLogger,
        });
        await transitionTaskWorkflowStep({
          researchProjectId: research_project_id,
          taskRowId: task_row_id,
          stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
          toStatus: 'failed',
          failureCode: 'output_safety_blocked',
          failureMessage: errorMessage,
          jobLogger,
        });
        jobLogger.warn('Agent output rejected by safety gate', {
          categories: outputSafety.metadata.categories,
        });
        await publishProgressUpdate(prisma, redisConnection, research_project_id);
        const projectOutcome = await evaluateProjectState(
          research_project_id,
          payload.refinement_version_id,
          correlation_id,
        );
        return {
          task_id,
          status: 'failed',
          project_outcome: projectOutcome,
        };
      }

      const markdownReport = outputSafety.sanitized.markdownReport;
      const resultData = outputSafety.sanitized.resultData;
      const qualityGateClaim = await claimQualityGateStep({
        researchProjectId: research_project_id,
        taskRowId: task_row_id,
        jobId: jobBullMQId,
        correlationId: correlation_id,
        jobLogger,
      });
      if (!qualityGateClaim.claimed && FLAGS.WORKFLOW_CUTOVER) {
        const terminalConflict =
          qualityGateClaim.reason === 'terminal_status' ||
          qualityGateClaim.reason === 'max_attempts_exceeded';
        const workflowFailureMessage =
          `Quality gate workflow step not claimable: ${qualityGateClaim.reason}`;

        await transitionTask(
          prisma,
          task_row_id,
          'processing',
          terminalConflict ? 'failed' : 'pending',
          {
            startedAt: terminalConflict ? undefined : null,
            completedAt: terminalConflict ? new Date() : null,
            currentJobId: null,
            executionTimeMs,
            errorMessage: workflowFailureMessage,
          },
        );
        await transitionTaskWorkflowStep({
          researchProjectId: research_project_id,
          taskRowId: task_row_id,
          stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
          toStatus: terminalConflict ? 'failed' : 'pending',
          failureCode: 'quality_gate_not_claimable',
          failureMessage: workflowFailureMessage,
          jobLogger,
        });
        await publishProgressUpdate(prisma, redisConnection, research_project_id);

        if (terminalConflict) {
          const projectOutcome = await evaluateProjectState(
            research_project_id,
            payload.refinement_version_id,
            correlation_id,
          );
          return {
            task_id,
            status: 'failed',
            project_outcome: projectOutcome,
            reason: 'quality_gate_not_claimable',
          };
        }

        throw new RetryableTaskAttemptError(workflowFailureMessage);
      }

      const qualityResult: QualityResult = scoreOutput(
        markdownReport,
        assigned_agent,
        resultData,
      );

      metrics.observe('quality_score', qualityResult.score, { agent: assigned_agent });
      jobLogger.info('Task quality scored', {
        agentId: assigned_agent,
        score: qualityResult.score,
        belowThreshold: qualityResult.belowThreshold,
        features: qualityResult.features,
      });

      if (qualityResult.belowThreshold) {
        metrics.increment('quality_score_below_threshold_total', { agent: assigned_agent });

        const canRerun = claim.attemptsMade < MAX_TASK_ATTEMPTS;
        const qualityFailureMessage = `Quality score ${qualityResult.score.toFixed(3)} below threshold`;
        const qualityFindings: Prisma.InputJsonArray = createQualityFindings(
          markdownReport,
          resultData,
          qualityResult,
        ).map((finding): Prisma.InputJsonObject => ({
          type: finding.type,
          severity: finding.severity,
          path: finding.path,
          message: finding.message,
          repairInstruction: finding.repairInstruction,
        }));
        const qualityFailureData: Prisma.InputJsonValue = {
          quality_gate: {
            status: 'failed',
            score: qualityResult.score,
            features: {
              length_score: qualityResult.features.length_score,
              completeness_score: qualityResult.features.completeness_score,
              placeholder_score: qualityResult.features.placeholder_score,
              citation_score: qualityResult.features.citation_score,
              structure_score: qualityResult.features.structure_score,
            },
            reason: qualityFailureMessage,
            findings: qualityFindings,
          },
          safety_metadata: outputSafety.metadata,
        };
        metrics.increment('task_attempt_failure_cause_total', {
          cause: 'quality_gate_failed',
          retryable: String(canRerun),
        });

        if (canRerun) {
          metrics.increment('quality_autorerun_triggered_total', { agent: assigned_agent });
          jobLogger.warn('Output quality below threshold; retrying before completion', {
            score: qualityResult.score,
            attemptsMade: claim.attemptsMade,
            maxAttempts: MAX_TASK_ATTEMPTS,
          });

          await transitionTask(prisma, task_row_id, 'processing', 'pending', {
            startedAt: null,
            completedAt: null,
            currentJobId: null,
            executionTimeMs,
            resultData: qualityFailureData,
            markdownReport: null,
            errorMessage: qualityFailureMessage,
            safetyMetadata: outputSafety.metadata,
          });
          await transitionTaskWorkflowStep({
            researchProjectId: research_project_id,
            taskRowId: task_row_id,
            stepType: WORKFLOW_STEP_TYPES.QUALITY_GATE,
            toStatus: 'pending',
            failureCode: 'quality_gate_failed',
            failureMessage: qualityFailureMessage,
            jobLogger,
          });
          await transitionTaskWorkflowStep({
            researchProjectId: research_project_id,
            taskRowId: task_row_id,
            stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
            toStatus: 'pending',
            failureCode: 'quality_gate_failed',
            failureMessage: qualityFailureMessage,
            jobLogger,
          });
          await publishProgressUpdate(prisma, redisConnection, research_project_id);
          metrics.observe('llm_call_duration_seconds', executionTimeMs / 1000, {
            operation: 'expert-agent',
            status: 'failure',
          });
          metrics.increment('llm_call_total', {
            operation: 'expert-agent',
            status: 'failure',
          });
          throw new RetryableTaskAttemptError(qualityFailureMessage);
        } else {
          metrics.increment('quality_gate_failed_terminal_total', {
            agent: assigned_agent,
          });
          jobLogger.warn('Output quality below threshold; failing task after attempts exhausted', {
            score: qualityResult.score,
            attemptsMade: claim.attemptsMade,
            maxAttempts: MAX_TASK_ATTEMPTS,
          });
          await transitionTask(prisma, task_row_id, 'processing', 'failed', {
            completedAt: new Date(),
            currentJobId: null,
            executionTimeMs,
            resultData: qualityFailureData,
            markdownReport: null,
            errorMessage: qualityFailureMessage,
            safetyMetadata: outputSafety.metadata,
          });
          await transitionTaskWorkflowStep({
            researchProjectId: research_project_id,
            taskRowId: task_row_id,
            stepType: WORKFLOW_STEP_TYPES.QUALITY_GATE,
            toStatus: 'failed',
            failureCode: 'quality_gate_failed',
            failureMessage: qualityFailureMessage,
            jobLogger,
          });
          await transitionTaskWorkflowStep({
            researchProjectId: research_project_id,
            taskRowId: task_row_id,
            stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
            toStatus: 'failed',
            failureCode: 'quality_gate_failed',
            failureMessage: qualityFailureMessage,
            jobLogger,
          });
          finalTaskStatus = 'failed';
        }
      } else {
        projectOutcome = await prisma.$transaction(async (tx) => {
          await transitionTask(tx as any, task_row_id, 'processing', 'completed', {
            completedAt: new Date(),
            executionTimeMs,
            resultData: {
              ...outputSafety.sanitized.resultData,
              safety_metadata: outputSafety.metadata,
            },
            markdownReport: outputSafety.sanitized.markdownReport,
            errorMessage: null,
            safetyMetadata: outputSafety.metadata,
          });
          const outputChecksum = checksumJson({
            resultData: outputSafety.sanitized.resultData,
            markdownReport: outputSafety.sanitized.markdownReport,
          });
          if (workflowStepsEnabled()) {
            try {
              await transitionWorkflowStep(
                tx as any,
                research_project_id,
                WORKFLOW_STEP_TYPES.QUALITY_GATE,
                task_row_id,
                'processing',
                'completed',
                {
                  currentJobId: null,
                  outputChecksum,
                  lastHeartbeatAt: new Date(),
                },
              );
              await transitionWorkflowStep(
                tx as any,
                research_project_id,
                WORKFLOW_STEP_TYPES.TASK_EXECUTION,
                task_row_id,
                'processing',
                'completed',
                {
                  currentJobId: null,
                  outputChecksum,
                  lastHeartbeatAt: new Date(),
                },
              );
            } catch (error) {
              metrics.increment('workflow_step_shadow_error_total', {
                step_type: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
              });
              if (FLAGS.WORKFLOW_CUTOVER) throw error;
              jobLogger.warn('Workflow task completion shadow transition failed', {
                error: error instanceof Error ? error.message : String(error),
              });
            }
          }
          return evaluateProjectState(
            research_project_id,
            payload.refinement_version_id,
            correlation_id,
            tx as any,
          );
        });
      }
    } else {
      const errorMessage = agentResult.error?.message || 'Agent execution failed';
      const shouldRetry = agentResult.error?.retryable === true && !isFinalBullMqAttempt(job);
      const retryCause = classifyAgentFailureCause(agentResult.error?.code);
      metrics.increment('task_attempt_failure_cause_total', {
        cause: retryCause,
        retryable: String(shouldRetry),
      });

      // Step 10 — budget exhaustion is permanent (retryable=false above) but
      // we ALSO mark the project so the reconciler can skip recovery instead
      // of looping. Done idempotently: writes only when not already set.
      if (agentResult.error?.code === 'LLM_BUDGET_EXCEEDED') {
        await prisma.researchProject.updateMany({
          where: { id: research_project_id, budgetExceededAt: null },
          data: { budgetExceededAt: new Date() },
        }).catch((err) =>
          jobLogger.warn('Failed to mark budgetExceededAt', {
            error: err instanceof Error ? err.message : String(err),
          }),
        );
        metrics.increment('budget_project_exhausted_total', {});
      }
      await transitionTask(
        prisma,
        task_row_id,
        'processing',
        shouldRetry ? 'pending' : 'failed',
        shouldRetry
          ? {
              executionTimeMs,
              errorMessage,
            }
          : {
              completedAt: new Date(),
              executionTimeMs,
              errorMessage,
            },
      );
      if (!shouldRetry) {
        await transitionTaskWorkflowStep({
          researchProjectId: research_project_id,
          taskRowId: task_row_id,
          stepType: WORKFLOW_STEP_TYPES.QUALITY_GATE,
          toStatus: 'failed',
          fromStatus: ['pending', 'processing'],
          failureCode: retryCause,
          failureMessage: errorMessage,
          jobLogger,
        });
      }
      await transitionTaskWorkflowStep({
        researchProjectId: research_project_id,
        taskRowId: task_row_id,
        stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
        toStatus: shouldRetry ? 'pending' : 'failed',
        failureCode: retryCause,
        failureMessage: errorMessage,
        jobLogger,
      });

      if (shouldRetry) {
        await publishProgressUpdate(prisma, redisConnection, research_project_id);
        metrics.observe('llm_call_duration_seconds', executionTimeMs / 1000, {
          operation: 'expert-agent',
          status: 'failure',
        });
        metrics.increment('llm_call_total', {
          operation: 'expert-agent',
          status: 'failure',
        });
        jobLogger.warn('Retryable task failure; throwing for BullMQ retry', {
          errorMessage,
          retryCause,
          attemptsMade: job.attemptsMade ?? 0,
          attempts: job.opts.attempts ?? 1,
        });
        throw new RetryableTaskAttemptError(errorMessage);
      }
    }

    await publishProgressUpdate(prisma, redisConnection, research_project_id);

    metrics.observe('llm_call_duration_seconds', executionTimeMs / 1000, {
      operation: 'expert-agent',
      status: finalTaskStatus === 'completed' ? 'success' : 'failure',
    });
    metrics.increment('llm_call_total', {
      operation: 'expert-agent',
      status: finalTaskStatus === 'completed' ? 'success' : 'failure',
    });
    jobLogger.info('Task execution finished', {
      status: finalTaskStatus,
      executionTimeMs,
    });

    projectOutcome ??= await evaluateProjectState(
      research_project_id,
      payload.refinement_version_id,
      correlation_id,
    );

    return {
      task_id,
      status: finalTaskStatus,
      project_outcome: projectOutcome,
    };
  } catch (error) {
    metrics.increment('queue_job_failed_total', { queue_name: 'research-tasks' });
    jobLogger.error('Error processing task', {
      error: error instanceof Error ? error : new Error(String(error)),
    });

    if (error instanceof RetryableTaskAttemptError) {
      throw error;
    }

    const finalAttempt = isFinalBullMqAttempt(job);
    metrics.increment('task_attempt_failure_cause_total', {
      cause: 'worker_crash_reclaim',
      retryable: String(!finalAttempt),
    });
    const failResult = await transitionTask(prisma, task_row_id, 'processing', finalAttempt ? 'failed' : 'pending', {
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
    });
    await transitionTaskWorkflowStep({
      researchProjectId: research_project_id,
      taskRowId: task_row_id,
      stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
      toStatus: finalAttempt ? 'failed' : 'pending',
      failureCode: 'worker_crash_reclaim',
      failureMessage: error instanceof Error ? error.message : 'Unknown error',
      jobLogger,
    });

    if (failResult.transitioned) {
      await publishProgressUpdate(prisma, redisConnection, research_project_id);
    }

    if (finalAttempt) {
      await evaluateProjectState(
        research_project_id,
        payload.refinement_version_id,
        correlation_id,
      );
    } else {
      jobLogger.warn('Task attempt failed; leaving project in progress for BullMQ retry', {
        attemptsMade: job.attemptsMade ?? 0,
        attempts: job.opts.attempts ?? 1,
      });
    }

    throw error;
  }
}
