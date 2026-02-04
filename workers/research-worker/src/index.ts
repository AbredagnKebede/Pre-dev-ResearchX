import { config } from 'dotenv';
import { resolve } from 'path';
import { Worker, Queue } from 'bullmq';

// Load .env from root directory (two levels up from workers/research-worker/src)
config({ path: resolve(__dirname, '../../.env') });
import { createConnection } from '@workers/shared/redis';
import { processSubmission } from './processors/submission.processor';
import { processTask } from './processors/task.processor';
import { processSynthesis } from './processors/synthesis.processor';
import { processRefinement } from './processors/refinement.processor';

const connection = createConnection();

// Determine Gemini tier and configure concurrency accordingly
// Tier-based concurrency prevents rate limit exhaustion
const geminiTier = process.env.GEMINI_TIER || 'free';
const geminiRpmLimit = parseInt(process.env.GEMINI_RPM_LIMIT || '0', 10);

// Auto-detect tier from RPM limit if tier not explicitly set
let detectedTier = geminiTier;
if (geminiTier === 'free' && geminiRpmLimit > 0) {
  if (geminiRpmLimit >= 800) detectedTier = 'tier2';
  else if (geminiRpmLimit >= 240) detectedTier = 'tier1';
}

// Configure concurrency based on tier
// Free tier: 1 concurrent task (4 RPM available, 1 call per task)
// Tier 1: 2 concurrent tasks (240 RPM available)
// Tier 2: 5+ concurrent tasks (800 RPM available)
const getConcurrency = (tier: string): { tasks: number; submissions: number; synthesis: number } => {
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
console.log(`[Worker Config] Gemini tier: ${detectedTier}, Concurrency: tasks=${concurrency.tasks}, submissions=${concurrency.submissions}, synthesis=${concurrency.synthesis}`);

// Create queues for enqueueing jobs
const tasksQueue = new Queue('research-tasks', { connection });

// Worker for research-submissions queue
const submissionsWorker = new Worker(
  'research-submissions',
  async (job) => {
    console.log(`[Submissions Worker] Processing job ${job.id}`);
    const result = await processSubmission(job);
    
    // Enqueue tasks to research-tasks queue
    if (result.tasks && result.tasks.length > 0) {
      for (const task of result.tasks) {
        await tasksQueue.add(
          'process-task',
          {
            job_id: `task-${task.task_row_id}`,
            research_project_id: result.research_project_id,
            task_row_id: task.task_id,
            task_id: task.taskId,
            assigned_agent: task.assigned_agent,
          },
          {
            jobId: `task-${task.task_row_id}`,
          },
        );
      }
      console.log(`[Submissions Worker] Enqueued ${result.tasks.length} tasks`);
    }
    
    return result;
  },
  {
    connection,
    concurrency: concurrency.submissions,
  },
);

// Worker for research-tasks queue
const tasksWorker = new Worker(
  'research-tasks',
  async (job) => {
    console.log(`[Tasks Worker] Processing job ${job.id}`);
    return await processTask(job);
  },
  {
    connection,
    concurrency: concurrency.tasks,
    lockDuration: 10 * 60 * 1000,
  },
);

// Worker for research-synthesis queue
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

// Worker for research-refinements queue
const refinementsWorker = new Worker(
  'research-refinements',
  async (job) => {
    console.log(`[Refinements Worker] Processing job ${job.id}`);
    return await processRefinement(job);
  },
  {
    connection,
    concurrency: 1, // Refinements are less frequent, process one at a time
  },
);

// Event handlers for submissions worker
submissionsWorker.on('completed', (job) => {
  console.log(`[Submissions Worker] Job ${job.id} completed`);
});

submissionsWorker.on('failed', (job, err) => {
  console.error(`[Submissions Worker] Job ${job?.id} failed:`, err);
});

// Event handlers for tasks worker
tasksWorker.on('completed', (job) => {
  console.log(`[Tasks Worker] Job ${job.id} completed`);
});

tasksWorker.on('failed', (job, err) => {
  console.error(`[Tasks Worker] Job ${job?.id} failed:`, err);
});

// Event handlers for synthesis worker
synthesisWorker.on('completed', (job) => {
  console.log(`[Synthesis Worker] Job ${job.id} completed`);
});

synthesisWorker.on('failed', (job, err) => {
  console.error(`[Synthesis Worker] Job ${job?.id} failed:`, err);
});

// Event handlers for refinements worker
refinementsWorker.on('completed', (job) => {
  console.log(`[Refinements Worker] Job ${job.id} completed`);
});

refinementsWorker.on('failed', (job, err) => {
  console.error(`[Refinements Worker] Job ${job?.id} failed:`, err);
});

console.log('Research workers started:');
console.log('  - Submissions worker (research-submissions)');
console.log('  - Tasks worker (research-tasks)');
console.log('  - Synthesis worker (research-synthesis)');
console.log('  - Refinements worker (research-refinements)');
