import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DeadLetterService } from './dead-letter.service';
import { DeadLetterQueue } from '../../common/queues/dead-letter.queue';
import { PrismaService } from '../../common/prisma/prisma.service';

// Surfaces the private replay helpers under test without leaking `any`.
type DeadLetterServiceInternals = {
  resolveAggregateId(
    queueName: string,
    payload: Record<string, unknown>
  ): string | undefined;
  prepareTaskReplay(
    tx: unknown,
    payload: Record<string, unknown>
  ): Promise<void>;
};

const PROJECT_ID = '11111111-1111-1111-1111-111111111111';
const TASK_ID = '22222222-2222-2222-2222-222222222222';

function makeEntry(overrides: Record<string, unknown> = {}) {
  return {
    originalQueue: 'research-tasks',
    originalJobId: 'task-original',
    originalJobName: 'process-task',
    payload: {
      research_project_id: PROJECT_ID,
      task_row_id: TASK_ID,
      task_id: 'ST-001',
      task_name: 'Market sizing',
      assigned_agent: 'market_intelligence_ai',
      correlation_id: '33333333-3333-3333-3333-333333333333',
      queue_priority: 5,
    },
    payloadHash: 'a'.repeat(64),
    errorMessage: 'provider timed out',
    errorCode: 'PROVIDER_TIMEOUT',
    failureCause: 'transient_provider',
    correlationId: '33333333-3333-3333-3333-333333333333',
    attemptsMade: 3,
    failedAt: '2026-05-09T00:00:00.000Z',
    replayEligibility: {
      replayable: true,
      reason: 'eligible_after_operator_review',
      logicalIdempotencyKey: 'dead-letter-replay:research-tasks:task-original',
    },
    ...overrides,
  };
}

function makeTask(overrides: Record<string, unknown> = {}) {
  return {
    id: TASK_ID,
    status: 'failed',
    version: 7,
    attemptsMade: 2,
    assignedAgent: 'market_intelligence_ai',
    researchProject: {
      id: PROJECT_ID,
      budgetExceededAt: null,
      llmCallsCount: 2,
      llmCallsLimit: 10,
      llmTokensUsed: BigInt(500),
      llmTokensLimit: BigInt(10_000),
      owner: {
        subscriptions: [{ tier: 'premium' }],
      },
    },
    ...overrides,
  };
}

function makeProject(overrides: Record<string, unknown> = {}) {
  return {
    id: PROJECT_ID,
    budgetExceededAt: null,
    llmCallsCount: 2,
    llmCallsLimit: 10,
    llmTokensUsed: BigInt(500),
    llmTokensLimit: BigInt(10_000),
    ...overrides,
  };
}

