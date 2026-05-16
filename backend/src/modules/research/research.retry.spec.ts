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

function makePrisma() {
  const prisma: any = {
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
  };
  prisma.$transaction = jest.fn(async (callback: (tx: unknown) => Promise<unknown>) =>
    callback(prisma),
  );
  return prisma;
}

function makeQueues(): any {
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

async function buildService(opts: {
  prisma?: any;
  rateLimiter?: any;
  queues?: any;
  accessService?: any;
} = {}) {
  const ResearchService = await importService();
  const prisma = opts.prisma ?? makePrisma();
  const queues = opts.queues ?? makeQueues();
  const rateLimiter =
    opts.rateLimiter ?? { tryAcquire: jest.fn().mockResolvedValue({ allowed: true }) };
  const accessService =
    opts.accessService ??
    {
      assertCanReadProject: jest.fn().mockResolvedValue({}),
    };

  const service = new ResearchService(
    prisma,
    queues,
    { exportsQueue: { add: jest.fn() } } as any,
    { cleanupQueue: { add: jest.fn() } } as any,
    {} as any,
    {} as any,
    {} as any,
    rateLimiter,
    {
      checkResearchInput: jest.fn((payload) => ({
        action: 'allow',
        sanitized: payload,
        metadata: { action: 'allow', findings: [] },
      })),
    } as any,
    {
      assertCanReadProject: jest.fn().mockResolvedValue({}),
      ...accessService,
    } as any,
    { claimResearchSubmission: jest.fn().mockResolvedValue(undefined) } as any,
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
        service.retrySingleTask('project-1', 'task-1', 'user-1'),
      ).rejects.toMatchObject({
        getStatus: expect.any(Function),
      });

      try {
        await service.retrySingleTask('project-1', 'task-1', 'user-1');
      } catch (err) {
        expect(err).toBeInstanceOf(HttpException);
        expect((err as HttpExceptionType).getStatus()).toBe(
          HttpStatus.NOT_IMPLEMENTED,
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
            .mockRejectedValue(new ForbiddenException('You do not have access to this research project')),
        },
      });

      await expect(
        service.retrySingleTask('project-1', 'task-1', 'user-1'),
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
        service.retrySingleTask('project-1', 'task-1', 'user-1'),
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
        service.retrySingleTask('project-1', 'task-1', 'user-1'),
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
        service.retrySingleTask('project-1', 'task-1', 'user-1'),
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
        service.retrySingleTask('project-1', 'task-1', 'user-1'),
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
          HttpStatus.TOO_MANY_REQUESTS,
        );
        const body = (err as HttpExceptionType).getResponse() as any;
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
        service.retrySingleTask('project-1', 'task-1', 'user-1'),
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
        'user-1',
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
        }),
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
        }),
      );
      expect(queues.tasksQueue.add).not.toHaveBeenCalled();
    });
  });
});
