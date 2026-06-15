/**
 * Step 12 — `ResearchService.retrySingleTask` guardrail tests.
 *
 * The endpoint is intentionally strict; every guardrail listed in the
 * service-level comment has a dedicated test here. We mock the rate
 * limiter to allow by default, then drive specific scenarios for each
 * gate (project access, task ownership, status, attempt cap, budget,
 * rate limit, CAS conflict, queue enqueue).
 */

const ORIGINAL_ENV = { ...process.env };

afterAll(() => {
  process.env = { ...ORIGINAL_ENV };
});

// Eager imports for type positions only — at runtime we re-import these
// classes from the freshly-loaded module graph (see `importService` below)
// so `instanceof` checks share identity with the service under test.
import type {
  BadRequestException as BadRequestExceptionType,
  ConflictException as ConflictExceptionType,
  ForbiddenException as ForbiddenExceptionType,
  HttpException as HttpExceptionType,
  HttpStatus as HttpStatusType,
  NotFoundException as NotFoundExceptionType,
} from '@nestjs/common';

// Loaded lazily so the exception class identities match the same module
// graph as the freshly-imported ResearchService (after jest.resetModules()).
let BadRequestException: typeof BadRequestExceptionType;
let ConflictException: typeof ConflictExceptionType;
let ForbiddenException: typeof ForbiddenExceptionType;
let HttpException: typeof HttpExceptionType;
let HttpStatus: typeof HttpStatusType;
let NotFoundException: typeof NotFoundExceptionType;

import type { PrismaService } from '../../common/prisma/prisma.service';
import type { ResearchQueue } from '../../common/queues/research.queue';
import type { ExportsQueue } from '../../common/queues/exports.queue';
import type { RetentionQueue } from '../../common/queues/retention.queue';
import type { RefinementService } from './services/refinement.service';
import type { VectorCleanupService } from './services/vector-cleanup.service';
import type { S3Service } from '../../common/s3/s3.service';
import type { RetryRateLimiter } from './services/retry-rate-limiter.service';
import type { SafetyService } from '../ai/safety/safety.service';
import type { ResearchProjectAccessService } from '../research-access/research-project-access.service';
import type { UsageCounterService } from '../billing/services/usage-counter.service';

type PrismaMock = {
  researchProject: { findUnique: jest.Mock };
  researchTask: { findUnique: jest.Mock; updateMany: jest.Mock };
  outboxEvent: { upsert: jest.Mock };
  $transaction: jest.Mock;
};
type QueuesMock = {
  submissionsQueue: { add: jest.Mock };
  refinementsQueue: { add: jest.Mock };
  tasksQueue: { add: jest.Mock };
};
type RateLimiterMock = { tryAcquire: jest.Mock };
type AccessMock = { assertCanReadProject?: jest.Mock } & Record<
  string,
  jest.Mock
>;

function makePrisma(): PrismaMock {
  const prisma = {
    researchProject: {
      findUnique: jest.fn(),
    },
    researchTask: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    outboxEvent: {
      upsert: jest.fn().mockResolvedValue(undefined),
    },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma)
  );
  return prisma;
}

function makeQueues(): QueuesMock {
  return {
    submissionsQueue: { add: jest.fn() },
    refinementsQueue: { add: jest.fn() },
    tasksQueue: { add: jest.fn().mockResolvedValue(undefined) },
  };
}

async function importService() {
  // The service reads BACKEND_FLAGS at module load. We must reload the
  // module after mutating env vars so the flag check sees the desired value.
  // We re-import @nestjs/common from the same fresh graph so the exception
  // classes the spec uses for `instanceof` checks share identity with the
  // ones the service throws.
  jest.resetModules();
  const nest = await import('@nestjs/common');
  BadRequestException = nest.BadRequestException;
  ConflictException = nest.ConflictException;
  ForbiddenException = nest.ForbiddenException;
  HttpException = nest.HttpException;
  HttpStatus = nest.HttpStatus;
  NotFoundException = nest.NotFoundException;
  const { ResearchService } = await import('./research.service');
  return ResearchService;
}

