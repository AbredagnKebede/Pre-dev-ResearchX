/**
 * We mock @prisma/client and the artifact-cleanup.service BEFORE importing the
 * processor, because retention.processor.ts instantiates a PrismaClient at
 * module load time and imports the artifact helpers at top level.
 *
 * `Job` is declared inline to avoid a hard dependency on `bullmq` for lint/test
 * resolution; only `.data` is read by the processor.
 */

type MinimalJob = { id: string; data: Record<string, unknown> };

type MockTx = {
  user: { update: jest.Mock };
  refreshToken: { updateMany: jest.Mock };
};

type PrismaMocks = {
  user: { findUnique: jest.Mock; update: jest.Mock; delete: jest.Mock };
  teamMember: { updateMany: jest.Mock };
  researchProject: { findMany: jest.Mock; delete: jest.Mock };
  retentionCleanupRun: { upsert: jest.Mock; update: jest.Mock };
  $transaction: jest.Mock;
  $disconnect: jest.Mock;
};

const prismaMocks: PrismaMocks = {
  user: {
    findUnique: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  teamMember: {
    updateMany: jest.fn(),
  },
  researchProject: {
    findMany: jest.fn(),
    delete: jest.fn(),
  },
  retentionCleanupRun: {
    upsert: jest.fn(),
    update: jest.fn(),
  },
  $transaction: jest.fn(),
  $disconnect: jest.fn().mockResolvedValue(undefined),
};

prismaMocks.$transaction.mockImplementation(
  async (fn: (tx: MockTx) => Promise<unknown>) =>
    fn({
      user: { update: prismaMocks.user.update },
      refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    }),
);

class MockPrismaClientKnownRequestError extends Error {
  code: string;
  clientVersion = 'test';
  meta?: Record<string, unknown>;

  constructor(message: string, opts: { code: string; meta?: Record<string, unknown> }) {
    super(message);
    this.name = 'PrismaClientKnownRequestError';
    this.code = opts.code;
    this.meta = opts.meta;
  }
}

jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn().mockImplementation(() => prismaMocks),
  Prisma: {
    PrismaClientKnownRequestError: MockPrismaClientKnownRequestError,
  },
}));

const artifactMocks = {
  getS3KeysForProject: jest.fn(),
  getPineconeVectorIdsForProject: jest.fn(),
  deleteS3Keys: jest.fn(),
  deletePineconeVectorsByProject: jest.fn(),
};

jest.mock('../services/artifact-cleanup.service', () => artifactMocks);

jest.mock('@workers/shared/logger', () => ({
  createLogger: jest.fn(() => ({
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
    child: jest.fn().mockReturnThis(),
  })),
}));

jest.mock('@workers/shared/metrics', () => ({
  metrics: {
    increment: jest.fn(),
    observe: jest.fn(),
  },
}));

import {
  processRetentionCleanup,
  processBatchCleanup,
  processUserDeletion,
  processProjectCleanup,
  closeRetentionResources,
} from './retention.processor';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * ONE_DAY_MS;

type ProcessorJob = Parameters<typeof processRetentionCleanup>[0];

function makeJob(data: Record<string, unknown>): ProcessorJob {
  const job: MinimalJob = { id: 'job-1', data };
  return job as unknown as ProcessorJob;
}

function resetAll() {
  jest.clearAllMocks();
  prismaMocks.user.findUnique.mockReset();
  prismaMocks.user.update.mockReset();
  prismaMocks.user.delete.mockReset();
  prismaMocks.teamMember.updateMany.mockReset();
  prismaMocks.researchProject.findMany.mockReset();
  prismaMocks.researchProject.delete.mockReset();
  prismaMocks.retentionCleanupRun.upsert.mockReset();
  prismaMocks.retentionCleanupRun.update.mockReset();
  prismaMocks.retentionCleanupRun.upsert.mockResolvedValue({});
  prismaMocks.retentionCleanupRun.update.mockResolvedValue({});
  prismaMocks.$transaction.mockImplementation(async (fn: (tx: MockTx) => Promise<unknown>) =>
    fn({
      user: { update: prismaMocks.user.update },
      refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    } as MockTx),
  );
  artifactMocks.getS3KeysForProject.mockReset();
  artifactMocks.getPineconeVectorIdsForProject.mockReset();
  artifactMocks.deleteS3Keys.mockReset();
  artifactMocks.deletePineconeVectorsByProject.mockReset();
  artifactMocks.getS3KeysForProject.mockResolvedValue([]);
  artifactMocks.getPineconeVectorIdsForProject.mockResolvedValue([]);
  artifactMocks.deleteS3Keys.mockResolvedValue(0);
  artifactMocks.deletePineconeVectorsByProject.mockResolvedValue(0);
}

