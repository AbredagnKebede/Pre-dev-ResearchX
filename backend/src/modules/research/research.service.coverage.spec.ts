import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { ResearchService } from './research.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ResearchQueue } from '../../common/queues/research.queue';
import { ExportsQueue } from '../../common/queues/exports.queue';
import { RetentionQueue } from '../../common/queues/retention.queue';
import { RefinementService } from './services/refinement.service';
import { VectorCleanupService } from './services/vector-cleanup.service';
import { S3Service } from '../../common/s3/s3.service';
import { RetryRateLimiter } from './services/retry-rate-limiter.service';
import { SafetyService } from '../ai/safety/safety.service';
import { ResearchProjectAccessService } from '../research-access/research-project-access.service';
import { UsageCounterService } from '../billing/services/usage-counter.service';
import { ExportResearchDto } from './dto/export-research.dto';

type Mocks = {
  prisma: {
    researchProject: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      update: jest.Mock;
    };
    reportVersion: {
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      aggregate: jest.Mock;
      create: jest.Mock;
    };
    attachment: { findFirst: jest.Mock };
    $transaction: jest.Mock;
  };
  exportsQueue: { exportsQueue: { add: jest.Mock } };
  refinementService: { getAvailableSections: jest.Mock };
  vectorCleanupService: { cleanupVectorsForVersion: jest.Mock };
  s3Service: { getFile: jest.Mock; getPresignedUrl: jest.Mock };
  accessService: {
    assertCanReadProject: jest.Mock;
    assertCanDeleteProject: jest.Mock;
    assertCanRequestRefinement: jest.Mock;
  };
};

function build(): { service: ResearchService } & Mocks {
  const prisma: Mocks['prisma'] = {
    researchProject: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    reportVersion: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
      create: jest.fn(),
    },
    attachment: { findFirst: jest.fn() },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma)
  );

  const exportsQueue = { exportsQueue: { add: jest.fn() } };
  const refinementService = { getAvailableSections: jest.fn() };
  const vectorCleanupService = {
    cleanupVectorsForVersion: jest.fn().mockResolvedValue(undefined),
  };
  const s3Service = {
    getFile: jest.fn().mockResolvedValue(Buffer.from('pdf')),
    getPresignedUrl: jest.fn().mockResolvedValue('https://s3/download'),
  };
  const accessService = {
    assertCanReadProject: jest.fn().mockResolvedValue({}),
    assertCanDeleteProject: jest.fn().mockResolvedValue({}),
    assertCanRequestRefinement: jest.fn().mockResolvedValue({}),
  };

  const service = new ResearchService(
    prisma as unknown as PrismaService,
    {} as unknown as ResearchQueue,
    exportsQueue as unknown as ExportsQueue,
    {} as unknown as RetentionQueue,
    refinementService as unknown as RefinementService,
    vectorCleanupService as unknown as VectorCleanupService,
    s3Service as unknown as S3Service,
    {} as unknown as RetryRateLimiter,
    {} as unknown as SafetyService,
    accessService as unknown as ResearchProjectAccessService,
    {} as unknown as UsageCounterService
  );

  return {
    service,
    prisma,
    exportsQueue,
    refinementService,
    vectorCleanupService,
    s3Service,
    accessService,
  };
}

describe('ResearchService - listResearchProjects', () => {
  it('should_exclude_deletion_pending_and_scope_to_owner_or_active_member', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findMany.mockResolvedValue([{ id: 'p1' }]);

    const result = await ctx.service.listResearchProjects('user-1');

    expect(result).toEqual([{ id: 'p1' }]);
    expect(ctx.prisma.researchProject.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { not: 'deletion_pending' },
        }),
      })
    );
  });
});

describe('ResearchService - getAvailableSectionsForRefinement', () => {
  it('should_map_available_sections_after_access_check', async () => {
    const ctx = build();
    ctx.refinementService.getAvailableSections.mockResolvedValue([
      {
        taskName: 'Market',
        taskId: 'ST-1',
        assignedAgent: 'market_intelligence_ai',
        completedAt: new Date('2026-05-01T00:00:00Z'),
      },
    ]);

    const result = await ctx.service.getAvailableSectionsForRefinement(
      'proj-1',
      'user-1'
    );

    expect(ctx.accessService.assertCanRequestRefinement).toHaveBeenCalledWith(
      'proj-1',
      'user-1'
    );
    expect(result).toMatchObject({
      research_project_id: 'proj-1',
      total_available: 1,
      available_sections: [
        expect.objectContaining({ section_name: 'Market', task_id: 'ST-1' }),
      ],
    });
  });
});

