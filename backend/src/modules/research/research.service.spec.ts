import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ResearchService } from './research.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ResearchQueue } from '../../common/queues/research.queue';
import { ExportsQueue } from '../../common/queues/exports.queue';
import { RetentionQueue } from '../../common/queues/retention.queue';
import { RefinementService } from './services/refinement.service';
import { VectorCleanupService } from './services/vector-cleanup.service';
import { S3Service } from '../../common/s3/s3.service';

describe('ResearchService - deleteResearchProject', () => {
  let service: ResearchService;
  let prisma: { researchProject: { findUnique: jest.Mock } };
  let retentionQueue: { cleanupQueue: { add: jest.Mock } };

  beforeEach(() => {
    prisma = {
      researchProject: {
        findUnique: jest.fn(),
      },
    };

    retentionQueue = {
      cleanupQueue: {
        add: jest.fn(),
      },
    };

    service = new ResearchService(
      prisma as unknown as PrismaService,
      { submissionsQueue: { add: jest.fn() }, refinementsQueue: { add: jest.fn() } } as unknown as ResearchQueue,
      { exportsQueue: { add: jest.fn() } } as unknown as ExportsQueue,
      retentionQueue as unknown as RetentionQueue,
      {} as RefinementService,
      {} as VectorCleanupService,
      {} as S3Service,
    );
  });

  it('queues project cleanup for direct owner', async () => {
    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'p1',
      ownerId: 'u1',
      teamMembers: [],
    });
    retentionQueue.cleanupQueue.add.mockResolvedValue(undefined);

    const result = await service.deleteResearchProject('p1', 'u1');

    expect(result.status).toBe('queued');
    expect(result.message).toMatch(/queued successfully/i);
    expect(result.deletion_id).toBeTruthy();
    expect(retentionQueue.cleanupQueue.add).toHaveBeenCalledWith(
      'cleanup-project',
      expect.objectContaining({
        mode: 'project',
        research_project_id: 'p1',
        requested_by: 'u1',
      }),
      {
        jobId: 'retention-project-delete-p1',
      },
    );
  });

  it('queues project cleanup for team owner role', async () => {
    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'p2',
      ownerId: 'u-owner',
      teamMembers: [{ userId: 'u2', role: 'owner', status: 'active' }],
    });
    retentionQueue.cleanupQueue.add.mockResolvedValue(undefined);

    await expect(service.deleteResearchProject('p2', 'u2')).resolves.toMatchObject({
      status: 'queued',
    });
  });

  it('throws NotFoundException when project does not exist', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(null);

    await expect(service.deleteResearchProject('missing', 'u1')).rejects.toThrow(
      NotFoundException,
    );
    expect(retentionQueue.cleanupQueue.add).not.toHaveBeenCalled();
  });

  it('throws ForbiddenException when requester is not an owner', async () => {
    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'p3',
      ownerId: 'u-owner',
      teamMembers: [],
    });

    await expect(service.deleteResearchProject('p3', 'u3')).rejects.toThrow(
      ForbiddenException,
    );
    expect(retentionQueue.cleanupQueue.add).not.toHaveBeenCalled();
  });
});

