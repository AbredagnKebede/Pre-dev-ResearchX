// Load .env FIRST before any other imports that might need it
import { config } from 'dotenv';
import { resolve } from 'path';

// Load .env from root directory (when running from workers/research-worker, cwd is workers/research-worker)
// Root .env is 2 levels up: ../../.env
const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');

// Try root first, then local
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';
// Import from backend using path alias
import { callProjectManagerAI } from '@backend/modules/ai/clients/project-manager-client';
import { createConnection } from '@workers/shared/redis';
import { publishProgressUpdate } from '@workers/shared/progress';

const prisma = new PrismaClient();
const redisConnection = createConnection();

/**
 * Process research submission job
 * - Update status to 'processing'
 * - Call Mock Project Manager AI
 * - Create research_tasks records
 * - Enqueue jobs to 'research-tasks' queue
 */
export async function processSubmission(job: Job) {
  const { research_project_id } = job.data;

  console.log(`[Submission Processor] Processing research project: ${research_project_id}`);

  try {
    // Update status to 'processing'
    await prisma.researchProject.update({
      where: { id: research_project_id },
      data: { status: 'processing' },
    });

    // Get research project details
    const project = await prisma.researchProject.findUnique({
      where: { id: research_project_id },
    });

    if (!project) {
      throw new Error(`Research project not found: ${research_project_id}`);
    }

    // Call Project Manager AI Service (from backend) - returns task list
    const tasks = await callProjectManagerAI({
      title: project.title,
      description: project.description,
      industry: project.industry || undefined,
    });

    // Create research_tasks records
    const createdTasks = await Promise.all(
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

    // Enqueue jobs to 'research:tasks' queue
    // Note: We'll need to import Queue from bullmq in the main worker file
    // For now, return the task IDs so the main worker can enqueue them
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
    console.error(`[Submission Processor] Error processing submission:`, error);
    
    // Update status to 'failed'
    await prisma.researchProject.update({
      where: { id: research_project_id },
      data: { status: 'failed' },
    });

    throw error;
  }
}

