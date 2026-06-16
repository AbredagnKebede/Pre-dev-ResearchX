import { config } from 'dotenv';

import { resolve } from 'path';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { LLMBudgetExceededError } from '@backend/modules/ai/llm/errors/llm.errors';
import {
  filterCoverageTagsByTier,
  resolveTierFromSubscriptions,
  routeAgentForTier,
} from '@backend/modules/ai/entitlements/agent-entitlements';
import { QUEUE_NAMES } from '@backend/common/queues/queue-names';
import {
  buildQueueOutboxPayload,
  createQueueOutboxEvents,
} from '@backend/common/outbox/outbox-events';
import { callProjectManagerAI } from '@backend/modules/ai/clients/project-manager-client';
import { getWorkerPrisma, getWorkerRedisConnection } from '@workers/shared/dependencies';
import { FLAGS } from '@workers/shared/feature-flags';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { publishProgressUpdate } from '@workers/shared/progress';
import { SubmissionJobPayloadSchema } from '@workers/shared/schemas/job-payload.schemas';
import {
  claimWorkflowStep,
  ensureWorkflowSteps,
  MAX_TASK_ATTEMPTS,
  transitionProject,
  transitionWorkflowStep,
  WORKFLOW_STEP_TYPES,
} from '@workers/shared/state-machine';
import { runWithWorkflowStepHeartbeat } from '@workers/shared/workflow-step-heartbeat';
import { Job } from 'bullmq';

import { getTierQueuePriority, normalizeResearchTier } from '../queue-priority';

const prisma = getWorkerPrisma();
const redisConnection = getWorkerRedisConnection();
const logger = createLogger('submission-processor');

function workflowStepsEnabled(): boolean {
  return FLAGS.WORKFLOW_SHADOW || FLAGS.WORKFLOW_CUTOVER;
}