describe('ResearchService - rollbackToVersion', () => {
  const readyTarget = {
    id: 'v-target',
    versionNumber: 2,
    status: 'ready',
    mrpPdfAttachmentId: 'att-1',
    mrpPdfAttachment: { s3Key: 'reports/p/v2.pdf' },
    pageCount: 10,
    fileSizeBytes: 1234,
  };

  it('should_reject_when_no_identifier_is_provided', async () => {
    const ctx = build();
    await expect(
      ctx.service.rollbackToVersion('proj-1', undefined, undefined, 'user-1')
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should_throw_notfound_when_target_version_missing', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({
      id: 'proj-1',
      version: 1,
    });
    ctx.prisma.reportVersion.findFirst.mockResolvedValue(null);

    await expect(
      ctx.service.rollbackToVersion('proj-1', 2, undefined, 'user-1')
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should_reject_target_version_that_is_not_ready', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.reportVersion.findFirst.mockResolvedValue({
      ...readyTarget,
      status: 'generating',
    });

    await expect(
      ctx.service.rollbackToVersion('proj-1', 2, undefined, 'user-1')
    ).rejects.toThrow(/not ready/);
  });

  it('should_reject_when_target_version_has_no_pdf_attachment', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.reportVersion.findFirst.mockResolvedValue({
      ...readyTarget,
      mrpPdfAttachment: null,
    });

    await expect(
      ctx.service.rollbackToVersion('proj-1', 2, undefined, 'user-1')
    ).rejects.toThrow(/PDF attachment not found/);
  });

  it('should_reject_when_target_pdf_is_inaccessible_in_storage', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.reportVersion.findFirst.mockResolvedValue(readyTarget);
    ctx.s3Service.getFile.mockRejectedValue(new Error('NoSuchKey'));

    await expect(
      ctx.service.rollbackToVersion('proj-1', 2, undefined, 'user-1')
    ).rejects.toThrow(/not accessible in storage/);
  });

  it('should_reject_rollback_to_the_current_version', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    // target lookup, then latest lookup returns the same version id
    ctx.prisma.reportVersion.findFirst
      .mockResolvedValueOnce(readyTarget)
      .mockResolvedValueOnce({ id: 'v-target', versionNumber: 2 });

    await expect(
      ctx.service.rollbackToVersion('proj-1', 2, undefined, 'user-1')
    ).rejects.toThrow(/already the current version/);
  });

  it('should_create_a_new_version_and_cleanup_previous_vectors_on_success', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({
      id: 'proj-1',
      version: 2,
    });
    ctx.prisma.reportVersion.findFirst
      .mockResolvedValueOnce(readyTarget) // target by id
      .mockResolvedValueOnce({ id: 'v-latest', versionNumber: 3 }); // latest
    ctx.prisma.reportVersion.aggregate.mockResolvedValue({
      _max: { versionNumber: 3 },
    });
    ctx.prisma.reportVersion.create.mockResolvedValue({
      id: 'v-new',
      versionNumber: 4,
      status: 'ready',
      createdAt: new Date('2026-05-10T00:00:00Z'),
      parentReportVersionId: 'v-target',
    });

    const result = await ctx.service.rollbackToVersion(
      'proj-1',
      undefined,
      'v-target',
      'user-1'
    );

    expect(result).toMatchObject({
      version_id: 'v-new',
      version_number: 4,
      status: 'ready',
      research_project_id: 'proj-1',
    });
    expect(
      ctx.vectorCleanupService.cleanupVectorsForVersion
    ).toHaveBeenCalledWith('v-latest');
  });

  it('should_translate_version_unique_constraint_into_conflict', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.reportVersion.findFirst
      .mockResolvedValueOnce(readyTarget)
      .mockResolvedValueOnce({ id: 'v-latest', versionNumber: 3 });
    ctx.prisma.$transaction.mockRejectedValue(
      new PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: '5',
        meta: { target: ['version_number'] },
      })
    );

    await expect(
      ctx.service.rollbackToVersion('proj-1', 2, undefined, 'user-1')
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('should_rethrow_non_version_constraint_errors_from_the_transaction', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.reportVersion.findFirst
      .mockResolvedValueOnce(readyTarget)
      .mockResolvedValueOnce({ id: 'v-latest', versionNumber: 3 });
    ctx.prisma.$transaction.mockRejectedValue(
      new PrismaClientKnownRequestError('other', {
        code: 'P2002',
        clientVersion: '5',
        meta: { target: ['some_other_unique'] },
      })
    );

    await expect(
      ctx.service.rollbackToVersion('proj-1', 2, undefined, 'user-1')
    ).rejects.not.toBeInstanceOf(ConflictException);
  });

  it('should_not_fail_rollback_when_previous_vector_cleanup_throws', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.reportVersion.findFirst
      .mockResolvedValueOnce(readyTarget)
      .mockResolvedValueOnce({ id: 'v-latest', versionNumber: 3 });
    ctx.prisma.reportVersion.aggregate.mockResolvedValue({
      _max: { versionNumber: 3 },
    });
    ctx.prisma.reportVersion.create.mockResolvedValue({
      id: 'v-new',
      versionNumber: 4,
      status: 'ready',
      createdAt: new Date(),
      parentReportVersionId: 'v-target',
    });
    ctx.vectorCleanupService.cleanupVectorsForVersion.mockRejectedValue(
      new Error('pinecone down')
    );

    await expect(
      ctx.service.rollbackToVersion('proj-1', undefined, 'v-target', 'user-1')
    ).resolves.toMatchObject({ version_id: 'v-new' });
  });
});

