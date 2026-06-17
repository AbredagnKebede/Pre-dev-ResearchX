// Load .env FIRST before any other imports that might need it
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
  createQueueOutboxEvent,
} from '@backend/common/outbox/outbox-events';
import { QUEUE_NAMES } from '@backend/common/queues/queue-names';
import type { Prisma } from '@prisma/client';
import { getWorkerPrisma, getWorkerRedisConnection } from '@workers/shared/dependencies';
import {
  DynamicThresholdsService,
  type ReconcilerPhase,
} from '@workers/shared/dynamic-thresholds';
import { FLAGS } from '@workers/shared/feature-flags';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { publishProgressUpdate } from '@workers/shared/progress';
import {
  ensureWorkflowStep,
  transitionProject,
  transitionReportVersion,
  WORKFLOW_STEP_TYPES,
} from '@workers/shared/state-machine';
import { Job } from 'bullmq';

const prisma = getWorkerPrisma();
const redisConnection = getWorkerRedisConnection();
const logger = createLogger('watchdog-processor');

const SUBMISSION_JOB_ATTEMPTS = parseInt(process.env.SUBMISSION_JOB_ATTEMPTS || '2', 10);
const SYNTHESIS_ATTEMPTS = parseInt(process.env.SYNTHESIS_JOB_ATTEMPTS || '3', 10);
const TASK_JOB_ATTEMPTS = parseInt(process.env.TASK_JOB_ATTEMPTS || '3', 10);
const PDF_JOB_ATTEMPTS = parseInt(process.env.PDF_JOB_ATTEMPTS || '3', 10);
const RECOVERY_OUTBOX_BUCKET_MS =
  parseInt(process.env.WATCHDOG_RECOVERY_OUTBOX_BUCKET_MS || '300000', 10);

// Phase-specific thresholds — each phase has a realistic SLA.
// Processing: tasks are running (Gemini free tier: ~9 tasks × 30s + queue = 45 min)
// Synthesizing: Integration AI (4 LLM calls) = 15 min
// Rendering: Puppeteer PDF = 10 min
// Refining: same as initial processing
const STUCK_THRESHOLD_QUEUED_MS =
  parseInt(process.env.WATCHDOG_QUEUED_TIMEOUT_MIN || '10', 10) * 60 * 1000;
const STUCK_THRESHOLD_PROCESSING_MS =
  parseInt(process.env.WATCHDOG_PROCESSING_TIMEOUT_MIN || '45', 10) * 60 * 1000;
const STUCK_THRESHOLD_PROCESSING_ZERO_TASKS_MS =
  parseInt(process.env.WATCHDOG_PROCESSING_ZERO_TASKS_TIMEOUT_MIN || '10', 10) * 60 * 1000;
const STUCK_THRESHOLD_SYNTHESIZING_MS =
  parseInt(process.env.WATCHDOG_SYNTHESIZING_TIMEOUT_MIN || '15', 10) * 60 * 1000;
const STUCK_THRESHOLD_RENDERING_MS =
  parseInt(process.env.WATCHDOG_RENDERING_TIMEOUT_MIN || '10', 10) * 60 * 1000;
const STUCK_THRESHOLD_REFINING_MS =
  parseInt(process.env.WATCHDOG_REFINING_TIMEOUT_MIN || '45', 10) * 60 * 1000;
// report_version.generating = synthesis writing markdown (10 min SLA)
// report_version.pdf_pending = PDF job enqueued, waiting for worker (10 min SLA)
const STUCK_THRESHOLD_VERSION_GENERATING_MS =
  parseInt(process.env.WATCHDOG_GENERATING_TIMEOUT_MIN || '10', 10) * 60 * 1000;
const STUCK_THRESHOLD_VERSION_PDF_PENDING_MS =
  parseInt(process.env.WATCHDOG_PDF_PENDING_TIMEOUT_MIN || '10', 10) * 60 * 1000;

function recoveryOutboxKey(kind: string, logicalId: string, now = Date.now()): string {
  const bucket = Math.floor(now / RECOVERY_OUTBOX_BUCKET_MS);
  return `watchdog:${kind}:${logicalId}:${bucket}`;
}

function recoveryJobId(kind: string, logicalJobId: string, now = Date.now()): string {
  const bucket = Math.floor(now / RECOVERY_OUTBOX_BUCKET_MS);
  return `watchdog-${kind}-${logicalJobId}-${bucket}`;
}

function workflowStepsEnabled(): boolean {
  return FLAGS.WORKFLOW_SHADOW || FLAGS.WORKFLOW_CUTOVER;
}