describe('ResearchService - retryPdfGeneration', () => {
  let service: ResearchService;
  let prisma: {
    researchProject: { findUnique: jest.Mock; update: jest.Mock };
    reportVersion: { findUnique: jest.Mock; findFirst: jest.Mock; update: jest.Mock };
    researchTask: { count: jest.Mock };
  };
  let researchQueue: {
    pdfQueue: { add: jest.Mock };
  };

  beforeEach(() => {
    prisma = {
      researchProject: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      reportVersion: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      researchTask: {
        count: jest.fn(),
      },
    };

    researchQueue = {
      pdfQueue: {
        add: jest.fn(),
      },
    };

    service = new ResearchService(
      prisma as unknown as PrismaService,
      {
        submissionsQueue: { add: jest.fn() },
        refinementsQueue: { add: jest.fn() },
        pdfQueue: researchQueue.pdfQueue,
      } as unknown as ResearchQueue,
      { exportsQueue: { add: jest.fn() } } as unknown as ExportsQueue,
      { cleanupQueue: { add: jest.fn() } } as unknown as RetentionQueue,
      {} as RefinementService,
      {} as VectorCleanupService,
      {} as S3Service,
    );
  });

  it('queues PDF retry for an eligible failed version', async () => {
    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'project-1',
      ownerId: 'owner-1',
      status: 'failed',
      teamMembers: [{ userId: 'user-1', status: 'active' }],
    });
    prisma.reportVersion.findUnique.mockResolvedValue({
      id: 'version-1',
      versionNumber: 2,
      status: 'failed',
      mrpPdfAttachmentId: null,
      markdownContent: '# Report',
    });
    prisma.researchTask.count.mockResolvedValue(0);
    prisma.reportVersion.update.mockResolvedValue(undefined);
    prisma.researchProject.update.mockResolvedValue(undefined);
    researchQueue.pdfQueue.add.mockResolvedValue(undefined);

    const result = await service.retryPdfGeneration('project-1', 'user-1', { version_number: 2 });

    expect(prisma.reportVersion.update).toHaveBeenCalledWith({
      where: { id: 'version-1' },
      data: { status: 'generating' },
    });
    expect(prisma.researchProject.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: {
        status: 'processing',
        completedAt: null,
      },
    });
    expect(researchQueue.pdfQueue.add).toHaveBeenCalledWith(
      'generate-pdf',
      expect.objectContaining({
        research_project_id: 'project-1',
        report_version_id: 'version-1',
        markdown_content: '# Report',
      }),
      expect.objectContaining({
        attempts: 3,
      }),
    );
    expect(result).toMatchObject({
      research_project_id: 'project-1',
      report_version_id: 'version-1',
      version_number: 2,
      status: 'queued',
    });
  });

  it('defaults to latest failed version when version_number is omitted', async () => {
    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'project-1',
      ownerId: 'user-1',
      status: 'processing',
      teamMembers: [],
    });
    prisma.reportVersion.findFirst.mockResolvedValue({
      id: 'version-9',
      versionNumber: 9,
      status: 'failed',
      mrpPdfAttachmentId: null,
      markdownContent: '# Latest failed report',
    });
    prisma.researchTask.count.mockResolvedValue(0);
    prisma.reportVersion.update.mockResolvedValue(undefined);
    researchQueue.pdfQueue.add.mockResolvedValue(undefined);

    await service.retryPdfGeneration('project-1', 'user-1', {});

    expect(prisma.reportVersion.findFirst).toHaveBeenCalledWith({
      where: {
        researchProjectId: 'project-1',
        status: 'failed',
      },
      orderBy: {
        versionNumber: 'desc',
      },
      select: {
        id: true,
        researchProjectId: true,
        versionNumber: true,
        status: true,
        mrpPdfAttachmentId: true,
        markdownContent: true,
      },
    });
  });

  it('rejects versions that are not failed', async () => {
    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'project-1',
      ownerId: 'user-1',
      status: 'processing',
      teamMembers: [],
    });
    prisma.reportVersion.findUnique.mockResolvedValue({
      id: 'version-1',
      versionNumber: 1,
      status: 'ready',
      mrpPdfAttachmentId: 'att-1',
      markdownContent: '# Report',
    });

    await expect(
      service.retryPdfGeneration('project-1', 'user-1', { version_number: 1 }),
    ).rejects.toThrow(BadRequestException);
    expect(researchQueue.pdfQueue.add).not.toHaveBeenCalled();
  });

  it('rejects failed versions without persisted markdown', async () => {
    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'project-1',
      ownerId: 'user-1',
      status: 'failed',
      teamMembers: [],
    });
    prisma.reportVersion.findUnique.mockResolvedValue({
      id: 'version-1',
      versionNumber: 1,
      status: 'failed',
      mrpPdfAttachmentId: null,
      markdownContent: null,
    });

    await expect(
      service.retryPdfGeneration('project-1', 'user-1', { version_number: 1 }),
    ).rejects.toThrow(BadRequestException);
    expect(researchQueue.pdfQueue.add).not.toHaveBeenCalled();
  });

  it('enforces collaborator access checks', async () => {
    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'project-1',
      ownerId: 'owner-1',
      status: 'failed',
      teamMembers: [],
    });

    await expect(
      service.retryPdfGeneration('project-1', 'user-1', { version_number: 1 }),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.reportVersion.findUnique).not.toHaveBeenCalled();
    expect(researchQueue.pdfQueue.add).not.toHaveBeenCalled();
  });
});
