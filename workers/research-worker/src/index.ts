import { config } from 'dotenv';
import { resolve } from 'path';
import { Worker, Queue } from 'bullmq';

// Load .env from root directory (two levels up from workers/research-worker/src)
config({ path: resolve(__dirname, '../../.env') });
import { createConnection } from '@workers/shared/redis';
import { processSubmission } from './processors/submission.processor';
import { processTask } from './processors/task.processor';
import { processSynthesis } from './processors/synthesis.processor';

const connection = createConnection();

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
    concurrency: 3,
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
    concurrency: 5,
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
    concurrency: 2,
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

console.log('Research workers started:');
console.log('  - Submissions worker (research-submissions)');
console.log('  - Tasks worker (research-tasks)');
console.log('  - Synthesis worker (research-synthesis)');
