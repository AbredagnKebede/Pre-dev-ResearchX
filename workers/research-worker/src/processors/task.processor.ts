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
import { Queue } from 'bullmq';
import { callExpertAgent } from '@backend/modules/ai/clients/expert-agent-client';
import { createConnection } from '@workers/shared/redis';
import { publishProgressUpdate } from '@workers/shared/progress';

const prisma = new PrismaClient();

const redisConnection = createConnection();

const synthesisQueue = new Queue('research-synthesis', {
  connection: redisConnection,
});

const SYNTHESIS_ATTEMPTS = parseInt(process.env.SYNTHESIS_JOB_ATTEMPTS || '3', 10);
const SYNTHESIS_BACKOFF_DELAY_MS = parseInt(process.env.SYNTHESIS_BACKOFF_DELAY_MS || '30000', 10);

/**
 * Process research task job
 * - Call Expert Agent Service (backend client)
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

    await publishProgressUpdate(prisma, redisConnection, research_project_id);

    // Call Expert Agent Service (from backend) - returns structured output + success metadata
    const startTime = Date.now();
    const agentResult = await callExpertAgent({
      task_id: task_id,
      task_name: task.taskName,
      assigned_agent: assigned_agent,
      research_project_id: research_project_id,
    });

    const executionTimeMs = Date.now() - startTime;
    const isSuccess = agentResult.success === true;

    // Update task with results (success/failure is explicit; do not mark "completed" on error payloads)
    await prisma.researchTask.update({
      where: { id: task_row_id },
      data: {
        status: isSuccess ? 'completed' : 'failed',
        completedAt: new Date(),
        executionTimeMs,
        resultData: agentResult.result_data,
        markdownReport: agentResult.markdown_report,
        errorMessage: isSuccess
          ? null
          : agentResult.error?.message || 'Agent execution failed',
      },
    });

    await publishProgressUpdate(prisma, redisConnection, research_project_id);

    console.log(
      `[Task Processor] Task ${task_id} ${isSuccess ? 'completed' : 'failed'}`,
    );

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

    return {
      task_id,
      status: isSuccess ? 'completed' : 'failed',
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

    await publishProgressUpdate(prisma, redisConnection, research_project_id);

    throw error;
  }
}