beforeEach(resetAll);

describe('processRetentionCleanup - input validation', () => {
  it('rejects unknown mode', async () => {
    await expect(processRetentionCleanup(makeJob({ mode: 'bogus' }))).rejects.toThrow(
      /Invalid retention job mode/,
    );
  });

  it('rejects user mode without user_id', async () => {
    await expect(
      processRetentionCleanup(makeJob({ mode: 'user', hard_delete: false })),
    ).rejects.toThrow(/user_id is required/);
  });

  it('rejects user mode with non-boolean hard_delete', async () => {
    await expect(
      processRetentionCleanup(
        makeJob({ mode: 'user', user_id: 'u1', hard_delete: 'yes' }),
      ),
    ).rejects.toThrow(/hard_delete must be boolean/);
  });

  it('rejects batch mode with invalid tier', async () => {
    await expect(
      processRetentionCleanup(makeJob({ mode: 'batch', tier: 'enterprise' })),
    ).rejects.toThrow(/tier must be free, basic, or premium/);
  });

  it('rejects batch mode with zero or negative batch_size', async () => {
    await expect(
      processRetentionCleanup(
        makeJob({ mode: 'batch', tier: 'free', batch_size: 0 }),
      ),
    ).rejects.toThrow(/batch_size must be a positive integer/);
  });

  it('rejects batch mode with non-boolean dry_run', async () => {
    await expect(
      processRetentionCleanup(
        makeJob({ mode: 'batch', tier: 'free', dry_run: 'true' }),
      ),
    ).rejects.toThrow(/dry_run must be boolean/);
  });

  it('rejects project mode without research_project_id', async () => {
    await expect(processRetentionCleanup(makeJob({ mode: 'project' }))).rejects.toThrow(
      /research_project_id is required/,
    );
  });

  it('rejects project mode with non-string requested_by', async () => {
    await expect(
      processRetentionCleanup(
        makeJob({ mode: 'project', research_project_id: 'p1', requested_by: 123 }),
      ),
    ).rejects.toThrow(/requested_by must be string/);
  });

  it('accepts job_id on user payloads and uses it as the ledger key', async () => {
    prismaMocks.user.findUnique.mockResolvedValue(null);

    await processRetentionCleanup(
      makeJob({ job_id: 'job-user-1', mode: 'user', user_id: 'missing', hard_delete: false }),
    );

    expect(prismaMocks.retentionCleanupRun.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: 'job-user-1:user:user:missing' },
      }),
    );
  });
});

