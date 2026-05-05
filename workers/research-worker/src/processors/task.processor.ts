import { config } from 'dotenv';
import { resolve } from 'path';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { Job } from 'bullmq';
import { Queue } from 'bullmq';
import { callExpertAgent } from '@backend/modules/ai/clients/expert-agent-client';
import {
  scoreOutput,
  type QualityResult,
} from '@backend/modules/ai/agents/quality/quality-scorer';
import { getWorkerPrisma, getWorkerRedisConnection } from '@workers/shared/dependencies';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { publishProgressUpdate } from '@workers/shared/progress';
import {
  transitionTask,
  transitionProject,
  claimOrReclaimTask,
  MAX_TASK_ATTEMPTS,
} from '@workers/shared/state-machine';
import { FLAGS } from '@workers/shared/feature-flags';
import { TaskJobPayloadSchema } from '@workers/shared/schemas/job-payload.schemas';

const prisma = getWorkerPrisma();

const redisConnection = getWorkerRedisConnection();
const logger = createLogger('task-processor');

const synthesisQueue = new Queue('research-synthesis', {
  connection: redisConnection,
});

const SYNTHESIS_ATTEMPTS = parseInt(process.env.SYNTHESIS_JOB_ATTEMPTS || '3', 10);
const SYNTHESIS_BACKOFF_DELAY_MS = parseInt(process.env.SYNTHESIS_BACKOFF_DELAY_MS || '30000', 10);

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

/**
 * Unified fan-in: evaluate project state after every terminal task transition.
 *
 * Handles both initial runs and refinements. The refinement_version_id
 * determines which set of tasks to evaluate:
 *   - null → initial run tasks (refinementVersionId IS NULL)
 *   - value → refinement tasks (refinementVersionId = value)
 *
 * Three possible outcomes:
 *   1. All relevant tasks completed → enqueue synthesis
 *   2. No tasks in-flight AND some failed → project → failed
 *   3. Tasks still in-flight → do nothing (wait for them)
 */
