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
//import { callExpertAgent } from '@backend/modules/ai/clients/expert-agent-client';
import { callIntegrationAIPartial } from '@backend/modules/ai/clients/integration-client';
import { createConnection } from '@workers/shared/redis';
import { v4 as uuidv4 } from 'uuid';

const prisma = new PrismaClient();

const redisConnection = createConnection();

const tasksQueue = new Queue('research-tasks', {
  connection: redisConnection,
});

const pdfQueue = new Queue('pdf-generation', {
  connection: redisConnection,
});

const embeddingsQueue = new Queue('embeddings-generate', {
  connection: redisConnection,
});

/**
 * Process refinement job
 * - Re-run affected agents
 * - Reuse cached tasks
 * - Call Integration AI with partial updates
 * - Cleanup old vectors
 * - Create new report version
 * - Enqueue PDF and embeddings generation
 */
export async function processRefinement(job: Job) {
  const {
    research_project_id,
    report_version_id,
    base_report_version_id,
    //sections,
    //instructions,
    affected_tasks,
  } = job.data;

  console.log(`[Refinement Processor] Processing refinement for project ${research_project_id}`);

  try {
    // 1. Load research project and base report version
    const project = await prisma.researchProject.findUnique({
      where: { id: research_project_id },
    });

    if (!project) {
      throw new Error(`Research project not found: ${research_project_id}`);
    }

    const baseVersion = await prisma.reportVersion.findUnique({
      where: { id: base_report_version_id },
    });

    if (!baseVersion) {
      throw new Error(`Base report version not found: ${base_report_version_id}`);
    }

    // 2. Get cached tasks (unchanged sections)
    const affectedTaskIds = affected_tasks.map((t: any) => t.original_task_id);
    const cachedTasks = await prisma.researchTask.findMany({
      where: {
        researchProjectId: research_project_id,
        status: 'completed',
        id: {
          notIn: affectedTaskIds,
        },
      },
      orderBy: {
        taskId: 'asc',
      },
    });

    console.log(`[Refinement Processor] Found ${cachedTasks.length} cached tasks to reuse`);

    // 3. Re-run affected agents
    // Create new research_tasks records for affected sections
    const newTaskRecords: any[] = [];
    const taskPromises: Promise<any>[] = [];

    for (const affectedTask of affected_tasks) {
      // Create new task record
      const newTask = await prisma.researchTask.create({
        data: {
          researchProjectId: research_project_id,
          taskId: affectedTask.task_id,
          taskName: affectedTask.task_name,
          assignedAgent: affectedTask.assigned_agent,
          status: 'pending',
        },
      });

      newTaskRecords.push(newTask);

      // Enqueue task to research-tasks queue
      const taskPromise = tasksQueue.add(
        'process-task',
        {
          job_id: uuidv4(),
          research_project_id,
          task_row_id: newTask.id,
          task_id: affectedTask.task_id,
          assigned_agent: affectedTask.assigned_agent,
        },
        {
          jobId: `task-${newTask.id}`,
        },
      );

      taskPromises.push(taskPromise);
    }

    await Promise.all(taskPromises);
    console.log(`[Refinement Processor] Enqueued ${newTaskRecords.length} tasks for re-execution`);

    // 4. Wait for all affected tasks to complete
    // Poll until all tasks are completed (with timeout)
    const maxWaitTime = 10 * 60 * 1000; // 10 minutes
    const pollInterval = 2000; // 2 seconds
    const startTime = Date.now();

    while (Date.now() - startTime < maxWaitTime) {
      const tasks = await prisma.researchTask.findMany({
        where: {
          id: {
            in: newTaskRecords.map((t) => t.id),
          },
        },
      });

      const allCompleted = tasks.every((t) => t.status === 'completed');
      const hasFailed = tasks.some((t) => t.status === 'failed');

      if (hasFailed) {
        throw new Error('One or more tasks failed during refinement');
      }

      if (allCompleted) {
        console.log(`[Refinement Processor] All affected tasks completed`);
        break;
      }

      // Wait before next poll
      await new Promise((resolve) => setTimeout(resolve, pollInterval));
    }

    // Check if we timed out
    const finalTasks = await prisma.researchTask.findMany({
      where: {
        id: {
          in: newTaskRecords.map((t) => t.id),
        },
      },
    });

    const stillPending = finalTasks.filter((t) => t.status !== 'completed' && t.status !== 'failed');
    if (stillPending.length > 0) {
      throw new Error(`Tasks did not complete in time: ${stillPending.map((t) => t.taskId).join(', ')}`);
    }

    // 5. Load updated task results
    const updatedTasks = await prisma.researchTask.findMany({
      where: {
        id: {
          in: newTaskRecords.map((t) => t.id),
        },
        status: 'completed',
      },
      orderBy: {
        taskId: 'asc',
      },
    });

    // 6. Convert to TaskData format for Integration AI
    const updatedTasksData = updatedTasks.map((task) => ({
      id: task.id,
      taskId: task.taskId,
      taskName: task.taskName,
      assignedAgent: task.assignedAgent,
      resultData: task.resultData,
      markdownReport: task.markdownReport || '',
    }));

    const cachedTasksData = cachedTasks.map((task) => ({
      id: task.id,
      taskId: task.taskId,
      taskName: task.taskName,
      assignedAgent: task.assignedAgent,
      resultData: task.resultData,
      markdownReport: task.markdownReport || '',
    }));

    // 7. Call Integration AI with partial updates
    console.log(`[Refinement Processor] Calling Integration AI for partial synthesis`);
    const combinedReport = await callIntegrationAIPartial(
      research_project_id,
      updatedTasksData,
      cachedTasksData,
    );

    // 8. Cleanup old vectors (don't fail if this fails)
    try {
      // Note: Pinecone cleanup would be done here, but we need the Pinecone client
      // For now, we'll just delete mrp_chunks
      await prisma.mrpChunk.deleteMany({
        where: {
          reportVersionId: base_report_version_id,
        },
      });
      console.log(`[Refinement Processor] Cleaned up old chunks for version ${baseVersion.versionNumber}`);
    } catch (error) {
      console.error(`[Refinement Processor] Warning: Failed to cleanup old vectors:`, error);
      // Continue - cleanup can be retried later
    }

    // 9. Update report version with synthesized content
    // Note: In a real system, we might store the markdown in a separate table
    // For now, we'll pass it to PDF generation
    await prisma.reportVersion.update({
      where: { id: report_version_id },
      data: {
        status: 'generating', // Will be updated to 'ready' after PDF generation
      },
    });

    // 10. Enqueue PDF generation
    await pdfQueue.add(
      'generate-pdf',
      {
        job_id: uuidv4(),
        research_project_id,
        report_version_id,
        markdown_content: combinedReport,
      },
      {
        jobId: `pdf-${research_project_id}-v${baseVersion.versionNumber + 1}`,
      },
    );

    // 11. Enqueue embeddings generation
    await embeddingsQueue.add(
      'generate-embeddings',
      {
        job_id: uuidv4(),
        research_project_id,
        report_version_id,
        chunking: {
          strategy: 'section',
          max_tokens: 1000,
          overlap_tokens: 50,
        },
      },
      {
        jobId: `embeddings-${research_project_id}-v${baseVersion.versionNumber + 1}`,
      },
    );

    // 12. Update research project status to 'completed'
    await prisma.researchProject.update({
      where: { id: research_project_id },
      data: {
        status: 'completed',
      },
    });

    console.log(`[Refinement Processor] Refinement completed successfully`);

    return {
      research_project_id,
      report_version_id,
      status: 'completed',
    };
  } catch (error) {
    console.error(`[Refinement Processor] Error processing refinement:`, error);

    // Update report version status to 'failed'
    try {
      await prisma.reportVersion.update({
        where: { id: report_version_id },
        data: {
          status: 'failed',
        },
      });
    } catch (updateError) {
      console.error(`[Refinement Processor] Failed to update report version status:`, updateError);
    }

    // Update research project status
    try {
      await prisma.researchProject.update({
        where: { id: research_project_id },
        data: {
          status: 'failed',
        },
      });
    } catch (updateError) {
      console.error(`[Refinement Processor] Failed to update research project status:`, updateError);
    }

    throw error;
  }
}