async function ensureRecoveryWorkflowStep(args: {
  researchProjectId: string;
  stepType: typeof WORKFLOW_STEP_TYPES[keyof typeof WORKFLOW_STEP_TYPES];
  stepKey: string;
  maxAttempts: number;
  phase: string;
  metadata?: Prisma.InputJsonObject;
}): Promise<void> {
  if (!workflowStepsEnabled()) return;

  try {
    await ensureWorkflowStep(prisma as any, {
      researchProjectId: args.researchProjectId,
      stepType: args.stepType,
      stepKey: args.stepKey,
      maxAttempts: args.maxAttempts,
      phase: args.phase,
      metadata: args.metadata,
    });
  } catch (error) {
    metrics.increment('workflow_step_shadow_error_total', {
      step_type: args.stepType,
    });
    if (FLAGS.WORKFLOW_CUTOVER) throw error;
    logger.warn('Watchdog recovery workflow step shadow write failed', {
      researchProjectId: args.researchProjectId,
      stepType: args.stepType,
      stepKey: args.stepKey,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function hasActiveWorkflowStep(args: {
  researchProjectId: string;
  stepType: typeof WORKFLOW_STEP_TYPES[keyof typeof WORKFLOW_STEP_TYPES];
  stepKey?: string;
  staleAfterMs: number;
}): Promise<boolean> {
  if (!workflowStepsEnabled()) return false;

  try {
    const activeStep = await (prisma as any).workflowStep.findFirst({
      where: {
        workflow: { researchProjectId: args.researchProjectId },
        stepType: args.stepType,
        ...(args.stepKey ? { stepKey: args.stepKey } : {}),
        status: 'processing',
        lastHeartbeatAt: { gte: new Date(Date.now() - args.staleAfterMs) },
      },
      select: { id: true },
    });

    return !!activeStep;
  } catch (error) {
    metrics.increment('workflow_step_shadow_error_total', {
      step_type: args.stepType,
    });
    if (FLAGS.WORKFLOW_CUTOVER) throw error;
    logger.warn('Watchdog active workflow step lookup failed in shadow mode', {
      researchProjectId: args.researchProjectId,
      stepType: args.stepType,
      stepKey: args.stepKey,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

// Step 14 — dynamic thresholds. Lazily constructed so the watchdog still
// works in unit tests that mock the prisma/redis dependencies.
let dynamicThresholds: DynamicThresholdsService | null = null;

function getDynamicThresholds(): DynamicThresholdsService {
  if (!dynamicThresholds) {
    dynamicThresholds = new DynamicThresholdsService({
      prisma,
      redis: redisConnection as any,
    });
  }
  return dynamicThresholds;
}

/**
 * Resolve the active threshold for a project phase.
 * - When `RESILIENCE_V1_DYNAMIC_THRESHOLDS` is OFF, returns the static
 *   value passed in (preserving exact v0 behaviour).
 * - When ON, attempts to read the cached p95-based value. On any read
 *   error, falls back to the static value — failure mode is "behave like
 *   v0", never harder.
 */
async function resolveThresholdMs(
  phase: ReconcilerPhase,
  staticMs: number,
): Promise<number> {
  if (!FLAGS.DYNAMIC_THRESHOLDS) return staticMs;
  try {
    return await getDynamicThresholds().getThresholdMs(phase);
  } catch {
    return staticMs;
  }
}

interface WatchdogResult {
  stuckProjects: number;
  stuckReportVersions: number;
  recovered: number;
  details: Array<{
    entityType: string;
    entityId: string;
    previousStatus: string;
    stuckSinceMinutes: number;
    action: 'failed' | 'recovered';
  }>;
}

// Module-scoped dedup: the watchdog ticks every ~5 min; without this we would
// re-warn on the same terminal `failed` project on every tick indefinitely.
const loggedFailedPipelineIds = new Set<string>();

/** @internal Test-only reset for observation dedup state. */
export function resetFailedPipelineObservationForTests(): void {
  loggedFailedPipelineIds.clear();
}

async function observeFailedPipelines(
  jobLogger: ReturnType<typeof logger.child>,
): Promise<void> {
  const failedProjects = await prisma.researchProject.findMany({
    where: { status: 'failed' },
    select: { id: true, updatedAt: true, title: true },
    orderBy: { updatedAt: 'desc' },
    take: 50,
  });

  for (const project of failedProjects) {
    if (loggedFailedPipelineIds.has(project.id)) continue;
    loggedFailedPipelineIds.add(project.id);
    metrics.increment('pipeline_watchdog_failed_observed_total');
    jobLogger.warn('Watchdog observed failed pipeline', {
      researchProjectId: project.id,
      title: project.title,
      updatedAt: project.updatedAt,
    });
  }
}

/**
 * Pipeline watchdog — detects and fails stuck entities.
 *
 * Runs every 5 minutes as a repeatable BullMQ job. Catches any failure mode
 * that leaves projects or report versions in intermediate states:
 *   - Redis loss (BullMQ jobs deleted)
 *   - Worker crash without recovery
 *   - Missed synthesis enqueue
 *   - Any unknown edge case
 */
export async function processWatchdog(job: Job): Promise<WatchdogResult> {
  const jobLogger = logger.child({ jobId: String(job.id ?? '') });
  const result: WatchdogResult = {
    stuckProjects: 0,
    stuckReportVersions: 0,
    recovered: 0,
    details: [],
  };
  const recoveredProjectIds = new Set<string>();
  const recoveredReportVersionIds = new Set<string>();

  // ─── Recovery pass 0: submitted projects and processing projects with no tasks ───
  // These are submission-boundary failures. Replaying through the outbox keeps
  // the queue publish durable and lets the submission processor rebuild tasks
  // idempotently instead of failing an otherwise valid project.
  try {
    const submittedCutoff = new Date(Date.now() - STUCK_THRESHOLD_QUEUED_MS);
    const orphanedSubmittedProjects = await prisma.researchProject.findMany({
      where: {
        status: 'submitted',
        updatedAt: { lt: submittedCutoff },
      },
      select: { id: true, updatedAt: true },
    });

    for (const project of orphanedSubmittedProjects) {
      const originalOutbox = await (prisma as any).outboxEvent.findFirst({
        where: {
          idempotencyKey: `submission-${project.id}`,
          status: { in: ['pending', 'publishing', 'failed'] },
        },
        select: { id: true },
      });
      if (originalOutbox) continue;

      const logicalJobId = `submission-${project.id}`;
      const jobId = recoveryJobId('submission', logicalJobId);
      await ensureRecoveryWorkflowStep({
        researchProjectId: project.id,
        stepType: WORKFLOW_STEP_TYPES.SUBMISSION,
        stepKey: project.id,
        maxAttempts: SUBMISSION_JOB_ATTEMPTS,
        phase: 'submitted',
        metadata: { recovery_origin: 'watchdog', recovery_reason: 'orphaned_submitted_project' },
      });
      await createQueueOutboxEvent(prisma as any, {
        idempotencyKey: recoveryOutboxKey('submission', project.id),
        aggregateType: 'research_project',
        aggregateId: project.id,
        metadata: {
          recovery_origin: 'watchdog',
          recovery_reason: 'orphaned_submitted_project',
        },
        payload: buildQueueOutboxPayload(
          QUEUE_NAMES.RESEARCH_SUBMISSIONS,
          'process-submission',
          {
            job_id: jobId,
            research_project_id: project.id,
            recovery_reason: 'orphaned_submitted_project',
          },
          {
            jobId,
            attempts: SUBMISSION_JOB_ATTEMPTS,
            backoff: { type: 'exponential', delay: 30000 },
            removeOnComplete: 50,
            removeOnFail: 100,
          },
        ),
      });
      result.recovered++;
      recoveredProjectIds.add(project.id);
      metrics.increment('watchdog_recovered_total', { kind: 'submitted_project' });
      jobLogger.warn('Watchdog recovered: replayed orphaned submitted project', {
        researchProjectId: project.id,
      });
    }

    const zeroTaskCutoff = new Date(Date.now() - STUCK_THRESHOLD_PROCESSING_ZERO_TASKS_MS);
    const processingProjects = await prisma.researchProject.findMany({
      where: {
        status: 'processing',
        updatedAt: { lt: zeroTaskCutoff },
      },
      select: { id: true, updatedAt: true },
    });

    for (const project of processingProjects) {
      const taskCount = await prisma.researchTask.count({
        where: { researchProjectId: project.id, refinementVersionId: null },
      });
      if (taskCount > 0) continue;

      const activeSubmissionStep = await hasActiveWorkflowStep({
        researchProjectId: project.id,
        stepType: WORKFLOW_STEP_TYPES.SUBMISSION,
        stepKey: project.id,
        staleAfterMs: STUCK_THRESHOLD_PROCESSING_ZERO_TASKS_MS,
      });
      if (activeSubmissionStep) continue;

      const logicalJobId = `submission-${project.id}`;
      const jobId = recoveryJobId('submission-zero-tasks', logicalJobId);
      await ensureRecoveryWorkflowStep({
        researchProjectId: project.id,
        stepType: WORKFLOW_STEP_TYPES.SUBMISSION,
        stepKey: project.id,
        maxAttempts: SUBMISSION_JOB_ATTEMPTS,
        phase: 'processing',
        metadata: { recovery_origin: 'watchdog', recovery_reason: 'processing_zero_tasks' },
      });
      await createQueueOutboxEvent(prisma as any, {
        idempotencyKey: recoveryOutboxKey('submission-zero-tasks', project.id),
        aggregateType: 'research_project',
        aggregateId: project.id,
        metadata: {
          recovery_origin: 'watchdog',
          recovery_reason: 'processing_zero_tasks',
        },
        payload: buildQueueOutboxPayload(
          QUEUE_NAMES.RESEARCH_SUBMISSIONS,
          'process-submission',
          {
            job_id: jobId,
            research_project_id: project.id,
            recovery_reason: 'processing_zero_tasks',
          },
          {
            jobId,
            attempts: SUBMISSION_JOB_ATTEMPTS,
            backoff: { type: 'exponential', delay: 30000 },
            removeOnComplete: 50,
            removeOnFail: 100,
          },
        ),
      });
      result.recovered++;
      recoveredProjectIds.add(project.id);
      metrics.increment('watchdog_recovered_total', { kind: 'processing_zero_tasks' });
      jobLogger.warn('Watchdog recovered: replayed processing project with zero tasks', {
        researchProjectId: project.id,
      });
    }
  } catch (recoveryErr) {
    jobLogger.error('Watchdog submission recovery pass failed', {
      error: recoveryErr instanceof Error ? recoveryErr.message : String(recoveryErr),
    });
  }

  // ─── Recovery pass 1: S2 — project in processing/synthesizing, all tasks done, no synthesis ───
  // If all tasks are completed but no synthesis job exists (e.g. crash between task complete
  // and evaluateProjectState), we enqueue synthesis instead of failing the project.
  try {
    const processingProjects = await prisma.researchProject.findMany({
      where: { status: { in: ['processing'] } },
      select: { id: true, status: true },
    });

    for (const project of processingProjects) {
      const tasks = await prisma.researchTask.findMany({
        where: { researchProjectId: project.id, refinementVersionId: null },
        select: { id: true, status: true },
      });

      if (tasks.length === 0) continue;

      const allCompleted = tasks.every((t) => t.status === 'completed');
      const anyInFlight = tasks.some((t) => t.status === 'pending' || t.status === 'processing');

      if (allCompleted && !anyInFlight) {
        // All tasks completed but project is still in processing — synthesis was never enqueued
        const logicalJobId = `synthesis-${project.id}`;
        const jobId = recoveryJobId('synthesis', logicalJobId);
        try {
          await ensureRecoveryWorkflowStep({
            researchProjectId: project.id,
            stepType: WORKFLOW_STEP_TYPES.SYNTHESIS,
            stepKey: 'initial-v1',
            maxAttempts: SYNTHESIS_ATTEMPTS,
            phase: 'synthesizing',
            metadata: { recovery_origin: 'watchdog', recovery_reason: 'missing_synthesis_enqueue' },
          });
          await createQueueOutboxEvent(prisma as any, {
            idempotencyKey: recoveryOutboxKey('synthesis', project.id),
            aggregateType: 'research_project',
            aggregateId: project.id,
            metadata: { recovery_origin: 'watchdog' },
            payload: buildQueueOutboxPayload(
              QUEUE_NAMES.RESEARCH_SYNTHESIS,
              'synthesize-report',
              {
                job_id: jobId,
                research_project_id: project.id,
                report_version_number: 1,
              },
              {
                jobId,
                attempts: SYNTHESIS_ATTEMPTS,
                backoff: { type: 'exponential', delay: 30000 },
                removeOnComplete: 50,
                removeOnFail: 100,
              },
            ),
          });
          result.recovered++;
          recoveredProjectIds.add(project.id);
          metrics.increment('watchdog_recovered_total', { kind: 'synthesis' });
          jobLogger.warn('Watchdog recovered: enqueued missing synthesis', {
            researchProjectId: project.id,
            taskCount: tasks.length,
          });
        } catch (enqueueErr) {
          jobLogger.error('Watchdog failed to enqueue recovery synthesis', {
            researchProjectId: project.id,
            error: enqueueErr instanceof Error ? enqueueErr.message : String(enqueueErr),
          });
        }
      }
    }
  } catch (recoveryErr) {
    jobLogger.error('Watchdog S2 recovery pass failed', {
      error: recoveryErr instanceof Error ? recoveryErr.message : String(recoveryErr),
    });
  }

  // ─── Recovery pass 2: S3 — tasks pending without an effective BullMQ job ───
  // Pending tasks should be claimable. If they are old enough, replay the task
  // job even when `currentJobId` is stale/non-null (quality rerun and queue-loss
  // paths can otherwise strand the task forever).
  try {
    const ORPHAN_PENDING_THRESHOLD_MS = 5 * 60 * 1000; // 5 min
    const orphanedTasks = await prisma.researchTask.findMany({
      where: {
        status: 'pending',
        createdAt: { lt: new Date(Date.now() - ORPHAN_PENDING_THRESHOLD_MS) },
      },
      select: {
        id: true,
        taskId: true,
        taskName: true,
        assignedAgent: true,
        researchProjectId: true,
        refinementVersionId: true,
        currentJobId: true,
      },
    });

    for (const task of orphanedTasks) {
      const logicalTaskJobId = `task-${task.id}`;
      const taskJobId = recoveryJobId('task', logicalTaskJobId);
      try {
        await ensureRecoveryWorkflowStep({
          researchProjectId: task.researchProjectId,
          stepType: WORKFLOW_STEP_TYPES.TASK_EXECUTION,
          stepKey: task.id,
          maxAttempts: TASK_JOB_ATTEMPTS,
          phase: 'processing',
          metadata: {
            recovery_origin: 'watchdog',
            recovery_reason: task.currentJobId ? 'stale_pending_task_job' : 'missing_pending_task_job',
            stale_current_job_id: task.currentJobId,
          },
        });
        await createQueueOutboxEvent(prisma as any, {
          idempotencyKey: recoveryOutboxKey('task', task.id),
          aggregateType: 'research_task',
          aggregateId: task.id,
          metadata: {
            recovery_origin: 'watchdog',
            recovery_reason: task.currentJobId ? 'stale_pending_task_job' : 'missing_pending_task_job',
            stale_current_job_id: task.currentJobId,
          },
          payload: buildQueueOutboxPayload(
            QUEUE_NAMES.RESEARCH_TASKS,
            'process-task',
            {
              job_id: taskJobId,
              research_project_id: task.researchProjectId,
              task_row_id: task.id,
              task_id: task.taskId,
              task_name: task.taskName,
              assigned_agent: task.assignedAgent,
              refinement_version_id: task.refinementVersionId ?? undefined,
            },
            {
              jobId: taskJobId,
              attempts: TASK_JOB_ATTEMPTS,
              backoff: { type: 'exponential', delay: 30000 },
              removeOnComplete: { count: 50 },
              removeOnFail: { count: 200 },
            },
          ),
        });
        result.recovered++;
        recoveredProjectIds.add(task.researchProjectId);
        metrics.increment('watchdog_recovered_total', { kind: 'orphan_task' });
        jobLogger.warn('Watchdog recovered: re-enqueued orphaned pending task', {
          taskId: task.id,
          researchProjectId: task.researchProjectId,
        });
      } catch (enqueueErr) {
        jobLogger.error('Watchdog failed to re-enqueue orphaned task', {
          taskId: task.id,
          error: enqueueErr instanceof Error ? enqueueErr.message : String(enqueueErr),
        });
      }
    }
  } catch (recoveryErr) {
    jobLogger.error('Watchdog S3 orphan recovery pass failed', {
      error: recoveryErr instanceof Error ? recoveryErr.message : String(recoveryErr),
    });
  }

  // ─── Recovery pass 3: stuck pdf_pending versions — re-enqueue PDF job ───
  // If report_version.status='pdf_pending' is older than threshold, the pdf-worker
  // likely crashed. Re-enqueue the PDF job with the same idempotent jobId pattern.
  try {
    const PDF_RECOVERY_THRESHOLD_MS = STUCK_THRESHOLD_VERSION_PDF_PENDING_MS;
    const stuckPdfVersions = await prisma.reportVersion.findMany({
      where: {
        status: 'pdf_pending',
        createdAt: { lt: new Date(Date.now() - PDF_RECOVERY_THRESHOLD_MS) },
      },
      select: { id: true, researchProjectId: true, versionNumber: true },
    });

    for (const version of stuckPdfVersions) {
      const logicalJobId = `pdf-${version.researchProjectId}-v${version.versionNumber}`;
      const jobId = recoveryJobId('pdf', logicalJobId);
      try {
        await ensureRecoveryWorkflowStep({
          researchProjectId: version.researchProjectId,
          stepType: WORKFLOW_STEP_TYPES.PDF,
          stepKey: version.id,
          maxAttempts: PDF_JOB_ATTEMPTS,
          phase: 'rendering',
          metadata: { recovery_origin: 'watchdog', recovery_reason: 'stuck_pdf_pending' },
        });
        await createQueueOutboxEvent(prisma as any, {
          idempotencyKey: recoveryOutboxKey('pdf', version.id),
          aggregateType: 'report_version',
          aggregateId: version.id,
          metadata: { recovery_origin: 'watchdog' },
          payload: buildQueueOutboxPayload(
            QUEUE_NAMES.PDF_GENERATION,
            'generate-pdf',
            {
              job_id: jobId,
              research_project_id: version.researchProjectId,
              report_version_id: version.id,
            },
            {
              jobId,
              attempts: PDF_JOB_ATTEMPTS,
              backoff: { type: 'exponential', delay: 10000 },
              removeOnComplete: 100,
              removeOnFail: 200,
            },
          ),
        });
        result.recovered++;
        recoveredProjectIds.add(version.researchProjectId);
        recoveredReportVersionIds.add(version.id);
        metrics.increment('watchdog_recovered_total', { kind: 'pdf' });
        jobLogger.warn('Watchdog recovered: re-enqueued stuck PDF job', {
          reportVersionId: version.id,
          researchProjectId: version.researchProjectId,
        });
      } catch (enqueueErr) {
        jobLogger.error('Watchdog failed to re-enqueue PDF job', {
          reportVersionId: version.id,
          error: enqueueErr instanceof Error ? enqueueErr.message : String(enqueueErr),
        });
      }
    }
  } catch (recoveryErr) {
    jobLogger.error('Watchdog PDF recovery pass failed', {
      error: recoveryErr instanceof Error ? recoveryErr.message : String(recoveryErr),
    });
  }

  // ─── Recovery pass 4: stuck synthesis with no fresh workflow heartbeat ───
  try {
    const SYNTHESIS_RECOVERY_THRESHOLD_MS = await resolveThresholdMs(
      'synthesizing',
      STUCK_THRESHOLD_SYNTHESIZING_MS,
    );
    const stuckSynthesisProjects = await prisma.researchProject.findMany({
      where: {
        status: 'synthesizing',
        updatedAt: { lt: new Date(Date.now() - SYNTHESIS_RECOVERY_THRESHOLD_MS) },
      },
      select: { id: true },
    });

    for (const project of stuckSynthesisProjects) {
      const hasCompletedTasks = await prisma.researchTask.findFirst({
        where: { researchProjectId: project.id, status: 'completed' },
        select: { id: true },
      });
      if (!hasCompletedTasks) continue;

      const latestVersion = await prisma.reportVersion.findFirst({
        where: {
          researchProjectId: project.id,
          status: { in: ['generating', 'failed'] },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          versionNumber: true,
          parentReportVersionId: true,
        },
      });
      const isRefinement = !!latestVersion?.parentReportVersionId;
      const stepKey = latestVersion
        ? isRefinement
          ? `report:${latestVersion.id}`
          : `initial-v${latestVersion.versionNumber}`
        : 'initial-v1';
      const activeWorkflowStep = await hasActiveWorkflowStep({
        researchProjectId: project.id,
        stepType: WORKFLOW_STEP_TYPES.SYNTHESIS,
        stepKey,
        staleAfterMs: SYNTHESIS_RECOVERY_THRESHOLD_MS,
      });
      if (activeWorkflowStep) continue;

      const logicalId = latestVersion?.id ?? project.id;
      const logicalJobId = isRefinement && latestVersion
        ? `synthesis-refine-${latestVersion.id}`
        : `synthesis-${project.id}`;
      const jobId = recoveryJobId('synthesis-stuck', logicalJobId);
      const reportVersionNumber = latestVersion?.versionNumber ?? 1;

      await ensureRecoveryWorkflowStep({
        researchProjectId: project.id,
        stepType: WORKFLOW_STEP_TYPES.SYNTHESIS,
        stepKey,
        maxAttempts: SYNTHESIS_ATTEMPTS,
        phase: 'synthesizing',
        metadata: { recovery_origin: 'watchdog', recovery_reason: 'stuck_synthesis' },
      });
      await createQueueOutboxEvent(prisma as any, {
        idempotencyKey: recoveryOutboxKey('synthesis-stuck', logicalId),
        aggregateType: latestVersion ? 'report_version' : 'research_project',
        aggregateId: logicalId,
        metadata: {
          recovery_origin: 'watchdog',
          recovery_reason: 'stuck_synthesis',
        },
        payload: buildQueueOutboxPayload(
          QUEUE_NAMES.RESEARCH_SYNTHESIS,
          'synthesize-report',
          {
            job_id: jobId,
            research_project_id: project.id,
            ...(isRefinement && latestVersion
              ? { report_version_id: latestVersion.id, is_refinement: true }
              : { report_version_number: reportVersionNumber }),
          },
          {
            jobId,
            attempts: SYNTHESIS_ATTEMPTS,
            backoff: { type: 'exponential', delay: 30000 },
            removeOnComplete: 50,
            removeOnFail: 100,
          },
        ),
      });
      result.recovered++;
      recoveredProjectIds.add(project.id);
      metrics.increment('watchdog_recovered_total', { kind: 'stuck_synthesis' });
      jobLogger.warn('Watchdog recovered: replayed stuck synthesis', {
        researchProjectId: project.id,
        reportVersionId: latestVersion?.id,
      });
    }
  } catch (recoveryErr) {
    jobLogger.error('Watchdog synthesis recovery pass failed', {
      error: recoveryErr instanceof Error ? recoveryErr.message : String(recoveryErr),
    });
  }

  // ----- Stuck projects — phase-specific thresholds -----
  // Step 14: each phase resolves to either the static fallback (flag OFF
  // or cache miss) or the p95-derived dynamic value (flag ON, cache hit).
  // 'queued' has no LLM/AI work — keep it static (just queue dwell time).
  const statusThresholds: Array<{ status: string; thresholdMs: number }> = [
    { status: 'queued', thresholdMs: STUCK_THRESHOLD_QUEUED_MS },
    {
      status: 'processing',
      thresholdMs: await resolveThresholdMs('processing', STUCK_THRESHOLD_PROCESSING_MS),
    },
    {
      status: 'synthesizing',
      thresholdMs: await resolveThresholdMs(
        'synthesizing',
        STUCK_THRESHOLD_SYNTHESIZING_MS,
      ),
    },
    {
      status: 'rendering',
      thresholdMs: await resolveThresholdMs('rendering', STUCK_THRESHOLD_RENDERING_MS),
    },
    {
      status: 'refining',
      thresholdMs: await resolveThresholdMs('refining', STUCK_THRESHOLD_REFINING_MS),
    },
  ];

  for (const { status, thresholdMs } of statusThresholds) {
    const cutoff = new Date(Date.now() - thresholdMs);

    const stuckProjects = await prisma.researchProject.findMany({
      where: {
        ...(recoveredProjectIds.size > 0
          ? { id: { notIn: Array.from(recoveredProjectIds) } }
          : {}),
        status,
        updatedAt: { lt: cutoff },
      },
      select: { id: true, status: true, updatedAt: true },
    });

    for (const project of stuckProjects) {
      const transitioned = await transitionProject(
        prisma,
        project.id,
        status,
        'failed',
        { completedAt: new Date() },
      );

      if (transitioned.transitioned) {
        const stuckMinutes = Math.round(
          (Date.now() - project.updatedAt.getTime()) / 60_000,
        );

        metrics.increment('pipeline_watchdog_detections', { previous_status: status });
        jobLogger.warn('Failed stuck project', {
          researchProjectId: project.id,
          previousStatus: status,
          stuckSinceMinutes: stuckMinutes,
          thresholdMinutes: thresholdMs / 60_000,
        });

        result.stuckProjects++;
        result.details.push({
          entityType: 'project',
          entityId: project.id,
          previousStatus: status,
          stuckSinceMinutes: stuckMinutes,
          action: 'failed' as const,
        });

        // Notify the user via progress channel
        await publishProgressUpdate(prisma, redisConnection, project.id).catch(
          (err) =>
            jobLogger.error('Failed to publish watchdog progress update', {
              researchProjectId: project.id,
              error: err instanceof Error ? err : new Error(String(err)),
            }),
        );
      }
    }
  }

  // ----- Stuck report versions — use updatedAt (not createdAt) per fix SC9 -----
  const versionStatusThresholds: Array<{ status: string; thresholdMs: number }> = [
    { status: 'generating', thresholdMs: STUCK_THRESHOLD_VERSION_GENERATING_MS },
    { status: 'pdf_pending', thresholdMs: STUCK_THRESHOLD_VERSION_PDF_PENDING_MS },
  ];

  for (const { status: vStatus, thresholdMs: vThresholdMs } of versionStatusThresholds) {
    const vCutoff = new Date(Date.now() - vThresholdMs);

    const stuckVersions = await prisma.reportVersion.findMany({
      where: {
        ...(recoveredReportVersionIds.size > 0
          ? { id: { notIn: Array.from(recoveredReportVersionIds) } }
          : {}),
        status: vStatus,
        // ReportVersion has no `updatedAt` column today, so we measure SLA
        // from `createdAt`. This is acceptable because each row is created
        // exactly once at synthesis start; the only false-positive risk is
        // a multi-hour synthesis that legitimately exceeds the threshold —
        // those are caught by the project-level `synthesizing` watchdog
        // first, so we'd already have failed the project before this loop
        // runs. TODO(SC9): add updatedAt to ReportVersion + a migration so
        // we can switch to true last-state-change semantics.
        createdAt: { lt: vCutoff },
      },
      select: { id: true, researchProjectId: true, createdAt: true },
    });

    for (const version of stuckVersions) {
      const transitioned = await transitionReportVersion(
        prisma,
        version.id,
        vStatus,
        'failed',
      );

      if (transitioned.transitioned) {
        const stuckMinutes = Math.round(
          (Date.now() - version.createdAt.getTime()) / 60_000,
        );

        metrics.increment('pipeline_watchdog_detections', { previous_status: vStatus });
        jobLogger.warn('Failed stuck report version', {
          researchProjectId: version.researchProjectId,
          reportVersionId: version.id,
          previousStatus: vStatus,
          stuckSinceMinutes: stuckMinutes,
          thresholdMinutes: vThresholdMs / 60_000,
        });

        result.stuckReportVersions++;
        result.details.push({
          entityType: 'reportVersion',
          entityId: version.id,
          previousStatus: vStatus,
          stuckSinceMinutes: stuckMinutes,
          action: 'failed' as const,
        });
      }
    }
  }

  // ----- Orphan detection: tasks stuck in non-terminal states -----
  const STALE_PENDING_THRESHOLD_MS = 15 * 60 * 1000;
  const STALE_PROCESSING_THRESHOLD_MS = 20 * 60 * 1000;

  const stalePending = await prisma.researchTask.findMany({
    where: {
      status: 'pending',
      createdAt: { lt: new Date(Date.now() - STALE_PENDING_THRESHOLD_MS) },
    },
    select: { id: true, researchProjectId: true },
  });

  const staleProcessing = await prisma.researchTask.findMany({
    where: {
      status: 'processing',
      startedAt: { lt: new Date(Date.now() - STALE_PROCESSING_THRESHOLD_MS) },
    },
    select: { id: true, researchProjectId: true },
  });

  if (stalePending.length > 0 || staleProcessing.length > 0) {
    jobLogger.warn('Orphan tasks detected', {
      stalePending: stalePending.length,
      staleProcessing: staleProcessing.length,
    });
  }

  if (result.stuckProjects > 0 || result.stuckReportVersions > 0 || result.recovered > 0) {
    jobLogger.info('Watchdog cycle complete', {
      stuckProjects: result.stuckProjects,
      stuckReportVersions: result.stuckReportVersions,
      recovered: result.recovered,
    });
  }

  // Step 19 — reconciler v2 dry-run path.
  //
  // When `RESILIENCE_V1_RECONCILER_V2_DRYRUN` is ON, we run a second
  // decision pass that reads from `research_workflow` rows (the Step 18
  // shadow table) instead of `research_projects + research_tasks`. Both
  // passes run on every tick; only the v1 pass ACTS. The v2 pass logs what
  // it WOULD do. A disagreement counter fires when v2 would take a different
  // action than v1.
  //
  // DoD: `reconciler_v1_v2_disagreement_total < 1%` for 14 days before
  // Step 20 cutover is permitted.
  if (FLAGS.RECONCILER_V2_DRYRUN) {
    await runReconcilerV2DryRun(result, jobLogger);
  }

  await observeFailedPipelines(jobLogger);

  return result;
}

// ─── Step 19 — Reconciler v2 dry-run helper ──────────────────────────────────

/**
 * Read-only comparison pass that mirrors the v1 stuck-project decision using
 * `research_workflow` rows instead of `research_projects + research_tasks`.
 *
 * Increments `reconciler_v1_v2_disagreement_total{kind}` on any difference.
 * Never enqueues or transitions state — exists only to build confidence before
 * Step 20 cutover.
 */
async function runReconcilerV2DryRun(
  v1Result: WatchdogResult,
  jobLogger: ReturnType<typeof logger.child>,
): Promise<void> {
  try {
    const now = Date.now();
    const processingCutoff = new Date(now - STUCK_THRESHOLD_PROCESSING_MS);
    const synthesizingCutoff = new Date(now - STUCK_THRESHOLD_SYNTHESIZING_MS);
    const renderingCutoff = new Date(now - STUCK_THRESHOLD_RENDERING_MS);

    const stuckWorkflows = await (prisma as any).researchWorkflow.findMany({
      where: {
        OR: [
          { phase: 'processing', updatedAt: { lt: processingCutoff } },
          { phase: 'synthesizing', updatedAt: { lt: synthesizingCutoff } },
          { phase: 'rendering', updatedAt: { lt: renderingCutoff } },
        ],
      },
      select: { id: true, phase: true, researchProjectId: true, updatedAt: true },
    });

    const v2WouldFail = stuckWorkflows.length;
    const v1DidFail = v1Result.stuckProjects;

    if (v2WouldFail !== v1DidFail) {
      const diff = Math.abs(v2WouldFail - v1DidFail);
      metrics.increment('reconciler_v1_v2_disagreement_total', {
        kind: 'stuck_project_count',
      }, diff);

      jobLogger.warn('[Step 19] Reconciler v1/v2 disagreement detected', {
        v1StuckProjects: v1DidFail,
        v2WouldFail,
        difference: diff,
        stuckWorkflowIds: stuckWorkflows.map((w: { researchProjectId: string }) => w.researchProjectId),
      });
    } else {
      jobLogger.debug('[Step 19] Reconciler v1/v2 agreement on stuck project count', {
        count: v1DidFail,
      });
    }

    metrics.increment('reconciler_v2_dryrun_total', {});

    // Update v2LastEvaluatedAt on each evaluated workflow row so we can
    // track when the last comparison happened per-project.
    if (stuckWorkflows.length > 0) {
      await (prisma as any).researchWorkflow.updateMany({
        where: { id: { in: stuckWorkflows.map((w: { id: string }) => w.id) } },
        data: { v2LastEvaluatedAt: new Date() },
      });
    }
  } catch (dryRunError) {
    // Dry-run errors must never propagate to the v1 watchdog result. Log and
    // increment a dedicated counter so we can detect if the shadow table is
    // unhealthy without affecting production watchdog decisions.
    metrics.increment('reconciler_v2_dryrun_error_total', {});
    jobLogger.error('[Step 19] Reconciler v2 dry-run failed', {
      error: dryRunError instanceof Error ? dryRunError.message : String(dryRunError),
    });
  }
}