async function evaluateProjectState(
  researchProjectId: string,
  refinementVersionId?: string,
  correlationId?: string,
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

  const tasks = await prisma.researchTask.findMany({
    where: taskFilter,
    select: { id: true, status: true },
  });

  const inFlight = tasks.filter(
    (t) => t.status === 'pending' || t.status === 'processing',
  );
  const failed = tasks.filter((t) => t.status === 'failed');
  const completed = tasks.filter((t) => t.status === 'completed');

  if (inFlight.length > 0) {
    return 'waiting';
  }

  if (failed.length > 0) {
    const projectFromStatus = isRefinement ? 'refining' : 'processing';
    const result = await transitionProject(
      prisma,
      researchProjectId,
      projectFromStatus,
      'failed',
      { completedAt: new Date() },
    );

    if (result.transitioned) {
      metrics.increment('pipeline_completed_total', { status: 'failed' });
      stateLogger.warn('Project failed because all tasks resolved with failures', {
        failedTasks: failed.length,
        totalTasks: tasks.length,
        refinementVersionId,
      });
      await publishProgressUpdate(prisma, redisConnection, researchProjectId);
    }
    return 'project_failed';
  }

  if (completed.length === tasks.length && tasks.length > 0) {
    if (isRefinement) {
      stateLogger.info('All refinement tasks completed, enqueuing synthesis', {
        taskCount: tasks.length,
        refinementVersionId,
      });

      await synthesisQueue.add(
        'synthesize-report',
        {
          job_id: `synthesis-refine-${refinementVersionId}`,
          correlation_id: correlationId,
          research_project_id: researchProjectId,
          report_version_id: refinementVersionId,
          is_refinement: true,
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
      );
    } else {
      stateLogger.info('All research tasks completed, enqueuing synthesis', {
        taskCount: tasks.length,
      });

      await synthesisQueue.add(
        'synthesize-report',
        {
          job_id: `synthesis-${researchProjectId}`,
          correlation_id: correlationId,
          research_project_id: researchProjectId,
          report_version_number: 1,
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
      );
    }

    return 'synthesis_enqueued';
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

  // CAS claim: handles normal delivery, stalled re-delivery, and BullMQ retries
  // safely without double-execution. See state-machine.claimOrReclaimTask.
  const jobBullMQId = String(job.id ?? payload.job_id ?? task_row_id);
  const claim = await claimOrReclaimTask(prisma, task_row_id, jobBullMQId);

  if (!claim.claimed) {
    if (claim.reason === 'not_found') {
      jobLogger.warn('Task not found, skipping stale job', { taskRowId: task_row_id });
      return { task_id, status: 'not_found', skipped: true };
    }
    if (claim.reason === 'already_completed') {
      jobLogger.info('Task already completed, skipping duplicate job');
      return { task_id, status: 'already_completed', skipped: true };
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
    const agentResult = await callExpertAgent({
      task_id: task_id,
      task_name: payload.task_name || task_id,
      assigned_agent: assigned_agent,
      research_project_id: research_project_id,
    });

    const executionTimeMs = Date.now() - startTime;
    const isSuccess = agentResult.success === true;

    if (isSuccess) {
      await transitionTask(prisma, task_row_id, 'processing', 'completed', {
        completedAt: new Date(),
        executionTimeMs,
        resultData: agentResult.result_data,
        markdownReport: agentResult.markdown_report,
        errorMessage: null,
      });

      // Step 16 — quality scoring. Only when QUALITY_AUTORERUN flag is
      // active or when there's a markdown report to score. We always score
      // (for observability) but only act on the score when the flag is ON
      // AND there are attempts remaining.
      const markdownReport = agentResult.markdown_report ?? '';
      const resultData =
        typeof agentResult.result_data === 'object' && agentResult.result_data !== null
          ? (agentResult.result_data as Record<string, unknown>)
          : {};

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

        const canRerun =
          FLAGS.QUALITY_AUTORERUN &&
          claim.attemptsMade < MAX_TASK_ATTEMPTS;

        if (canRerun) {
          // Re-queue via the reconciler path — reset task to pending so the
          // watchdog's orphan detector or a direct re-enqueue picks it up.
          // We do NOT flip back to pending here ourselves to avoid races;
          // instead we emit a metric and let the reconciler handle recovery.
          // This satisfies §7.14.c: the MAX_TASK_ATTEMPTS cap is shared with
          // the CAS reclaim logic, so quality re-runs and crash-retries use
          // the same exhaustion counter.
          metrics.increment('quality_autorerun_triggered_total', { agent: assigned_agent });
          jobLogger.warn('Output quality below threshold — requesting reconciler re-run', {
            score: qualityResult.score,
            attemptsMade: claim.attemptsMade,
            maxAttempts: MAX_TASK_ATTEMPTS,
          });

          // Flip back to pending so the watchdog's orphan pass re-enqueues it.
          await transitionTask(prisma, task_row_id, 'completed', 'pending', {
            errorMessage: `Quality score ${qualityResult.score.toFixed(3)} below threshold`,
          }).catch((err) =>
            jobLogger.warn('Could not flip back to pending for quality re-run', {
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        } else {
          // Attempts exhausted or flag off — accept output, just emit metric.
          metrics.increment('quality_score_accepted_below_threshold_total', {
            agent: assigned_agent,
          });
          jobLogger.warn('Output quality below threshold — accepted (flag off or max attempts reached)', {
            score: qualityResult.score,
            canRerun,
          });
        }
      }
    } else {
      const errorMessage = agentResult.error?.message || 'Agent execution failed';
      const shouldRetry = agentResult.error?.retryable === true && !isFinalBullMqAttempt(job);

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
          attemptsMade: job.attemptsMade ?? 0,
          attempts: job.opts.attempts ?? 1,
        });
        throw new RetryableTaskAttemptError(errorMessage);
      }
    }

    await publishProgressUpdate(prisma, redisConnection, research_project_id);

    metrics.observe('llm_call_duration_seconds', executionTimeMs / 1000, {
      operation: 'expert-agent',
      status: isSuccess ? 'success' : 'failure',
    });
    metrics.increment('llm_call_total', {
      operation: 'expert-agent',
      status: isSuccess ? 'success' : 'failure',
    });
    jobLogger.info('Task execution finished', {
      status: isSuccess ? 'completed' : 'failed',
      executionTimeMs,
    });

    const projectOutcome = await evaluateProjectState(
      research_project_id,
      payload.refinement_version_id,
      correlation_id,
    );

    return {
      task_id,
      status: isSuccess ? 'completed' : 'failed',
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
    const failResult = await transitionTask(prisma, task_row_id, 'processing', finalAttempt ? 'failed' : 'pending', {
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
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
