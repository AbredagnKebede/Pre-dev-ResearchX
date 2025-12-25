// Load .env FIRST before any other imports that might need it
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
import IORedis from 'ioredis';
import { Queue } from 'bullmq';
// Import from backend using path alias
import { callExpertAgent } from '@backend/modules/ai/clients/expert-agent-client';

const prisma = new PrismaClient();

// Create Redis connection for queue operations - use REDIS_URL if available
const redisUrl = process.env.REDIS_URL;
const redisConnection = redisUrl
  ? new IORedis(redisUrl, { maxRetriesPerRequest: null })
  : new IORedis({
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379', 10),
      password: process.env.BULLMQ_REDIS_PASSWORD || process.env.REDIS_PASSWORD,
      maxRetriesPerRequest: null,
    });

const synthesisQueue = new Queue('research-synthesis', {
  connection: redisConnection,
});

/**
 * Process research task job
 * - Call Mock Expert Agent
 * - Update research_tasks with result_data and markdown_report
 * - When all tasks complete, enqueue to 'research-synthesis'
 */
export async function processTask(job: Job) {
  const { research_project_id, task_row_id, task_id, assigned_agent } = job.data;

  console.log(`[Task Processor] Processing task ${task_id} for project ${research_project_id}`);

  try {
    // Update task status to 'processing'
    const task = await prisma.researchTask.update({
      where: { id: task_row_id },
      data: {
        status: 'processing',
        startedAt: new Date(),
      },
    });

    // Call Expert Agent Service (from backend) - returns structured output
    const startTime = Date.now();
    const mockResult = await callExpertAgent({
      task_id: task_id,
      task_name: task.taskName,
      assigned_agent: assigned_agent,
      research_project_id: research_project_id,
    });

    // Update task with results
    await prisma.researchTask.update({
      where: { id: task_row_id },
      data: {
        status: 'completed',
        completedAt: new Date(),
        executionTimeMs: Date.now() - startTime,
        resultData: mockResult.result_data,
        markdownReport: mockResult.markdown_report,
      },
    });

    console.log(`[Task Processor] Task ${task_id} completed`);

    // Check if all tasks are completed
    const allTasks = await prisma.researchTask.findMany({
      where: { researchProjectId: research_project_id },
    });

    const allCompleted = allTasks.every((t) => t.status === 'completed');
    const hasFailed = allTasks.some((t) => t.status === 'failed');

    if (allCompleted && !hasFailed) {
      console.log(`[Task Processor] All tasks completed, enqueuing synthesis for ${research_project_id}`);
      
      // Enqueue synthesis job
      await synthesisQueue.add(
        'synthesize-report',
        {
          job_id: `synthesis-${research_project_id}`,
          research_project_id,
          report_version_number: 1,
        },
        {
          jobId: `synthesis-${research_project_id}`,
        },
      );
    }

    return {
      task_id,
      status: 'completed',
      all_tasks_completed: allCompleted,
    };
  } catch (error) {
    console.error(`[Task Processor] Error processing task ${task_id}:`, error);

    // Update task status to 'failed'
    await prisma.researchTask.update({
      where: { id: task_row_id },
      data: {
        status: 'failed',
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      },
    });

    throw error;
  }
}

