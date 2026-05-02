import { config } from 'dotenv';
import { resolve } from 'path';
import { Worker, Queue } from 'bullmq';

config({ path: resolve(__dirname, '../../.env') });
import {
  disconnectWorkerDependencies,
  getWorkerRedisConnection,
} from '@workers/shared/dependencies';
import { startWorkerHealthServer } from '@workers/shared/health-server';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { processSubmission } from './processors/submission.processor';
import { processTask } from './processors/task.processor';
import { processSynthesis } from './processors/synthesis.processor';
import { processRefinement } from './processors/refinement.processor';
import { processWatchdog } from './processors/watchdog.processor';

const connection = getWorkerRedisConnection();
const logger = createLogger('research-worker');

type ResearchWorkerRole = 'submissions' | 'tasks' | 'synthesis' | 'refinements' | 'watchdog';

const ALL_WORKER_ROLES: ResearchWorkerRole[] = [
  'submissions',
  'tasks',
  'synthesis',
  'refinements',
  'watchdog',
];

function resolveEnabledWorkerRoles(): Set<ResearchWorkerRole> {
  const requested = (process.env.RESEARCH_WORKER_GROUP || 'all')
    .split(',')
    .map((role) => role.trim().toLowerCase())
    .filter(Boolean);

  if (requested.length === 0 || requested.includes('all')) {
    return new Set(ALL_WORKER_ROLES);
  }

  if (requested.includes('critical')) {
    return new Set(['submissions', 'tasks', 'synthesis']);
  }

  return new Set(
    requested.filter((role): role is ResearchWorkerRole =>
      ALL_WORKER_ROLES.includes(role as ResearchWorkerRole),
    ),
  );
}

const enabledWorkerRoles = resolveEnabledWorkerRoles();

function isWorkerEnabled(role: ResearchWorkerRole): boolean {
  return enabledWorkerRoles.has(role);
}

// ---------------------------------------------------------------------------
// Tier-based concurrency to prevent rate limit exhaustion
// ---------------------------------------------------------------------------

const geminiTier = process.env.GEMINI_TIER || 'free';
const geminiRpmLimit = parseInt(process.env.GEMINI_RPM_LIMIT || '0', 10);

let detectedTier = geminiTier;
if (geminiTier === 'free' && geminiRpmLimit > 0) {
  if (geminiRpmLimit >= 800) detectedTier = 'tier2';
  else if (geminiRpmLimit >= 240) detectedTier = 'tier1';
}

const getConcurrency = (tier: string) => {
  switch (tier) {
    case 'tier2':
      return { tasks: 5, submissions: 3, synthesis: 2 };
    case 'tier1':
      return { tasks: 2, submissions: 2, synthesis: 1 };
    case 'free':
    default:
      return { tasks: 1, submissions: 1, synthesis: 1 };
  }
};

const concurrency = getConcurrency(detectedTier);
logger.info('Worker concurrency configured', {
  geminiTier: detectedTier,
  concurrency,
});

// ---------------------------------------------------------------------------
// Retry configuration (env-overridable)
// ---------------------------------------------------------------------------

const TASK_JOB_ATTEMPTS = parseInt(process.env.TASK_JOB_ATTEMPTS || '3', 10);
const TASK_JOB_BACKOFF_DELAY_MS = parseInt(process.env.TASK_JOB_BACKOFF_DELAY_MS || '30000', 10);

// ---------------------------------------------------------------------------
// Queues for enqueueing downstream jobs
// ---------------------------------------------------------------------------

const tasksQueue = new Queue('research-tasks', { connection });

// ---------------------------------------------------------------------------
// Submissions Worker
// ---------------------------------------------------------------------------

