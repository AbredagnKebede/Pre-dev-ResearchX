import { config } from 'dotenv';
import { resolve } from 'path';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';
import { callExpertAgent } from '@backend/modules/ai/clients/expert-agent-client';
import { createConnection } from '@workers/shared/redis';
import { publishProgressUpdate } from '@workers/shared/progress';
import {
  transitionTask,
  transitionProject,
} from '@workers/shared/state-machine';

const prisma = new PrismaClient();

const redisConnection = createConnection();

const synthesisQueue = new Queue('research-synthesis', {
  connection: redisConnection,
});

const SYNTHESIS_ATTEMPTS = parseInt(process.env.SYNTHESIS_JOB_ATTEMPTS || '3', 10);
const SYNTHESIS_BACKOFF_DELAY_MS = parseInt(process.env.SYNTHESIS_BACKOFF_DELAY_MS || '30000', 10);

/**
 * After every task reaches a terminal state, evaluate the project's overall health.
 *
 * Three possible outcomes:
 *   1. All tasks completed → enqueue synthesis
 *   2. No tasks in-flight AND some failed → project → failed
 *   3. Tasks still in-flight → do nothing (wait for them)
 */
async function evaluateProjectState(
  researchProjectId: string,
): Promise<'synthesis_enqueued' | 'project_failed' | 'waiting'> {
  const tasks = await prisma.researchTask.findMany({
    where: { researchProjectId: researchProjectId },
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
    const result = await transitionProject(
      prisma,
      researchProjectId,
      ['processing', 'refining'],
      'failed',
      { completedAt: new Date() },
    );

    if (result.transitioned) {
      console.log(
        `[Task Processor] Project ${researchProjectId} failed: ${failed.length}/${tasks.length} tasks failed`,
      );
      await publishProgressUpdate(prisma, redisConnection, researchProjectId);
    }
    return 'project_failed';
  }

  if (completed.length === tasks.length && tasks.length > 0) {
    console.log(
      `[Task Processor] All ${tasks.length} tasks completed, enqueuing synthesis for ${researchProjectId}`,
    );

    await synthesisQueue.add(
      'synthesize-report',
      {
        job_id: `synthesis-${researchProjectId}`,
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
  const { research_project_id, task_row_id, task_id, assigned_agent } = job.data;

  console.log(
    `[Task Processor] Processing task ${task_id} for project ${research_project_id}` +
    ` (attempt ${(job.attemptsMade ?? 0) + 1})`,
  );

  // Idempotency: check current state before doing any work
  const current = await prisma.researchTask.findUnique({
    where: { id: task_row_id },
    select: { status: true },
  });

  if (!current) {
    console.error(`[Task Processor] Task ${task_row_id} not found — stale job data`);
    return { task_id, status: 'not_found', skipped: true };
  }

  if (current.status === 'completed') {
    console.log(`[Task Processor] Task ${task_id} already completed, skipping`);
    return { task_id, status: 'already_completed', skipped: true };
  }

  // BullMQ retry case: task was failed by a previous attempt, reset to pending first
  if (current.status === 'failed') {
    const reset = await transitionTask(prisma, task_row_id, 'failed', 'pending');
    if (!reset.transitioned) {
      console.log(`[Task Processor] Task ${task_id} failed→pending reset failed, skipping`);
      return { task_id, status: 'skipped', reason: 'reset_failed' };
    }
  }

  // Guard: only start processing from pending (prevents double-start on re-delivery)
  const started = await transitionTask(prisma, task_row_id, 'pending', 'processing', {
    startedAt: new Date(),
  });

  if (!started.transitioned) {
    console.log(
      `[Task Processor] Task ${task_id} not in pending state (current: ${current.status}), skipping`,
    );
    return { task_id, status: 'skipped', reason: 'not_pending' };
  }

  await publishProgressUpdate(prisma, redisConnection, research_project_id);

  try {
    const startTime = Date.now();
    const agentResult = await callExpertAgent({
      task_id: task_id,
      task_name: job.data.task_name || task_id,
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
      await transitionTask(prisma, task_row_id, 'processing', 'failed', {
        completedAt: new Date(),
        executionTimeMs,
        errorMessage: agentResult.error?.message || 'Agent execution failed',
      });
    }

    await publishProgressUpdate(prisma, redisConnection, research_project_id);

    console.log(
      `[Task Processor] Task ${task_id} ${isSuccess ? 'completed' : 'failed'} (${executionTimeMs}ms)`,
    );

    // Evaluate project state after every terminal task transition
    const projectOutcome = await evaluateProjectState(research_project_id);

    return {
      task_id,
      status: isSuccess ? 'completed' : 'failed',
      project_outcome: projectOutcome,
    };
  } catch (error) {
    console.error(`[Task Processor] Error processing task ${task_id}:`, error);

    // Transition to failed; if already moved by another process, that's fine
    const failResult = await transitionTask(prisma, task_row_id, 'processing', 'failed', {
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
    });

    if (failResult.transitioned) {
      await publishProgressUpdate(prisma, redisConnection, research_project_id);
    }

    // Still evaluate project state — this task's failure may complete the project
    await evaluateProjectState(research_project_id);

    throw error;
  }
}
