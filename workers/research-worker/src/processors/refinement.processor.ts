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
import { createConnection } from '@workers/shared/redis';
import { transitionProject, transitionReportVersion } from '@workers/shared/state-machine';
import { RefinementJobPayloadSchema } from '@workers/shared/schemas/job-payload.schemas';

const prisma = new PrismaClient();
const redisConnection = createConnection();

const tasksQueue = new Queue('research-tasks', { connection: redisConnection });

const TASK_JOB_ATTEMPTS = parseInt(process.env.TASK_JOB_ATTEMPTS || '3', 10);
const TASK_JOB_BACKOFF_DELAY_MS = parseInt(process.env.TASK_JOB_BACKOFF_DELAY_MS || '30000', 10);

/**
 * Thin refinement orchestrator — creates tasks and returns immediately.
 *
 * The polling pattern is eliminated. After creating tasks and enqueuing jobs,
 * control returns to BullMQ. The task processor's evaluateProjectState()
 * handles fan-in: when all refinement tasks complete, it enqueues synthesis
 * with the refinement context.
 */
export async function processRefinement(job: Job) {
  const payload = RefinementJobPayloadSchema.parse(job.data);
  const {
    research_project_id,
    report_version_id,
    base_report_version_id,
    affected_tasks,
  } = payload;

  console.log(`[Refinement Processor] Processing refinement for project ${research_project_id}`);

  try {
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

    // Guarded: completed → refining
    const transitioned = await transitionProject(
      prisma,
      research_project_id,
      'completed',
      'refining',
    );
    if (!transitioned.transitioned) {
      console.log(
        `[Refinement Processor] Project ${research_project_id} not in completed state, skipping`,
      );
      return { research_project_id, status: 'skipped' };
    }

    // Create all refinement task records in a single transaction
    const createdTasks = await prisma.$transaction(
      affected_tasks.map((task: any) =>
        prisma.researchTask.create({
          data: {
            researchProjectId: research_project_id,
            refinementVersionId: report_version_id,
            taskId: task.task_id,
            taskName: task.task_name,
            assignedAgent: task.assigned_agent,
            status: 'pending',
          },
        }),
      ),
    );

    console.log(
      `[Refinement Processor] Created ${createdTasks.length} refinement tasks (version=${report_version_id})`,
    );

    // Enqueue each task job with refinement context in payload
    for (const task of createdTasks) {
      await tasksQueue.add(
        'process-task',
        {
          job_id: `task-${task.id}`,
          research_project_id,
          task_row_id: task.id,
          task_id: task.taskId,
          task_name: task.taskName,
          assigned_agent: task.assignedAgent,
          refinement_version_id: report_version_id,
        },
        {
          jobId: `task-${task.id}`,
          attempts: TASK_JOB_ATTEMPTS,
          backoff: {
            type: 'exponential',
            delay: TASK_JOB_BACKOFF_DELAY_MS,
          },
          removeOnComplete: { count: 50 },
          removeOnFail: { count: 200 },
        },
      );
    }

    console.log(
      `[Refinement Processor] Enqueued ${createdTasks.length} tasks — returning immediately (fan-in handled by task processor)`,
    );

    return {
      research_project_id,
      report_version_id,
      tasks_created: createdTasks.length,
      status: 'tasks_enqueued',
    };
  } catch (error) {
    console.error(`[Refinement Processor] Error:`, error);

    // Fail the report version and project using guarded transitions
    await transitionReportVersion(prisma, report_version_id, 'generating', 'failed').catch(
      (e) => console.error(`[Refinement Processor] Failed to fail report version:`, e),
    );
    await transitionProject(prisma, research_project_id, 'refining', 'failed').catch(
      (e) => console.error(`[Refinement Processor] Failed to fail project:`, e),
    );

    throw error;
  }
}
