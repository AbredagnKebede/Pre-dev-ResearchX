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
import { getWorkerPrisma, getWorkerRedisConnection } from '@workers/shared/dependencies';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { publishProgressUpdate } from '@workers/shared/progress';
import {
  transitionTask,
  transitionProject,
} from '@workers/shared/state-machine';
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
  });

  // Idempotency: check current state before doing any work
  const current = await prisma.researchTask.findUnique({
    where: { id: task_row_id },
    select: { status: true },
  });

  if (!current) {
    jobLogger.warn('Task not found, skipping stale job', { taskRowId: task_row_id });
    return { task_id, status: 'not_found', skipped: true };
  }

  if (current.status === 'completed') {
    jobLogger.info('Task already completed, skipping duplicate job');
    return { task_id, status: 'already_completed', skipped: true };
  }

  // BullMQ retry case: task was failed by a previous attempt, reset to pending first
  if (current.status === 'failed') {
    const reset = await transitionTask(prisma, task_row_id, 'failed', 'pending');
    if (!reset.transitioned) {
      jobLogger.warn('Task retry reset failed, skipping');
      return { task_id, status: 'skipped', reason: 'reset_failed' };
    }
  }

  // Guard: only start processing from pending (prevents double-start on re-delivery)
  const started = await transitionTask(prisma, task_row_id, 'pending', 'processing', {
    startedAt: new Date(),
  });

  if (!started.transitioned) {
    jobLogger.info('Task not in pending state, skipping', { currentStatus: current.status });
    return { task_id, status: 'skipped', reason: 'not_pending' };
  }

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
    } else {
      const errorMessage = agentResult.error?.message || 'Agent execution failed';
      const shouldRetry = agentResult.error?.retryable === true && !isFinalBullMqAttempt(job);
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
