import { PrismaClient } from '@prisma/client';
import { createLogger } from '@workers/shared/logger';
import { ExportJobPayloadSchema } from '@workers/shared/schemas/job-payload.schemas';
import { Job } from 'bullmq';
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from 'docx';
import { marked } from 'marked';

import { uploadToS3 as defaultUploadToS3 } from '../services/s3-client';

const logger = createLogger('export-worker');

/** Injectable boundary so the processor is unit-testable without a DB or S3. */
export interface ExportProcessorDeps {
  prisma: PrismaClient;
  uploadToS3: (key: string, buffer: Buffer, contentType?: string) => Promise<string>;
}

let defaultDeps: ExportProcessorDeps | null = null;

/* istanbul ignore next -- bootstrap wiring; behavior is tested via injected deps. */
function getDefaultDeps(): ExportProcessorDeps {
  if (!defaultDeps) {
    defaultDeps = {
      prisma: new PrismaClient(),
      uploadToS3: defaultUploadToS3,
    };
  }
  return defaultDeps;
}

/**
 * Release the lazily-created Prisma client on shutdown so SIGTERM/SIGINT does
 * not leak the connection. Safe when no default deps were ever created.
 */
export async function closeDefaultDeps(): Promise<void> {
  const deps = defaultDeps;
  if (!deps) return;
  /* istanbul ignore next -- only the lazily-created production client reaches here. */
  defaultDeps = null;
  /* istanbul ignore next */
  await deps.prisma.$disconnect();
}

/* istanbul ignore next -- thin BullMQ adapter around the injected processor. */
export async function processExportGeneration(job: Job) {
  return processExportGenerationWithDeps(job, getDefaultDeps());
}

/** Concatenate every completed task's markdown report into one document body. */
export async function aggregateMarkdownFromTasks(
  prisma: PrismaClient,
  researchProjectId: string,
): Promise<string> {
  const tasks = await prisma.researchTask.findMany({
    where: { researchProjectId, status: 'completed' },
    orderBy: { taskId: 'asc' },
  });

  if (tasks.length === 0) {
    throw new Error('No completed tasks found for export');
  }

  const markdownSections = tasks
    .map((task) => {
      if (!task.markdownReport) {
        return null;
      }
      const header = task.taskName ? `## ${task.taskName}\n\n` : '';
      return header + task.markdownReport;
    })
    .filter((section): section is string => section !== null);

  return markdownSections.join('\n\n---\n\n');
}

/** Emit accumulated list lines as DOCX bullet paragraphs and clear the buffer. */
function flushList(children: Paragraph[], listItems: string[]): void {
  for (const item of listItems) {
    children.push(
      new Paragraph({
        text: item.replace(/^[-*]\s*/, '').replace(/^\d+\.\s*/, ''),
        bullet: { level: 0 },
      }),
    );
  }
  listItems.length = 0;
}

/**
 * Render markdown to a DOCX buffer.
 *
 * Intentionally a lightweight line-based renderer (headings, lists, bold/italic)
 * rather than a full markdown AST walk. KNOWN LIMITATION: tables, code blocks,
 * blockquotes and nested lists are NOT rendered in DOCX (the HTML export, which
 * uses `marked`, does support them). Upgrading to full fidelity is a deliberate
 * behavior change and is out of scope for hardening — see README.
 */
export async function generateDocx(markdown: string, title: string): Promise<Buffer> {
  const children: Paragraph[] = [];

  children.push(
    new Paragraph({
      text: title,
      heading: HeadingLevel.TITLE,
      spacing: { after: 400 },
    }),
  );

  const lines = markdown.split('\n');
  let inList = false;
  const listItems: string[] = [];

  const closeListIfOpen = (): void => {
    if (inList) {
      flushList(children, listItems);
      inList = false;
    }
  };

  for (const rawLine of lines) {
    if (rawLine === undefined) continue;
    const line = rawLine.trim();

    if (!line) {
      closeListIfOpen();
      continue;
    }

    if (line.startsWith('# ')) {
      closeListIfOpen();
      children.push(
        new Paragraph({
          text: line.substring(2),
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 300, after: 200 },
        }),
      );
    } else if (line.startsWith('## ')) {
      closeListIfOpen();
      children.push(
        new Paragraph({
          text: line.substring(3),
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 200, after: 150 },
        }),
      );
    } else if (line.startsWith('### ')) {
      closeListIfOpen();
      children.push(
        new Paragraph({
          text: line.substring(4),
          heading: HeadingLevel.HEADING_3,
          spacing: { before: 150, after: 100 },
        }),
      );
    } else if (line.match(/^[-*]\s/) || line.match(/^\d+\.\s/)) {
      inList = true;
      listItems.push(line);
    } else {
      closeListIfOpen();
      children.push(
        new Paragraph({
          children: parseInlineRuns(line),
          spacing: { after: 200 },
        }),
      );
    }
  }

  closeListIfOpen();

  const doc = new Document({ sections: [{ children }] });
  return Packer.toBuffer(doc);
}

