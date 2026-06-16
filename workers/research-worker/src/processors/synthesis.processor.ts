// Load .env FIRST before any other imports that might need it
import { config } from 'dotenv';

import { resolve } from 'path';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { createHash } from 'crypto';

import { FLAGS } from '@workers/shared/feature-flags';
import {
  computeSynthesisChecksum,
  type SynthesisInputTask,
} from '@workers/shared/synthesis-checksum';
import {
  INTEGRATION_AI_OUTPUT_SCHEMA_VERSION,
  INTEGRATION_AI_PROMPT_VERSION,
} from '@backend/modules/ai/services/versioning/integration-synthesis-versions';
import { SafetyService } from '@backend/modules/ai/safety/safety.service';
import { LLMBudgetExceededError } from '@backend/modules/ai/llm/errors/llm.errors';
import { QUEUE_NAMES } from '@backend/common/queues/queue-names';
import {
  buildQueueOutboxPayload,
  createQueueOutboxEvent,
} from '@backend/common/outbox/outbox-events';
import {
  callIntegrationAIWithMetadata,
  callIntegrationAIPartialWithMetadata,
} from '@backend/modules/ai/clients/integration-client';
import { buildBenchmarkScoreData } from '@backend/modules/ai/services/services/benchmark-score.service';
import type { SynthesisResults } from '@backend/modules/ai/services/types/integration-ai.types';
import type { Prisma } from '@prisma/client';
import { getWorkerPrisma } from '@workers/shared/dependencies';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { SynthesisJobPayloadSchema } from '@workers/shared/schemas/job-payload.schemas';
import {
  claimWorkflowStep,
  ensureWorkflowStep,
  transitionProject,
  transitionReportVersion,
  transitionWorkflowStep,
  WORKFLOW_STEP_TYPES,
} from '@workers/shared/state-machine';
import { runWithWorkflowStepHeartbeat } from '@workers/shared/workflow-step-heartbeat';
import { Job } from 'bullmq';

const prisma = getWorkerPrisma();

const logger = createLogger('synthesis-processor');
const safetyService = new SafetyService();

const PDF_JOB_ATTEMPTS = parseInt(process.env.PDF_JOB_ATTEMPTS || '3', 10);
const PDF_JOB_BACKOFF_DELAY_MS = parseInt(process.env.PDF_JOB_BACKOFF_DELAY_MS || '10000', 10);

function workflowStepsEnabled(): boolean {
  return FLAGS.WORKFLOW_SHADOW || FLAGS.WORKFLOW_CUTOVER;
}

function synthesisStepKey(payload: {
  report_version_id?: string;
  report_version_number?: number;
  is_refinement?: boolean;
}): string {
  if (payload.report_version_id) return `report:${payload.report_version_id}`;
  return `initial-v${payload.report_version_number ?? 1}`;
}

