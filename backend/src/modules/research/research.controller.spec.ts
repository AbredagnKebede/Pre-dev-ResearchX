import { HttpStatus } from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { ResearchController } from './research.controller';
import { ResearchService } from './research.service';
import { S3Service } from '../../common/s3/s3.service';
import { PrismaService } from '../../common/prisma/prisma.service';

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
    );

    const httpCodeMetadata = Reflect.getMetadata(
      HTTP_CODE_METADATA,
      ResearchController.prototype.deleteResearch,
    );
    expect(httpCodeMetadata).toBe(HttpStatus.ACCEPTED);

    const result = await controller.deleteResearch('u1', 'p1');

    expect(researchService.deleteResearchProject).toHaveBeenCalledWith('p1', 'u1');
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
    );

    const httpCodeMetadata = Reflect.getMetadata(
      HTTP_CODE_METADATA,
      ResearchController.prototype.retryPdfGeneration,
    );
    expect(httpCodeMetadata).toBe(HttpStatus.ACCEPTED);

    const result = await controller.retryPdfGeneration('user-1', 'project-1', {
      version_number: 2,
    });

    expect(researchService.retryPdfGeneration).toHaveBeenCalledWith('project-1', 'user-1', {
      version_number: 2,
    });
    expect(result).toMatchObject({
      report_version_id: 'version-1',
      status: 'queued',
    });
  });
});
