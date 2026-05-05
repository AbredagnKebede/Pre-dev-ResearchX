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
import { Queue } from 'bullmq';
import { createHash } from 'crypto';
import {
  callIntegrationAI,
  callIntegrationAIPartial,
} from '@backend/modules/ai/clients/integration-client';
import { getWorkerPrisma, getWorkerRedisConnection } from '@workers/shared/dependencies';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { SynthesisJobPayloadSchema } from '@workers/shared/schemas/job-payload.schemas';
import { transitionProject, transitionReportVersion } from '@workers/shared/state-machine';
import { FLAGS } from '@workers/shared/feature-flags';
import {
  computeSynthesisChecksum,
  type SynthesisInputTask,
} from '@workers/shared/synthesis-checksum';

const prisma = getWorkerPrisma();

const redisConnection = getWorkerRedisConnection();
const logger = createLogger('synthesis-processor');

const pdfQueue = new Queue('pdf-generation', {
  connection: redisConnection,
});

const PDF_JOB_ATTEMPTS = parseInt(process.env.PDF_JOB_ATTEMPTS || '3', 10);
const PDF_JOB_BACKOFF_DELAY_MS = parseInt(process.env.PDF_JOB_BACKOFF_DELAY_MS || '10000', 10);

type SynthesisTaskInput = {
  id: string;
  taskId: string;
  taskName: string;
  assignedAgent: string;
  resultData: unknown;
  markdownReport: string | null;
};

function toIntegrationTask(task: SynthesisTaskInput) {
  return {
    id: task.id,
    taskId: task.taskId,
    taskName: task.taskName,
    assignedAgent: task.assignedAgent,
    resultData: task.resultData,
    markdownReport: task.markdownReport ?? '',
  };
}

/**
 * Process research synthesis job
 * - Integration AI (combines all task outputs)
 * - Create report_versions record
 * - Enqueue to 'pdf-generation'
 */