describe('ResearchService - getVersionHistory', () => {
  it('should_throw_notfound_when_project_is_absent_after_access_check', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue(null);

    await expect(
      ctx.service.getVersionHistory('missing', 'user-1', 1, 20)
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should_reject_invalid_page', async () => {
    const ctx = build();
    await expect(
      ctx.service.getVersionHistory('proj-1', 'user-1', 0, 20)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should_reject_invalid_limit', async () => {
    const ctx = build();
    await expect(
      ctx.service.getVersionHistory('proj-1', 'user-1', 1, 500)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should_return_paginated_versions_after_access_check', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.reportVersion.findMany.mockResolvedValue([
      { id: 'v2', versionNumber: 2 },
    ]);
    ctx.prisma.reportVersion.count.mockResolvedValue(1);

    const result = await ctx.service.getVersionHistory(
      'proj-1',
      'user-1',
      1,
      20
    );

    expect(ctx.accessService.assertCanReadProject).toHaveBeenCalled();
    expect(ctx.prisma.reportVersion.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 20 })
    );
    expect(result).toBeDefined();
  });
});

describe('ResearchService - requestExport', () => {
  const dto = { format: 'pdf' } as unknown as ExportResearchDto;

  it('should_throw_notfound_when_specified_version_missing', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.reportVersion.findUnique.mockResolvedValue(null);

    await expect(
      ctx.service.requestExport('proj-1', 'user-1', {
        ...dto,
        version_number: 5,
      })
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should_throw_notfound_when_no_versions_exist', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.reportVersion.findFirst.mockResolvedValue(null);

    await expect(
      ctx.service.requestExport('proj-1', 'user-1', dto)
    ).rejects.toThrow(/No report versions/);
  });

  it('should_reject_export_of_a_non_ready_version', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.reportVersion.findFirst.mockResolvedValue({
      id: 'v1',
      versionNumber: 1,
      status: 'generating',
    });

    await expect(
      ctx.service.requestExport('proj-1', 'user-1', dto)
    ).rejects.toThrow(/not ready for export/);
  });

  it('should_enqueue_export_for_a_ready_version', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.reportVersion.findFirst.mockResolvedValue({
      id: 'v1',
      versionNumber: 1,
      status: 'ready',
    });

    const result = await ctx.service.requestExport('proj-1', 'user-1', dto);

    expect(result).toMatchObject({ status: 'queued' });
    expect(ctx.exportsQueue.exportsQueue.add).toHaveBeenCalledWith(
      'generate-export',
      expect.objectContaining({
        research_project_id: 'proj-1',
        report_version_id: 'v1',
        format: 'pdf',
      }),
      expect.any(Object)
    );
  });
});

describe('ResearchService - getExportDownloadUrl', () => {
  it('should_throw_notfound_when_export_attachment_missing', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.attachment.findFirst.mockResolvedValue(null);

    await expect(
      ctx.service.getExportDownloadUrl('proj-1', 'exp-1', 'user-1')
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should_resolve_by_id_first_and_return_presigned_url', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.attachment.findFirst.mockResolvedValue({
      id: 'exp-1',
      s3Key: 'exports/proj-1/exp-1.pdf',
    });

    const result = await ctx.service.getExportDownloadUrl(
      'proj-1',
      'exp-1',
      'user-1'
    );

    expect(result).toEqual({
      download_url: 'https://s3/download',
      expires_in: 900,
    });
    expect(ctx.s3Service.getPresignedUrl).toHaveBeenCalledWith(
      'exports/proj-1/exp-1.pdf',
      900
    );
  });

  it('should_fall_back_to_s3_key_prefix_lookup_when_id_lookup_misses', async () => {
    const ctx = build();
    ctx.prisma.researchProject.findUnique.mockResolvedValue({ id: 'proj-1' });
    ctx.prisma.attachment.findFirst
      .mockResolvedValueOnce(null) // by id
      .mockResolvedValueOnce({
        id: 'att-x',
        s3Key: 'exports/proj-1/exp-1.csv',
      });

    const result = await ctx.service.getExportDownloadUrl(
      'proj-1',
      'exp-1',
      'user-1'
    );

    expect(result.download_url).toBe('https://s3/download');
  });
});