/** Split a paragraph into bold/italic-aware DOCX text runs. */
function parseInlineRuns(line: string): TextRun[] {
  const textRuns: TextRun[] = [];
  let pos = 0;

  while (pos < line.length) {
    const boldMatch = line.substring(pos).match(/\*\*(.*?)\*\*/);
    const italicMatch = line.substring(pos).match(/\*(.*?)\*/);

    // Prefer bold on a tie: the italic regex also matches `**` (as an empty
    // italic) at the same index, so `<` here would let `**bold**` be consumed as
    // an empty italic and bold would never render. `<=` makes `**` win.
    if (boldMatch && (!italicMatch || boldMatch.index! <= italicMatch.index!)) {
      if (boldMatch.index! > 0) {
        textRuns.push(new TextRun(line.substring(pos, pos + boldMatch.index!)));
      }
      textRuns.push(new TextRun({ text: boldMatch[1], bold: true }));
      pos += boldMatch.index! + boldMatch[0].length;
    } else if (italicMatch) {
      if (italicMatch.index! > 0) {
        textRuns.push(new TextRun(line.substring(pos, pos + italicMatch.index!)));
      }
      textRuns.push(new TextRun({ text: italicMatch[1], italics: true }));
      pos += italicMatch.index! + italicMatch[0].length;
    } else {
      textRuns.push(new TextRun(line.substring(pos)));
      break;
    }
  }

  return textRuns.length > 0 ? textRuns : [new TextRun(line)];
}

/** Escape a value for safe interpolation into HTML text/attribute contexts. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Render markdown to a standalone HTML document.
 *
 * SECURITY: `title` is user-controlled (project title) and is HTML-escaped
 * before interpolation. The markdown body is rendered with `marked` and is NOT
 * sanitized — it originates from AI agents over RAG-retrieved web content, so it
 * is only semi-trusted. This file is served as a download attachment, not inline
 * app HTML. Body sanitization (e.g. `sanitize-html`) would require a new
 * dependency and is tracked as a follow-up — see README "Error Behavior".
 */