describe('processUserDeletion - soft delete path', () => {
  it('returns skipped=user_not_found when user missing', async () => {
    prismaMocks.user.findUnique.mockResolvedValue(null);

    const result = await processUserDeletion({
      mode: 'user',
      user_id: 'missing',
      hard_delete: false,
    });

    expect(result).toMatchObject({
      mode: 'user',
      skipped: true,
      reason: 'user_not_found',
      projectsDeleted: 0,
      s3KeysDeleted: 0,
      vectorsDeleted: 0,
    });
    expect(prismaMocks.$transaction).not.toHaveBeenCalled();
  });

  it('anonymizes user, preserves existing deletedAt, revokes refresh tokens', async () => {
    const originalDeletedAt = new Date('2026-01-01T00:00:00Z');
    prismaMocks.user.findUnique.mockResolvedValue({
      id: 'u1',
      status: 'deleted',
      deletedAt: originalDeletedAt,
    });
    prismaMocks.user.update.mockResolvedValue({});

    const result = await processUserDeletion({
      mode: 'user',
      user_id: 'u1',
      hard_delete: false,
    });

    expect(result).toMatchObject({ mode: 'user', soft_delete: true });
    expect(prismaMocks.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u1' },
        data: expect.objectContaining({
          status: 'deleted',
          deletedAt: originalDeletedAt,
          email: 'deleted_u1@deleted.local',
          firstName: 'Deleted User',
          lastName: null,
          passwordHash: null,
        }),
      }),
    );
  });

  it('sets a fresh deletedAt when user has never been soft-deleted', async () => {
    prismaMocks.user.findUnique.mockResolvedValue({
      id: 'u2',
      status: 'active',
      deletedAt: null,
    });
    prismaMocks.user.update.mockResolvedValue({});

    await processUserDeletion({ mode: 'user', user_id: 'u2', hard_delete: false });

    const call = prismaMocks.user.update.mock.calls[0][0];
    expect(call.data.deletedAt).toBeInstanceOf(Date);
  });
});

describe('processUserDeletion - hard delete eligibility', () => {
  it('skips hard delete when user is not marked deleted', async () => {
    prismaMocks.user.findUnique.mockResolvedValue({
      id: 'u3',
      status: 'active',
      deletedAt: null,
    });

    const result = await processUserDeletion({
      mode: 'user',
      user_id: 'u3',
      hard_delete: true,
    });

    expect(result).toMatchObject({
      mode: 'user',
      skipped: true,
      reason: 'user_not_hard_delete_eligible',
    });
    expect(prismaMocks.researchProject.findMany).not.toHaveBeenCalled();
  });

  it('skips hard delete when <30 days have passed since deletedAt', async () => {
    prismaMocks.user.findUnique.mockResolvedValue({
      id: 'u4',
      status: 'deleted',
      deletedAt: new Date(Date.now() - (THIRTY_DAYS_MS - ONE_DAY_MS)),
    });

    const result = await processUserDeletion({
      mode: 'user',
      user_id: 'u4',
      hard_delete: true,
    });

    expect(result).toMatchObject({ skipped: true, reason: 'user_not_hard_delete_eligible' });
  });

  it('performs hard delete when eligible: deletes projects, S3, vectors, then user', async () => {
    prismaMocks.user.findUnique.mockResolvedValue({
      id: 'u5',
      status: 'deleted',
      deletedAt: new Date(Date.now() - THIRTY_DAYS_MS - ONE_DAY_MS),
    });
    prismaMocks.researchProject.findMany.mockResolvedValue([
      { id: 'p1' },
      { id: 'p2' },
    ]);
    artifactMocks.getS3KeysForProject.mockResolvedValue(['a.pdf', 'b.pdf']);
    artifactMocks.deleteS3Keys.mockResolvedValue(2);
    artifactMocks.deletePineconeVectorsByProject.mockResolvedValue(3);
    prismaMocks.researchProject.delete.mockResolvedValue({});
    prismaMocks.user.delete.mockResolvedValue({});

    const result = await processUserDeletion({
      mode: 'user',
      user_id: 'u5',
      hard_delete: true,
    });

    expect(result).toMatchObject({
      mode: 'user',
      hard_delete: true,
      projectsDeleted: 2,
      s3KeysDeleted: 4,
      vectorsDeleted: 6,
    });
    expect(prismaMocks.researchProject.delete).toHaveBeenCalledTimes(2);
    expect(prismaMocks.user.delete).toHaveBeenCalledWith({ where: { id: 'u5' } });

    const s3Order = artifactMocks.deleteS3Keys.mock.invocationCallOrder[0];
    const dbOrder = prismaMocks.researchProject.delete.mock.invocationCallOrder[0];
    if (s3Order === undefined || dbOrder === undefined) {
      throw new Error('expected both S3 cleanup and project delete to be called');
    }
    expect(s3Order).toBeLessThan(dbOrder);
  });

  it('does not hard delete DB rows when S3 cleanup throws for one project', async () => {
    prismaMocks.user.findUnique.mockResolvedValue({
      id: 'u6',
      status: 'deleted',
      deletedAt: new Date(Date.now() - THIRTY_DAYS_MS - ONE_DAY_MS),
    });
    prismaMocks.researchProject.findMany.mockResolvedValue([{ id: 'p1' }]);
    artifactMocks.getS3KeysForProject.mockRejectedValue(new Error('S3 outage'));
    artifactMocks.deletePineconeVectorsByProject.mockResolvedValue(0);
    prismaMocks.researchProject.delete.mockResolvedValue({});
    prismaMocks.user.delete.mockResolvedValue({});

    await expect(
      processUserDeletion({
        mode: 'user',
        user_id: 'u6',
        hard_delete: true,
      }),
    ).rejects.toThrow('S3 outage');

    expect(prismaMocks.researchProject.delete).not.toHaveBeenCalled();
    expect(prismaMocks.user.delete).not.toHaveBeenCalled();
    expect(prismaMocks.retentionCleanupRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'quarantined',
          phase: 'quarantined',
          lastError: 'S3 outage',
        }),
      }),
    );
  });

  it('treats P2025 on user.delete as success (idempotent)', async () => {
    prismaMocks.user.findUnique.mockResolvedValue({
      id: 'u7',
      status: 'deleted',
      deletedAt: new Date(Date.now() - THIRTY_DAYS_MS - ONE_DAY_MS),
    });
    prismaMocks.researchProject.findMany.mockResolvedValue([]);
    prismaMocks.user.delete.mockRejectedValue(
      new MockPrismaClientKnownRequestError('not found', { code: 'P2025' }),
    );

    await expect(
      processUserDeletion({ mode: 'user', user_id: 'u7', hard_delete: true }),
    ).resolves.toMatchObject({ projectsDeleted: 0 });
  });

  it('propagates non-P2025 errors from user.delete', async () => {
    prismaMocks.user.findUnique.mockResolvedValue({
      id: 'u8',
      status: 'deleted',
      deletedAt: new Date(Date.now() - THIRTY_DAYS_MS - ONE_DAY_MS),
    });
    prismaMocks.researchProject.findMany.mockResolvedValue([]);
    prismaMocks.user.delete.mockRejectedValue(new Error('db offline'));

    await expect(
      processUserDeletion({ mode: 'user', user_id: 'u8', hard_delete: true }),
    ).rejects.toThrow(/db offline/);
  });
});