async function buildService(
  opts: {
    prisma?: PrismaMock;
    rateLimiter?: RateLimiterMock;
    queues?: QueuesMock;
    accessService?: AccessMock;
  } = {}
) {
  const ResearchService = await importService();
  const prisma = opts.prisma ?? makePrisma();
  const queues = opts.queues ?? makeQueues();
  const rateLimiter = opts.rateLimiter ?? {
    tryAcquire: jest.fn().mockResolvedValue({ allowed: true }),
  };
  const accessService = opts.accessService ?? {
    assertCanReadProject: jest.fn().mockResolvedValue({}),
  };

  const service = new ResearchService(
    prisma as unknown as PrismaService,
    queues as unknown as ResearchQueue,
    { exportsQueue: { add: jest.fn() } } as unknown as ExportsQueue,
    { cleanupQueue: { add: jest.fn() } } as unknown as RetentionQueue,
    {} as unknown as RefinementService,
    {} as unknown as VectorCleanupService,
    {} as unknown as S3Service,
    rateLimiter as unknown as RetryRateLimiter,
    {
      checkResearchInput: jest.fn(payload => ({
        action: 'allow',
        sanitized: payload,
        metadata: { action: 'allow', findings: [] },
      })),
    } as unknown as SafetyService,
    {
      assertCanReadProject: jest.fn().mockResolvedValue({}),
      ...accessService,
    } as unknown as ResearchProjectAccessService,
    {
      claimResearchSubmission: jest.fn().mockResolvedValue(undefined),
    } as unknown as UsageCounterService
  );
  return { service, prisma, queues, rateLimiter };
}