const submissionsWorker = isWorkerEnabled('submissions')
  ? new Worker(
    'research-submissions',
    async (job) => {
    const jobLogger = logger.child({
      correlationId: job.data?.correlation_id,
      researchProjectId: job.data?.research_project_id,
      jobId: String(job.id ?? ''),
    });
    jobLogger.info('Processing submission job');
    const result = await processSubmission(job);

    if (result.tasks && result.tasks.length > 0) {
      const failedEnqueues: Array<{ taskId: string; error: Error }> = [];

      for (const task of result.tasks) {
        try {
          await tasksQueue.add(
            'process-task',
            {
              job_id: `task-${task.task_row_id}`,
              correlation_id: result.correlation_id,
              research_project_id: result.research_project_id,
              task_row_id: task.task_id,
              task_id: task.taskId,
              task_name: task.taskId,
              assigned_agent: task.assigned_agent,
            },
            {
              jobId: `task-${task.task_row_id}`,
              attempts: TASK_JOB_ATTEMPTS,
              backoff: {
                type: 'exponential',
                delay: TASK_JOB_BACKOFF_DELAY_MS,
              },
              removeOnComplete: { count: 50 },
              removeOnFail: { count: 200 },
            },
          );
        } catch (err) {
          failedEnqueues.push({
            taskId: task.task_row_id,
            error: err instanceof Error ? err : new Error(String(err)),
          });
        }
      }

      // Compensation: retry failed enqueues once before giving up
      if (failedEnqueues.length > 0) {
        jobLogger.warn('Some task jobs failed to enqueue, retrying once', {
          failedEnqueues: failedEnqueues.length,
          totalTasks: result.tasks.length,
        });

        for (const failed of failedEnqueues) {
          const task = result.tasks.find((t) => t.task_row_id === failed.taskId);
          if (!task) continue;

          try {
            await tasksQueue.add(
              'process-task',
              {
                job_id: `task-${task.task_row_id}`,
                correlation_id: result.correlation_id,
                research_project_id: result.research_project_id,
                task_row_id: task.task_id,
                task_id: task.taskId,
                task_name: task.taskId,
                assigned_agent: task.assigned_agent,
              },
              {
                jobId: `task-${task.task_row_id}`,
                attempts: TASK_JOB_ATTEMPTS,
                backoff: {
                  type: 'exponential',
                  delay: TASK_JOB_BACKOFF_DELAY_MS,
                },
                removeOnComplete: { count: 50 },
                removeOnFail: { count: 200 },
              },
            );
          } catch (retryErr) {
            // Enqueue failed twice — this is a serious Redis/queue issue.
            // The watchdog will eventually catch the stuck project.
            jobLogger.error('Task enqueue failed after retry', {
              taskId: task.task_row_id,
              error: retryErr instanceof Error ? retryErr : new Error(String(retryErr)),
            });
          }
        }
      }

      metrics.increment('queue_jobs_enqueued_total', {
        queue_name: 'research-tasks',
      }, result.tasks.length);
      jobLogger.info('Enqueued task jobs', {
        taskCount: result.tasks.length,
        attempts: TASK_JOB_ATTEMPTS,
        backoffDelayMs: TASK_JOB_BACKOFF_DELAY_MS,
      });
    }

    return result;
    },
    {
      connection,
      concurrency: concurrency.submissions,
    },
  )
  : null;

// ---------------------------------------------------------------------------
// Tasks Worker — stalled job detection enabled for crash recovery
// ---------------------------------------------------------------------------

const tasksWorker = isWorkerEnabled('tasks')
  ? new Worker(
    'research-tasks',
    async (job) => {
    logger.child({
      correlationId: job.data?.correlation_id,
      researchProjectId: job.data?.research_project_id,
      taskId: job.data?.task_id,
      jobId: String(job.id ?? ''),
    }).info('Processing task job', {
      attempt: job.attemptsMade + 1,
      maxAttempts: job.opts.attempts ?? 1,
    });
    return await processTask(job);
    },
    {
      connection,
      concurrency: concurrency.tasks,
      lockDuration: 10 * 60 * 1000,
      stalledInterval: 30_000,
      maxStalledCount: 2,
    },
  )
  : null;

// ---------------------------------------------------------------------------
// Synthesis Worker
// ---------------------------------------------------------------------------

const synthesisWorker = isWorkerEnabled('synthesis')
  ? new Worker(
    'research-synthesis',
    async (job) => {
    logger.child({
      correlationId: job.data?.correlation_id,
      researchProjectId: job.data?.research_project_id,
      jobId: String(job.id ?? ''),
    }).info('Processing synthesis job');
    return await processSynthesis(job);
    },
    {
      connection,
      concurrency: concurrency.synthesis,
      lockDuration: 10 * 60 * 1000,
    },
  )
  : null;

// ---------------------------------------------------------------------------
// Refinements Worker
// ---------------------------------------------------------------------------

const refinementsWorker = isWorkerEnabled('refinements')
  ? new Worker(
    'research-refinements',
    async (job) => {
    logger.child({
      correlationId: job.data?.correlation_id,
      researchProjectId: job.data?.research_project_id,
      jobId: String(job.id ?? ''),
    }).info('Processing refinement job');
    return await processRefinement(job);
    },
    {
      connection,
      concurrency: 1,
    },
  )
  : null;