describe('DeadLetterService', () => {
  let service: DeadLetterService;
  let dlq: { getJobs: jest.Mock; count: jest.Mock; getJob: jest.Mock };
  let prisma: {
    researchTask: { findUnique: jest.Mock; updateMany: jest.Mock };
    researchProject: { findUnique: jest.Mock };
    outboxEvent: { upsert: jest.Mock };
    $transaction: jest.Mock;
  };
  const internals = () => service as unknown as DeadLetterServiceInternals;

  beforeEach(() => {
    dlq = {
      getJobs: jest.fn(),
      count: jest.fn(),
      getJob: jest.fn(),
    };
    prisma = {
      researchTask: {
        findUnique: jest.fn(),
        updateMany: jest.fn(),
      },
      researchProject: {
        findUnique: jest.fn(),
      },
      outboxEvent: {
        upsert: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn(
        async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma)
      ),
    };
    service = new DeadLetterService(
      { queue: dlq } as unknown as DeadLetterQueue,
      prisma as unknown as PrismaService
    );
    jest.spyOn(Date, 'now').mockReturnValue(1_715_000_000_000);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('lists structured replay metadata for operator triage', async () => {
    dlq.getJobs.mockResolvedValue([{ id: 'dlq-1', data: makeEntry() }]);
    dlq.count.mockResolvedValue(1);

    await expect(service.list()).resolves.toMatchObject({
      total: 1,
      entries: [
        {
          jobId: 'dlq-1',
          originalQueue: 'research-tasks',
          originalJobId: 'task-original',
          originalJobName: 'process-task',
          payloadHash: 'a'.repeat(64),
          errorCode: 'PROVIDER_TIMEOUT',
          failureCause: 'transient_provider',
          correlationId: '33333333-3333-3333-3333-333333333333',
          replayable: true,
        },
      ],
    });
  });

  it('lists malformed DLQ entries with defensive defaults', async () => {
    dlq.getJobs.mockResolvedValue([{ data: {} }]);
    dlq.count.mockResolvedValue(1);

    await expect(service.list(2, 5)).resolves.toMatchObject({
      total: 1,
      entries: [
        {
          jobId: '',
          originalQueue: 'unknown',
          originalJobId: '',
          attemptsMade: 0,
          failedAt: '',
          errorMessage: '',
          replayable: true,
        },
      ],
    });
    expect(dlq.getJobs).toHaveBeenCalledWith(
      ['failed', 'waiting', 'completed'],
      2,
      6
    );
  });

  it('inspects malformed DLQ entries with defensive defaults', async () => {
    dlq.getJob.mockResolvedValue({ data: { payload: { userId: 'user-1' } } });

    await expect(service.inspect('dlq-malformed')).resolves.toMatchObject({
      jobId: 'dlq-malformed',
      originalQueue: 'unknown',
      originalJobId: '',
      attemptsMade: 0,
      failedAt: '',
      errorMessage: '',
      replayable: true,
      payload: { userId: 'user-1' },
    });
  });

  it('rejects non-replayable failures before writing an outbox event', async () => {
    dlq.getJob.mockResolvedValue({
      id: 'dlq-1',
      data: makeEntry({
        replayEligibility: {
          replayable: false,
          reason: 'budget_exceeded',
          logicalIdempotencyKey:
            'dead-letter-replay:research-tasks:task-original',
        },
      }),
    });

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      BadRequestException
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns 404 when inspecting a missing DLQ entry', async () => {
    dlq.getJob.mockResolvedValue(null);

    await expect(service.inspect('missing-dlq')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('rejects replay for unsupported source queues', async () => {
    dlq.getJob.mockResolvedValue({
      id: 'dlq-1',
      data: makeEntry({
        originalQueue: 'pipeline-watchdog',
        replayEligibility: undefined,
      }),
    });

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('rejects replay when the stored payload is not an object', async () => {
    dlq.getJob.mockResolvedValue({
      id: 'dlq-1',
      data: makeEntry({ payload: 'not-a-payload-object' }),
    });

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('rejects LLM-bearing replay when the payload has no project id', async () => {
    dlq.getJob.mockResolvedValue({
      id: 'dlq-1',
      data: makeEntry({
        originalQueue: 'research-synthesis',
        originalJobId: 'synthesis-original',
        originalJobName: 'synthesize-report',
        payload: { report_version_number: 1 },
        replayEligibility: undefined,
      }),
    });

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('rejects LLM-bearing replay when the project no longer exists', async () => {
    dlq.getJob.mockResolvedValue({
      id: 'dlq-1',
      data: makeEntry({
        originalQueue: 'research-synthesis',
        originalJobId: 'synthesis-original',
        originalJobName: 'synthesize-report',
        payload: { research_project_id: PROJECT_ID },
        replayEligibility: undefined,
      }),
    });
    prisma.researchProject.findUnique.mockResolvedValue(null);

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('rejects LLM-bearing replay when the project budget is exhausted', async () => {
    dlq.getJob.mockResolvedValue({
      id: 'dlq-1',
      data: makeEntry({
        originalQueue: 'research-synthesis',
        originalJobId: 'synthesis-original',
        originalJobName: 'synthesize-report',
        payload: { research_project_id: PROJECT_ID },
        replayEligibility: {
          replayable: true,
          reason: 'eligible_after_operator_review',
          logicalIdempotencyKey:
            'dead-letter-replay:research-synthesis:synthesis-original',
        },
      }),
    });
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({ budgetExceededAt: new Date('2026-05-09T00:00:00.000Z') })
    );

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      ForbiddenException
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects LLM-bearing replay when the call counter is at its limit', async () => {
    dlq.getJob.mockResolvedValue({
      id: 'dlq-1',
      data: makeEntry({
        originalQueue: 'research-synthesis',
        originalJobId: 'synthesis-original',
        originalJobName: 'synthesize-report',
        payload: { research_project_id: PROJECT_ID },
        replayEligibility: undefined,
      }),
    });
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({ llmCallsCount: 10, llmCallsLimit: 10 })
    );

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });

  it('rejects LLM-bearing replay when the token counter is at its limit', async () => {
    dlq.getJob.mockResolvedValue({
      id: 'dlq-1',
      data: makeEntry({
        originalQueue: 'research-synthesis',
        originalJobId: 'synthesis-original',
        originalJobName: 'synthesize-report',
        payload: { research_project_id: PROJECT_ID },
        replayEligibility: undefined,
      }),
    });
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({
        llmTokensUsed: BigInt(10_000),
        llmTokensLimit: BigInt(10_000),
      })
    );

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });

  it('rejects task replay when the assigned agent is not entitled for the owner tier', async () => {
    dlq.getJob.mockResolvedValue({ id: 'dlq-1', data: makeEntry() });
    prisma.researchTask.findUnique.mockResolvedValue(
      makeTask({
        assignedAgent: 'osint_ai',
        researchProject: {
          ...makeTask().researchProject,
          owner: { subscriptions: [{ tier: 'basic' }] },
        },
      })
    );

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      ForbiddenException
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects task replay when task_row_id is missing', async () => {
    dlq.getJob.mockResolvedValue({
      id: 'dlq-1',
      data: makeEntry({ payload: { research_project_id: PROJECT_ID } }),
    });

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('rejects task replay when the task no longer exists', async () => {
    dlq.getJob.mockResolvedValue({ id: 'dlq-1', data: makeEntry() });
    prisma.researchTask.findUnique.mockResolvedValue(null);

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('rejects task replay while another worker is processing it', async () => {
    dlq.getJob.mockResolvedValue({ id: 'dlq-1', data: makeEntry() });
    prisma.researchTask.findUnique.mockResolvedValue(
      makeTask({ status: 'processing' })
    );

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      ConflictException
    );
  });

  it('rejects task replay when the task attempt budget is exhausted', async () => {
    dlq.getJob.mockResolvedValue({ id: 'dlq-1', data: makeEntry() });
    prisma.researchTask.findUnique.mockResolvedValue(
      makeTask({ attemptsMade: 5 })
    );

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('resets a failed task and schedules replay through the transactional outbox', async () => {
    dlq.getJob.mockResolvedValue({ id: 'dlq-1', data: makeEntry() });
    prisma.researchTask.findUnique
      .mockResolvedValueOnce(makeTask())
      .mockResolvedValueOnce({ status: 'failed', version: 7 });
    prisma.researchTask.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.replay('dlq-1');

    expect(result).toMatchObject({
      jobId: 'dlq-1',
      originalQueue: 'research-tasks',
      reenqueuedAs: 'replay-task-original-1715000000000',
      logicalIdempotencyKey: 'dead-letter-replay:research-tasks:task-original',
      status: 'replayed',
    });
    expect(prisma.researchTask.updateMany).toHaveBeenCalledWith({
      where: {
        id: TASK_ID,
        status: 'failed',
        version: 7,
      },
      data: {
        status: 'pending',
        errorMessage: null,
        currentJobId: null,
        version: { increment: 1 },
      },
    });
    expect(prisma.outboxEvent.upsert).toHaveBeenCalledTimes(1);
    const outboxArgs = prisma.outboxEvent.upsert.mock.calls[0][0];
    expect(outboxArgs.where).toEqual({
      idempotencyKey: 'dead-letter-replay:research-tasks:task-original',
    });
    expect(outboxArgs.create).toMatchObject({
      idempotencyKey: 'dead-letter-replay:research-tasks:task-original',
      aggregateType: 'research_task',
      aggregateId: TASK_ID,
      eventType: 'bullmq.queue.publish',
      metadata: {
        replay_origin: 'dead_letter_admin',
        dlq_job_id: 'dlq-1',
        original_job_id: 'task-original',
        payload_hash: 'a'.repeat(64),
        correlation_id: '33333333-3333-3333-3333-333333333333',
      },
      payload: {
        queueName: 'research-tasks',
        jobName: 'process-task',
        data: expect.objectContaining({
          job_id: 'replay-task-original-1715000000000',
          task_row_id: TASK_ID,
        }),
        options: expect.objectContaining({
          jobId: 'replay-task-original-1715000000000',
          attempts: 3,
          removeOnFail: false,
          priority: 5,
        }),
      },
      status: 'pending',
    });
  });

  it('schedules pending task replay without resetting task state again', async () => {
    dlq.getJob.mockResolvedValue({ id: 'dlq-1', data: makeEntry() });
    prisma.researchTask.findUnique
      .mockResolvedValueOnce(makeTask({ status: 'pending' }))
      .mockResolvedValueOnce({ status: 'pending', version: 8 });

    await service.replay('dlq-1');

    expect(prisma.researchTask.updateMany).not.toHaveBeenCalled();
    expect(prisma.outboxEvent.upsert).toHaveBeenCalledTimes(1);
  });

  it('rejects replay when failed-task reset loses its CAS race', async () => {
    dlq.getJob.mockResolvedValue({ id: 'dlq-1', data: makeEntry() });
    prisma.researchTask.findUnique
      .mockResolvedValueOnce(makeTask())
      .mockResolvedValueOnce({ status: 'failed', version: 7 });
    prisma.researchTask.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      ConflictException
    );
  });

  it('schedules embeddings replay with camel-case payload ids and default job name', async () => {
    dlq.getJob.mockResolvedValue({
      id: 'dlq-embeddings',
      data: makeEntry({
        originalQueue: 'embeddings-generate',
        originalJobId: 'embeddings-original',
        originalJobName: undefined,
        payload: {
          researchProjectId: PROJECT_ID,
          reportVersionId: '44444444-4444-4444-4444-444444444444',
          correlationId: '33333333-3333-3333-3333-333333333333',
        },
        replayEligibility: undefined,
      }),
    });

    await service.replay('dlq-embeddings');

    const outboxArgs = prisma.outboxEvent.upsert.mock.calls[0][0];
    expect(outboxArgs.create).toMatchObject({
      aggregateType: 'report_version',
      aggregateId: '44444444-4444-4444-4444-444444444444',
      metadata: {
        correlation_id: '33333333-3333-3333-3333-333333333333',
      },
      payload: {
        queueName: 'embeddings-generate',
        jobName: 'generate-embeddings',
        data: expect.objectContaining({
          job_id: 'replay-embeddings-original-1715000000000',
          reportVersionId: '44444444-4444-4444-4444-444444444444',
        }),
        options: expect.objectContaining({
          jobId: 'replay-embeddings-original-1715000000000',
          priority: undefined,
        }),
      },
    });
    expect(prisma.researchProject.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    {
      originalQueue: 'monitoring-scrape',
      originalJobId: 'monitoring-original',
      jobName: 'scrape-monitoring',
      payload: {
        researchProjectId: PROJECT_ID,
        monitoringConfigId: 'config-1',
      },
      aggregateType: 'research_project',
      aggregateId: PROJECT_ID,
    },
    {
      originalQueue: 'digests-weekly',
      originalJobId: 'digest-original',
      jobName: 'send-weekly-digest',
      payload: { userId: 'user-1' },
      aggregateType: 'user',
      aggregateId: 'user-1',
    },
    {
      originalQueue: 'notifications-email',
      originalJobId: 'email-original',
      jobName: 'send-email',
      payload: {
        userId: 'user-1',
        email: 'owner@example.com',
        type: 'weekly_digest',
      },
      aggregateType: 'user',
      aggregateId: 'user-1',
    },
  ])(
    'schedules replay for Step 18 non-LLM queue $originalQueue',
    async entry => {
      dlq.getJob.mockResolvedValue({
        id: `dlq-${entry.originalJobId}`,
        data: makeEntry({
          originalQueue: entry.originalQueue,
          originalJobId: entry.originalJobId,
          originalJobName: undefined,
          payload: entry.payload,
          replayEligibility: undefined,
        }),
      });

      await service.replay(`dlq-${entry.originalJobId}`);

      const outboxArgs = prisma.outboxEvent.upsert.mock.calls[0][0];
      expect(outboxArgs.create).toMatchObject({
        aggregateType: entry.aggregateType,
        aggregateId: entry.aggregateId,
        payload: {
          queueName: entry.originalQueue,
          jobName: entry.jobName,
          data: expect.objectContaining({
            ...entry.payload,
            job_id: `replay-${entry.originalJobId}-1715000000000`,
          }),
          options: expect.objectContaining({
            attempts: 3,
            removeOnFail: false,
          }),
        },
      });
      expect(prisma.researchProject.findUnique).not.toHaveBeenCalled();
    }
  );

  it('uses stored DLQ correlation id as replay metadata fallback', async () => {
    dlq.getJob.mockResolvedValue({
      id: 'dlq-monitoring-fallback',
      data: makeEntry({
        originalQueue: 'monitoring-scrape',
        originalJobId: 'monitoring-fallback',
        originalJobName: undefined,
        payload: {
          researchProjectId: PROJECT_ID,
          monitoringConfigId: 'config-1',
        },
        correlationId: 'fallback-correlation',
        replayEligibility: undefined,
      }),
    });

    await service.replay('dlq-monitoring-fallback');

    const outboxArgs = prisma.outboxEvent.upsert.mock.calls[0][0];
    expect(outboxArgs.create.metadata).toMatchObject({
      correlation_id: 'fallback-correlation',
    });
  });

  it('resolves report version aggregate ids for PDF/refinement queue replays', () => {
    expect(
      internals().resolveAggregateId('pdf-generation', {
        report_version_id: 'report-version-1',
      })
    ).toBe('report-version-1');
    expect(
      internals().resolveAggregateId('research-refinements', {
        report_version_id: 'report-version-2',
      })
    ).toBe('report-version-2');
  });

  it('rejects direct task replay preparation without task_row_id', async () => {
    await expect(
      internals().prepareTaskReplay(prisma, {})
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects replay for completed tasks to avoid duplicate completed work', async () => {
    dlq.getJob.mockResolvedValue({ id: 'dlq-1', data: makeEntry() });
    prisma.researchTask.findUnique.mockResolvedValue(
      makeTask({ status: 'completed' })
    );

    await expect(service.replay('dlq-1')).rejects.toBeInstanceOf(
      BadRequestException
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
