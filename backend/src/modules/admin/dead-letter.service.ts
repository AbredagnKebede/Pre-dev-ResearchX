import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import { Prisma } from '@prisma/client';
import { DeadLetterQueue } from '../../common/queues/dead-letter.queue';
import { QUEUE_NAMES } from '../../common/queues/queue-names';
import {
  buildQueueOutboxPayload,
  createQueueOutboxEvent,
} from '../../common/outbox/outbox-events';
import { PrismaService } from '../../common/prisma/prisma.service';
import { getMaxTaskAttempts } from '../../common/retry/task-attempts.config';
import {
  AgentEntitlementError,
  assertAgentAccess,
  resolveTierFromSubscriptions,
} from '../ai/entitlements/agent-entitlements';

interface DeadLetterEntry {
  originalQueue: string;
  originalJobId: string;
  originalJobName?: string;
  payload: unknown;
  payloadHash?: string;
  errorMessage: string;
  errorStack?: string;
  errorCode?: string;
  failureCause?: string;
  correlationId?: string;
  attemptsMade: number;
  failedAt: string;
  replayEligibility?: {
    replayable: boolean;
    reason: string;
    logicalIdempotencyKey: string;
  };
}

export interface DeadLetterSummary {
  jobId: string;
  originalQueue: string;
  originalJobId: string;
  originalJobName?: string;
  payloadHash?: string;
  attemptsMade: number;
  failedAt: string;
  errorMessage: string;
  errorCode?: string;
  failureCause?: string;
  correlationId?: string;
  replayable: boolean;
}

export interface DeadLetterDetail extends DeadLetterSummary {
  payload: unknown;
  errorStack?: string;
  replayEligibility?: DeadLetterEntry['replayEligibility'];
}

export interface ReplayResult {
  jobId: string;
  originalQueue: string;
  reenqueuedAs: string;
  logicalIdempotencyKey: string;
  status: 'replayed';
}

const REPLAY_ATTEMPTS = 3;
const REPLAY_BACKOFF_MS = 30_000;
const MAX_TASK_ATTEMPTS = getMaxTaskAttempts();

const REPLAY_QUEUE_CONFIG: Record<
  string,
  {
    jobName: string;
    aggregateType: string;
    usesLlmBudget: boolean;
  }
> = {
  [QUEUE_NAMES.RESEARCH_SUBMISSIONS]: {
    jobName: 'process-submission',
    aggregateType: 'research_project',
    usesLlmBudget: true,
  },
  [QUEUE_NAMES.RESEARCH_TASKS]: {
    jobName: 'process-task',
    aggregateType: 'research_task',
    usesLlmBudget: true,
  },
  [QUEUE_NAMES.RESEARCH_SYNTHESIS]: {
    jobName: 'synthesize-report',
    aggregateType: 'research_project',
    usesLlmBudget: true,
  },
  [QUEUE_NAMES.RESEARCH_REFINEMENTS]: {
    jobName: 'process-refinement',
    aggregateType: 'report_version',
    usesLlmBudget: true,
  },
  [QUEUE_NAMES.PDF_GENERATION]: {
    jobName: 'generate-pdf',
    aggregateType: 'report_version',
    usesLlmBudget: false,
  },
  [QUEUE_NAMES.EMBEDDINGS_GENERATE]: {
    jobName: 'generate-embeddings',
    aggregateType: 'report_version',
    usesLlmBudget: false,
  },
  [QUEUE_NAMES.MONITORING_SCRAPE]: {
    jobName: 'scrape-monitoring',
    aggregateType: 'research_project',
    usesLlmBudget: false,
  },
  [QUEUE_NAMES.DIGESTS_WEEKLY]: {
    jobName: 'send-weekly-digest',
    aggregateType: 'user',
    usesLlmBudget: false,
  },
  [QUEUE_NAMES.NOTIFICATIONS_EMAIL]: {
    jobName: 'send-email',
    aggregateType: 'user',
    usesLlmBudget: false,
  },
};

type ReplayPayload = Record<string, unknown>;

@Injectable()
export class DeadLetterService {
  private readonly logger = new Logger(DeadLetterService.name);
  private readonly dlq: Queue;

