import { config } from 'dotenv';
import { resolve } from 'path';
import { Worker, Queue } from 'bullmq';

config({ path: resolve(__dirname, '../../.env') });
import { createConnection } from '@workers/shared/redis';
import { processSubmission } from './processors/submission.processor';
import { processTask } from './processors/task.processor';
import { processSynthesis } from './processors/synthesis.processor';
import { processRefinement } from './processors/refinement.processor';
import { processWatchdog } from './processors/watchdog.processor';

const connection = createConnection();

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
console.log(
  `[Worker Config] Gemini tier: ${detectedTier}, Concurrency: tasks=${concurrency.tasks}, submissions=${concurrency.submissions}, synthesis=${concurrency.synthesis}`,
);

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

const submissionsWorker = new Worker(
  'research-submissions',
  async (job) => {
    console.log(`[Submissions Worker] Processing job ${job.id}`);
    const result = await processSubmission(job);

    if (result.tasks && result.tasks.length > 0) {
      const failedEnqueues: Array<{ taskId: string; error: Error }> = [];

      for (const task of result.tasks) {
        try {
          await tasksQueue.add(
            'process-task',
            {
              job_id: `task-${task.task_row_id}`,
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
        console.warn(
          `[Submissions Worker] ${failedEnqueues.length}/${result.tasks.length} tasks failed to enqueue, retrying...`,
        );

        for (const failed of failedEnqueues) {
          const task = result.tasks.find((t) => t.task_row_id === failed.taskId);
          if (!task) continue;

          try {
            await tasksQueue.add(
              'process-task',
              {
                job_id: `task-${task.task_row_id}`,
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
            console.error(
              `[Submissions Worker] Task ${task.task_row_id} enqueue failed after retry:`,
              retryErr instanceof Error ? retryErr.message : retryErr,
            );
          }
        }
      }

      console.log(
        `[Submissions Worker] Enqueued ${result.tasks.length} tasks (attempts=${TASK_JOB_ATTEMPTS}, backoff=${TASK_JOB_BACKOFF_DELAY_MS}ms)`,
      );
    }

    return result;
  },
  {
    connection,
    concurrency: concurrency.submissions,
  },
);

// ---------------------------------------------------------------------------
// Tasks Worker — stalled job detection enabled for crash recovery
// ---------------------------------------------------------------------------

const tasksWorker = new Worker(
  'research-tasks',
  async (job) => {
    console.log(
      `[Tasks Worker] Processing job ${job.id} (attempt ${job.attemptsMade + 1}/${job.opts.attempts ?? 1})`,
    );
    return await processTask(job);
  },
  {
    connection,
    concurrency: concurrency.tasks,
    lockDuration: 10 * 60 * 1000,
    stalledInterval: 30_000,
    maxStalledCount: 2,
  },
);

// ---------------------------------------------------------------------------
// Synthesis Worker
// ---------------------------------------------------------------------------

const synthesisWorker = new Worker(
  'research-synthesis',
  async (job) => {
    console.log(`[Synthesis Worker] Processing job ${job.id}`);
    return await processSynthesis(job);
  },
  {
    connection,
    concurrency: concurrency.synthesis,
    lockDuration: 10 * 60 * 1000,
  },
);

// ---------------------------------------------------------------------------
// Refinements Worker
// ---------------------------------------------------------------------------

const refinementsWorker = new Worker(
  'research-refinements',
  async (job) => {
    console.log(`[Refinements Worker] Processing job ${job.id}`);
    return await processRefinement(job);
  },
  {
    connection,
    concurrency: 1,
  },
);

// ---------------------------------------------------------------------------
// Pipeline Watchdog — safety net for stuck projects
// ---------------------------------------------------------------------------

const WATCHDOG_INTERVAL_MS = parseInt(
  process.env.WATCHDOG_INTERVAL_MS || String(5 * 60 * 1000),
  10,
);

const watchdogQueue = new Queue('pipeline-watchdog', { connection });

// Register the repeatable watchdog job (idempotent — BullMQ deduplicates by repeat key)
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
    console.error('[Watchdog] Failed to register repeatable job:', err),
  );

const watchdogWorker = new Worker(
  'pipeline-watchdog',
  async (job) => {
    return await processWatchdog(job);
  },
  {
    connection,
    concurrency: 1,
  },
);

// ---------------------------------------------------------------------------
// Event handlers
// ---------------------------------------------------------------------------

submissionsWorker.on('completed', (job) => {
  console.log(`[Submissions Worker] Job ${job.id} completed`);
});
submissionsWorker.on('failed', (job, err) => {
  console.error(`[Submissions Worker] Job ${job?.id} failed:`, err.message);
});

tasksWorker.on('completed', (job) => {
  console.log(`[Tasks Worker] Job ${job.id} completed`);
});
tasksWorker.on('failed', (job, err) => {
  const willRetry =
    job && job.opts.attempts
      ? job.attemptsMade < job.opts.attempts - 1
      : false;
  console.error(
    `[Tasks Worker] Job ${job?.id} failed (attempt ${(job?.attemptsMade ?? 0) + 1}, willRetry=${willRetry}):`,
    err.message,
  );
});
tasksWorker.on('stalled', (jobId) => {
  console.warn(`[Tasks Worker] Job ${jobId} stalled — worker crash suspected`);
});

synthesisWorker.on('completed', (job) => {
  console.log(`[Synthesis Worker] Job ${job.id} completed`);
});
synthesisWorker.on('failed', (job, err) => {
  console.error(`[Synthesis Worker] Job ${job?.id} failed:`, err.message);
});

refinementsWorker.on('completed', (job) => {
  console.log(`[Refinements Worker] Job ${job.id} completed`);
});
refinementsWorker.on('failed', (job, err) => {
  console.error(`[Refinements Worker] Job ${job?.id} failed:`, err.message);
});

watchdogWorker.on('completed', (_job, result) => {
  if (result && (result.stuckProjects > 0 || result.stuckReportVersions > 0)) {
    console.log(
      `[Watchdog] Scan complete: ${result.stuckProjects} projects, ${result.stuckReportVersions} versions resolved`,
    );
  }
});
watchdogWorker.on('failed', (_job, err) => {
  console.error(`[Watchdog] Scan failed:`, err.message);
});

// ---------------------------------------------------------------------------
// Graceful shutdown
// ---------------------------------------------------------------------------

const allWorkers = [submissionsWorker, tasksWorker, synthesisWorker, refinementsWorker, watchdogWorker];

async function gracefulShutdown(signal: string): Promise<void> {
  console.log(`[Worker] ${signal} received, shutting down gracefully...`);
  await Promise.allSettled(allWorkers.map((w) => w.close()));
  console.log(`[Worker] All workers closed.`);
  process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

console.log('Research workers started:');
console.log('  - Submissions worker (research-submissions)');
console.log(`  - Tasks worker (research-tasks) [retries=${TASK_JOB_ATTEMPTS}, stalled=30s]`);
console.log('  - Synthesis worker (research-synthesis)');
console.log('  - Refinements worker (research-refinements)');
console.log(`  - Watchdog (pipeline-watchdog) [interval=${WATCHDOG_INTERVAL_MS / 1000}s]`);