export async function processSynthesis(job: Job) {
  const payload = SynthesisJobPayloadSchema.parse(job.data);
  const { correlation_id, research_project_id } = payload;
  const isRefinement = payload.is_refinement === true || !!payload.report_version_id;
  const jobLogger = logger.child({
    correlationId: correlation_id,
    researchProjectId: research_project_id,
    jobId: String(job.id ?? payload.job_id ?? ''),
  });

  jobLogger.info('Synthesizing report');

  try {
    const startedAt = Date.now();

    // Transition project to 'synthesizing' so the watchdog knows which phase
    // this project is in (different threshold than task-processing phase).
    // Handles both initial runs (from 'processing') and refinements (from 'refining').
    await transitionProject(
      prisma,
      research_project_id,
      ['processing', 'refining'],
      'synthesizing',
    ).catch((err) =>
      // Non-fatal: project may already be in synthesizing (retry), log and proceed
      jobLogger.warn('Could not transition project to synthesizing', {
        error: err instanceof Error ? err.message : String(err),
      }),
    );

    let reportVersionNumber = payload.report_version_number ?? 1;
    let targetReportVersionId = payload.report_version_id;

    if (isRefinement) {
      if (!targetReportVersionId) {
        throw new Error('Refinement synthesis requires report_version_id');
      }

      const targetVersion = await prisma.reportVersion.findUnique({
        where: { id: targetReportVersionId },
        select: {
          id: true,
          researchProjectId: true,
          versionNumber: true,
        },
      });

      if (!targetVersion) {
        throw new Error(`Report version not found: ${targetReportVersionId}`);
      }
      if (targetVersion.researchProjectId !== research_project_id) {
        throw new Error('Report version does not belong to research project');
      }

      reportVersionNumber = targetVersion.versionNumber;
      targetReportVersionId = targetVersion.id;
    }

    const taskWhere = isRefinement
      ? {
          researchProjectId: research_project_id,
          status: 'completed',
          refinementVersionId: targetReportVersionId,
        }
      : {
          researchProjectId: research_project_id,
          status: 'completed',
        };

    const tasks = await prisma.researchTask.findMany({
      where: taskWhere,
      orderBy: {
        taskId: 'asc',
      },
    });

    if (tasks.length === 0) {
      throw new Error('No completed tasks found for synthesis');
    }

    // Only compute the checksum when the flag is ON; loading the cached-
    // refinement tasks is an extra DB query we don't want to incur in the
    // OFF code path. For refinements with the flag ON, the checksum input
    // mirrors the integration-AI input exactly (updated ∪ cached) so we
    // never get a false miss because the input sets differed.
    let synthesisInputChecksum: string | null = null;
    if (FLAGS.SYNTHESIS_CHECKSUM) {
      let synthesisInputTasks: SynthesisInputTask[] = tasks.map(toChecksumTask);
      if (isRefinement) {
        const cachedForChecksum = await loadCachedTasksForRefinement(
          research_project_id,
          targetReportVersionId!,
        );
        synthesisInputTasks = [
          ...synthesisInputTasks,
          ...cachedForChecksum.map(toChecksumTask),
        ];
      }
      synthesisInputChecksum = computeSynthesisChecksum(synthesisInputTasks);
    }

    let combinedReport: string;
    let cacheHit = false;

    if (FLAGS.SYNTHESIS_CHECKSUM && synthesisInputChecksum) {
      const cached = await prisma.reportVersion.findFirst({
        where: {
          researchProjectId: research_project_id,
          synthesisInputChecksum,
          status: { in: ['ready', 'pdf_pending'] },
          markdownContent: { not: null },
          // Don't reuse the row we're about to write into.
          ...(targetReportVersionId ? { NOT: { id: targetReportVersionId } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, markdownContent: true, versionNumber: true },
      });

      if (cached?.markdownContent) {
        cacheHit = true;
        combinedReport = cached.markdownContent;
        metrics.increment('synthesis_checksum_cache_hit_total', {});
        jobLogger.info('Synthesis cache hit — reusing markdown', {
          cachedVersionId: cached.id,
          cachedVersionNumber: cached.versionNumber,
        });
      } else {
        metrics.increment('synthesis_checksum_cache_miss_total', {});
        combinedReport = isRefinement
          ? await synthesizeRefinementReport(
              research_project_id,
              targetReportVersionId!,
              tasks,
            )
          : await callIntegrationAI(research_project_id);
      }
    } else {
      combinedReport = isRefinement
        ? await synthesizeRefinementReport(
            research_project_id,
            targetReportVersionId!,
            tasks,
          )
        : await callIntegrationAI(research_project_id);
    }

    const markdownChecksumSha256 = createHash('sha256').update(combinedReport).digest('hex');

    const reportVersion = isRefinement
      ? await prisma.reportVersion.update({
          where: { id: targetReportVersionId },
          data: {
            status: 'generating',
            markdownContent: combinedReport,
            markdownChecksumSha256,
            ...(synthesisInputChecksum
              ? { synthesisInputChecksum }
              : {}),
          },
        })
      : await prisma.reportVersion.upsert({
          where: {
            researchProjectId_versionNumber: {
              researchProjectId: research_project_id,
              versionNumber: reportVersionNumber,
            },
          },
          create: {
            researchProjectId: research_project_id,
            versionNumber: reportVersionNumber,
            status: 'generating',
            markdownContent: combinedReport,
            markdownChecksumSha256,
            ...(synthesisInputChecksum
              ? { synthesisInputChecksum }
              : {}),
          },
          update: {
            status: 'generating',
            markdownContent: combinedReport,
            markdownChecksumSha256,
            ...(synthesisInputChecksum
              ? { synthesisInputChecksum }
              : {}),
          },
        });

    if (cacheHit) {
      // Cache-hit path saves tokens; expose for observability dashboards.
      jobLogger.info('Synthesis short-circuited via content checksum', {
        reportVersionId: reportVersion.id,
        synthesisInputChecksum,
      });
    }

    jobLogger.info('Created report version', {
      reportVersionId: reportVersion.id,
      reportVersionNumber,
    });

    // Enqueue PDF generation with reference-only payload (content lives in DB)
    await pdfQueue.add(
      'generate-pdf',
      {
        job_id: `pdf-${research_project_id}-v${reportVersionNumber}`,
        correlation_id,
        research_project_id,
        report_version_id: reportVersion.id,
      },
      {
        jobId: `pdf-${research_project_id}-v${reportVersionNumber}`,
        attempts: PDF_JOB_ATTEMPTS,
        backoff: {
          type: 'exponential',
          delay: PDF_JOB_BACKOFF_DELAY_MS,
        },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    );

    // Transition report version generating → pdf_pending so the watchdog
    // can distinguish "synthesis writing markdown" from "PDF rendering".
    await transitionReportVersion(prisma, reportVersion.id, 'generating', 'pdf_pending').catch(
      (err) =>
        jobLogger.warn('Could not transition report version to pdf_pending', {
          reportVersionId: reportVersion.id,
          error: err instanceof Error ? err.message : String(err),
        }),
    );

    // Transition project synthesizing → rendering (PDF worker picks up from here)
    await transitionProject(prisma, research_project_id, 'synthesizing', 'rendering').catch(
      (err) =>
        jobLogger.warn('Could not transition project to rendering', {
          error: err instanceof Error ? err.message : String(err),
        }),
    );

    metrics.observe('queue_job_duration_seconds', (Date.now() - startedAt) / 1000, {
      queue_name: 'research-synthesis',
      status: 'success',
    });
    jobLogger.info('Enqueued PDF generation', {
      reportVersionId: reportVersion.id,
      reportVersionNumber,
    });

    return {
      research_project_id,
      report_version_id: reportVersion.id,
      status: 'synthesized',
    };
  } catch (error) {
    metrics.increment('queue_job_failed_total', { queue_name: 'research-synthesis' });
    jobLogger.error('Error synthesizing report', {
      error: error instanceof Error ? error : new Error(String(error)),
    });

    // Update report version status to 'failed' if it exists
    try {
      if (payload.report_version_id || !isRefinement) {
        await prisma.reportVersion.updateMany({
          where: payload.report_version_id
            ? { id: payload.report_version_id }
            : {
                researchProjectId: research_project_id,
                versionNumber: payload.report_version_number ?? 1,
              },
          data: { status: 'failed' },
        });
      }
    } catch (updateError) {
      jobLogger.error('Failed to update report version status', {
        error: updateError instanceof Error ? updateError : new Error(String(updateError)),
      });
    }

    throw error;
  }
}

async function synthesizeRefinementReport(
  researchProjectId: string,
  reportVersionId: string,
  updatedTasks: SynthesisTaskInput[],
): Promise<string> {
  const cachedTasks = await loadCachedTasksForRefinement(
    researchProjectId,
    reportVersionId,
  );

  return callIntegrationAIPartial(
    researchProjectId,
    updatedTasks.map(toIntegrationTask),
    cachedTasks.map(toIntegrationTask),
  );
}

/**
 * Load the cached (un-refined) tasks that contribute to a refinement
 * synthesis. Extracted so Step 13 can compute the input-checksum over the
 * exact same union the LLM sees — without it, refinements would never hit
 * the cache because the checksum input would not match the prior version's.
 */
async function loadCachedTasksForRefinement(
  researchProjectId: string,
  reportVersionId: string,
): Promise<SynthesisTaskInput[]> {
  return prisma.researchTask.findMany({
    where: {
      researchProjectId,
      status: 'completed',
      OR: [
        { refinementVersionId: null },
        { refinementVersionId: { not: reportVersionId } },
      ],
    },
    orderBy: {
      createdAt: 'asc',
    },
  });
}

function toChecksumTask(task: SynthesisTaskInput): SynthesisInputTask {
  return {
    taskId: task.taskId,
    resultData: task.resultData ?? null,
    markdownReport: task.markdownReport ?? '',
  };
}