async function claimSubmissionStep(args: {
  researchProjectId: string;
  correlationId?: string;
  jobId: string;
  maxAttempts: number;
  jobLogger: ReturnType<typeof logger.child>;
}): Promise<boolean> {
  if (!workflowStepsEnabled()) return true;

  try {
    const claim = await claimWorkflowStep(prisma as any, {
      researchProjectId: args.researchProjectId,
      stepType: WORKFLOW_STEP_TYPES.SUBMISSION,
      stepKey: args.researchProjectId,
      jobId: args.jobId,
      maxAttempts: args.maxAttempts,
      correlationId: args.correlationId,
      phase: 'submitted',
    });
    metrics.increment('workflow_step_claim_total', {
      step_type: WORKFLOW_STEP_TYPES.SUBMISSION,
      claimed: String(claim.claimed),
      mode: FLAGS.WORKFLOW_CUTOVER ? 'cutover' : 'shadow',
    });

    if (!claim.claimed && FLAGS.WORKFLOW_CUTOVER) {
      args.jobLogger.info('Skipping submission because workflow step is not claimable', {
        reason: claim.reason,
        status: claim.status,
      });
      return false;
    }
  } catch (error) {
    metrics.increment('workflow_step_shadow_error_total', {
      step_type: WORKFLOW_STEP_TYPES.SUBMISSION,
    });
    if (FLAGS.WORKFLOW_CUTOVER) throw error;
    args.jobLogger.warn('Workflow submission step shadow write failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return true;
}

async function transitionSubmissionStep(args: {
  researchProjectId: string;
  toStatus: 'completed' | 'failed' | 'pending';
  failureCode?: string;
  failureMessage?: string;
  jobLogger: ReturnType<typeof logger.child>;
}): Promise<void> {
  if (!workflowStepsEnabled()) return;

  try {
    await transitionWorkflowStep(
      prisma as any,
      args.researchProjectId,
      WORKFLOW_STEP_TYPES.SUBMISSION,
      args.researchProjectId,
      'processing',
      args.toStatus,
      {
        currentJobId: null,
        failureCode: args.failureCode,
        failureMessage: args.failureMessage,
        lastHeartbeatAt: new Date(),
      },
    );
  } catch (error) {
    metrics.increment('workflow_step_shadow_error_total', {
      step_type: WORKFLOW_STEP_TYPES.SUBMISSION,
    });
    if (FLAGS.WORKFLOW_CUTOVER) throw error;
    args.jobLogger.warn('Workflow submission step transition failed in shadow mode', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function isFinalBullMqAttempt(job: Job): boolean {
  const attempts = job.opts.attempts ?? 1;
  const currentAttempt = (job.attemptsMade ?? 0) + 1;
  return currentAttempt >= attempts;
}

function isBudgetExceededError(error: unknown): boolean {
  return (
    error instanceof LLMBudgetExceededError ||
    (error instanceof Error && error.name === 'LLMBudgetExceededError')
  );
}

function sanitizePmTaskForPersistence<
  T extends { assigned_agent: string; coverage_tags?: string[] },
>(task: T, ownerTier: string): T {
  const decision = routeAgentForTier(task.assigned_agent, ownerTier);
  if (decision.changed) {
    metrics.increment('pm_unauthorized_agent_total', {
      agent: decision.originalAgentId,
      replacement: decision.agentId,
      tier: ownerTier,
    });
  }

  return {
    ...task,
    assigned_agent: decision.agentId,
    coverage_tags: filterCoverageTagsByTier(task.coverage_tags, ownerTier),
  };
}

type PendingTaskForOutbox = {
  id: string;
  taskId: string;
  taskName: string;
  assignedAgent: string;
};

async function createTaskOutboxEvents(args: {
  tasks: PendingTaskForOutbox[];
  researchProjectId: string;
  correlationId?: string;
  ownerId?: string;
  ownerTier?: string;
}): Promise<void> {
  const ownerTier = normalizeResearchTier(args.ownerTier);
  const taskPriority = getTierQueuePriority(ownerTier);
  await createQueueOutboxEvents(
    prisma as any,
    args.tasks.map((task) => ({
      idempotencyKey: `task-${task.id}`,
      aggregateType: 'research_task',
      aggregateId: task.id,
      metadata: {
        correlation_id: args.correlationId,
        owner_id: args.ownerId,
        owner_tier: ownerTier,
      },
      payload: buildQueueOutboxPayload(
        QUEUE_NAMES.RESEARCH_TASKS,
        'process-task',
        {
          job_id: `task-${task.id}`,
          correlation_id: args.correlationId,
          research_project_id: args.researchProjectId,
          task_row_id: task.id,
          task_id: task.taskId,
          task_name: task.taskName,
          assigned_agent: task.assignedAgent,
          tenant_id: args.ownerId,
          tenant_tier: ownerTier,
          queue_priority: taskPriority,
        },
        {
          jobId: `task-${task.id}`,
          attempts: parseInt(process.env.TASK_JOB_ATTEMPTS || '3', 10),
          backoff: {
            type: 'exponential',
            delay: parseInt(process.env.TASK_JOB_BACKOFF_DELAY_MS || '30000', 10),
          },
          priority: taskPriority,
          removeOnComplete: { count: 50 },
          removeOnFail: process.env.RESILIENCE_V1_DEAD_LETTER === 'true' ? false : { count: 200 },
        },
      ),
    })),
  );
}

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
  const { correlation_id, research_project_id } = payload;
  const jobLogger = logger.child({
    correlationId: correlation_id,
    researchProjectId: research_project_id,
    jobId: String(job.id ?? payload.job_id ?? ''),
  });

  jobLogger.info('Processing research submission');

  const submissionWorkflowClaimed = await claimSubmissionStep({
    researchProjectId: research_project_id,
    correlationId: correlation_id,
    jobId: String(job.id ?? payload.job_id ?? `submission-${research_project_id}`),
    maxAttempts: job.opts.attempts ?? 2,
    jobLogger,
  });
  if (!submissionWorkflowClaimed) {
    return { research_project_id, correlation_id, tasks: [], status: 'workflow_step_not_claimed' };
  }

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
      select: {
        status: true,
        ownerId: true,
        owner: {
          select: {
            subscriptions: {
              where: { status: { in: ['active', 'past_due', 'trial'] } },
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: { tier: true },
            },
          },
        },
      },
    });

    // If already processing or beyond, another worker handled it
    if (current?.status === 'processing' || current?.status === 'completed') {
      jobLogger.info('Project already moved past submission start', {
        currentStatus: current.status,
      });

      // Check if tasks already exist (idempotent: re-enqueue pending tasks only)
      const existingTasks = await prisma.researchTask.findMany({
        where: { researchProjectId: research_project_id },
        select: { id: true, taskId: true, taskName: true, assignedAgent: true, status: true },
      });

      if (existingTasks.length > 0) {
        const pendingTasks = existingTasks.filter((t) => t.status === 'pending');
        await createTaskOutboxEvents({
          tasks: pendingTasks,
          researchProjectId: research_project_id,
          correlationId: correlation_id,
          ownerId: current.ownerId,
          ownerTier: resolveTierFromSubscriptions(current.owner?.subscriptions),
        });
        return {
          research_project_id,
          correlation_id,
          owner_id: undefined,
          owner_tier: undefined,
          tasks: pendingTasks.map((t) => ({
            task_id: t.id,
            task_row_id: t.id,
            taskId: t.taskId,
            task_name: t.taskName,
            assigned_agent: t.assignedAgent,
          })),
        };
      }

      const isWatchdogZeroTaskRecovery =
        current.status === 'processing' &&
        payload.recovery_reason === 'processing_zero_tasks';

      if (
        current.status === 'processing' &&
        ((job.attemptsMade ?? 0) > 0 || isWatchdogZeroTaskRecovery)
      ) {
        jobLogger.info('Retrying submission after previous attempt failed before task creation', {
          attemptsMade: job.attemptsMade,
          recoveryReason: payload.recovery_reason,
        });
      } else {
        jobLogger.info('Skipping project in unexpected state', {
          currentStatus: current?.status,
        });
        return { research_project_id, correlation_id, owner_id: undefined, owner_tier: undefined, tasks: [] };
      }
    } else {
      jobLogger.info('Skipping project in unexpected state', {
        currentStatus: current?.status,
      });
      return { research_project_id, correlation_id, owner_id: undefined, owner_tier: undefined, tasks: [] };
    }
  }

  try {
    const startedAt = Date.now();
    const project = await prisma.researchProject.findUnique({
      where: { id: research_project_id },
      select: {
        id: true,
        ownerId: true,
        title: true,
        description: true,
        industry: true,
        implementationIntent: true,
        owner: {
          select: {
            subscriptions: {
              where: { status: { in: ['active', 'past_due', 'trial'] } },
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: { tier: true },
            },
          },
        },
      },
    });

    if (!project) {
      throw new Error(`Research project not found: ${research_project_id}`);
    }

    const ownerTier = resolveTierFromSubscriptions(project.owner?.subscriptions);
    const tasks = await runWithWorkflowStepHeartbeat({
      enabled: workflowStepsEnabled(),
      prisma,
      researchProjectId: research_project_id,
      stepType: WORKFLOW_STEP_TYPES.SUBMISSION,
      stepKey: 'initial',
      jobId: String(job.id ?? payload.job_id ?? `submission-${research_project_id}`),
      logger: jobLogger,
      operation: () =>
        callProjectManagerAI({
          researchProjectId: research_project_id,
          tenantId: project.ownerId,
          subscriptionTier: ownerTier,
          title: project.title,
          description: project.description,
          industry: project.industry || undefined,
          implementationIntent: project.implementationIntent || undefined,
        }),
    });
    const authorizedTasks = tasks.map((task) =>
      sanitizePmTaskForPersistence(task, ownerTier),
    );

    const createdTasks = await prisma.$transaction(async (tx) => {
      await tx.researchTask.createMany({
        data: authorizedTasks.map((task) => ({
          researchProjectId: research_project_id,
          taskId: task.task_id,
          taskName: task.task_name,
          assignedAgent: task.assigned_agent,
          status: 'pending' as const,
          // Step 11: persist coverage tags so per-section retry (Step 12)
          // and synthesis can target specific report sections.
          coverageTags: task.coverage_tags ?? [],
        })),
        skipDuplicates: true,
      });

      const pendingTasks = await tx.researchTask.findMany({
        where: {
          researchProjectId: research_project_id,
          refinementVersionId: null,
          status: 'pending',
        },
        select: { id: true, taskId: true, taskName: true, assignedAgent: true },
      });

      const ownerTierForQueue = normalizeResearchTier(ownerTier);
      const taskPriority = getTierQueuePriority(ownerTierForQueue);
      await createQueueOutboxEvents(
        tx as any,
        pendingTasks.map((task) => ({
          idempotencyKey: `task-${task.id}`,
          aggregateType: 'research_task',
          aggregateId: task.id,
          metadata: {
            correlation_id,
            owner_id: project.ownerId,
            owner_tier: ownerTierForQueue,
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
              tenant_id: project.ownerId,
              tenant_tier: ownerTierForQueue,
              queue_priority: taskPriority,
            },
            {
              jobId: `task-${task.id}`,
              attempts: parseInt(process.env.TASK_JOB_ATTEMPTS || '3', 10),
              backoff: {
                type: 'exponential',
                delay: parseInt(process.env.TASK_JOB_BACKOFF_DELAY_MS || '30000', 10),
              },
              priority: taskPriority,
              removeOnComplete: { count: 50 },
              removeOnFail: process.env.RESILIENCE_V1_DEAD_LETTER === 'true' ? false : { count: 200 },
            },
          ),
        })),
      );

      if (workflowStepsEnabled()) {
        await ensureWorkflowSteps(
          tx as any,
          pendingTasks.flatMap((task) => [
            {
              researchProjectId: research_project_id,
              stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
              stepKey: task.id,
              maxAttempts: MAX_TASK_ATTEMPTS,
              correlationId: correlation_id,
              phase: 'processing',
              metadata: {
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
              phase: 'processing',
              metadata: {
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
            phase: 'processing',
            totalTasks: pendingTasks.length,
          },
        });
      }

      return pendingTasks;
    });

    metrics.increment('pipeline_task_created_total', {}, createdTasks.length);
    metrics.observe('queue_job_duration_seconds', (Date.now() - startedAt) / 1000, {
      queue_name: 'research-submissions',
      status: 'success',
    });
    jobLogger.info('Created research tasks', { taskCount: createdTasks.length });
    await publishProgressUpdate(prisma, redisConnection, research_project_id);
    await transitionSubmissionStep({
      researchProjectId: research_project_id,
      toStatus: 'completed',
      jobLogger,
    });

    return {
      research_project_id,
      correlation_id,
      owner_id: project.ownerId,
      owner_tier: ownerTier,
      tasks: createdTasks.map((t) => ({
        task_id: t.id,
        task_row_id: t.id,
        taskId: t.taskId,
        task_name: t.taskName,
        assigned_agent: t.assignedAgent,
      })),
    };
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    metrics.increment('queue_job_failed_total', { queue_name: 'research-submissions' });
    jobLogger.error('Error processing submission', {
      error: error instanceof Error ? error : new Error(errorMsg),
    });

    if (isBudgetExceededError(error)) {
      job.discard?.();
      await prisma.researchProject.updateMany({
        where: { id: research_project_id, budgetExceededAt: null },
        data: { budgetExceededAt: new Date() },
      }).catch((updateError: unknown) =>
        jobLogger.warn('Failed to mark budgetExceededAt', {
          error: updateError instanceof Error ? updateError.message : String(updateError),
        }),
      );
      metrics.increment('budget_project_exhausted_total', {});

      const failed = await transitionProject(prisma, research_project_id, 'processing', 'failed');
      if (failed.transitioned) {
        await publishProgressUpdate(prisma, redisConnection, research_project_id);
      }
      await transitionSubmissionStep({
        researchProjectId: research_project_id,
        toStatus: 'failed',
        failureCode: 'budget_exceeded',
        failureMessage: errorMsg,
        jobLogger,
      });
      throw error;
    }

    if (isFinalBullMqAttempt(job)) {
      // Only terminally fail the project after BullMQ has exhausted submission attempts.
      const failed = await transitionProject(prisma, research_project_id, 'processing', 'failed');
      if (failed.transitioned) {
        await publishProgressUpdate(prisma, redisConnection, research_project_id);
      }
      await transitionSubmissionStep({
        researchProjectId: research_project_id,
        toStatus: 'failed',
        failureCode: 'submission_failed',
        failureMessage: errorMsg,
        jobLogger,
      });
    } else {
      await transitionSubmissionStep({
        researchProjectId: research_project_id,
        toStatus: 'pending',
        failureCode: 'submission_retry',
        failureMessage: errorMsg,
        jobLogger,
      });
      jobLogger.warn('Submission attempt failed; leaving project processing for BullMQ retry', {
        attemptsMade: job.attemptsMade ?? 0,
        attempts: job.opts.attempts ?? 1,
      });
    }

    throw error;
  }
}
