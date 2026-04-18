import { ForbiddenException, NotFoundException } from '@nestjs/common';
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
