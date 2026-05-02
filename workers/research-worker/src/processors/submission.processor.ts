import { config } from 'dotenv';
import { resolve } from 'path';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { Job } from 'bullmq';
import { callProjectManagerAI } from '@backend/modules/ai/clients/project-manager-client';
import { getWorkerPrisma, getWorkerRedisConnection } from '@workers/shared/dependencies';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { publishProgressUpdate } from '@workers/shared/progress';
import { transitionProject } from '@workers/shared/state-machine';
import { SubmissionJobPayloadSchema } from '@workers/shared/schemas/job-payload.schemas';

const prisma = getWorkerPrisma();
const redisConnection = getWorkerRedisConnection();
const logger = createLogger('submission-processor');

function isFinalBullMqAttempt(job: Job): boolean {
  const attempts = job.opts.attempts ?? 1;
  const currentAttempt = (job.attemptsMade ?? 0) + 1;
  return currentAttempt >= attempts;
}

/**
 * Process research submission job.
 *
 * - Guarded transition to 'processing' (idempotent on re-delivery)
 * - Calls PM AI for task decomposition
 * - Creates research_tasks in a transaction
 * - Returns tasks for the outer worker to enqueue to research-tasks queue
 */
export async function processSubmission(job: Job) {
  const payload = SubmissionJobPayloadSchema.parse(job.data);
  const { correlation_id, research_project_id } = payload;
  const jobLogger = logger.child({
    correlationId: correlation_id,
    researchProjectId: research_project_id,
    jobId: String(job.id ?? payload.job_id ?? ''),
  });

  jobLogger.info('Processing research submission');

  // Guarded transition: submitted/queued → processing
  // Handles re-delivery: if already processing/completed, the transition fails cleanly
  const started = await transitionProject(
    prisma,
    research_project_id,
    ['submitted', 'queued'],
    'processing',
  );

  if (!started.transitioned) {
    const current = await prisma.researchProject.findUnique({
      where: { id: research_project_id },
      select: { status: true },
    });

    // If already processing or beyond, another worker handled it
    if (current?.status === 'processing' || current?.status === 'completed') {
      jobLogger.info('Project already moved past submission start', {
        currentStatus: current.status,
      });

      // Check if tasks already exist (idempotent: re-enqueue pending tasks only)
      const existingTasks = await prisma.researchTask.findMany({
        where: { researchProjectId: research_project_id },
        select: { id: true, taskId: true, assignedAgent: true, status: true },
      });

      if (existingTasks.length > 0) {
        const pendingTasks = existingTasks.filter((t) => t.status === 'pending');
        return {
          research_project_id,
          correlation_id,
          tasks: pendingTasks.map((t) => ({
            task_id: t.id,
            task_row_id: t.id,
            taskId: t.taskId,
            assigned_agent: t.assignedAgent,
          })),
        };
      }

      if (current.status === 'processing' && (job.attemptsMade ?? 0) > 0) {
        jobLogger.info('Retrying submission after previous attempt failed before task creation', {
          attemptsMade: job.attemptsMade,
        });
      } else {
        jobLogger.info('Skipping project in unexpected state', {
          currentStatus: current?.status,
        });
        return { research_project_id, correlation_id, tasks: [] };
      }
    } else {
      jobLogger.info('Skipping project in unexpected state', {
        currentStatus: current?.status,
      });
      return { research_project_id, correlation_id, tasks: [] };
    }
  }

  try {
    const startedAt = Date.now();
    const project = await prisma.researchProject.findUnique({
      where: { id: research_project_id },
    });

    if (!project) {
      throw new Error(`Research project not found: ${research_project_id}`);
    }

    const tasks = await callProjectManagerAI({
      title: project.title,
      description: project.description,
      industry: project.industry || undefined,
    });

    // Create all tasks in a single transaction for atomicity
    const createdTasks = await prisma.$transaction(
      tasks.map((task) =>
        prisma.researchTask.create({
          data: {
            researchProjectId: research_project_id,
            taskId: task.task_id,
            taskName: task.task_name,
            assignedAgent: task.assigned_agent,
            status: 'pending',
          },
        }),
      ),
    );

    metrics.increment('pipeline_task_created_total', {}, createdTasks.length);
    metrics.observe('queue_job_duration_seconds', (Date.now() - startedAt) / 1000, {
      queue_name: 'research-submissions',
      status: 'success',
    });
    jobLogger.info('Created research tasks', { taskCount: createdTasks.length });
    await publishProgressUpdate(prisma, redisConnection, research_project_id);

    return {
      research_project_id,
      correlation_id,
      tasks: createdTasks.map((t) => ({
        task_id: t.id,
        task_row_id: t.id,
        taskId: t.taskId,
        assigned_agent: t.assignedAgent,
      })),
    };
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    metrics.increment('queue_job_failed_total', { queue_name: 'research-submissions' });
    jobLogger.error('Error processing submission', {
      error: error instanceof Error ? error : new Error(errorMsg),
    });

    if (isFinalBullMqAttempt(job)) {
      // Only terminally fail the project after BullMQ has exhausted submission attempts.
      const failed = await transitionProject(prisma, research_project_id, 'processing', 'failed');
      if (failed.transitioned) {
        await publishProgressUpdate(prisma, redisConnection, research_project_id);
      }
    } else {
      jobLogger.warn('Submission attempt failed; leaving project processing for BullMQ retry', {
        attemptsMade: job.attemptsMade ?? 0,
        attempts: job.opts.attempts ?? 1,
      });
    }

    throw error;
  }
}
