import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import * as fs from 'fs/promises';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';

/**
 * Real end-to-end integration test for the retention worker.
 *
 * Preconditions (verified before tests run, otherwise all tests are skipped):
 *   - Postgres is reachable via DATABASE_URL and migrations are applied.
 *   - NODE_ENV=development (so the processor uses S3 mock filesystem mode,
 *     not real AWS). Pinecone is disabled inside tests by unsetting
 *     PINECONE_API_KEY at the top of this file BEFORE the processor is imported.
 */

loadEnv({ path: resolve(__dirname, '../../../.env') });

// Force the processor into mock modes for S3 and Pinecone so this test is
// fully hermetic and never calls out to external services.
process.env.NODE_ENV = 'development';
process.env.S3_BUCKET_NAME = process.env.S3_BUCKET_NAME || 'researchx-dev-documents';
process.env.PINECONE_API_KEY = '';

// Must import AFTER env overrides.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const {
  processRetentionCleanup,
} = require('../src/processors/retention.processor');

const prisma = new PrismaClient();

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * ONE_DAY_MS;

type ProcessorJob = { id: string; data: Record<string, unknown> };
const asJob = (data: Record<string, unknown>): ProcessorJob => ({
  id: `job-${randomUUID()}`,
  data,
});

const monorepoRoot = resolve(__dirname, '../../..');
const mockBucketRoot = path.join(
  monorepoRoot,
  'storage',
  's3-mock',
  process.env.S3_BUCKET_NAME!,
);

async function writeMockS3Object(s3Key: string, content = 'x'): Promise<string> {
  const fullPath = path.join(mockBucketRoot, s3Key);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, content);
  return fullPath;
}

async function fileExists(fullPath: string): Promise<boolean> {
  try {
    await fs.access(fullPath);
    return true;
  } catch {
    return false;
  }
}

let dbAvailable = false;

beforeAll(async () => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbAvailable = true;
  } catch (err) {
    console.warn('[integration] Postgres not reachable, skipping all tests:', err);
  }
});

afterAll(async () => {
  await prisma.$disconnect();
});

type SeedOptions = {
  tier?: 'free' | 'basic' | 'premium';
  subscriptionStatus?: 'active' | 'cancelled';
  projectCreatedAtDaysAgo?: number;
  includeReportWithPdf?: boolean;
  userStatus?: 'active' | 'deleted';
  userDeletedAtDaysAgo?: number;
};

async function seedUserAndProject(opts: SeedOptions = {}) {
  const {
    tier = 'free',
    subscriptionStatus = 'active',
    projectCreatedAtDaysAgo = 10,
    includeReportWithPdf = true,
    userStatus = 'active',
    userDeletedAtDaysAgo,
  } = opts;

  const user = await prisma.user.create({
    data: {
      email: `retention-test-${randomUUID()}@test.local`,
      firstName: 'Ret',
      lastName: 'Test',
      status: userStatus,
      deletedAt:
        userDeletedAtDaysAgo !== undefined
          ? new Date(Date.now() - userDeletedAtDaysAgo * ONE_DAY_MS)
          : null,
      subscriptions: {
        create: {
          tier,
          status: subscriptionStatus,
        },
      },
    },
  });

  const project = await prisma.researchProject.create({
    data: {
      ownerId: user.id,
      title: 'Retention Integration Test Project',
      description: 'Seeded for retention cleanup integration test',
      targetLocations: [],
      constraints: [],
      status: 'completed',
      createdAt: new Date(Date.now() - projectCreatedAtDaysAgo * ONE_DAY_MS),
    },
  });

  const attachmentS3Key = `attachments/${project.id}/${randomUUID()}.pdf`;
  const attachment = await prisma.attachment.create({
    data: {
      researchProjectId: project.id,
      uploadedBy: user.id,
      kind: 'user_upload',
      status: 'completed',
      fileName: 'brief.pdf',
      contentType: 'application/pdf',
      sizeBytes: BigInt(1024),
      s3Key: attachmentS3Key,
    },
  });
  const attachmentFullPath = await writeMockS3Object(attachmentS3Key, 'user doc');

  let reportVersion: { id: string } | null = null;
  let pdfAttachmentFullPath: string | null = null;
  let pdfAttachmentS3Key: string | null = null;

  if (includeReportWithPdf) {
    pdfAttachmentS3Key = `mrp/${project.id}/v1/master.pdf`;
    const pdfAttachment = await prisma.attachment.create({
      data: {
        researchProjectId: project.id,
        kind: 'generated_report',
        status: 'completed',
        fileName: 'master.pdf',
        contentType: 'application/pdf',
        sizeBytes: BigInt(2048),
        s3Key: pdfAttachmentS3Key,
      },
    });
    pdfAttachmentFullPath = await writeMockS3Object(pdfAttachmentS3Key, 'pdf');

    reportVersion = await prisma.reportVersion.create({
      data: {
        researchProjectId: project.id,
        versionNumber: 1,
        status: 'ready',
        mrpPdfAttachmentId: pdfAttachment.id,
      },
    });

    await prisma.mrpChunk.create({
      data: {
        researchProjectId: project.id,
        reportVersionId: reportVersion.id,
        sectionName: 'Executive Summary',
        chunkIndex: 0,
        content: 'sample content',
        pineconeVectorId: `${project.id}-0`,
      },
    });
  }

  await prisma.activityLog.create({
    data: {
      researchProjectId: project.id,
      userId: user.id,
      action: 'created',
    },
  });

  await prisma.chatMessage.create({
    data: {
      researchProjectId: project.id,
      userId: user.id,
      role: 'user',
      content: 'hello',
    },
  });

  return {
    user,
    project,
    attachmentId: attachment.id,
    attachmentFullPath,
    pdfAttachmentFullPath,
    reportVersionId: reportVersion?.id ?? null,
  };
}

