import { randomUUID, createHash } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { FilesService } from './files.service';
import { FilesCleanupService } from './files-cleanup.service';
import { ResearchProjectAccessService } from '../research-access/research-project-access.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { S3Service } from '../../common/s3/s3.service';
import { RedisService } from '../../common/redis/redis.service';
import { ForbiddenException } from '@nestjs/common';

const runPrismaTests = process.env.RUN_FILES_PRISMA_TESTS === 'true';
const describePrisma = runPrismaTests ? describe : describe.skip;

describePrisma('FilesService Prisma integration', () => {
  jest.setTimeout(30000);

  const prisma = new PrismaClient();
  const createdUserIds: string[] = [];
  const s3 = {
    generatePresignedPostUpload: jest.fn().mockResolvedValue({
      url: 'https://s3.example.com/upload',
      fields: { key: 'attachments/project/file.pdf', policy: 'policy' },
    }),
    getObjectMetadata: jest.fn(),
    getFile: jest.fn(),
    getPresignedUrl: jest
      .fn()
      .mockResolvedValue('https://s3.example.com/download'),
    deleteFile: jest.fn().mockResolvedValue(undefined),
  };
  const redis = {
    checkRateLimit: jest.fn().mockResolvedValue(false),
    getClient: () => ({
      set: jest.fn().mockResolvedValue('OK'),
      eval: jest.fn().mockResolvedValue(1),
    }),
  };

  let service: FilesService;
  let cleanupService: FilesCleanupService;

  beforeAll(async () => {
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch (error) {
      throw new Error(
        `Postgres is required for files Prisma integration tests when RUN_FILES_PRISMA_TESTS=true. Original error: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    const accessService = new ResearchProjectAccessService(
      prisma as unknown as PrismaService
    );
    service = new FilesService(
      prisma as unknown as PrismaService,
      s3 as unknown as S3Service,
      accessService,
      redis as unknown as RedisService
    );
    cleanupService = new FilesCleanupService(
      prisma as unknown as PrismaService,
      s3 as unknown as S3Service,
      redis as unknown as RedisService
    );
  });

  afterEach(async () => {
    await prisma.user.deleteMany({
      where: { id: { in: createdUserIds.splice(0) } },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function seedProject() {
    const ownerId = randomUUID();
    const editorId = randomUUID();
    const viewerId = randomUUID();
    const commenterId = randomUUID();
    createdUserIds.push(ownerId, editorId, viewerId, commenterId);

    await prisma.user.createMany({
      data: [
        {
          id: ownerId,
          email: `owner-${ownerId}@example.com`,
          status: 'active',
        },
        {
          id: editorId,
          email: `editor-${editorId}@example.com`,
          status: 'active',
        },
        {
          id: viewerId,
          email: `viewer-${viewerId}@example.com`,
          status: 'active',
        },
        {
          id: commenterId,
          email: `commenter-${commenterId}@example.com`,
          status: 'active',
        },
      ],
    });

    const project = await prisma.researchProject.create({
      data: {
        ownerId,
        title: 'Files integration project',
        description: 'Validates attachment persistence',
        targetLocations: [],
        constraints: [],
        status: 'completed',
        teamMembers: {
          create: [
            { userId: editorId, role: 'editor', status: 'active' },
            { userId: viewerId, role: 'viewer', status: 'active' },
            { userId: commenterId, role: 'commenter', status: 'active' },
          ],
        },
      },
    });

    return { project, ownerId, editorId, viewerId, commenterId };
  }

  it('persists pending attachments, completes with CAS, and allows viewer metadata reads', async () => {
    const { project, ownerId, viewerId } = await seedProject();
    const payload = Buffer.from('db-integration-file');
    const checksum = createHash('sha256').update(payload).digest('hex');
    s3.getObjectMetadata.mockResolvedValue({
      sizeBytes: payload.length,
      contentType: 'text/plain',
      eTag: 'etag-123',
    });
    s3.getFile.mockResolvedValue(payload);

    const presign = await service.presignUpload(ownerId, {
      research_project_id: project.id,
      file_name: 'db-integration.txt',
      content_type: 'text/plain',
      size_bytes: payload.length,
    });

    const pending = await prisma.attachment.findUniqueOrThrow({
      where: { id: presign.attachment_id },
    });
    expect(pending.status).toBe('pending');
    expect(pending.uploadedBy).toBe(ownerId);

    await expect(
      service.completeUpload(ownerId, {
        attachment_id: presign.attachment_id,
        checksum,
      })
    ).resolves.toEqual({
      attachment_id: presign.attachment_id,
      status: 'completed',
    });

    const completed = await prisma.attachment.findUniqueOrThrow({
      where: { id: presign.attachment_id },
    });
    expect(completed.status).toBe('completed');
    expect(completed.checksumSha256).toBe(checksum);

    const metadata = await service.getAttachment(
      viewerId,
      presign.attachment_id,
      true
    );
    expect(metadata.status).toBe('completed');
    expect(metadata.download_url).toContain('s3.example.com');
  });

  it('denies strict-role upload and download access to commenters', async () => {
    const { project, commenterId } = await seedProject();
    const attachment = await prisma.attachment.create({
      data: {
        researchProjectId: project.id,
        uploadedBy: null,
        kind: 'user_upload',
        status: 'completed',
        fileName: 'completed.pdf',
        contentType: 'application/pdf',
        sizeBytes: BigInt(10),
        s3Key: `attachments/${project.id}/completed.pdf`,
      },
    });

    await expect(
      service.presignUpload(commenterId, {
        research_project_id: project.id,
        file_name: 'blocked.pdf',
        content_type: 'application/pdf',
        size_bytes: 10,
      })
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.getAttachment(commenterId, attachment.id, true)
    ).rejects.toThrow(ForbiddenException);
  });

  it('marks stale pending rows failed and deletes their object', async () => {
    const { project, ownerId } = await seedProject();
    const stale = await prisma.attachment.create({
      data: {
        researchProjectId: project.id,
        uploadedBy: ownerId,
        kind: 'user_upload',
        status: 'pending',
        fileName: 'stale.pdf',
        contentType: 'application/pdf',
        sizeBytes: BigInt(10),
        s3Key: `attachments/${project.id}/stale.pdf`,
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      },
    });

    await cleanupService.cleanupStalePendingUploads();

    await expect(
      prisma.attachment.findUniqueOrThrow({ where: { id: stale.id } })
    ).resolves.toMatchObject({
      status: 'failed',
    });
    expect(s3.deleteFile).toHaveBeenCalledWith(stale.s3Key);
  });
});
