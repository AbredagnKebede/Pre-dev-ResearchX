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

    const combinedReport = isRefinement
      ? await synthesizeRefinementReport(research_project_id, targetReportVersionId!, tasks)
      : await callIntegrationAI(research_project_id);

    const markdownChecksumSha256 = createHash('sha256').update(combinedReport).digest('hex');

    const reportVersion = isRefinement
      ? await prisma.reportVersion.update({
          where: { id: targetReportVersionId },
          data: {
            status: 'generating',
            markdownContent: combinedReport,
            markdownChecksumSha256,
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
          },
          update: {
            status: 'generating',
            markdownContent: combinedReport,
            markdownChecksumSha256,
          },
        });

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
  const cachedTasks = await prisma.researchTask.findMany({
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

  return callIntegrationAIPartial(
    researchProjectId,
    updatedTasks.map(toIntegrationTask),
    cachedTasks.map(toIntegrationTask),
  );
}

