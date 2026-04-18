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
import { createHash } from 'crypto';
import { callIntegrationAI } from '@backend/modules/ai/clients/integration-client';
import { createConnection } from '@workers/shared/redis';

const prisma = new PrismaClient();

const redisConnection = createConnection();

const pdfQueue = new Queue('pdf-generation', {
  connection: redisConnection,
});

const PDF_JOB_ATTEMPTS = parseInt(process.env.PDF_JOB_ATTEMPTS || '3', 10);
const PDF_JOB_BACKOFF_DELAY_MS = parseInt(process.env.PDF_JOB_BACKOFF_DELAY_MS || '10000', 10);

/**
 * Process research synthesis job
 * - Mock Integration AI (combines all task outputs)
 * - Create report_versions record
 * - Enqueue to 'pdf-generation'
 */
export async function processSynthesis(job: Job) {
  const { research_project_id, report_version_number } = job.data;

  console.log(`[Synthesis Processor] Synthesizing report for project ${research_project_id}`);

  try {
    // Fetch all completed tasks
    const tasks = await prisma.researchTask.findMany({
      where: {
        researchProjectId: research_project_id,
        status: 'completed',
      },
      orderBy: {
        taskId: 'asc',
      },
    });

    if (tasks.length === 0) {
      throw new Error('No completed tasks found for synthesis');
    }

    // Call Integration AI Service (from backend) - combines all task outputs
    const combinedReport = await callIntegrationAI(research_project_id);

    const markdownChecksumSha256 = createHash('sha256').update(combinedReport).digest('hex');

    // Idempotent version creation is required because synthesis jobs can be retried.
    const reportVersion = await prisma.reportVersion.upsert({
      where: {
        researchProjectId_versionNumber: {
          researchProjectId: research_project_id,
          versionNumber: report_version_number,
        },
      },
      create: {
        researchProjectId: research_project_id,
        versionNumber: report_version_number,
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

    console.log(`[Synthesis Processor] Created report version ${reportVersion.id}`);

    // Store the combined report (we'll use it in PDF generation)
    // For now, we can store it in a temporary way or pass it to PDF generation
    // In a real system, we might store it in a separate table or cache

    // Enqueue to pdf-generation
    await pdfQueue.add(
      'generate-pdf',
      {
        job_id: `pdf-${research_project_id}-v${report_version_number}`,
        research_project_id,
        report_version_id: reportVersion.id,
        markdown_content: combinedReport,
      },
      {
        jobId: `pdf-${research_project_id}-v${report_version_number}`,
        attempts: PDF_JOB_ATTEMPTS,
        backoff: {
          type: 'exponential',
          delay: PDF_JOB_BACKOFF_DELAY_MS,
        },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    );

    console.log(`[Synthesis Processor] Enqueued PDF generation for version ${report_version_number}`);

    return {
      research_project_id,
      report_version_id: reportVersion.id,
      status: 'synthesized',
    };
  } catch (error) {
    console.error(`[Synthesis Processor] Error synthesizing report:`, error);

    // Update report version status to 'failed' if it exists
    try {
      await prisma.reportVersion.updateMany({
        where: {
          researchProjectId: research_project_id,
          versionNumber: report_version_number,
        },
        data: { status: 'failed' },
      });
    } catch (updateError) {
      console.error(`[Synthesis Processor] Failed to update report version status:`, updateError);
    }

    throw error;
  }
}