async function cleanupUserTree(userId: string) {
  await prisma.user.deleteMany({ where: { id: userId } }).catch(() => undefined);
}

describe('retention worker - integration (real Postgres + S3 mock fs)', () => {
  const createdUserIds: string[] = [];

  afterEach(async () => {
    if (!dbAvailable) return;
    for (const id of createdUserIds.splice(0)) {
      await cleanupUserTree(id);
    }
  });

  it('batch cleanup (free, dry_run) returns expired project ids without deleting', async () => {
    if (!dbAvailable) return;

    const seed = await seedUserAndProject({
      tier: 'free',
      projectCreatedAtDaysAgo: 365 * 100,
    });
    createdUserIds.push(seed.user.id);

    const result = await processRetentionCleanup(
      asJob({ mode: 'batch', tier: 'free', batch_size: 1, dry_run: true }),
    );

    expect(result.mode).toBe('batch');
    expect(result.dry_run).toBe(true);
    expect(result.projectIds).toEqual([seed.project.id]);
    expect(result.projectsDeleted).toBe(0);

    const stillThere = await prisma.researchProject.findUnique({
      where: { id: seed.project.id },
    });
    expect(stillThere).not.toBeNull();

    expect(await fileExists(seed.attachmentFullPath)).toBe(true);
  });

  it('batch cleanup (free, real) deletes expired free-tier project + cascades + S3 files', async () => {
    if (!dbAvailable) return;

    const seed = await seedUserAndProject({
      tier: 'free',
      projectCreatedAtDaysAgo: 365 * 100,
    });
    createdUserIds.push(seed.user.id);

    const result = await processRetentionCleanup(
      asJob({ mode: 'batch', tier: 'free', batch_size: 1, dry_run: false }),
    );

    expect(result.mode).toBe('batch');
    expect(result.batchProcessed).toBe(1);
    expect(result.projectsDeleted).toBe(1);
    expect(result.projectIds).toEqual([seed.project.id]);
    expect(result.s3KeysDeleted).toBe(2);
    expect(result.failedProjectIds).toEqual([]);

    expect(
      await prisma.researchProject.findUnique({ where: { id: seed.project.id } }),
    ).toBeNull();
    expect(
      await prisma.attachment.count({
        where: { researchProjectId: seed.project.id },
      }),
    ).toBe(0);
    expect(
      await prisma.reportVersion.count({
        where: { researchProjectId: seed.project.id },
      }),
    ).toBe(0);
    expect(
      await prisma.mrpChunk.count({
        where: { researchProjectId: seed.project.id },
      }),
    ).toBe(0);
    expect(
      await prisma.chatMessage.count({
        where: { researchProjectId: seed.project.id },
      }),
    ).toBe(0);
    expect(
      await prisma.activityLog.count({
        where: { researchProjectId: seed.project.id },
      }),
    ).toBe(0);

    expect(await fileExists(seed.attachmentFullPath)).toBe(false);
    if (seed.pdfAttachmentFullPath) {
      expect(await fileExists(seed.pdfAttachmentFullPath)).toBe(false);
    }
  });

  it('batch cleanup does NOT delete free projects younger than 7 days', async () => {
    if (!dbAvailable) return;

    const seed = await seedUserAndProject({
      tier: 'free',
      projectCreatedAtDaysAgo: 3,
    });
    createdUserIds.push(seed.user.id);

    const result = await processRetentionCleanup(
      asJob({ mode: 'batch', tier: 'free', batch_size: 100, dry_run: false }),
    );

    expect(result.projectIds ?? []).not.toContain(seed.project.id);
    expect(
      await prisma.researchProject.findUnique({ where: { id: seed.project.id } }),
    ).not.toBeNull();
  });

  it('project cleanup deletes a single project with artifacts', async () => {
    if (!dbAvailable) return;

    const seed = await seedUserAndProject({
      tier: 'free',
      projectCreatedAtDaysAgo: 1,
    });
    createdUserIds.push(seed.user.id);

    const result = await processRetentionCleanup(
      asJob({
        mode: 'project',
        research_project_id: seed.project.id,
        requested_by: seed.user.id,
      }),
    );

    expect(result).toMatchObject({
      mode: 'project',
      research_project_id: seed.project.id,
      requested_by: seed.user.id,
      deletedProject: true,
      s3KeysDeleted: 2,
    });

    expect(
      await prisma.researchProject.findUnique({ where: { id: seed.project.id } }),
    ).toBeNull();
    expect(await fileExists(seed.attachmentFullPath)).toBe(false);
    if (seed.pdfAttachmentFullPath) {
      expect(await fileExists(seed.pdfAttachmentFullPath)).toBe(false);
    }
  });

  it('batch cleanup for basic tier does NOT pick up free-tier users', async () => {
    if (!dbAvailable) return;

    const freeSeed = await seedUserAndProject({
      tier: 'free',
      projectCreatedAtDaysAgo: 400,
    });
    createdUserIds.push(freeSeed.user.id);

    const result = await processRetentionCleanup(
      asJob({ mode: 'batch', tier: 'basic', batch_size: 100, dry_run: true }),
    );

    expect(result.projectIds ?? []).not.toContain(freeSeed.project.id);
  });

  it('user soft-delete anonymizes PII, preserves deletedAt, revokes refresh tokens', async () => {
    if (!dbAvailable) return;

    const seed = await seedUserAndProject({ tier: 'free', projectCreatedAtDaysAgo: 1 });
    createdUserIds.push(seed.user.id);

    const originalDeletedAt = new Date('2026-01-01T00:00:00Z');
    await prisma.user.update({
      where: { id: seed.user.id },
      data: { status: 'deleted', deletedAt: originalDeletedAt, passwordHash: 'oldhash' },
    });
    await prisma.refreshToken.create({
      data: {
        userId: seed.user.id,
        tokenHash: randomUUID(),
        familyId: randomUUID(),
        expiresAt: new Date(Date.now() + 7 * ONE_DAY_MS),
      },
    });

    const result = await processRetentionCleanup(
      asJob({ mode: 'user', user_id: seed.user.id, hard_delete: false }),
    );
    expect(result).toMatchObject({ mode: 'user', soft_delete: true });

    const refreshed = await prisma.user.findUniqueOrThrow({
      where: { id: seed.user.id },
    });
    expect(refreshed.email).toBe(`deleted_${seed.user.id}@deleted.local`);
    expect(refreshed.firstName).toBe('Deleted User');
    expect(refreshed.lastName).toBeNull();
    expect(refreshed.passwordHash).toBeNull();
    expect(refreshed.status).toBe('deleted');
    expect(refreshed.deletedAt?.toISOString()).toBe(originalDeletedAt.toISOString());

    const activeTokens = await prisma.refreshToken.count({
      where: { userId: seed.user.id, revokedAt: null },
    });
    expect(activeTokens).toBe(0);

    expect(
      await prisma.researchProject.findUnique({ where: { id: seed.project.id } }),
    ).not.toBeNull();
  });

  it('user hard-delete is skipped when <30 days since deletedAt', async () => {
    if (!dbAvailable) return;

    const seed = await seedUserAndProject({
      tier: 'free',
      projectCreatedAtDaysAgo: 1,
      userStatus: 'deleted',
      userDeletedAtDaysAgo: 5,
    });
    createdUserIds.push(seed.user.id);

    const result = await processRetentionCleanup(
      asJob({ mode: 'user', user_id: seed.user.id, hard_delete: true }),
    );

    expect(result).toMatchObject({
      mode: 'user',
      skipped: true,
      reason: 'user_not_hard_delete_eligible',
    });
    expect(
      await prisma.user.findUnique({ where: { id: seed.user.id } }),
    ).not.toBeNull();
    expect(
      await prisma.researchProject.findUnique({ where: { id: seed.project.id } }),
    ).not.toBeNull();
  });

  it('user hard-delete (eligible) wipes user, projects, children rows, and S3 artifacts', async () => {
    if (!dbAvailable) return;

    const seed = await seedUserAndProject({
      tier: 'free',
      projectCreatedAtDaysAgo: 1,
      userStatus: 'deleted',
      userDeletedAtDaysAgo: 31,
    });
    createdUserIds.push(seed.user.id);

    const result = await processRetentionCleanup(
      asJob({ mode: 'user', user_id: seed.user.id, hard_delete: true }),
    );

    expect(result).toMatchObject({ mode: 'user', hard_delete: true });
    expect(result.projectsDeleted).toBeGreaterThanOrEqual(1);
    expect(result.s3KeysDeleted).toBeGreaterThanOrEqual(2);

    expect(await prisma.user.findUnique({ where: { id: seed.user.id } })).toBeNull();
    expect(
      await prisma.researchProject.findUnique({ where: { id: seed.project.id } }),
    ).toBeNull();
    expect(await fileExists(seed.attachmentFullPath)).toBe(false);
    if (seed.pdfAttachmentFullPath) {
      expect(await fileExists(seed.pdfAttachmentFullPath)).toBe(false);
    }
  });

  it('user-not-found returns skipped reason', async () => {
    if (!dbAvailable) return;

    const result = await processRetentionCleanup(
      asJob({
        mode: 'user',
        user_id: '00000000-0000-0000-0000-000000000000',
        hard_delete: false,
      }),
    );
    expect(result).toMatchObject({ skipped: true, reason: 'user_not_found' });
  });
});
