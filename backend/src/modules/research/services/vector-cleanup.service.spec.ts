import { Logger } from '@nestjs/common';
import { VectorCleanupService } from './vector-cleanup.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { PineconeService } from '../../../common/pinecone/pinecone.service';

describe('VectorCleanupService', () => {
  let prisma: { mrpChunk: { findMany: jest.Mock; deleteMany: jest.Mock } };
  let pinecone: {
    isAvailable: jest.Mock;
    deleteVectorsByIds: jest.Mock;
  };
  let service: VectorCleanupService;

  beforeEach(() => {
    prisma = {
      mrpChunk: {
        findMany: jest.fn(),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    pinecone = {
      isAvailable: jest.fn().mockReturnValue(true),
      deleteVectorsByIds: jest.fn().mockResolvedValue(0),
    };
    service = new VectorCleanupService(
      prisma as unknown as PrismaService,
      pinecone as unknown as PineconeService
    );
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('should_be_a_noop_when_no_chunks_exist_for_the_version', async () => {
    prisma.mrpChunk.findMany.mockResolvedValue([]);

    await service.cleanupVectorsForVersion('v1');

    expect(pinecone.deleteVectorsByIds).not.toHaveBeenCalled();
    expect(prisma.mrpChunk.deleteMany).not.toHaveBeenCalled();
  });

  it('should_delete_vectors_then_chunks_when_chunks_exist', async () => {
    prisma.mrpChunk.findMany.mockResolvedValue([
      { id: 'c1', pineconeVectorId: 'v-1' },
      { id: 'c2', pineconeVectorId: 'v-2' },
    ]);
    pinecone.deleteVectorsByIds.mockResolvedValue(2);
    prisma.mrpChunk.deleteMany.mockResolvedValue({ count: 2 });

    await service.cleanupVectorsForVersion('v1');

    expect(pinecone.deleteVectorsByIds).toHaveBeenCalledWith(['v-1', 'v-2']);
    expect(prisma.mrpChunk.deleteMany).toHaveBeenCalledWith({
      where: { reportVersionId: 'v1' },
    });
  });

  it('should_skip_pinecone_deletion_when_service_is_unavailable', async () => {
    prisma.mrpChunk.findMany.mockResolvedValue([
      { id: 'c1', pineconeVectorId: 'v-1' },
    ]);
    pinecone.isAvailable.mockReturnValue(false);
    prisma.mrpChunk.deleteMany.mockResolvedValue({ count: 1 });

    await service.cleanupVectorsForVersion('v1');

    expect(pinecone.deleteVectorsByIds).not.toHaveBeenCalled();
    expect(prisma.mrpChunk.deleteMany).toHaveBeenCalled();
  });

  it('should_skip_pinecone_when_no_valid_vector_ids_but_still_delete_chunks', async () => {
    prisma.mrpChunk.findMany.mockResolvedValue([
      { id: 'c1', pineconeVectorId: null },
    ]);
    prisma.mrpChunk.deleteMany.mockResolvedValue({ count: 1 });

    await service.cleanupVectorsForVersion('v1');

    expect(pinecone.deleteVectorsByIds).not.toHaveBeenCalled();
    expect(prisma.mrpChunk.deleteMany).toHaveBeenCalled();
  });

  it('should_continue_to_postgres_cleanup_when_pinecone_deletion_throws', async () => {
    prisma.mrpChunk.findMany.mockResolvedValue([
      { id: 'c1', pineconeVectorId: 'v-1' },
    ]);
    pinecone.deleteVectorsByIds.mockRejectedValue(new Error('pinecone down'));
    prisma.mrpChunk.deleteMany.mockResolvedValue({ count: 1 });

    await expect(
      service.cleanupVectorsForVersion('v1')
    ).resolves.toBeUndefined();
    expect(prisma.mrpChunk.deleteMany).toHaveBeenCalled();
  });

  it('should_throw_a_critical_error_when_postgres_deletion_fails', async () => {
    prisma.mrpChunk.findMany.mockResolvedValue([
      { id: 'c1', pineconeVectorId: 'v-1' },
    ]);
    pinecone.deleteVectorsByIds.mockResolvedValue(1);
    prisma.mrpChunk.deleteMany.mockRejectedValue(new Error('pg down'));

    await expect(service.cleanupVectorsForVersion('v1')).rejects.toThrow(
      /Vector cleanup failed/
    );
  });

  it('should_warn_on_count_mismatch_between_found_and_deleted_chunks', async () => {
    const warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    prisma.mrpChunk.findMany.mockResolvedValue([
      { id: 'c1', pineconeVectorId: 'v-1' },
      { id: 'c2', pineconeVectorId: 'v-2' },
    ]);
    pinecone.deleteVectorsByIds.mockResolvedValue(2);
    prisma.mrpChunk.deleteMany.mockResolvedValue({ count: 1 });

    await service.cleanupVectorsForVersion('v1');

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Data inconsistency')
    );
  });

  it('should_stringify_non_error_reasons_when_pinecone_deletion_rejects', async () => {
    prisma.mrpChunk.findMany.mockResolvedValue([
      { id: 'c1', pineconeVectorId: 'v-1' },
    ]);
    pinecone.deleteVectorsByIds.mockRejectedValue('pinecone-string-failure');
    prisma.mrpChunk.deleteMany.mockResolvedValue({ count: 1 });

    await expect(
      service.cleanupVectorsForVersion('v1')
    ).resolves.toBeUndefined();
  });

  it('should_stringify_non_error_reasons_when_postgres_deletion_rejects', async () => {
    prisma.mrpChunk.findMany.mockResolvedValue([
      { id: 'c1', pineconeVectorId: 'v-1' },
    ]);
    pinecone.deleteVectorsByIds.mockResolvedValue(1);
    prisma.mrpChunk.deleteMany.mockRejectedValue('pg-string-failure');

    await expect(service.cleanupVectorsForVersion('v1')).rejects.toThrow(
      /Vector cleanup failed/
    );
  });
});
