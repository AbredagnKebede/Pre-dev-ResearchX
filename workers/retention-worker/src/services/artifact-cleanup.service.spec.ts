const sendMock = jest.fn();
const resolveS3BucketNameMock = jest.fn();
import { mkdtemp, mkdir, writeFile } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';

jest.mock('@workers/shared/s3', () => ({
  createS3Client: jest.fn(() => ({ send: sendMock })),
  resolveS3BucketName: resolveS3BucketNameMock,
}));

const deleteManyMock = jest.fn();
const queryMock = jest.fn();
const indexMock = jest.fn(() => ({
  deleteMany: deleteManyMock,
  query: queryMock,
}));
const pineconeCtorMock = jest.fn(() => ({
  index: indexMock,
}));

jest.mock('@pinecone-database/pinecone', () => ({
  Pinecone: pineconeCtorMock,
}));

import {
  deletePineconeVectorsByProject,
  deleteS3Keys,
  getPineconeVectorIdsForProject,
  getS3KeysForProject,
  resetRetentionArtifactCleanupForTest,
  RetentionArtifactCleanupError,
} from './artifact-cleanup.service';

describe('artifact-cleanup.service', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv, NODE_ENV: 'test' };
    resetRetentionArtifactCleanupForTest();
    resolveS3BucketNameMock.mockReturnValue('bucket');
    sendMock.mockResolvedValue({ Deleted: [{ Key: 'a.pdf' }] });
    deleteManyMock.mockResolvedValue(undefined);
    queryMock.mockResolvedValue({ matches: [] });
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('discovers unique S3 keys from attachments and report PDFs', async () => {
    const prisma = {
      attachment: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ s3Key: 'a.pdf' }, { s3Key: 'a.pdf' }, { s3Key: ' ' }])
          .mockResolvedValueOnce([{ s3Key: 'report.pdf' }]),
      },
      reportVersion: {
        findMany: jest.fn().mockResolvedValue([{ mrpPdfAttachmentId: 'pdf-1' }]),
      },
    };

    await expect(getS3KeysForProject(prisma as any, 'project-1')).resolves.toEqual([
      'a.pdf',
      'report.pdf',
    ]);
  });

  it('returns zero for empty S3 key lists', async () => {
    await expect(deleteS3Keys(['', ' '])).resolves.toBe(0);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('fails closed when S3 bucket is missing in production', async () => {
    process.env.NODE_ENV = 'production';
    resolveS3BucketNameMock.mockReturnValue(null);

    await expect(deleteS3Keys(['a.pdf'])).rejects.toBeInstanceOf(
      RetentionArtifactCleanupError,
    );
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('throws when S3 returns partial delete errors', async () => {
    sendMock.mockResolvedValue({
      Deleted: [{ Key: 'a.pdf' }],
      Errors: [{ Key: 'b.pdf', Code: 'AccessDenied' }],
    });

    await expect(deleteS3Keys(['a.pdf', 'b.pdf'])).rejects.toMatchObject({
      store: 's3',
      metadata: expect.objectContaining({ failedKeys: ['b.pdf'] }),
    });
  });

  it('allows missing S3 bucket outside production', async () => {
    resolveS3BucketNameMock.mockReturnValue(null);

    await expect(deleteS3Keys(['a.pdf'])).resolves.toBe(0);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('uses the development mock filesystem when configured', async () => {
    process.env.NODE_ENV = 'development';
    const root = await mkdtemp(join(tmpdir(), 'retention-s3-'));
    process.env.S3_MOCK_ROOT = root;
    await mkdir(join(root, 'bucket', 'docs'), { recursive: true });
    await writeFile(join(root, 'bucket', 'docs', 'a.pdf'), 'content');

    await expect(deleteS3Keys(['docs/a.pdf', 'docs/missing.pdf'])).resolves.toBe(1);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('uses the mock filesystem when explicitly enabled outside development', async () => {
    process.env.RETENTION_USE_S3_MOCK_FS = 'true';
    const root = await mkdtemp(join(tmpdir(), 'retention-s3-'));
    process.env.S3_MOCK_ROOT = root;
    await mkdir(join(root, 'bucket'), { recursive: true });
    await writeFile(join(root, 'bucket', 'a.pdf'), 'content');

    await expect(deleteS3Keys(['a.pdf'])).resolves.toBe(1);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('surfaces development mock filesystem delete failures', async () => {
    process.env.NODE_ENV = 'development';
    const root = await mkdtemp(join(tmpdir(), 'retention-s3-'));
    process.env.S3_MOCK_ROOT = root;
    await mkdir(join(root, 'bucket', 'docs', 'a.pdf'), { recursive: true });

    await expect(deleteS3Keys(['docs/a.pdf'])).rejects.toMatchObject({
      store: 's3',
      metadata: expect.objectContaining({ key: 'docs/a.pdf' }),
    });
  });

  it('deletes S3 keys in service-sized batches', async () => {
    const keys = Array.from({ length: 1001 }, (_, index) => `key-${index}`);
    sendMock
      .mockResolvedValueOnce({ Deleted: Array.from({ length: 1000 }, (_, index) => ({ Key: `key-${index}` })) })
      .mockResolvedValueOnce({ Deleted: [{ Key: 'key-1000' }] });

    await expect(deleteS3Keys(keys)).resolves.toBe(1001);
    expect(sendMock).toHaveBeenCalledTimes(2);
  });

  it('handles S3 delete responses without Deleted or Errors arrays', async () => {
    sendMock.mockResolvedValue({});

    await expect(deleteS3Keys(['a.pdf'])).resolves.toBe(0);
  });

  it('discovers unique Pinecone vector ids from chunks', async () => {
    const prisma = {
      mrpChunk: {
        findMany: jest.fn().mockResolvedValue([
          { pineconeVectorId: 'v1' },
          { pineconeVectorId: 'v1' },
          { pineconeVectorId: '' },
        ]),
      },
    };

    await expect(getPineconeVectorIdsForProject(prisma as any, 'project-1')).resolves.toEqual([
      'v1',
    ]);
  });

  it('fails closed when Pinecone API key is missing in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.PINECONE_API_KEY = '';

    await expect(deletePineconeVectorsByProject({} as any, 'project-1')).rejects.toMatchObject({
      store: 'pinecone',
    });
  });

  it('allows missing Pinecone API key outside production', async () => {
    process.env.PINECONE_API_KEY = '';

    await expect(deletePineconeVectorsByProject({} as any, 'project-1')).resolves.toBe(0);
    expect(pineconeCtorMock).not.toHaveBeenCalled();
  });

  it('deletes Pinecone vectors by stored vector ids', async () => {
    process.env.PINECONE_API_KEY = 'test-key';
    process.env.PINECONE_INDEX_NAME = 'custom-index';
    const prisma = {
      mrpChunk: {
        findMany: jest.fn().mockResolvedValue([
          { pineconeVectorId: 'v1' },
          { pineconeVectorId: 'v2' },
        ]),
      },
    };

    await expect(deletePineconeVectorsByProject(prisma as any, 'project-1')).resolves.toBe(2);
    expect(indexMock).toHaveBeenCalledWith('custom-index');
    expect(deleteManyMock).toHaveBeenCalledWith(['v1', 'v2']);
  });

  it('returns zero when metadata fallback finds no vectors', async () => {
    process.env.PINECONE_API_KEY = 'test-key';
    queryMock.mockResolvedValue({ matches: [] });
    const prisma = {
      mrpChunk: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    await expect(deletePineconeVectorsByProject(prisma as any, 'project-1')).resolves.toBe(0);
    expect(deleteManyMock).not.toHaveBeenCalled();
  });

  it('falls back to metadata deletion when no vector ids are stored', async () => {
    process.env.PINECONE_API_KEY = 'test-key';
    queryMock
      .mockResolvedValueOnce({ matches: [{ id: 'v1' }] })
      .mockResolvedValueOnce({ matches: [] });
    const prisma = {
      mrpChunk: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    await expect(deletePineconeVectorsByProject(prisma as any, 'project-1')).resolves.toBe(1);
    expect(queryMock).toHaveBeenCalledWith(expect.objectContaining({
      filter: { research_project_id: { $eq: 'project-1' } },
    }));
    expect(deleteManyMock).toHaveBeenCalledWith(['v1']);
  });

  it('treats Pinecone 404 errors as already deleted', async () => {
    process.env.PINECONE_API_KEY = 'test-key';
    deleteManyMock.mockRejectedValue(new Error('HTTP status 404'));
    const prisma = {
      mrpChunk: {
        findMany: jest.fn().mockResolvedValue([{ pineconeVectorId: 'v1' }]),
      },
    };

    await expect(deletePineconeVectorsByProject(prisma as any, 'project-1')).resolves.toBe(0);
  });

  it('treats string Pinecone 404 errors as already deleted', async () => {
    process.env.PINECONE_API_KEY = 'test-key';
    deleteManyMock.mockRejectedValue('HTTP status 404');
    const prisma = {
      mrpChunk: {
        findMany: jest.fn().mockResolvedValue([{ pineconeVectorId: 'v1' }]),
      },
    };

    await expect(deletePineconeVectorsByProject(prisma as any, 'project-1')).resolves.toBe(0);
  });

  it('propagates non-404 Pinecone failures', async () => {
    process.env.PINECONE_API_KEY = 'test-key';
    deleteManyMock.mockRejectedValue(new Error('Pinecone unavailable'));
    const prisma = {
      mrpChunk: {
        findMany: jest.fn().mockResolvedValue([{ pineconeVectorId: 'v1' }]),
      },
    };

    await expect(deletePineconeVectorsByProject(prisma as any, 'project-1')).rejects.toThrow(
      /Pinecone unavailable/,
    );
  });
});
