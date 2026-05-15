import {
  BadRequestException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { ResearchController } from './research.controller';
import { ResearchService } from './research.service';
import { S3Service } from '../../common/s3/s3.service';
import { PrismaService } from '../../common/prisma/prisma.service';

const makeAccessService = (overrides: Record<string, jest.Mock> = {}) => ({
  assertCanDownloadReport: jest.fn().mockResolvedValue({}),
  ...overrides,
});

describe('ResearchController - deleteResearch', () => {
  it('is configured as HTTP 202 endpoint and returns queued response', async () => {
    const researchService = {
      deleteResearchProject: jest.fn().mockResolvedValue({
        deletion_id: 'del-1',
        status: 'queued',
        message: 'Research project deletion queued successfully.',
      }),
    };

    const controller = new ResearchController(
      researchService as unknown as ResearchService,
      {} as S3Service,
      {} as PrismaService,
      makeAccessService() as any,
    );

    const httpCodeMetadata = Reflect.getMetadata(
      HTTP_CODE_METADATA,
      ResearchController.prototype.deleteResearch
    );
    expect(httpCodeMetadata).toBe(HttpStatus.ACCEPTED);

    const result = await controller.deleteResearch('u1', 'p1');

    expect(researchService.deleteResearchProject).toHaveBeenCalledWith(
      'p1',
      'u1'
    );
    expect(result).toMatchObject({
      deletion_id: 'del-1',
      status: 'queued',
    });
  });
});

describe('ResearchController - retryPdfGeneration', () => {
  it('is configured as HTTP 202 endpoint and proxies to service', async () => {
    const researchService = {
      retryPdfGeneration: jest.fn().mockResolvedValue({
        research_project_id: 'project-1',
        report_version_id: 'version-1',
        version_number: 2,
        job_id: 'pdf-retry-project-1-v2-123',
        status: 'queued',
        estimated_completion_seconds: 90,
      }),
    };

    const controller = new ResearchController(
      researchService as unknown as ResearchService,
      {} as S3Service,
      {} as PrismaService,
      makeAccessService() as any,
    );

    const httpCodeMetadata = Reflect.getMetadata(
      HTTP_CODE_METADATA,
      ResearchController.prototype.retryPdfGeneration
    );
    expect(httpCodeMetadata).toBe(HttpStatus.ACCEPTED);

    const result = await controller.retryPdfGeneration('user-1', 'project-1', {
      version_number: 2,
    });

    expect(researchService.retryPdfGeneration).toHaveBeenCalledWith(
      'project-1',
      'user-1',
      {
        version_number: 2,
      }
    );
    expect(result).toMatchObject({
      report_version_id: 'version-1',
      status: 'queued',
    });
  });
});

describe('ResearchController - downloadResearch', () => {
  it('returns a presigned URL for a degraded report version when its PDF exists', async () => {
    const prisma = {
      researchProject: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'project-1',
          reportVersions: [
            {
              id: 'version-1',
              versionNumber: 1,
              status: 'degraded',
              safetyMetadata: {
                synthesis_quality: {
                  status: 'degraded',
                  findings: ['Synthesis used fallback benchmark scores.'],
                },
              },
              mrpPdfAttachment: {
                s3Key: 'mrp/project-1/v1/master.pdf',
                fileName: 'master.pdf',
              },
            },
          ],
        }),
      },
    };
    const s3Service = {
      getPresignedUrl: jest
        .fn()
        .mockResolvedValue('https://signed-url.example/report.pdf'),
    };
    const controller = new ResearchController(
      {} as ResearchService,
      s3Service as unknown as S3Service,
      prisma as unknown as PrismaService,
      makeAccessService() as any,
    );

    const result = await controller.downloadResearch('user-1', 'project-1');

    expect(prisma.researchProject.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'project-1' },
        include: expect.objectContaining({
          reportVersions: expect.objectContaining({
            where: {
              status: { in: ['ready', 'degraded'] },
              mrpPdfAttachmentId: { not: null },
            },
          }),
        }),
      })
    );
    expect(result).toMatchObject({
      download_url: 'https://signed-url.example/report.pdf',
      report_version_id: 'version-1',
      version_number: 1,
      report_status: 'degraded',
      synthesis_quality: {
        status: 'degraded',
      },
    });
  });

  it('throws a 404 when the research project does not belong to the user', async () => {
    const prisma = {
      researchProject: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };
    const accessService = makeAccessService({
      assertCanDownloadReport: jest.fn().mockRejectedValue(new NotFoundException('Research project not found')),
    });
    const controller = new ResearchController(
      {} as ResearchService,
      {} as S3Service,
      prisma as unknown as PrismaService,
      accessService as any,
    );

    await expect(
      controller.downloadResearch('user-1', 'project-1')
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('throws a 400 when no PDF-backed ready or degraded report exists yet', async () => {
    const prisma = {
      researchProject: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'project-1',
          reportVersions: [],
        }),
      },
    };
    const controller = new ResearchController(
      {} as ResearchService,
      {} as S3Service,
      prisma as unknown as PrismaService,
      makeAccessService() as any,
    );

    await expect(
      controller.downloadResearch('user-1', 'project-1')
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