  /* istanbul ignore next -- Nest dependency injection constructor has no runtime branch behavior. */
  constructor(
    deadLetterQueue: DeadLetterQueue,
    private readonly prisma: PrismaService
  ) {
    this.dlq = deadLetterQueue.queue;
  }

  async list(
    offset = 0,
    limit = 20
  ): Promise<{ entries: DeadLetterSummary[]; total: number }> {
    const [jobs, total] = await Promise.all([
      this.dlq.getJobs(
        ['failed', 'waiting', 'completed'],
        offset,
        offset + limit - 1
      ),
      this.dlq.count(),
    ]);

    const entries: DeadLetterSummary[] = jobs.map(job => {
      const data = job.data as DeadLetterEntry;
      return {
        jobId: String(job.id ?? ''),
        originalQueue: data.originalQueue ?? 'unknown',
        originalJobId: data.originalJobId ?? '',
        originalJobName: data.originalJobName,
        payloadHash: data.payloadHash,
        attemptsMade: data.attemptsMade ?? 0,
        failedAt: data.failedAt ?? '',
        errorMessage: data.errorMessage ?? '',
        errorCode: data.errorCode,
        failureCause: data.failureCause,
        correlationId: data.correlationId,
        replayable: data.replayEligibility?.replayable ?? true,
      };
    });

    return { entries, total };
  }

  async inspect(dlqJobId: string): Promise<DeadLetterDetail> {
    const job = await this.dlq.getJob(dlqJobId);

    if (!job) {
      throw new NotFoundException(`Dead-letter entry not found: ${dlqJobId}`);
    }

    const data = job.data as DeadLetterEntry;

    return {
      jobId: dlqJobId,
      originalQueue: data.originalQueue ?? 'unknown',
      originalJobId: data.originalJobId ?? '',
      originalJobName: data.originalJobName,
      payloadHash: data.payloadHash,
      attemptsMade: data.attemptsMade ?? 0,
      failedAt: data.failedAt ?? '',
      errorMessage: data.errorMessage ?? '',
      errorCode: data.errorCode,
      failureCause: data.failureCause,
      correlationId: data.correlationId,
      replayable: data.replayEligibility?.replayable ?? true,
      payload: data.payload,
      errorStack: data.errorStack,
      replayEligibility: data.replayEligibility,
    };
  }

  /**
   * Re-enqueues the original payload to its source queue with a fresh attempt budget.
   * The DLQ entry is retained as an audit record — it is NOT removed on replay.
   * A failed replay creates a new DLQ entry, preventing silent loss.
   */
  async replay(dlqJobId: string): Promise<ReplayResult> {
    const detail = await this.inspect(dlqJobId);
    const queueConfig = REPLAY_QUEUE_CONFIG[detail.originalQueue];

    if (!queueConfig) {
      throw new BadRequestException(
        `Dead-letter replay is not supported for queue: ${detail.originalQueue}`
      );
    }

    if (detail.replayEligibility && !detail.replayEligibility.replayable) {
      throw new BadRequestException(
        `Dead-letter entry is not replayable: ${detail.replayEligibility.reason}`
      );
    }

    const reenqueuedJobId = `replay-${detail.originalJobId}-${Date.now()}`;
    const logicalIdempotencyKey =
      detail.replayEligibility?.logicalIdempotencyKey ??
      `dead-letter-replay:${detail.originalQueue}:${detail.originalJobId}`;
    const replayPayload = this.withReplayJobId(detail.payload, reenqueuedJobId);
    const aggregateId = this.resolveAggregateId(
      detail.originalQueue,
      replayPayload
    );
    const correlationId = this.resolveCorrelationId(
      replayPayload,
      detail.correlationId
    );

    await this.enforceReplaySafety(
      detail,
      replayPayload,
      queueConfig.usesLlmBudget
    );

    await this.prisma.$transaction(async tx => {
      if (detail.originalQueue === QUEUE_NAMES.RESEARCH_TASKS) {
        await this.prepareTaskReplay(tx, replayPayload);
      }

      await createQueueOutboxEvent(tx, {
        idempotencyKey: logicalIdempotencyKey,
        aggregateType: queueConfig.aggregateType,
        aggregateId,
        metadata: {
          replay_origin: 'dead_letter_admin',
          dlq_job_id: dlqJobId,
          original_job_id: detail.originalJobId,
          payload_hash: detail.payloadHash,
          correlation_id: correlationId,
        },
        payload: buildQueueOutboxPayload(
          detail.originalQueue,
          detail.originalJobName || queueConfig.jobName,
          replayPayload,
          {
            jobId: reenqueuedJobId,
            attempts: REPLAY_ATTEMPTS,
            backoff: { type: 'exponential', delay: REPLAY_BACKOFF_MS },
            removeOnComplete: { count: 50 },
            removeOnFail: false,
            priority: this.resolveReplayPriority(replayPayload),
          }
        ),
      });
    });

    this.logger.log(
      `Scheduled DLQ replay ${dlqJobId} -> ${reenqueuedJobId} on ${detail.originalQueue}`
    );

    return {
      jobId: dlqJobId,
      originalQueue: detail.originalQueue,
      reenqueuedAs: reenqueuedJobId,
      logicalIdempotencyKey,
      status: 'replayed',
    };
  }

