// Load .env FIRST before any other imports that might need it
import { resolve } from 'path';

import { config } from 'dotenv';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { Job } from 'bullmq';

import { createHash } from 'crypto';

import { getWorkerPrisma } from '@workers/shared/dependencies';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { uploadBufferToS3 } from '@workers/shared/s3';

import { QUEUE_NAMES } from '../../../../backend/src/common/queues/queue-names';
import { PdfJobPayloadSchema } from '../../../shared/src/schemas/job-payload.schemas';

import {
  claimWorkflowStep,
  ensureWorkflowStep,
  transitionProject,
  transitionReportVersion,
  transitionWorkflowStep,
  WORKFLOW_STEP_TYPES,
} from '@workers/shared/state-machine';
import { FLAGS } from '@workers/shared/feature-flags';

import { getPuppeteerBrowser } from '../services/browser-pool';

import {
  buildQueueOutboxPayload,
  createQueueOutboxEvent,
} from '@backend/common/outbox/outbox-events';
import { runWithWorkflowStepHeartbeat } from '@workers/shared/workflow-step-heartbeat';

const prisma = getWorkerPrisma();
const logger = createLogger('pdf-processor');

function workflowStepsEnabled(): boolean {
  return FLAGS.WORKFLOW_SHADOW || FLAGS.WORKFLOW_CUTOVER;
}

