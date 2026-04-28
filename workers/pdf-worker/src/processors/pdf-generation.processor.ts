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
import puppeteer from 'puppeteer';
import { createHash } from 'crypto';
import { Queue } from 'bullmq';
import { createConnection } from '@workers/shared/redis';
import { uploadBufferToS3 } from '@workers/shared/s3';
import { QUEUE_NAMES } from '../../../../backend/src/common/queues/queue-names';
import { PdfJobPayloadSchema } from '../../../shared/src/schemas/job-payload.schemas';
import { transitionProject, transitionReportVersion } from '@workers/shared/state-machine';

const prisma = new PrismaClient();
const redisConnection = createConnection();
const embeddingsQueue = new Queue(QUEUE_NAMES.EMBEDDINGS_GENERATE, {
  connection: redisConnection,
});

/**
 * Convert markdown to HTML
 */
function markdownToHtml(markdown: string): string {
  // Simple markdown to HTML conversion
  // In production, use a proper markdown parser like 'marked' or 'markdown-it'
  let html = markdown
    .replace(/^# (.*$)/gim, '<h1>$1</h1>')
    .replace(/^## (.*$)/gim, '<h2>$1</h2>')
    .replace(/^### (.*$)/gim, '<h3>$1</h3>')
    .replace(/^\* (.*$)/gim, '<li>$1</li>')
    .replace(/^\d+\. (.*$)/gim, '<li>$1</li>')
    .replace(/\*\*(.*?)\*\*/gim, '<strong>$1</strong>')
    .replace(/\n\n/gim, '</p><p>')
    .replace(/\n/gim, '<br>');

  // Wrap in paragraphs
  html = `<p>${html}</p>`;

  return html;
}

/**
 * Generate HTML template for PDF
 */
function generateHtmlTemplate(content: string, title: string): string {
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>${title}</title>
  <style>
    body {
      font-family: 'Georgia', 'Times New Roman', serif;
      line-height: 1.6;
      max-width: 800px;
      margin: 0 auto;
      padding: 40px 20px;
      color: #333;
    }
    h1 {
      color: #2c3e50;
      border-bottom: 3px solid #3498db;
      padding-bottom: 10px;
      margin-top: 30px;
    }
    h2 {
      color: #34495e;
      margin-top: 25px;
      border-bottom: 2px solid #ecf0f1;
      padding-bottom: 5px;
    }
    h3 {
      color: #7f8c8d;
      margin-top: 20px;
    }
    p {
      margin: 15px 0;
      text-align: justify;
    }
    ul, ol {
      margin: 15px 0;
      padding-left: 30px;
    }
    li {
      margin: 8px 0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 20px 0;
    }
    th, td {
      border: 1px solid #ddd;
      padding: 12px;
      text-align: left;
    }
    th {
      background-color: #3498db;
      color: white;
    }
    strong {
      color: #2c3e50;
    }
    .page-break {
      page-break-after: always;
    }
    @media print {
      body {
        padding: 0;
      }
    }
  </style>
</head>
<body>
  ${content}
</body>
</html>
  `;
}

/**
 * Process PDF generation job
 * - Generate basic PDF with Puppeteer
 * - Upload to S3 (mock)
 * - Create attachments record
 * - Update research_projects status='completed'
 */
export async function processPdfGeneration(job: Job) {
  const payload = PdfJobPayloadSchema.parse(job.data);
  const { research_project_id, report_version_id } = payload;

  console.log(`[PDF Processor] Generating PDF for project ${research_project_id}, version ${report_version_id}`);

  let browser;
  try {
    // Fetch content from DB instead of reading from queue payload (reference-only payloads)
    const reportVersion = await prisma.reportVersion.findUnique({
      where: { id: report_version_id },
      select: {
        id: true,
        versionNumber: true,
        status: true,
        mrpPdfAttachmentId: true,
        markdownContent: true,
      },
    });

    if (!reportVersion) {
      throw new Error(`Report version not found: ${report_version_id}`);
    }

    const markdown_content = reportVersion.markdownContent;
    if (!markdown_content) {
      throw new Error(`Report version ${report_version_id} has no markdown content`);
    }

    if (reportVersion.status === 'ready' && reportVersion.mrpPdfAttachmentId) {
      console.log(
        `[PDF Processor] Report version ${report_version_id} is already ready. Skipping duplicate processing.`,
      );
      return {
        research_project_id,
        report_version_id,
        attachment_id: reportVersion.mrpPdfAttachmentId,
        status: 'completed',
      };
    }

    // Get research project details
    const project = await prisma.researchProject.findUnique({
      where: { id: research_project_id },
    });

    if (!project) {
      throw new Error(`Research project not found: ${research_project_id}`);
    }

    // Convert markdown to HTML
    const htmlContent = markdownToHtml(markdown_content);
    const fullHtml = generateHtmlTemplate(htmlContent, project.title);

    // Generate PDF with Puppeteer
    browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const page = await browser.newPage();
    await page.setContent(fullHtml, { waitUntil: 'networkidle0' });

    const pdfBuffer = await page.pdf({
      format: 'A4',
      margin: {
        top: '20mm',
        right: '15mm',
        bottom: '20mm',
        left: '15mm',
      },
      printBackground: true,
    });

    await browser.close();

    const versionNumber = reportVersion.versionNumber;

    // Generate S3 key with report version to avoid cross-version overwrites.
    const s3Key = `mrp/${research_project_id}/v${versionNumber}/master.pdf`;
    const fileName = `${project.title.replace(/[^a-z0-9]/gi, '_')}_v${versionNumber}.pdf`;
    const checksumSha256 = createHash('sha256').update(pdfBuffer).digest('hex');

    await uploadBufferToS3(s3Key, pdfBuffer, 'application/pdf');

    // Keep attachment operations idempotent for retry jobs.
    const attachment = reportVersion.mrpPdfAttachmentId
      ? await prisma.attachment.update({
          where: { id: reportVersion.mrpPdfAttachmentId },
          data: {
            fileName,
            contentType: 'application/pdf',
            sizeBytes: BigInt(pdfBuffer.length),
            checksumSha256,
            s3Key,
            status: 'completed',
          },
        })
      : await prisma.attachment.create({
          data: {
            researchProjectId: research_project_id,
            kind: 'generated_report',
            fileName,
            contentType: 'application/pdf',
            sizeBytes: BigInt(pdfBuffer.length),
            checksumSha256,
            s3Key,
            status: 'completed',
          },
        });

    // Guarded status transition first, then write attachment data only if it succeeded
    const versionTransitioned = await transitionReportVersion(prisma, report_version_id, 'generating', 'ready');
    if (versionTransitioned.transitioned) {
      await prisma.reportVersion.update({
        where: { id: report_version_id },
        data: {
          mrpPdfAttachmentId: attachment.id,
          fileSizeBytes: BigInt(pdfBuffer.length),
          pageCount: Math.ceil(pdfBuffer.length / 5000),
        },
      });
    }

    // Guarded transition: processing → completed (watchdog may have already failed it)
    await transitionProject(prisma, research_project_id, 'processing', 'completed', {
      completedAt: new Date(),
    });

    // Enqueue embeddings with reference-only payload (processor reads content from DB)
    await embeddingsQueue.add(
      'generate-embeddings',
      {
        researchProjectId: research_project_id,
        reportVersionId: report_version_id,
      },
      {
        jobId: `embeddings-${research_project_id}-v${report_version_id}`,
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 5000,
        },
      },
    );

    console.log(`[PDF Processor] PDF generated and uploaded successfully`);
    console.log(`[PDF Processor] Enqueued embeddings generation for version ${report_version_id}`);

    return {
      research_project_id,
      report_version_id,
      attachment_id: attachment.id,
      status: 'completed',
    };
  } catch (error) {
    console.error(`[PDF Processor] Error generating PDF:`, error);

    if (browser) {
      await browser.close();
    }

    // Guarded failure transitions — won't overwrite if another process already moved state
    try {
      await transitionReportVersion(prisma, report_version_id, 'generating', 'failed');
      await transitionProject(prisma, research_project_id, 'processing', 'failed');
    } catch (updateError) {
      console.error(`[PDF Processor] Failed to update status:`, updateError);
    }

    throw error;
  }
}

