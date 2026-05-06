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
      { tryAcquire: jest.fn() } as any,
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

describe('ResearchService - submitResearch', () => {
  let service: ResearchService;
  let prisma: {
    researchProject: { create: jest.Mock };
  };
  let researchQueue: {
    submissionsQueue: { add: jest.Mock };
  };

  beforeEach(() => {
    prisma = {
      researchProject: {
        create: jest.fn(),
      },
    };

    researchQueue = {
      submissionsQueue: {
        add: jest.fn().mockResolvedValue(undefined),
      },
    };

    service = new ResearchService(
      prisma as unknown as PrismaService,
      researchQueue as unknown as ResearchQueue,
      { exportsQueue: { add: jest.fn() } } as unknown as ExportsQueue,
      { cleanupQueue: { add: jest.fn() } } as unknown as RetentionQueue,
      {} as RefinementService,
      {} as VectorCleanupService,
      {} as S3Service,
      { tryAcquire: jest.fn() } as any,
    );
  });

  it('enqueues submission with a correlation_id for downstream worker logs', async () => {
    prisma.researchProject.create.mockResolvedValue({
      id: 'project-1',
      title: 'AI CRM',
      status: 'submitted',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });

    await service.submitResearch('user-1', {
      title: 'AI CRM',
      description: 'Research the market',
    } as any);

    expect(researchQueue.submissionsQueue.add).toHaveBeenCalledWith(
      'process-submission',
      expect.objectContaining({
        research_project_id: 'project-1',
        correlation_id: expect.any(String),
      }),
      { jobId: 'submission-project-1' },
    );
  });
});

describe('ResearchService - getResearchStatus', () => {
  let service: ResearchService;
  let prisma: {
    researchProject: { findFirst: jest.Mock };
  };

  beforeEach(() => {
    prisma = {
      researchProject: {
        findFirst: jest.fn(),
      },
    };

    service = new ResearchService(
      prisma as unknown as PrismaService,
      { submissionsQueue: { add: jest.fn() }, refinementsQueue: { add: jest.fn() } } as unknown as ResearchQueue,
      { exportsQueue: { add: jest.fn() } } as unknown as ExportsQueue,
      { cleanupQueue: { add: jest.fn() } } as unknown as RetentionQueue,
      {} as RefinementService,
      {} as VectorCleanupService,
      {} as S3Service,
      { tryAcquire: jest.fn() } as any,
    );
  });

  it('reports a clear stage while a project is refining', async () => {
    prisma.researchProject.findFirst.mockResolvedValue({
      id: 'project-1',
      status: 'refining',
      researchTasks: [{ status: 'completed' }, { status: 'processing' }],
    });

    const result = await service.getResearchStatus('project-1', 'user-1');

    expect(result).toMatchObject({
      research_id: 'project-1',
      status: 'refining',
      progress: 50,
      current_stage: 'Refining Report',
    });
  });
});

describe('ResearchService - refineResearch', () => {
  let service: ResearchService;
  let prisma: {
    researchProject: { findFirst: jest.Mock };
    $transaction: jest.Mock;
  };
  let tx: {
    reportVersion: {
      findFirst: jest.Mock;
      aggregate: jest.Mock;
      create: jest.Mock;
    };
    researchProject: { update: jest.Mock };
  };
  let researchQueue: {
    refinementsQueue: { add: jest.Mock };
  };
  let refinementService: { identifyAffectedTasks: jest.Mock };
  let vectorCleanupService: { cleanupVectorsForVersion: jest.Mock };

  beforeEach(() => {
    tx = {
      reportVersion: {
        findFirst: jest.fn(),
        aggregate: jest.fn(),
        create: jest.fn(),
      },
      researchProject: {
        update: jest.fn(),
      },
    };
    prisma = {
      researchProject: {
        findFirst: jest.fn(),
      },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    researchQueue = {
      refinementsQueue: {
        add: jest.fn().mockResolvedValue(undefined),
      },
    };
    refinementService = {
      identifyAffectedTasks: jest.fn(),
    };
    vectorCleanupService = {
      cleanupVectorsForVersion: jest.fn().mockResolvedValue(undefined),
    };

    service = new ResearchService(
      prisma as unknown as PrismaService,
      {
        submissionsQueue: { add: jest.fn() },
        refinementsQueue: researchQueue.refinementsQueue,
      } as unknown as ResearchQueue,
      { exportsQueue: { add: jest.fn() } } as unknown as ExportsQueue,
      { cleanupQueue: { add: jest.fn() } } as unknown as RetentionQueue,
      refinementService as unknown as RefinementService,
      vectorCleanupService as unknown as VectorCleanupService,
      {} as S3Service,
      { tryAcquire: jest.fn() } as any,
    );

    prisma.researchProject.findFirst.mockResolvedValue({
      id: 'project-1',
      ownerId: 'user-1',
      version: 1,
    });
    refinementService.identifyAffectedTasks.mockResolvedValue([
      {
        taskId: 'ST-001',
        taskName: 'Engineering Analysis',
        assignedAgent: 'engineering_agent',
        originalTaskId: 'task-1',
      },
    ]);
    tx.reportVersion.findFirst.mockResolvedValue({
      id: 'base-version-1',
      versionNumber: 1,
      status: 'ready',
    });
    tx.reportVersion.aggregate.mockResolvedValue({
      _max: { versionNumber: 1 },
    });
    tx.reportVersion.create.mockResolvedValue({
      id: 'new-version-2',
      versionNumber: 2,
    });
    tx.researchProject.update.mockResolvedValue(undefined);
  });

  it('enqueues refinement with a correlation_id for downstream worker logs', async () => {
    await service.refineResearch('user-1', 'project-1', {
      sections: ['Engineering Analysis'],
      instructions: 'Update engineering assumptions',
    } as any);

    expect(researchQueue.refinementsQueue.add).toHaveBeenCalledWith(
      'process-refinement',
      expect.objectContaining({
        job_id: expect.any(String),
        correlation_id: expect.any(String),
        research_project_id: 'project-1',
        report_version_id: 'new-version-2',
        base_report_version_id: 'base-version-1',
      }),
      { jobId: 'refinement-project-1-v2' },
    );

    const payload = researchQueue.refinementsQueue.add.mock.calls[0][1];
    expect(payload.correlation_id).toBe(payload.job_id);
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
      { tryAcquire: jest.fn() } as any,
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