  private withReplayJobId(
    payload: unknown,
    replayJobId: string
  ): ReplayPayload {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException(
        'Dead-letter payload is not a queue payload object.'
      );
    }

    return {
      ...(payload as ReplayPayload),
      job_id: replayJobId,
    };
  }

  private resolveAggregateId(
    queueName: string,
    payload: ReplayPayload
  ): string | undefined {
    if (queueName === QUEUE_NAMES.RESEARCH_TASKS) {
      return this.readString(payload.task_row_id);
    }
    if (
      queueName === QUEUE_NAMES.RESEARCH_REFINEMENTS ||
      queueName === QUEUE_NAMES.PDF_GENERATION
    ) {
      return this.readString(payload.report_version_id);
    }
    if (queueName === QUEUE_NAMES.EMBEDDINGS_GENERATE) {
      return this.readString(payload.reportVersionId);
    }
    if (
      queueName === QUEUE_NAMES.DIGESTS_WEEKLY ||
      queueName === QUEUE_NAMES.NOTIFICATIONS_EMAIL
    ) {
      return this.readString(payload.userId);
    }

    return this.resolveProjectId(payload);
  }

  private resolveProjectId(payload: ReplayPayload): string | undefined {
    return (
      this.readString(payload.research_project_id) ??
      this.readString(payload.researchProjectId)
    );
  }

  private resolveCorrelationId(
    payload: ReplayPayload,
    fallback?: string
  ): string | undefined {
    return (
      this.readString(payload.correlation_id) ??
      this.readString(payload.correlationId) ??
      fallback
    );
  }

  private resolveReplayPriority(payload: ReplayPayload): number | undefined {
    const priority = payload.queue_priority;
    return typeof priority === 'number' &&
      Number.isInteger(priority) &&
      priority > 0
      ? priority
      : undefined;
  }

  private async enforceReplaySafety(
    detail: DeadLetterDetail,
    payload: ReplayPayload,
    usesLlmBudget: boolean
  ): Promise<void> {
    if (detail.originalQueue === QUEUE_NAMES.RESEARCH_TASKS) {
      await this.enforceTaskReplaySafety(payload);
      return;
    }

    if (usesLlmBudget) {
      const projectId = this.resolveProjectId(payload);
      if (!projectId) {
        throw new BadRequestException(
          'Replay payload does not contain a research project ID.'
        );
      }
      await this.assertProjectBudgetAllowsReplay(projectId);
    }
  }

  private async enforceTaskReplaySafety(payload: ReplayPayload): Promise<void> {
    const taskRowId = this.readString(payload.task_row_id);
    if (!taskRowId) {
      throw new BadRequestException(
        'Task replay payload does not contain task_row_id.'
      );
    }

    const task = await this.prisma.researchTask.findUnique({
      where: { id: taskRowId },
      select: {
        id: true,
        status: true,
        attemptsMade: true,
        assignedAgent: true,
        researchProject: {
          select: {
            id: true,
            budgetExceededAt: true,
            llmCallsCount: true,
            llmCallsLimit: true,
            llmTokensUsed: true,
            llmTokensLimit: true,
            owner: {
              select: {
                subscriptions: {
                  where: { status: { in: ['active', 'trial'] } },
                  orderBy: { createdAt: 'desc' },
                  take: 1,
                  select: { tier: true },
                },
              },
            },
          },
        },
      },
    });

    if (!task) {
      throw new NotFoundException(
        `Task not found for dead-letter replay: ${taskRowId}`
      );
    }
    if (task.status === 'completed') {
      throw new BadRequestException(
        'Completed tasks cannot be replayed from dead-letter.'
      );
    }
    if (task.status !== 'failed' && task.status !== 'pending') {
      throw new ConflictException(
        `Task is not replayable while status is ${task.status}.`
      );
    }
    if (task.attemptsMade >= MAX_TASK_ATTEMPTS) {
      throw new BadRequestException(
        `Task has exhausted its retry budget (${task.attemptsMade}/${MAX_TASK_ATTEMPTS}).`
      );
    }

    const tier = resolveTierFromSubscriptions(
      task.researchProject.owner.subscriptions
    );
    try {
      assertAgentAccess(task.assignedAgent, tier);
    } catch (error) {
      if (error instanceof AgentEntitlementError) {
        throw new ForbiddenException(error.message);
      }
      /* istanbul ignore next -- assertAgentAccess only throws AgentEntitlementError in production. */
      throw error;
    }

    this.assertBudgetFieldsAllowReplay(
      task.researchProject.id,
      task.researchProject
    );
  }

  private async assertProjectBudgetAllowsReplay(
    projectId: string
  ): Promise<void> {
    const project = await this.prisma.researchProject.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        budgetExceededAt: true,
        llmCallsCount: true,
        llmCallsLimit: true,
        llmTokensUsed: true,
        llmTokensLimit: true,
      },
    });

    if (!project) {
      throw new NotFoundException(
        `Research project not found for dead-letter replay: ${projectId}`
      );
    }

    this.assertBudgetFieldsAllowReplay(project.id, project);
  }

  private assertBudgetFieldsAllowReplay(
    projectId: string,
    project: {
      budgetExceededAt: Date | null;
      llmCallsCount: number;
      llmCallsLimit: number | null;
      llmTokensUsed: bigint;
      llmTokensLimit: bigint | null;
    }
  ): void {
    if (project.budgetExceededAt) {
      throw new ForbiddenException(
        'Project has exceeded its LLM execution budget. Replay is unavailable.'
      );
    }
    if (
      project.llmCallsLimit !== null &&
      project.llmCallsCount >= project.llmCallsLimit
    ) {
      throw new ForbiddenException(
        `Project ${projectId} has exhausted its LLM call budget.`
      );
    }
    if (
      project.llmTokensLimit !== null &&
      project.llmTokensUsed >= project.llmTokensLimit
    ) {
      throw new ForbiddenException(
        `Project ${projectId} has exhausted its LLM token budget.`
      );
    }
  }

  private async prepareTaskReplay(
    tx: Prisma.TransactionClient,
    payload: ReplayPayload
  ): Promise<void> {
    const taskRowId = this.readString(payload.task_row_id);
    if (!taskRowId) {
      throw new BadRequestException(
        'Task replay payload does not contain task_row_id.'
      );
    }

    const task = await tx.researchTask.findUnique({
      where: { id: taskRowId },
      select: { status: true, version: true },
    });

    if (!task || task.status !== 'failed') {
      return;
    }

    const reset = await tx.researchTask.updateMany({
      where: {
        id: taskRowId,
        status: 'failed',
        version: task.version,
      },
      data: {
        status: 'pending',
        errorMessage: null,
        currentJobId: null,
        version: { increment: 1 },
      },
    });

    if (reset.count !== 1) {
      throw new ConflictException(
        'Task state changed concurrently while scheduling replay.'
      );
    }
  }

  private readString(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }
}
