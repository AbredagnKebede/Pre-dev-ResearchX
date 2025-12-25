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
import * as fs from 'fs/promises';
import * as path from 'path';

const prisma = new PrismaClient();

/**
 * Mock S3 upload function (stores locally)
 * Uses shared storage at monorepo root so backend can access files
 */
async function uploadToS3(key: string, buffer: Buffer): Promise<string> {
  // PDF worker is in workers/pdf-worker/, so go up two levels to monorepo root
  const monorepoRoot = path.resolve(process.cwd(), '../..');
  const storagePath = path.join(monorepoRoot, 'storage', 's3-mock', 'researchx-dev-documents');
  const filePath = path.join(storagePath, key);
  const dir = path.dirname(filePath);

  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(filePath, buffer);

  console.log(`[MOCK S3] Uploaded PDF to: ${filePath}`);
  return key;
}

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
  const { research_project_id, report_version_id, markdown_content } = job.data;

  console.log(`[PDF Processor] Generating PDF for project ${research_project_id}, version ${report_version_id}`);

  let browser;
  try {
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

    // Generate S3 key
    const s3Key = `mrp/${research_project_id}/v1/master.pdf`;
    const fileName = `${project.title.replace(/[^a-z0-9]/gi, '_')}_v1.pdf`;

    // Upload to S3 (mock)
    await uploadToS3(s3Key, pdfBuffer);

    // Create attachments record
    const attachment = await prisma.attachment.create({
      data: {
        researchProjectId: research_project_id,
        kind: 'generated_report',
        fileName,
        contentType: 'application/pdf',
        sizeBytes: BigInt(pdfBuffer.length),
        s3Key,
      },
    });

    // Update report_version with attachment
    await prisma.reportVersion.update({
      where: { id: report_version_id },
      data: {
        status: 'ready',
        mrpPdfAttachmentId: attachment.id,
        fileSizeBytes: BigInt(pdfBuffer.length),
        pageCount: Math.ceil(pdfBuffer.length / 5000), // Rough estimate
      },
    });

    // Update research_projects status to 'completed'
    await prisma.researchProject.update({
      where: { id: research_project_id },
      data: {
        status: 'completed',
        completedAt: new Date(),
      },
    });

    console.log(`[PDF Processor] PDF generated and uploaded successfully`);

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

    // Update report version status to 'failed'
    try {
      await prisma.reportVersion.update({
        where: { id: report_version_id },
        data: { status: 'failed' },
      });

      await prisma.researchProject.update({
        where: { id: research_project_id },
        data: { status: 'failed' },
      });
    } catch (updateError) {
      console.error(`[PDF Processor] Failed to update status:`, updateError);
    }

    throw error;
  }
}

