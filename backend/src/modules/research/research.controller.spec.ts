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
import { ResearchProjectAccessService } from '../research-access/research-project-access.service';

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
      makeAccessService() as unknown as ResearchProjectAccessService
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
      makeAccessService() as unknown as ResearchProjectAccessService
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
      makeAccessService() as unknown as ResearchProjectAccessService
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
      assertCanDownloadReport: jest
        .fn()
        .mockRejectedValue(new NotFoundException('Research project not found')),
    });
    const controller = new ResearchController(
      {} as ResearchService,
      {} as S3Service,
      prisma as unknown as PrismaService,
      accessService as unknown as ResearchProjectAccessService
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
      makeAccessService() as unknown as ResearchProjectAccessService
    );

    await expect(
      controller.downloadResearch('user-1', 'project-1')
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ResearchController - thin delegators', () => {
  function build() {
    const researchService = {
      submitResearch: jest.fn().mockResolvedValue({ id: 'p1' }),
      listResearchProjects: jest.fn().mockResolvedValue([{ id: 'p1' }]),
      getResearchById: jest.fn().mockResolvedValue({ id: 'p1' }),
      getResearchStatus: jest.fn().mockResolvedValue({ status: 'processing' }),
      getAvailableSectionsForRefinement: jest
        .fn()
        .mockResolvedValue({ total_available: 0 }),
      refineResearch: jest.fn().mockResolvedValue({ status: 'queued' }),
      getVersionHistory: jest.fn().mockResolvedValue({ data: [] }),
      rollbackToVersion: jest.fn().mockResolvedValue({ version_id: 'v-new' }),
      retrySingleTask: jest.fn().mockResolvedValue({ status: 'queued' }),
      requestExport: jest.fn().mockResolvedValue({ status: 'queued' }),
      getExportDownloadUrl: jest
        .fn()
        .mockResolvedValue({ download_url: 'u', expires_in: 900 }),
    };
    const controller = new ResearchController(
      researchService as unknown as ResearchService,
      {} as S3Service,
      {} as PrismaService,
      makeAccessService() as unknown as ResearchProjectAccessService
    );
    return { controller, researchService };
  }

  it('should_delegate_submit_to_the_service', async () => {
    const { controller, researchService } = build();
    const dto = { title: 'T', description: 'D' } as never;
    await controller.submitResearch('u1', dto);
    expect(researchService.submitResearch).toHaveBeenCalledWith('u1', dto);
  });

  it('should_wrap_list_projects_in_a_projects_envelope', async () => {
    const { controller, researchService } = build();
    await expect(controller.listResearch('u1')).resolves.toEqual({
      projects: [{ id: 'p1' }],
    });
    expect(researchService.listResearchProjects).toHaveBeenCalledWith('u1');
  });

  it('should_delegate_getResearch_and_status', async () => {
    const { controller, researchService } = build();
    await controller.getResearch('u1', 'p1');
    await controller.getResearchStatus('u1', 'p1');
    expect(researchService.getResearchById).toHaveBeenCalledWith('p1', 'u1');
    expect(researchService.getResearchStatus).toHaveBeenCalledWith('p1', 'u1');
  });

  it('should_delegate_available_sections_and_refine', async () => {
    const { controller, researchService } = build();
    const dto = { sections: ['Market'], instructions: 'go' } as never;
    await controller.getAvailableSections('u1', 'p1');
    await controller.refineResearch('u1', 'p1', dto);
    expect(
      researchService.getAvailableSectionsForRefinement
    ).toHaveBeenCalledWith('p1', 'u1');
    expect(researchService.refineResearch).toHaveBeenCalledWith(
      'u1',
      'p1',
      dto
    );
  });

  it('should_pass_pagination_to_version_history', async () => {
    const { controller, researchService } = build();
    await controller.getVersionHistory('u1', 'p1', 2, 10);
    expect(researchService.getVersionHistory).toHaveBeenCalledWith(
      'p1',
      'u1',
      2,
      10
    );
  });

  it('should_map_rollback_dto_fields_to_service_args', async () => {
    const { controller, researchService } = build();
    await controller.rollbackResearch('u1', 'p1', {
      target_version_number: 2,
      target_version_id: undefined,
    } as never);
    expect(researchService.rollbackToVersion).toHaveBeenCalledWith(
      'p1',
      2,
      undefined,
      'u1'
    );
  });

  it('should_delegate_retry_single_task', async () => {
    const { controller, researchService } = build();
    await controller.retrySingleTask('u1', 'p1', 'task-1');
    expect(researchService.retrySingleTask).toHaveBeenCalledWith(
      'p1',
      'task-1',
      'u1'
    );
  });

  it('should_delegate_request_export_and_download', async () => {
    const { controller, researchService } = build();
    const dto = { format: 'pdf' } as never;
    await controller.requestExport('u1', 'p1', dto);
    await controller.downloadExport('u1', 'p1', 'exp-1');
    expect(researchService.requestExport).toHaveBeenCalledWith('p1', 'u1', dto);
    expect(researchService.getExportDownloadUrl).toHaveBeenCalledWith(
      'p1',
      'exp-1',
      'u1'
    );
  });
});
