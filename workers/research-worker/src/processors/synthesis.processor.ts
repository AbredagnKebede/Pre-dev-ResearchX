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
import IORedis from 'ioredis';
import { Queue } from 'bullmq';
// Import from backend using path alias
import { callIntegrationAI } from '@backend/modules/ai/clients/integration-client';

const prisma = new PrismaClient();

// Create Redis connection for queue operations - use REDIS_URL if available
const redisUrl = process.env.REDIS_URL;
const redisConnection = redisUrl
  ? new IORedis(redisUrl, { maxRetriesPerRequest: null })
  : new IORedis({
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379', 10),
      password: process.env.BULLMQ_REDIS_PASSWORD || process.env.REDIS_PASSWORD,
      maxRetriesPerRequest: null,
    });

const pdfQueue = new Queue('pdf-generation', {
  connection: redisConnection,
});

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

    // Create report_versions record
    const reportVersion = await prisma.reportVersion.create({
      data: {
        researchProjectId: research_project_id,
        versionNumber: report_version_number,
        status: 'generating',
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