export function generateHtml(markdown: string, title: string): string {
  // marked is invoked synchronously (no async extensions registered), so it
  // returns a string at runtime; its type signature is the `string | Promise`
  // union, hence the assertion. `async: false` documents the synchronous intent.
  const htmlContent = marked.parse(markdown, {
    breaks: true,
    gfm: true,
    async: false,
  }) as string;
  const safeTitle = escapeHtml(title);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
  <style>
    body { font-family: 'Georgia', 'Times New Roman', serif; line-height: 1.6; max-width: 900px; margin: 0 auto; padding: 40px 20px; color: #333; background-color: #fff; }
    h1 { color: #2c3e50; border-bottom: 3px solid #3498db; padding-bottom: 10px; margin-top: 30px; font-size: 2.5em; }
    h2 { color: #34495e; margin-top: 25px; border-bottom: 2px solid #ecf0f1; padding-bottom: 5px; font-size: 2em; }
    h3 { color: #7f8c8d; margin-top: 20px; font-size: 1.5em; }
    p { margin: 15px 0; text-align: justify; }
    ul, ol { margin: 15px 0; padding-left: 30px; }
    li { margin: 8px 0; }
    table { width: 100%; border-collapse: collapse; margin: 20px 0; }
    th, td { border: 1px solid #ddd; padding: 12px; text-align: left; }
    th { background-color: #3498db; color: white; }
    strong { color: #2c3e50; font-weight: 600; }
    code { background-color: #f4f4f4; padding: 2px 6px; border-radius: 3px; font-family: 'Courier New', monospace; }
    pre { background-color: #f4f4f4; padding: 15px; border-radius: 5px; overflow-x: auto; }
    blockquote { border-left: 4px solid #3498db; margin: 20px 0; padding-left: 20px; color: #555; font-style: italic; }
    hr { border: none; border-top: 2px solid #ecf0f1; margin: 30px 0; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <h1>${safeTitle}</h1>
  ${htmlContent}
</body>
</html>`;
}

interface RenderedExport {
  fileBuffer: Buffer;
  fileExtension: string;
  contentType: string;
  fileName: string;
}

/** Produce the export artifact for a single format. */
async function renderExport(
  format: 'docx' | 'md' | 'html',
  markdownContent: string,
  projectTitle: string,
  versionNumber: number,
): Promise<RenderedExport> {
  switch (format) {
    case 'docx':
      return {
        fileBuffer: await generateDocx(markdownContent, projectTitle),
        fileExtension: 'docx',
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        fileName: `research_report_v${versionNumber}.docx`,
      };
    case 'md': {
      // Normalize trailing whitespace and collapse 3+ blank lines so the
      // downloaded markdown is clean regardless of how task reports were stored.
      const cleanedMarkdown = markdownContent
        .split('\n')
        .map((line) => line.trimEnd())
        .join('\n')
        .replace(/\n{3,}/g, '\n\n');
      return {
        fileBuffer: Buffer.from(cleanedMarkdown, 'utf-8'),
        fileExtension: 'md',
        contentType: 'text/markdown',
        fileName: `research_report_v${versionNumber}.md`,
      };
    }
    case 'html':
      return {
        fileBuffer: Buffer.from(generateHtml(markdownContent, projectTitle), 'utf-8'),
        fileExtension: 'html',
        contentType: 'text/html',
        fileName: `research_report_v${versionNumber}.html`,
      };
  }
}

export async function processExportGenerationWithDeps(
  job: Pick<Job, 'data'>,
  deps: ExportProcessorDeps,
) {
  const { research_project_id, report_version_id, format, requested_by, export_id } =
    ExportJobPayloadSchema.parse(job.data);

  logger.info('Generating export', {
    research_project_id,
    report_version_id,
    format,
    export_id,
  });

  const reportVersion = await deps.prisma.reportVersion.findUnique({
    where: { id: report_version_id },
    include: { researchProject: true },
  });

  if (!reportVersion) {
    throw new Error(`Report version not found: ${report_version_id}`);
  }
  if (reportVersion.status !== 'ready') {
    throw new Error(`Report version is not ready for export. Status: ${reportVersion.status}`);
  }

  const project = reportVersion.researchProject;
  const markdownContent = await aggregateMarkdownFromTasks(deps.prisma, research_project_id);

  const { fileBuffer, fileExtension, contentType, fileName } = await renderExport(
    format,
    markdownContent,
    project.title,
    reportVersion.versionNumber,
  );

  const s3Key = `exports/${research_project_id}/${export_id}.${fileExtension}`;
  await deps.uploadToS3(s3Key, fileBuffer, contentType);

  // Idempotent on export_id: a retry after a successful-but-unacked run (worker
  // crash/stall) re-uploads to the same S3 key and refreshes the row instead of
  // failing on a duplicate-PK insert. `status` is set to `completed` here — the
  // column defaults to `pending`, and a bare insert would leave finished exports
  // permanently marked pending.
  const attachment = await deps.prisma.attachment.upsert({
    where: { id: export_id },
    create: {
      id: export_id,
      researchProjectId: research_project_id,
      uploadedBy: requested_by,
      kind: 'export',
      status: 'completed',
      fileName,
      contentType,
      sizeBytes: BigInt(fileBuffer.length),
      s3Key,
    },
    update: {
      status: 'completed',
      fileName,
      contentType,
      sizeBytes: BigInt(fileBuffer.length),
      s3Key,
    },
  });

  logger.info('Export generated and uploaded', {
    export_id,
    attachmentId: attachment.id,
    sizeBytes: fileBuffer.length,
  });

  return {
    research_project_id,
    report_version_id,
    export_id,
    attachment_id: attachment.id,
    format,
    status: 'completed',
  };
}
