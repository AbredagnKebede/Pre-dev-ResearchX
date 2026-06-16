import { config } from 'dotenv';

import { resolve } from 'path';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import {
  buildQueueOutboxPayload,
  createQueueOutboxEvents,
} from '@backend/common/outbox/outbox-events';
import { QUEUE_NAMES } from '@backend/common/queues/queue-names';
import { getWorkerPrisma } from '@workers/shared/dependencies';
import { FLAGS } from '@workers/shared/feature-flags';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { RefinementJobPayloadSchema } from '@workers/shared/schemas/job-payload.schemas';
import {
  ensureWorkflowSteps,
  MAX_TASK_ATTEMPTS,
  transitionProject,
  transitionReportVersion,
  WORKFLOW_STEP_TYPES,
} from '@workers/shared/state-machine';
import { Job } from 'bullmq';

const prisma = getWorkerPrisma();
const logger = createLogger('refinement-processor');

const TASK_JOB_ATTEMPTS = parseInt(process.env.TASK_JOB_ATTEMPTS || '3', 10);
const TASK_JOB_BACKOFF_DELAY_MS = parseInt(process.env.TASK_JOB_BACKOFF_DELAY_MS || '30000', 10);

function workflowStepsEnabled(): boolean {
  return FLAGS.WORKFLOW_SHADOW || FLAGS.WORKFLOW_CUTOVER;
}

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
    correlation_id,
    research_project_id,
    report_version_id,
    base_report_version_id,
    affected_tasks,
  } = payload;
  const jobLogger = logger.child({
    correlationId: correlation_id,
    researchProjectId: research_project_id,
    jobId: String(job.id ?? payload.job_id ?? ''),
  });

  jobLogger.info('Processing refinement');

  try {
    const startedAt = Date.now();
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

    if (project.status === 'completed') {
      const transitioned = await transitionProject(
        prisma,
        research_project_id,
        'completed',
        'refining',
      );
      if (!transitioned.transitioned) {
        jobLogger.info('Project was not completed, skipping refinement');
        return { research_project_id, status: 'skipped' };
      }
    } else if (project.status !== 'refining') {
      jobLogger.info('Project is not refineable, skipping refinement', {
        projectStatus: project.status,
      });
      return { research_project_id, status: 'skipped' };
    }

    const createdTasks = await prisma.$transaction(async (tx) => {
      await tx.researchTask.createMany({
        data: affected_tasks.map((task: any) => ({
          researchProjectId: research_project_id,
          refinementVersionId: report_version_id,
          taskId: task.task_id,
          taskName: task.task_name,
          assignedAgent: task.assigned_agent,
          status: 'pending' as const,
        })),
        skipDuplicates: true,
      });

      // Fetch canonical rows so retries recreate missing outbox rows only for pending tasks.
      const pendingTasks = await tx.researchTask.findMany({
        where: {
          researchProjectId: research_project_id,
          refinementVersionId: report_version_id,
          status: 'pending',
        },
        select: { id: true, taskId: true, taskName: true, assignedAgent: true },
      });

      await createQueueOutboxEvents(
        tx as any,
        pendingTasks.map((task) => ({
          idempotencyKey: `task-${task.id}`,
          aggregateType: 'research_task',
          aggregateId: task.id,
          metadata: {
            correlation_id,
            report_version_id,
          },
          payload: buildQueueOutboxPayload(
            QUEUE_NAMES.RESEARCH_TASKS,
            'process-task',
            {
              job_id: `task-${task.id}`,
              correlation_id,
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
          ),
        })),
      );

      if (workflowStepsEnabled()) {
        try {
          await ensureWorkflowSteps(
            tx as any,
            pendingTasks.flatMap((task) => [
              {
                researchProjectId: research_project_id,
                stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
                stepKey: task.id,
                maxAttempts: MAX_TASK_ATTEMPTS,
                correlationId: correlation_id,
                phase: 'refining',
                metadata: {
                  report_version_id,
                  task_id: task.taskId,
                  task_name: task.taskName,
                  assigned_agent: task.assignedAgent,
                },
              },
              {
                researchProjectId: research_project_id,
                stepType: WORKFLOW_STEP_TYPES.QUALITY_GATE,
                stepKey: task.id,
                maxAttempts: MAX_TASK_ATTEMPTS,
                correlationId: correlation_id,
                phase: 'refining',
                metadata: {
                  report_version_id,
                  task_id: task.taskId,
                  task_name: task.taskName,
                  assigned_agent: task.assignedAgent,
                },
              },
            ]),
          );
          await (tx as any).researchWorkflow.updateMany({
            where: { researchProjectId: research_project_id },
            data: {
              phase: 'refining',
              totalTasks: pendingTasks.length,
            },
          });
        } catch (error) {
          metrics.increment('workflow_step_shadow_error_total', {
            step_type: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
          });
          if (FLAGS.WORKFLOW_CUTOVER) throw error;
          jobLogger.warn('Workflow refinement task step shadow creation failed', {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      return pendingTasks;
    });

    jobLogger.info('Created refinement tasks', {
      reportVersionId: report_version_id,
      taskCount: createdTasks.length,
    });

    metrics.observe('queue_job_duration_seconds', (Date.now() - startedAt) / 1000, {
      queue_name: 'research-refinements',
      status: 'success',
    });
    jobLogger.info('Created outbox events for refinement tasks', {
      taskCount: createdTasks.length,
    });

    return {
      research_project_id,
      report_version_id,
      tasks_created: createdTasks.length,
      status: 'tasks_enqueued',
    };
  } catch (error) {
    metrics.increment('queue_job_failed_total', { queue_name: 'research-refinements' });
    jobLogger.error('Error processing refinement', {
      error: error instanceof Error ? error : new Error(String(error)),
    });

    // Fail the report version and project using guarded transitions
    await transitionReportVersion(prisma, report_version_id, 'generating', 'failed').catch(
      (e) => jobLogger.error('Failed to fail report version', { error: e }),
    );
    await transitionProject(prisma, research_project_id, 'refining', 'failed').catch(
      (e) => jobLogger.error('Failed to fail project', { error: e }),
    );

    throw error;
  }
}