async function claimPdfStep(args: {
  researchProjectId: string;
  reportVersionId: string;
  jobId: string;
  correlationId?: string;
  maxAttempts: number;
  jobLogger: ReturnType<typeof logger.child>;
}): Promise<boolean> {
  if (!workflowStepsEnabled()) return true;

  try {
    const claim = await claimWorkflowStep(prisma as any, {
      researchProjectId: args.researchProjectId,
      stepType: WORKFLOW_STEP_TYPES.PDF,
      stepKey: args.reportVersionId,
      jobId: args.jobId,
      maxAttempts: args.maxAttempts,
      correlationId: args.correlationId,
      phase: 'rendering',
    });
    metrics.increment('workflow_step_claim_total', {
      step_type: WORKFLOW_STEP_TYPES.PDF,
      claimed: String(claim.claimed),
      mode: FLAGS.WORKFLOW_CUTOVER ? 'cutover' : 'shadow',
    });
    if (!claim.claimed && FLAGS.WORKFLOW_CUTOVER) {
      args.jobLogger.info('Skipping PDF because workflow step is not claimable', {
        reason: claim.reason,
        status: claim.status,
      });
      return false;
    }
  } catch (error) {
    metrics.increment('workflow_step_shadow_error_total', {
      step_type: WORKFLOW_STEP_TYPES.PDF,
    });
    if (FLAGS.WORKFLOW_CUTOVER) throw error;
    args.jobLogger.warn('Workflow PDF step shadow claim failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return true;
}

async function transitionPdfStep(args: {
  researchProjectId: string;
  reportVersionId: string;
  toStatus: 'completed' | 'failed' | 'pending';
  outputChecksum?: string;
  failureCode?: string;
  failureMessage?: string;
  jobLogger: ReturnType<typeof logger.child>;
}): Promise<void> {
  if (!workflowStepsEnabled()) return;

  try {
    await transitionWorkflowStep(
      prisma as any,
      args.researchProjectId,
      WORKFLOW_STEP_TYPES.PDF,
      args.reportVersionId,
      'processing',
      args.toStatus,
      {
        currentJobId: null,
        outputChecksum: args.outputChecksum,
        failureCode: args.failureCode,
        failureMessage: args.failureMessage,
        lastHeartbeatAt: new Date(),
      },
    );
  } catch (error) {
    metrics.increment('workflow_step_shadow_error_total', {
      step_type: WORKFLOW_STEP_TYPES.PDF,
    });
    if (FLAGS.WORKFLOW_CUTOVER) throw error;
    args.jobLogger.warn('Workflow PDF step shadow transition failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Escape HTML-significant characters so untrusted text cannot inject markup. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Convert markdown to HTML.
 *
 * SECURITY: the markdown is AI/RAG-sourced and only semi-trusted, and the result
 * is rendered by a headless Chrome (Puppeteer). The raw text is HTML-escaped
 * FIRST so any embedded `<script>`/`<img onerror=…>` becomes inert text; the
 * markdown transforms below then add only the small, fixed set of tags we
 * intend. Without this, a prompt-injected report could execute JS or trigger
 * outbound requests during PDF rendering. (Note: this is a deliberately minimal
 * renderer — see README; the security property does not depend on its fidelity.)
 */
function markdownToHtml(markdown: string): string {
  let html = escapeHtml(markdown)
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
 * Generate HTML template for PDF. `title` is user-controlled (project title) and
 * is HTML-escaped before interpolation.
 */
function generateHtmlTemplate(content: string, title: string): string {
  const safeTitle = escapeHtml(title);
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>${safeTitle}</title>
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
  const { correlation_id, research_project_id, report_version_id } = payload;
  const jobLogger = logger.child({
    correlationId: correlation_id,
    researchProjectId: research_project_id,
    jobId: String(job.id ?? payload.job_id ?? ''),
  });

  jobLogger.info('Generating PDF', { reportVersionId: report_version_id });
  const pdfWorkflowClaimed = await claimPdfStep({
    researchProjectId: research_project_id,
    reportVersionId: report_version_id,
    jobId: String(job.id ?? payload.job_id ?? `pdf-${research_project_id}-v${report_version_id}`),
    correlationId: correlation_id,
    maxAttempts: job.opts?.attempts ?? 3,
    jobLogger,
  });
  if (!pdfWorkflowClaimed) {
    return { research_project_id, report_version_id, status: 'workflow_step_not_claimed' };
  }

  try {
    const startedAt = Date.now();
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

    if (
      (reportVersion.status === 'ready' || reportVersion.status === 'degraded') &&
      reportVersion.mrpPdfAttachmentId
    ) {
      jobLogger.info('Report version already ready, skipping duplicate PDF job', {
        reportVersionId: report_version_id,
      });
      await transitionPdfStep({
        researchProjectId: research_project_id,
        reportVersionId: report_version_id,
        toStatus: 'completed',
        jobLogger,
      });
      return {
        research_project_id,
        report_version_id,
        attachment_id: reportVersion.mrpPdfAttachmentId,
        status: reportVersion.status === 'degraded' ? 'completed_degraded' : 'completed',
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

    const pdfBuffer = await runWithWorkflowStepHeartbeat({
      enabled: workflowStepsEnabled(),
      prisma,
      researchProjectId: research_project_id,
      stepType: WORKFLOW_STEP_TYPES.PDF,
      stepKey: report_version_id,
      jobId: String(job.id ?? payload.job_id ?? `pdf-${research_project_id}-v${report_version_id}`),
      logger: jobLogger,
      operation: async () => {
        // The browser is shared per worker process; each job owns only its page.
        const browser = await getPuppeteerBrowser();
        const page = await browser.newPage();
        try {
          // Defense-in-depth: the report HTML is static (inline CSS only) and
          // needs no scripting to render, so disabling JS neutralizes any
          // residual injected handlers before content is loaded.
          await page.setJavaScriptEnabled(false);
          await page.setContent(fullHtml, { waitUntil: 'networkidle0' });

          return await page.pdf({
            format: 'A4',
            margin: {
              top: '20mm',
              right: '15mm',
              bottom: '20mm',
              left: '15mm',
            },
            printBackground: true,
          });
        } finally {
          await page.close().catch((closeError: unknown) =>
            jobLogger.warn('Failed to close Puppeteer page after PDF render', {
              error: closeError instanceof Error ? closeError : new Error(String(closeError)),
            }),
          );
        }
      },
    });

    const versionNumber = reportVersion.versionNumber;

    // Generate S3 key with report version to avoid cross-version overwrites.
    const s3Key = `mrp/${research_project_id}/v${versionNumber}/master.pdf`;
    const fileName = `${project.title.replace(/[^a-z0-9]/gi, '_')}_v${versionNumber}.pdf`;
    const checksumSha256 = createHash('sha256').update(pdfBuffer).digest('hex');

    await uploadBufferToS3(s3Key, pdfBuffer, 'application/pdf');

    const isDegradedReport = reportVersion.status === 'degraded';
    const { attachment } = await prisma.$transaction(async (tx) => {
      // Keep attachment operations idempotent for retry jobs.
      const attachmentRecord = reportVersion.mrpPdfAttachmentId
        ? await tx.attachment.update({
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
        : await tx.attachment.create({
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

      let versionTransitioned = { transitioned: isDegradedReport };
      if (!isDegradedReport) {
        // Accept pdf_pending -> ready (new path) or generating -> ready (legacy fallback).
        versionTransitioned = await transitionReportVersion(
          tx as any,
          report_version_id,
          'pdf_pending',
          'ready',
        );
      }
      if (!versionTransitioned.transitioned) {
        versionTransitioned = await transitionReportVersion(
          tx as any,
          report_version_id,
          'generating',
          'ready',
        );
      }
      if (versionTransitioned.transitioned) {
        await tx.reportVersion.update({
          where: { id: report_version_id },
          data: {
            mrpPdfAttachmentId: attachmentRecord.id,
            fileSizeBytes: BigInt(pdfBuffer.length),
            pageCount: Math.ceil(pdfBuffer.length / 5000),
          },
        });
      }

      // Primary path: rendering -> completed (new sub-state lifecycle).
      // Fallback: accept processing/refining -> completed for in-flight legacy projects.
      const completedViaRendering = await transitionProject(
        tx as any,
        research_project_id,
        'rendering',
        'completed',
        { completedAt: new Date() },
      );
      if (!completedViaRendering.transitioned) {
        await transitionProject(
          tx as any,
          research_project_id,
          ['processing', 'refining'],
          'completed',
          { completedAt: new Date() },
        );
      }
      if (workflowStepsEnabled()) {
        try {
          await (tx as any).researchWorkflow.updateMany({
            where: { researchProjectId: research_project_id },
            data: { phase: 'completed' },
          });
        } catch (error) {
          metrics.increment('workflow_step_shadow_error_total', {
            step_type: 'aggregate',
          });
          if (FLAGS.WORKFLOW_CUTOVER) throw error;
          jobLogger.warn('Workflow completed phase shadow update failed', {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      await createQueueOutboxEvent(tx as any, {
        idempotencyKey: `embeddings-${research_project_id}-v${report_version_id}`,
        aggregateType: 'report_version',
        aggregateId: report_version_id,
        metadata: { correlation_id },
        payload: buildQueueOutboxPayload(
          QUEUE_NAMES.EMBEDDINGS_GENERATE,
          'generate-embeddings',
          {
            researchProjectId: research_project_id,
            reportVersionId: report_version_id,
            correlationId: correlation_id,
          },
          {
            jobId: `embeddings-${research_project_id}-v${report_version_id}`,
            attempts: 3,
            backoff: {
              type: 'exponential',
              delay: 5000,
            },
          },
        ),
      });

      if (workflowStepsEnabled()) {
        try {
          await ensureWorkflowStep(tx as any, {
            researchProjectId: research_project_id,
            stepType: WORKFLOW_STEP_TYPES.EMBEDDINGS,
            stepKey: report_version_id,
            maxAttempts: 3,
            correlationId: correlation_id,
            phase: 'completed',
            inputChecksum: checksumSha256,
            metadata: {
              report_version_id,
              attachment_id: attachmentRecord.id,
            },
          });
        } catch (error) {
          metrics.increment('workflow_step_shadow_error_total', {
            step_type: WORKFLOW_STEP_TYPES.EMBEDDINGS,
          });
          if (FLAGS.WORKFLOW_CUTOVER) throw error;
          jobLogger.warn('Workflow embeddings step shadow creation failed', {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      return { attachment: attachmentRecord };
    });

    metrics.observe('queue_job_duration_seconds', (Date.now() - startedAt) / 1000, {
      queue_name: 'pdf-generation',
      status: 'success',
    });
    metrics.increment('pipeline_completed_total', { status: 'success' });
    jobLogger.info('PDF generated and embeddings job enqueued', {
      reportVersionId: report_version_id,
      attachmentId: attachment.id,
      sizeBytes: pdfBuffer.length,
    });
    await transitionPdfStep({
      researchProjectId: research_project_id,
      reportVersionId: report_version_id,
      toStatus: 'completed',
      outputChecksum: checksumSha256,
      jobLogger,
    });

    return {
      research_project_id,
      report_version_id,
      attachment_id: attachment.id,
      status: isDegradedReport ? 'completed_degraded' : 'completed',
    };
  } catch (error) {
    metrics.increment('queue_job_failed_total', { queue_name: 'pdf-generation' });
    jobLogger.error('Error generating PDF', {
      reportVersionId: report_version_id,
      error: error instanceof Error ? error : new Error(String(error)),
    });

    // Guarded failure transitions — won't overwrite if another process already moved state
    try {
      await transitionReportVersion(prisma, report_version_id, 'generating', 'failed');
      await transitionProject(prisma, research_project_id, ['processing', 'refining'], 'failed');
    } catch (updateError) {
      jobLogger.error('Failed to update status after PDF error', {
        error: updateError instanceof Error ? updateError : new Error(String(updateError)),
      });
    }
    // Default to 3 (the configured PDF job attempts) so a missing opts.attempts
    // does not prematurely mark the step failed; matches the claim default.
    const finalAttempt = ((job.attemptsMade ?? 0) + 1) >= (job.opts?.attempts ?? 3);
    await transitionPdfStep({
      researchProjectId: research_project_id,
      reportVersionId: report_version_id,
      toStatus: finalAttempt ? 'failed' : 'pending',
      failureCode: 'pdf_failed',
      failureMessage: error instanceof Error ? error.message : String(error),
      jobLogger,
    });

    throw error;
  }
}