describe('processBatchCleanup - tier filtering & cutoff', () => {
  const RETENTION_DAYS: Record<string, number> = { free: 7, basic: 180, premium: 730 };

  it.each(['free', 'basic', 'premium'] as const)(
    'uses correct retention cutoff for tier %s',
    async (tier) => {
      prismaMocks.researchProject.findMany.mockResolvedValue([]);
      const before = Date.now();

      await processBatchCleanup({
        mode: 'batch',
        tier,
        batch_size: 100,
        dry_run: true,
      });

      const after = Date.now();
      const firstCall = prismaMocks.researchProject.findMany.mock.calls[0];
      if (!firstCall) throw new Error('findMany was not called');
      const where = firstCall[0].where;
      const cutoffMs = (where.createdAt.lt as Date).getTime();
      const retentionDays = RETENTION_DAYS[tier];
      if (retentionDays === undefined) throw new Error(`unknown tier ${tier}`);
      const expectedMin = before - retentionDays * ONE_DAY_MS;
      const expectedMax = after - retentionDays * ONE_DAY_MS;

      expect(cutoffMs).toBeGreaterThanOrEqual(expectedMin);
      expect(cutoffMs).toBeLessThanOrEqual(expectedMax);
    },
  );

  it('free tier uses OR filter (active free sub OR no active sub)', async () => {
    prismaMocks.researchProject.findMany.mockResolvedValue([]);

    await processBatchCleanup({
      mode: 'batch',
      tier: 'free',
      batch_size: 10,
      dry_run: true,
    });

    const where = prismaMocks.researchProject.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([
      {
        owner: {
          subscriptions: { some: { status: 'active', tier: 'free' } },
        },
      },
      {
        owner: {
          subscriptions: { none: { status: 'active' } },
        },
      },
    ]);
  });

  it.each(['basic', 'premium'] as const)('%s tier uses some.active filter', async (tier) => {
    prismaMocks.researchProject.findMany.mockResolvedValue([]);

    await processBatchCleanup({
      mode: 'batch',
      tier,
      batch_size: 10,
      dry_run: true,
    });

    const where = prismaMocks.researchProject.findMany.mock.calls[0][0].where;
    expect(where.owner).toEqual({
      subscriptions: { some: { status: 'active', tier } },
    });
    expect(where.OR).toBeUndefined();
  });

  it('respects batch_size and orders by createdAt asc', async () => {
    prismaMocks.researchProject.findMany.mockResolvedValue([]);

    await processBatchCleanup({
      mode: 'batch',
      tier: 'basic',
      batch_size: 42,
      dry_run: true,
    });

    const call = prismaMocks.researchProject.findMany.mock.calls[0][0];
    expect(call.take).toBe(42);
    expect(call.orderBy).toEqual({ createdAt: 'asc' });
  });
});