async function claimSynthesisStep(args: {
  researchProjectId: string;
  stepKey: string;
  jobId: string;
  correlationId?: string;
  maxAttempts: number;
  jobLogger: ReturnType<typeof logger.child>;
}): Promise<boolean> {
  if (!workflowStepsEnabled()) return true;

  try {
    const claim = await claimWorkflowStep(prisma as any, {
      researchProjectId: args.researchProjectId,
      stepType: WORKFLOW_STEP_TYPES.SYNTHESIS,
      stepKey: args.stepKey,
      jobId: args.jobId,
      maxAttempts: args.maxAttempts,
      correlationId: args.correlationId,
      phase: 'synthesizing',
    });
    metrics.increment('workflow_step_claim_total', {
      step_type: WORKFLOW_STEP_TYPES.SYNTHESIS,
      claimed: String(claim.claimed),
      mode: FLAGS.WORKFLOW_CUTOVER ? 'cutover' : 'shadow',
    });
    if (!claim.claimed && FLAGS.WORKFLOW_CUTOVER) {
      args.jobLogger.info('Skipping synthesis because workflow step is not claimable', {
        reason: claim.reason,
        status: claim.status,
      });
      return false;
    }
  } catch (error) {
    metrics.increment('workflow_step_shadow_error_total', {
      step_type: WORKFLOW_STEP_TYPES.SYNTHESIS,
    });
    if (FLAGS.WORKFLOW_CUTOVER) throw error;
    args.jobLogger.warn('Workflow synthesis step shadow claim failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return true;
}

async function transitionSynthesisStep(args: {
  researchProjectId: string;
  stepKey: string;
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
      WORKFLOW_STEP_TYPES.SYNTHESIS,
      args.stepKey,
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
      step_type: WORKFLOW_STEP_TYPES.SYNTHESIS,
    });
    if (FLAGS.WORKFLOW_CUTOVER) throw error;
    args.jobLogger.warn('Workflow synthesis step transition failed in shadow mode', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function isBudgetExceededError(error: unknown): boolean {
  return (
    error instanceof LLMBudgetExceededError ||
    (error instanceof Error && error.name === 'LLMBudgetExceededError')
  );
}

type SynthesisTaskInput = {
  id: string;
  taskId: string;
  taskName: string;
  assignedAgent: string;
  resultData: unknown;
  markdownReport: string | null;
};

type SynthesizedReportQuality = {
  status: 'passed' | 'degraded' | 'failed';
  score: number;
  findings: string[];
  pdfAllowed: boolean;
};

function toIntegrationTask(task: SynthesisTaskInput) {
  return {
    id: task.id,
    taskId: task.taskId,
    taskName: task.taskName,
    assignedAgent: task.assignedAgent,
    resultData: (task.resultData ?? {}) as Record<string, unknown>,
    markdownReport: task.markdownReport ?? '',
  };
}

function hasEvidenceContract(task: SynthesisTaskInput): boolean {
  const resultData = task.resultData;
  if (!resultData || typeof resultData !== 'object') {
    return false;
  }
  const data = resultData as Record<string, unknown>;
  return Array.isArray(data.claims) || Array.isArray(data.sources);
}

function evaluateSynthesizedReportQuality(
  markdown: string,
  tasks: SynthesisTaskInput[],
): SynthesizedReportQuality {
  const trimmed = markdown.trim();
  const findings: string[] = [];

  if (trimmed.length < 20) {
    findings.push('Synthesized report is too short to be useful.');
  }
  if (!/^##\s+/m.test(trimmed)) {
    findings.push('Synthesized report is missing section headings.');
  }

  const evidenceBackedTasks = tasks.filter(hasEvidenceContract);
  if (evidenceBackedTasks.length > 0 && !/https?:\/\//i.test(trimmed)) {
    findings.push('Synthesized report is missing source URLs from evidence-backed task outputs.');
  }

  const hasDegradedMarker = /Synthesis Quality Warning|degraded synthesis metadata/i.test(trimmed);
  if (hasDegradedMarker) {
    findings.push('One or more synthesis components used an explicit degraded fallback path.');
  }

  const failed = findings.some((finding) =>
    finding.includes('too short') ||
    finding.includes('missing source URLs'),
  );

  if (failed) {
    return {
      status: 'failed',
      score: 0,
      findings,
      pdfAllowed: false,
    };
  }

  return {
    status: findings.length > 0 ? 'degraded' : 'passed',
    score: findings.length > 0 ? 0.75 : 1,
    findings,
    pdfAllowed: true,
  };
}

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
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
  const workflowStepKey = synthesisStepKey(payload);
  const synthesisWorkflowClaimed = await claimSynthesisStep({
    researchProjectId: research_project_id,
    stepKey: workflowStepKey,
    jobId: String(job.id ?? payload.job_id ?? `synthesis-${research_project_id}`),
    correlationId: correlation_id,
    maxAttempts: job.opts?.attempts ?? 3,
    jobLogger,
  });
  if (!synthesisWorkflowClaimed) {
    return { research_project_id, status: 'workflow_step_not_claimed' };
  }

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

    const cachedTasksForRefinement = isRefinement
      ? await loadCachedTasksForRefinement(
          research_project_id,
          targetReportVersionId!,
        )
      : [];

    // T3 provenance: always persist the logical synthesis input hash. The
    // feature flag below controls cache reuse only, not auditability.
    let synthesisInputTasks: SynthesisInputTask[] = tasks.map(toChecksumTask);
    if (isRefinement) {
      synthesisInputTasks = [
        ...synthesisInputTasks,
        ...cachedTasksForRefinement.map(toChecksumTask),
      ];
    }
    const synthesisInputChecksum = computeSynthesisChecksum(synthesisInputTasks);

    let combinedReport: string;
    let synthesisResults: SynthesisResults | undefined;
    let cachedBenchmarkScore:
      | {
          marketViability: unknown;
          implementationDifficulty: unknown;
          competitiveAdvantage: unknown;
          financialFeasibility: unknown;
          overallSuccessProbability: unknown;
          reasoning: unknown;
        }
      | null = null;
    let cacheHit = false;
    const runSynthesisOperation = () =>
      runWithWorkflowStepHeartbeat({
        enabled: workflowStepsEnabled(),
        prisma,
        researchProjectId: research_project_id,
        stepType: WORKFLOW_STEP_TYPES.SYNTHESIS,
        stepKey: workflowStepKey,
        jobId: String(job.id ?? payload.job_id ?? `synthesis-${research_project_id}`),
        logger: jobLogger,
        operation: () =>
          isRefinement
            ? synthesizeRefinementReport(
                research_project_id,
                tasks,
                cachedTasksForRefinement,
              )
            : callIntegrationAIWithMetadata(research_project_id),
      });

    if (FLAGS.SYNTHESIS_CHECKSUM && synthesisInputChecksum) {
      const cached = await prisma.reportVersion.findFirst({
        where: {
          researchProjectId: research_project_id,
          synthesisInputChecksum,
          synthesisPromptVersion: INTEGRATION_AI_PROMPT_VERSION,
          synthesisSchemaVersion: INTEGRATION_AI_OUTPUT_SCHEMA_VERSION,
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
        cachedBenchmarkScore = await (prisma as any).benchmarkScore.findUnique({
          where: { reportVersionId: cached.id },
          select: {
            marketViability: true,
            implementationDifficulty: true,
            competitiveAdvantage: true,
            financialFeasibility: true,
            overallSuccessProbability: true,
            reasoning: true,
          },
        });
        metrics.increment('synthesis_checksum_cache_hit_total', {});
        jobLogger.info('Synthesis cache hit — reusing markdown', {
          cachedVersionId: cached.id,
          cachedVersionNumber: cached.versionNumber,
        });
      } else {
        metrics.increment('synthesis_checksum_cache_miss_total', {});
        const synthesisResult = await runSynthesisOperation();
        combinedReport = synthesisResult.markdownReport;
        synthesisResults = synthesisResult.synthesisResults;
      }
    } else {
      const synthesisResult = await runSynthesisOperation();
      combinedReport = synthesisResult.markdownReport;
      synthesisResults = synthesisResult.synthesisResults;
    }

    const synthesisSafety = safetyService.checkAgentOutput({
      markdownReport: combinedReport,
      resultData: {},
    });
    if (synthesisSafety.action === 'block') {
      throw new Error(synthesisSafety.userMessage ?? 'Synthesized report failed safety review.');
    }
    combinedReport = synthesisSafety.sanitized.markdownReport;

    // Partial quorum runs: banner is injected before quality scoring so the caveat
    // is part of the persisted markdown checksum, not a post-hoc UI overlay.
    if (payload.is_degraded && (payload.failed_task_count ?? 0) > 0) {
      const sectionLabel =
        payload.failed_task_count === 1 ? 'section' : 'sections';
      combinedReport = `> **Note:** ${payload.failed_task_count} research ${sectionLabel} could not be completed and are omitted from this report.\n\n${combinedReport}`;
      jobLogger.warn('Synthesizing degraded report with missing task sections', {
        failedTaskCount: payload.failed_task_count,
        completedTaskCount: tasks.length,
      });
    }

    const reportQuality = evaluateSynthesizedReportQuality(combinedReport, tasks);
    if (reportQuality.status === 'failed') {
      metrics.increment('synthesis_quality_failed_total', {});
      throw new Error(`Synthesized report failed quality gate: ${reportQuality.findings.join('; ')}`);
    }
    if (reportQuality.status === 'degraded') {
      metrics.increment('synthesis_quality_degraded_total', {});
    }

    const markdownChecksumSha256 = createHash('sha256').update(combinedReport).digest('hex');
    const initialReportStatus = reportQuality.status === 'degraded' ? 'degraded' : 'generating';
    const reportSafetyMetadata: Prisma.InputJsonValue = toJsonValue({
      ...synthesisSafety.metadata,
      synthesis_quality: reportQuality,
      ...(synthesisResults
        ? {
            synthesis_components: synthesisResults.components,
            integration_quality: synthesisResults.quality,
          }
        : {
            synthesis_components: null,
            integration_quality: null,
            synthesis_metadata_source: 'checksum_cache',
          }),
    });

    const reportVersion = await prisma.$transaction(async (tx) => {
      const version = isRefinement
        ? await tx.reportVersion.update({
            where: { id: targetReportVersionId },
            data: {
              status: initialReportStatus,
              markdownContent: combinedReport,
              markdownChecksumSha256,
              synthesisPromptVersion: INTEGRATION_AI_PROMPT_VERSION,
              synthesisSchemaVersion: INTEGRATION_AI_OUTPUT_SCHEMA_VERSION,
              synthesisInputChecksum,
              safetyMetadata: reportSafetyMetadata,
            },
          })
        : await tx.reportVersion.upsert({
            where: {
              researchProjectId_versionNumber: {
                researchProjectId: research_project_id,
                versionNumber: reportVersionNumber,
              },
            },
            create: {
              researchProjectId: research_project_id,
              versionNumber: reportVersionNumber,
              status: initialReportStatus,
              markdownContent: combinedReport,
              markdownChecksumSha256,
              synthesisPromptVersion: INTEGRATION_AI_PROMPT_VERSION,
              synthesisSchemaVersion: INTEGRATION_AI_OUTPUT_SCHEMA_VERSION,
              synthesisInputChecksum,
              safetyMetadata: reportSafetyMetadata,
            },
            update: {
              status: initialReportStatus,
              markdownContent: combinedReport,
              markdownChecksumSha256,
              synthesisPromptVersion: INTEGRATION_AI_PROMPT_VERSION,
              synthesisSchemaVersion: INTEGRATION_AI_OUTPUT_SCHEMA_VERSION,
              synthesisInputChecksum,
              safetyMetadata: reportSafetyMetadata,
            },
          });

      if (synthesisResults?.benchmarkScores) {
        const scoreData = buildBenchmarkScoreData(synthesisResults.benchmarkScores);
        await (tx as any).benchmarkScore.upsert({
          where: { reportVersionId: version.id },
          create: {
            researchProjectId: research_project_id,
            reportVersionId: version.id,
            ...scoreData,
          },
          update: scoreData,
        });
      } else if (cachedBenchmarkScore) {
        await (tx as any).benchmarkScore.upsert({
          where: { reportVersionId: version.id },
          create: {
            researchProjectId: research_project_id,
            reportVersionId: version.id,
            marketViability: cachedBenchmarkScore.marketViability,
            implementationDifficulty: cachedBenchmarkScore.implementationDifficulty,
            competitiveAdvantage: cachedBenchmarkScore.competitiveAdvantage,
            financialFeasibility: cachedBenchmarkScore.financialFeasibility,
            overallSuccessProbability: cachedBenchmarkScore.overallSuccessProbability,
            reasoning: toJsonValue(cachedBenchmarkScore.reasoning),
          },
          update: {
            marketViability: cachedBenchmarkScore.marketViability,
            implementationDifficulty: cachedBenchmarkScore.implementationDifficulty,
            competitiveAdvantage: cachedBenchmarkScore.competitiveAdvantage,
            financialFeasibility: cachedBenchmarkScore.financialFeasibility,
            overallSuccessProbability: cachedBenchmarkScore.overallSuccessProbability,
            reasoning: toJsonValue(cachedBenchmarkScore.reasoning),
          },
        });
      }

      await createQueueOutboxEvent(tx as any, {
        idempotencyKey: `pdf-${research_project_id}-v${reportVersionNumber}`,
        aggregateType: 'report_version',
        aggregateId: version.id,
        metadata: { correlation_id },
        payload: buildQueueOutboxPayload(
          QUEUE_NAMES.PDF_GENERATION,
          'generate-pdf',
          {
            job_id: `pdf-${research_project_id}-v${reportVersionNumber}`,
            correlation_id,
            research_project_id,
            report_version_id: version.id,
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
        ),
      });

      if (workflowStepsEnabled()) {
        try {
          await ensureWorkflowStep(tx as any, {
            researchProjectId: research_project_id,
            stepType: WORKFLOW_STEP_TYPES.PDF,
            stepKey: version.id,
            maxAttempts: PDF_JOB_ATTEMPTS,
            correlationId: correlation_id,
            phase: 'rendering',
            inputChecksum: markdownChecksumSha256,
            metadata: {
              report_version_number: reportVersionNumber,
              report_quality_status: reportQuality.status,
            },
          });
        } catch (error) {
          metrics.increment('workflow_step_shadow_error_total', {
            step_type: WORKFLOW_STEP_TYPES.PDF,
          });
          if (FLAGS.WORKFLOW_CUTOVER) throw error;
          jobLogger.warn('Workflow PDF step shadow creation failed', {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      return version;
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

    if (reportQuality.status === 'passed') {
      // Transition report version generating → pdf_pending so the watchdog
      // can distinguish "synthesis writing markdown" from "PDF rendering".
      await transitionReportVersion(prisma, reportVersion.id, 'generating', 'pdf_pending').catch(
        (err) =>
          jobLogger.warn('Could not transition report version to pdf_pending', {
            reportVersionId: reportVersion.id,
            error: err instanceof Error ? err.message : String(err),
          }),
      );
    } else {
      jobLogger.warn('Report version left in degraded state while PDF is generated', {
        reportVersionId: reportVersion.id,
        findings: reportQuality.findings,
      });
    }

    // Transition project synthesizing → rendering (PDF worker picks up from here)
    await transitionProject(prisma, research_project_id, 'synthesizing', 'rendering').catch(
      (err) =>
        jobLogger.warn('Could not transition project to rendering', {
          error: err instanceof Error ? err.message : String(err),
        }),
    );
    await transitionSynthesisStep({
      researchProjectId: research_project_id,
      stepKey: workflowStepKey,
      toStatus: 'completed',
      outputChecksum: markdownChecksumSha256,
      jobLogger,
    });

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

    if (isBudgetExceededError(error)) {
      job.discard?.();
      await prisma.researchProject.updateMany({
        where: { id: research_project_id, budgetExceededAt: null },
        data: { budgetExceededAt: new Date() },
      }).catch((updateError: unknown) =>
        jobLogger.warn('Failed to mark budgetExceededAt', {
          error: updateError instanceof Error ? updateError.message : String(updateError),
        }),
      );
      metrics.increment('budget_project_exhausted_total', {});
      await transitionProject(prisma, research_project_id, 'synthesizing', 'failed').catch(
        (transitionError: unknown) =>
          jobLogger.warn('Could not fail project after budget exhaustion', {
            error:
              transitionError instanceof Error
                ? transitionError.message
                : String(transitionError),
          }),
      );
    }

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

    const finalAttempt = ((job.attemptsMade ?? 0) + 1) >= (job.opts?.attempts ?? 1);
    await transitionSynthesisStep({
      researchProjectId: research_project_id,
      stepKey: workflowStepKey,
      toStatus: finalAttempt || isBudgetExceededError(error) ? 'failed' : 'pending',
      failureCode: isBudgetExceededError(error) ? 'budget_exceeded' : 'synthesis_failed',
      failureMessage: error instanceof Error ? error.message : String(error),
      jobLogger,
    });

    throw error;
  }
}

async function synthesizeRefinementReport(
  researchProjectId: string,
  updatedTasks: SynthesisTaskInput[],
  cachedTasks: SynthesisTaskInput[],
): Promise<{
  markdownReport: string;
  synthesisResults: SynthesisResults;
}> {
  return callIntegrationAIPartialWithMetadata(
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

