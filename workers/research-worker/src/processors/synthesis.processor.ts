import { Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import IORedis from 'ioredis';
import { Queue } from 'bullmq';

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

const pdfQueue = new Queue('pdf:generation', {
  connection: redisConnection,
});

/**
 * Process research synthesis job
 * - Mock Integration AI (combines all task outputs)
 * - Create report_versions record
 * - Enqueue to 'pdf:generation'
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

    // Combine all markdown reports
    const sections = tasks.map((task) => task.markdownReport || '').filter(Boolean);

    // Generate combined report with table of contents
    const combinedReport = generateCombinedReport(sections, tasks);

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

    // Enqueue to pdf:generation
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

function generateCombinedReport(
  sections: string[],
  tasks: Array<{ taskId: string; taskName: string }>,
): string {
  const toc = tasks
    .map((task, index) => `${index + 1}. [${task.taskName}](#section-${index + 1})`)
    .join('\n');

  return `# Master Research Report

## Table of Contents
${toc}

---

${sections
  .map(
    (section, index) => `
## Section ${index + 1}: ${tasks[index]?.taskName || 'Analysis'}

${section}
`,
  )
  .join('\n---\n')}

## Executive Summary

This comprehensive research report synthesizes findings from multiple specialized analyses, providing a holistic view of the project's viability, market potential, financial feasibility, and technical requirements.

### Key Highlights
- Market analysis reveals competitive landscape with growth opportunities
- Financial projections show path to profitability within 18 months
- Technical stack is proven and development is feasible

### Recommendations
1. Proceed with MVP development focusing on identified market gaps
2. Secure initial funding through bootstrapping or angel investment
3. Build core team with 2 developers and 1 designer
4. Target 3-month MVP timeline with 6-month full product launch

---

*Report generated on ${new Date().toISOString().split('T')[0]}*
`;
}