describe('processBatchCleanup - dry run vs real delete', () => {
  it('dry_run=true returns projectIds without deleting anything', async () => {
    prismaMocks.researchProject.findMany.mockResolvedValue([
      { id: 'p1' },
      { id: 'p2' },
    ]);

    const result = await processBatchCleanup({
      mode: 'batch',
      tier: 'free',
      batch_size: 100,
      dry_run: true,
    });

    expect(result).toMatchObject({
      mode: 'batch',
      tier: 'free',
      dry_run: true,
      count: 2,
      projectIds: ['p1', 'p2'],
      projectsDeleted: 0,
      batchProcessed: 0,
    });
    expect(prismaMocks.researchProject.delete).not.toHaveBeenCalled();
    expect(artifactMocks.deleteS3Keys).not.toHaveBeenCalled();
  });

  it('dry_run=false deletes projects and collects counters', async () => {
    prismaMocks.researchProject.findMany.mockResolvedValue([
      { id: 'p1' },
      { id: 'p2' },
    ]);
    artifactMocks.getS3KeysForProject.mockResolvedValue(['k']);
    artifactMocks.deleteS3Keys.mockResolvedValue(1);
    artifactMocks.deletePineconeVectorsByProject.mockResolvedValue(5);
    prismaMocks.researchProject.delete.mockResolvedValue({});

    const result = await processBatchCleanup({
      mode: 'batch',
      tier: 'free',
      batch_size: 100,
      dry_run: false,
    });

    expect(result).toMatchObject({
      mode: 'batch',
      tier: 'free',
      dry_run: false,
      projectsDeleted: 2,
      s3KeysDeleted: 2,
      vectorsDeleted: 10,
      batchProcessed: 2,
      failedProjectIds: [],
    });
  });

  it('collects failedProjectIds when a project delete throws', async () => {
    prismaMocks.researchProject.findMany.mockResolvedValue([
      { id: 'p1' },
      { id: 'p2' },
    ]);
    artifactMocks.getS3KeysForProject.mockResolvedValue([]);
    artifactMocks.deleteS3Keys.mockResolvedValue(0);
    artifactMocks.deletePineconeVectorsByProject.mockResolvedValue(0);
    prismaMocks.researchProject.delete
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('FK violation'));

    const result = await processBatchCleanup({
      mode: 'batch',
      tier: 'basic',
      batch_size: 100,
      dry_run: false,
    });

    expect(result).toMatchObject({
      projectsDeleted: 1,
      failedProjectIds: ['p2'],
      batchProcessed: 2,
    });
  });

  it('treats P2025 on project delete as already-gone (not a failure)', async () => {
    prismaMocks.researchProject.findMany.mockResolvedValue([{ id: 'p1' }]);
    artifactMocks.getS3KeysForProject.mockResolvedValue([]);
    artifactMocks.deleteS3Keys.mockResolvedValue(0);
    artifactMocks.deletePineconeVectorsByProject.mockResolvedValue(0);
    prismaMocks.researchProject.delete.mockRejectedValue(
      new MockPrismaClientKnownRequestError('gone', { code: 'P2025' }),
    );

    const result = await processBatchCleanup({
      mode: 'batch',
      tier: 'basic',
      batch_size: 100,
      dry_run: false,
    });

    expect(result).toMatchObject({
      projectsDeleted: 0,
      failedProjectIds: [],
      batchProcessed: 1,
    });
  });

  it('uses default batch options when optional fields are omitted', async () => {
    prismaMocks.researchProject.findMany.mockResolvedValue([]);

    const result = await processBatchCleanup({
      mode: 'batch',
      tier: 'premium',
    });

    expect(result).toMatchObject({
      dry_run: false,
      batchProcessed: 0,
    });
    expect(prismaMocks.researchProject.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 100,
      }),
    );
  });

  it('collects failedProjectIds when a batch project throws a non-Error value', async () => {
    prismaMocks.researchProject.findMany.mockResolvedValue([{ id: 'p1' }]);
    artifactMocks.getS3KeysForProject.mockRejectedValue('S3 string outage');

    const result = await processBatchCleanup({
      mode: 'batch',
      tier: 'free',
      batch_size: 100,
      dry_run: false,
    });

    expect(result).toMatchObject({
      projectsDeleted: 0,
      failedProjectIds: ['p1'],
      batchProcessed: 1,
    });
    expect(prismaMocks.researchProject.delete).not.toHaveBeenCalled();
  });
});

