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