// ---------------------------------------------------------------------------
// Pipeline Watchdog — safety net for stuck projects
// ---------------------------------------------------------------------------

const WATCHDOG_INTERVAL_MS = parseInt(
  process.env.WATCHDOG_INTERVAL_MS || String(5 * 60 * 1000),
  10,
);

const watchdogQueue = new Queue('pipeline-watchdog', { connection });

// Register the repeatable watchdog job (idempotent — BullMQ deduplicates by repeat key)
if (isWorkerEnabled('watchdog')) {
  watchdogQueue
    .add(
      'check-stuck',
      {},
      {
        repeat: { every: WATCHDOG_INTERVAL_MS },
        removeOnComplete: { count: 10 },
        removeOnFail: { count: 20 },
      },
    )
    .catch((err) =>
      logger.error('Failed to register repeatable watchdog job', {
        error: err instanceof Error ? err : new Error(String(err)),
      }),
    );
}

const watchdogWorker = isWorkerEnabled('watchdog')
  ? new Worker(
    'pipeline-watchdog',
    async (job) => {
      return await processWatchdog(job);
    },
    {
      connection,
      concurrency: 1,
    },
  )
  : null;

// ---------------------------------------------------------------------------
// Event handlers
// ---------------------------------------------------------------------------

function registerWorkerEvents(worker: Worker, queueName: string): void {
  worker.on('completed', (job) => {
    const durationSeconds = Math.max((Date.now() - job.timestamp) / 1000, 0);
    metrics.observe('queue_job_duration_seconds', durationSeconds, {
      queue_name: queueName,
      status: 'success',
    });
    logger.info('Job completed', {
      queueName,
      jobId: String(job.id ?? ''),
      attemptsMade: job.attemptsMade,
      durationSeconds,
    });
  });

  worker.on('failed', (job, err) => {
    const attempts = job?.opts.attempts ?? 1;
    const attemptsMade = job?.attemptsMade ?? 0;
    const willRetry = attemptsMade < attempts;

    metrics.increment('queue_job_failed_total', { queue_name: queueName });
    if (willRetry) {
      metrics.increment('queue_job_retries_total', { queue_name: queueName });
    }

    logger.error('Job failed', {
      queueName,
      jobId: String(job?.id ?? ''),
      attemptsMade,
      attempts,
      willRetry,
      error: err,
    });
  });

  worker.on('stalled', (jobId) => {
    metrics.increment('queue_stalled_jobs_total', { queue_name: queueName });
    logger.warn('Job stalled', {
      queueName,
      jobId: String(jobId),
    });
  });
}

if (submissionsWorker) registerWorkerEvents(submissionsWorker, 'research-submissions');
if (tasksWorker) registerWorkerEvents(tasksWorker, 'research-tasks');
if (synthesisWorker) registerWorkerEvents(synthesisWorker, 'research-synthesis');
if (refinementsWorker) registerWorkerEvents(refinementsWorker, 'research-refinements');
if (watchdogWorker) registerWorkerEvents(watchdogWorker, 'pipeline-watchdog');

// ---------------------------------------------------------------------------
// Graceful shutdown
// ---------------------------------------------------------------------------

const allWorkers = [
  submissionsWorker,
  tasksWorker,
  synthesisWorker,
  refinementsWorker,
  watchdogWorker,
].filter((worker): worker is Worker => Boolean(worker));
const allQueues = [tasksQueue, watchdogQueue];

if (allWorkers.length === 0) {
  logger.error('No research worker roles enabled', {
    requestedGroup: process.env.RESEARCH_WORKER_GROUP,
  });
  process.exit(1);
}
const healthServer = startWorkerHealthServer({
  port: parseInt(process.env.RESEARCH_WORKER_HEALTH_PORT || '9101', 10),
  workers: allWorkers,
  logger,
});

async function gracefulShutdown(signal: string): Promise<void> {
  logger.info('Graceful shutdown started', { signal });
  await Promise.allSettled(allWorkers.map((w) => w.close()));
  await Promise.allSettled(allQueues.map((q) => q.close()));
  await new Promise<void>((resolveServer) => healthServer.close(() => resolveServer()));
  await disconnectWorkerDependencies();
  logger.info('Graceful shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

logger.info('Research workers started', {
  enabledWorkerRoles: Array.from(enabledWorkerRoles),
  taskJobAttempts: TASK_JOB_ATTEMPTS,
  watchdogIntervalSeconds: WATCHDOG_INTERVAL_MS / 1000,
});