describe('processProjectCleanup', () => {
  it('deletes project artifacts then project row', async () => {
    artifactMocks.getS3KeysForProject.mockResolvedValue(['a.pdf']);
    artifactMocks.deleteS3Keys.mockResolvedValue(1);
    artifactMocks.deletePineconeVectorsByProject.mockResolvedValue(2);
    prismaMocks.researchProject.delete.mockResolvedValue({});

    const result = await processProjectCleanup({
      mode: 'project',
      research_project_id: 'p1',
      requested_by: 'u1',
    });

    expect(result).toMatchObject({
      mode: 'project',
      research_project_id: 'p1',
      requested_by: 'u1',
      deletedProject: true,
      s3KeysDeleted: 1,
      vectorsDeleted: 2,
    });

    const s3Order = artifactMocks.deleteS3Keys.mock.invocationCallOrder[0];
    const dbOrder = prismaMocks.researchProject.delete.mock.invocationCallOrder[0];
    if (s3Order === undefined || dbOrder === undefined) {
      throw new Error('expected both S3 cleanup and project delete to be called');
    }
    expect(s3Order).toBeLessThan(dbOrder);
  });

  it('returns skipped=project_not_found when project is already gone', async () => {
    artifactMocks.getS3KeysForProject.mockResolvedValue([]);
    artifactMocks.deleteS3Keys.mockResolvedValue(0);
    artifactMocks.deletePineconeVectorsByProject.mockResolvedValue(0);
    prismaMocks.researchProject.delete.mockRejectedValue(
      new MockPrismaClientKnownRequestError('gone', { code: 'P2025' }),
    );

    const result = await processProjectCleanup({
      mode: 'project',
      research_project_id: 'p2',
      requested_by: 'u2',
    });

    expect(result).toMatchObject({
      mode: 'project',
      research_project_id: 'p2',
      requested_by: 'u2',
      deletedProject: false,
      skipped: true,
      reason: 'project_not_found',
      s3KeysDeleted: 0,
      vectorsDeleted: 0,
    });
  });

  it('propagates non-P2025 errors from project deletion', async () => {
    artifactMocks.getS3KeysForProject.mockResolvedValue([]);
    artifactMocks.deleteS3Keys.mockResolvedValue(0);
    artifactMocks.deletePineconeVectorsByProject.mockResolvedValue(0);
    prismaMocks.researchProject.delete.mockRejectedValue(new Error('db offline'));

    await expect(
      processProjectCleanup({
        mode: 'project',
        research_project_id: 'p3',
      }),
    ).rejects.toThrow(/db offline/);
  });

  it('does not delete the project row when Pinecone cleanup fails', async () => {
    artifactMocks.getS3KeysForProject.mockResolvedValue(['a.pdf']);
    artifactMocks.deleteS3Keys.mockResolvedValue(1);
    artifactMocks.deletePineconeVectorsByProject.mockRejectedValue(new Error('Pinecone outage'));

    await expect(
      processProjectCleanup({
        mode: 'project',
        research_project_id: 'p4',
      }),
    ).rejects.toThrow(/Pinecone outage/);

    expect(prismaMocks.researchProject.delete).not.toHaveBeenCalled();
    expect(prismaMocks.retentionCleanupRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'quarantined',
          phase: 'quarantined',
          lastError: 'Pinecone outage',
        }),
      }),
    );
  });

  it('serializes non-Error cleanup failures into the ledger', async () => {
    artifactMocks.getS3KeysForProject.mockResolvedValue(['a.pdf']);
    artifactMocks.deleteS3Keys.mockRejectedValue('S3 string failure');

    await expect(
      processProjectCleanup({
        mode: 'project',
        research_project_id: 'p5',
      }),
    ).rejects.toBe('S3 string failure');

    expect(prismaMocks.retentionCleanupRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          lastError: 'S3 string failure',
          status: 'quarantined',
        }),
      }),
    );
  });
});