describe('ResearchService.retrySingleTask — Step 12 guardrails', () => {
  describe('feature flag OFF (default)', () => {
    beforeEach(() => {
      delete process.env.RESILIENCE_V1_PER_SECTION_RETRY;
    });

    it('throws 501 when the feature flag is disabled', async () => {
      const { service } = await buildService();
      await expect(
        service.retrySingleTask('project-1', 'task-1', 'user-1')
      ).rejects.toMatchObject({
        getStatus: expect.any(Function),
      });

      try {
        await service.retrySingleTask('project-1', 'task-1', 'user-1');
      } catch (err) {
        expect(err).toBeInstanceOf(HttpException);
        expect((err as HttpExceptionType).getStatus()).toBe(
          HttpStatus.NOT_IMPLEMENTED
        );
      }
    });
  });

  describe('feature flag ON', () => {
    beforeEach(() => {
      process.env.RESILIENCE_V1_PER_SECTION_RETRY = 'true';
    });

    it('rejects with 403 when the user has no project access', async () => {
      const prisma = makePrisma();
      prisma.researchProject.findUnique.mockResolvedValue({
        id: 'project-1',
        ownerId: 'someone-else',
        teamMembers: [],
      });
      const { service } = await buildService({
        prisma,
        accessService: {
          assertCanReadProject: jest
            .fn()
            .mockRejectedValue(
              new ForbiddenException(
                'You do not have access to this research project'
              )
            ),
        },
      });

      await expect(
        service.retrySingleTask('project-1', 'task-1', 'user-1')
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          statusCode: 403,
        }),
      });
    });

    it('rejects with 404 when the task does not belong to the project', async () => {
      const prisma = makePrisma();
      prisma.researchProject.findUnique.mockResolvedValue({
        id: 'project-1',
        ownerId: 'user-1',
        teamMembers: [],
      });
      prisma.researchTask.findUnique.mockResolvedValue({
        id: 'task-1',
        researchProjectId: 'OTHER-PROJECT',
        status: 'failed',
        attemptsMade: 1,
        version: 0,
      });

      const { service } = await buildService({ prisma });

      await expect(
        service.retrySingleTask('project-1', 'task-1', 'user-1')
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects with 400 when the task is not in failed state', async () => {
      const prisma = makePrisma();
      prisma.researchProject.findUnique.mockResolvedValue({
        id: 'project-1',
        ownerId: 'user-1',
        teamMembers: [],
      });
      prisma.researchTask.findUnique.mockResolvedValue({
        id: 'task-1',
        researchProjectId: 'project-1',
        status: 'completed',
        attemptsMade: 1,
        version: 0,
        taskId: 'ST-001',
        taskName: 'Market',
        assignedAgent: 'market_intelligence_ai',
      });

      const { service } = await buildService({ prisma });
      await expect(
        service.retrySingleTask('project-1', 'task-1', 'user-1')
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects with 400 when attemptsMade has reached the hard cap', async () => {
      const prisma = makePrisma();
      prisma.researchProject.findUnique.mockResolvedValue({
        id: 'project-1',
        ownerId: 'user-1',
        teamMembers: [],
      });
      prisma.researchTask.findUnique.mockResolvedValue({
        id: 'task-1',
        researchProjectId: 'project-1',
        status: 'failed',
        attemptsMade: 5,
        version: 0,
        taskId: 'ST-001',
        taskName: 'Market',
        assignedAgent: 'market_intelligence_ai',
      });

      const { service } = await buildService({ prisma });
      await expect(
        service.retrySingleTask('project-1', 'task-1', 'user-1')
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects with 400 when the project budget is exceeded (Step 10 integration)', async () => {
      const prisma = makePrisma();
      prisma.researchProject.findUnique = jest
        .fn()
        // First call: access check
        .mockResolvedValueOnce({
          id: 'project-1',
          ownerId: 'user-1',
          teamMembers: [],
        })
        // Second call: budget check
        .mockResolvedValueOnce({
          budgetExceededAt: new Date(),
        });

      prisma.researchTask.findUnique.mockResolvedValue({
        id: 'task-1',
        researchProjectId: 'project-1',
        status: 'failed',
        attemptsMade: 1,
        version: 0,
        taskId: 'ST-001',
        taskName: 'Market',
        assignedAgent: 'market_intelligence_ai',
      });

      const { service } = await buildService({ prisma });
      await expect(
        service.retrySingleTask('project-1', 'task-1', 'user-1')
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects with 429 when the rate limiter denies the request', async () => {
      const prisma = makePrisma();
      prisma.researchProject.findUnique = jest
        .fn()
        .mockResolvedValueOnce({
          id: 'project-1',
          ownerId: 'user-1',
          teamMembers: [],
        })
        .mockResolvedValueOnce({ budgetExceededAt: null });

      prisma.researchTask.findUnique.mockResolvedValue({
        id: 'task-1',
        researchProjectId: 'project-1',
        status: 'failed',
        attemptsMade: 1,
        version: 0,
        taskId: 'ST-001',
        taskName: 'Market',
        assignedAgent: 'market_intelligence_ai',
      });

      const rateLimiter = {
        tryAcquire: jest.fn().mockResolvedValue({
          allowed: false,
          reason: 'per_task_cooldown',
          retryAfterSeconds: 45,
        }),
      };

      const { service } = await buildService({ prisma, rateLimiter });

      try {
        await service.retrySingleTask('project-1', 'task-1', 'user-1');
        fail('Expected 429 HttpException');
      } catch (err) {
        expect(err).toBeInstanceOf(HttpException);
        expect((err as HttpExceptionType).getStatus()).toBe(
          HttpStatus.TOO_MANY_REQUESTS
        );
        const body = (err as HttpExceptionType).getResponse() as {
          retry_after_seconds: number;
        };
        expect(body.retry_after_seconds).toBe(45);
      }
    });

    it('rejects with 409 when CAS reset finds 0 rows (concurrent state change)', async () => {
      const prisma = makePrisma();
      prisma.researchProject.findUnique = jest
        .fn()
        .mockResolvedValueOnce({
          id: 'project-1',
          ownerId: 'user-1',
          teamMembers: [],
        })
        .mockResolvedValueOnce({ budgetExceededAt: null });

      prisma.researchTask.findUnique.mockResolvedValue({
        id: 'task-1',
        researchProjectId: 'project-1',
        status: 'failed',
        attemptsMade: 1,
        version: 0,
        taskId: 'ST-001',
        taskName: 'Market',
        assignedAgent: 'market_intelligence_ai',
      });
      prisma.researchTask.updateMany.mockResolvedValue({ count: 0 });

      const { service } = await buildService({ prisma });

      await expect(
        service.retrySingleTask('project-1', 'task-1', 'user-1')
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('happy path: resets task, enqueues job, returns retry envelope', async () => {
      const prisma = makePrisma();
      prisma.researchProject.findUnique = jest
        .fn()
        .mockResolvedValueOnce({
          id: 'project-1',
          ownerId: 'user-1',
          teamMembers: [],
        })
        .mockResolvedValueOnce({ budgetExceededAt: null });

      prisma.researchTask.findUnique.mockResolvedValue({
        id: 'task-1',
        researchProjectId: 'project-1',
        status: 'failed',
        attemptsMade: 1,
        version: 7,
        taskId: 'ST-001',
        taskName: 'Market',
        assignedAgent: 'market_intelligence_ai',
        refinementVersionId: null,
      });
      prisma.researchTask.updateMany.mockResolvedValue({ count: 1 });

      const { service, queues } = await buildService({ prisma });

      const result = await service.retrySingleTask(
        'project-1',
        'task-1',
        'user-1'
      );

      expect(result.status).toBe('queued');
      expect(result.task_row_id).toBe('task-1');
      expect(result.assigned_agent).toBe('market_intelligence_ai');
      expect(result.attempt_number).toBe(2);

      // CAS reset uses the observed version
      expect(prisma.researchTask.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'task-1',
            status: 'failed',
            version: 7,
          }),
          data: expect.objectContaining({
            status: 'pending',
            errorMessage: null,
            currentJobId: null,
            version: { increment: 1 },
          }),
        })
      );

      expect(prisma.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { idempotencyKey: result.job_id },
          create: expect.objectContaining({
            aggregateType: 'research_task',
            aggregateId: 'task-1',
            payload: expect.objectContaining({
              queueName: 'research-tasks',
              jobName: 'process-task',
              data: expect.objectContaining({
                research_project_id: 'project-1',
                task_row_id: 'task-1',
                retry_origin: 'per_section_endpoint',
              }),
              options: expect.objectContaining({ jobId: result.job_id }),
            }),
          }),
        })
      );
      expect(queues.tasksQueue.add).not.toHaveBeenCalled();
    });
  });
});
