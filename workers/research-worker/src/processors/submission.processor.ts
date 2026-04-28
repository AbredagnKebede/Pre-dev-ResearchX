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
import { callProjectManagerAI } from '@backend/modules/ai/clients/project-manager-client';
import { createConnection } from '@workers/shared/redis';
import { publishProgressUpdate } from '@workers/shared/progress';
import { transitionProject } from '@workers/shared/state-machine';
import { SubmissionJobPayloadSchema } from '@workers/shared/schemas/job-payload.schemas';

const prisma = new PrismaClient();
const redisConnection = createConnection();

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
  const { research_project_id } = payload;

  console.log(`[Submission Processor] Processing research project: ${research_project_id}`);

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
      console.log(
        `[Submission Processor] Project ${research_project_id} already ${current.status}, checking for existing tasks`,
      );

      // Check if tasks already exist (idempotent: re-enqueue pending tasks only)
      const existingTasks = await prisma.researchTask.findMany({
        where: { researchProjectId: research_project_id },
        select: { id: true, taskId: true, assignedAgent: true, status: true },
      });

      if (existingTasks.length > 0) {
        const pendingTasks = existingTasks.filter((t) => t.status === 'pending');
        return {
          research_project_id,
          tasks: pendingTasks.map((t) => ({
            task_id: t.id,
            task_row_id: t.id,
            taskId: t.taskId,
            assigned_agent: t.assignedAgent,
          })),
        };
      }
    }

    console.log(
      `[Submission Processor] Project ${research_project_id} in unexpected state: ${current?.status}, skipping`,
    );
    return { research_project_id, tasks: [] };
  }

  try {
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

    console.log(`[Submission Processor] Created ${createdTasks.length} tasks`);
    await publishProgressUpdate(prisma, redisConnection, research_project_id);

    return {
      research_project_id,
      tasks: createdTasks.map((t) => ({
        task_id: t.id,
        task_row_id: t.id,
        taskId: t.taskId,
        assigned_agent: t.assignedAgent,
      })),
    };
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    console.error(`[Submission Processor] Error processing submission: ${errorMsg}`);

    // Transition to failed (guarded — won't corrupt if state already changed)
    const failed = await transitionProject(prisma, research_project_id, 'processing', 'failed');
    if (failed.transitioned) {
      await publishProgressUpdate(prisma, redisConnection, research_project_id);
    }

    throw error;
  }
}