describe('processRetentionCleanup - dispatcher', () => {
  it('dispatches user jobs to processUserDeletion', async () => {
    prismaMocks.user.findUnique.mockResolvedValue(null);

    const result = await processRetentionCleanup(
      makeJob({ mode: 'user', user_id: 'x', hard_delete: false }),
    );

    expect(result).toMatchObject({ mode: 'user', skipped: true });
  });

  it('dispatches batch jobs to processBatchCleanup', async () => {
    prismaMocks.researchProject.findMany.mockResolvedValue([]);

    const result = await processRetentionCleanup(
      makeJob({ mode: 'batch', tier: 'free', dry_run: true }),
    );

    expect(result).toMatchObject({ mode: 'batch', dry_run: true, count: 0 });
  });

  it('dispatches project jobs to processProjectCleanup', async () => {
    artifactMocks.getS3KeysForProject.mockResolvedValue([]);
    artifactMocks.deleteS3Keys.mockResolvedValue(0);
    artifactMocks.deletePineconeVectorsByProject.mockResolvedValue(0);
    prismaMocks.researchProject.delete.mockResolvedValue({});

    const result = await processRetentionCleanup(
      makeJob({ mode: 'project', research_project_id: 'p4', requested_by: 'u4' }),
    );

    expect(result).toMatchObject({
      mode: 'project',
      research_project_id: 'p4',
      requested_by: 'u4',
      deletedProject: true,
    });
  });

  it('dispatches project jobs with job_id and no requested_by', async () => {
    prismaMocks.researchProject.delete.mockResolvedValue({});

    const result = await processRetentionCleanup(
      makeJob({ job_id: 'job-project-1', mode: 'project', research_project_id: 'p-job' }),
    );

    expect(result).toMatchObject({
      mode: 'project',
      research_project_id: 'p-job',
      deletedProject: true,
    });
    expect(prismaMocks.retentionCleanupRun.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: 'job-project-1:project:project:p-job' },
      }),
    );
  });

  it('dispatches batch jobs with job_id and default optional fields', async () => {
    prismaMocks.researchProject.findMany.mockResolvedValue([]);

    const result = await processRetentionCleanup(
      makeJob({ job_id: 'job-batch-1', mode: 'batch', tier: 'basic' }),
    );

    expect(result).toMatchObject({
      mode: 'batch',
      tier: 'basic',
      dry_run: false,
      batchProcessed: 0,
    });
  });
});

describe('closeRetentionResources', () => {
  it('disconnects the processor Prisma client', async () => {
    await expect(closeRetentionResources()).resolves.toBeUndefined();
    expect(prismaMocks.$disconnect).toHaveBeenCalled();
  });
});
