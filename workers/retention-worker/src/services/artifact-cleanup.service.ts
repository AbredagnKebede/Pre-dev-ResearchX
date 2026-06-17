import { unlink } from 'fs/promises';
import { join, resolve } from 'path';

import { DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { Pinecone } from '@pinecone-database/pinecone';
import { PrismaClient } from '@prisma/client';
import { createLogger } from '@workers/shared/logger';
import { createS3Client, resolveS3BucketName } from '@workers/shared/s3';

const logger = createLogger('retention-worker');

const S3_DELETE_BATCH_SIZE = 1000;
const PINECONE_DELETE_BATCH_SIZE = 1000;
const PINECONE_VECTOR_DIMENSION = parseInt(process.env.PINECONE_VECTOR_DIMENSION || '3072', 10);

let pineconeClient: Pinecone | null = null;

export function resetRetentionArtifactCleanupForTest(): void {
  pineconeClient = null;
}

export type RetentionArtifactStore = 's3' | 'pinecone';

export class RetentionArtifactCleanupError extends Error {
  constructor(
    message: string,
    readonly store: RetentionArtifactStore,
    readonly retryable = true,
    readonly metadata: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'RetentionArtifactCleanupError';
  }
}

function uniqueNonEmpty(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter((value) => value.length > 0)));
}

function shouldFailOnMissingArtifactStore(): boolean {
  return (
    process.env.NODE_ENV === 'production' &&
    process.env.RETENTION_ALLOW_MISSING_ARTIFACT_STORE !== 'true'
  );
}

function shouldUseMockS3Filesystem(): boolean {
  if (process.env.RETENTION_USE_S3_MOCK_FS === 'true') {
    return true;
  }

  return (
    process.env.NODE_ENV === 'development' &&
    process.env.RETENTION_USE_S3_MOCK_FS !== 'false' &&
    !process.env.AWS_ENDPOINT_URL
  );
}

async function deleteS3KeysFromMockFs(keys: string[], bucketName: string): Promise<number> {
  const root = process.env.S3_MOCK_ROOT || resolve(__dirname, '../../../..', 'storage', 's3-mock');
  let deletedCount = 0;

  for (const key of keys) {
    try {
      await unlink(join(root, bucketName, key));
      deletedCount += 1;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        throw new RetentionArtifactCleanupError(
          'Failed to delete S3 mock object',
          's3',
          true,
          { key, code },
        );
      }
    }
  }

  return deletedCount;
}

async function deleteS3KeysFromS3(keys: string[], bucketName: string): Promise<number> {
  const client = createS3Client();
  let deletedCount = 0;

  for (let i = 0; i < keys.length; i += S3_DELETE_BATCH_SIZE) {
    const batch = keys.slice(i, i + S3_DELETE_BATCH_SIZE);
    const response = await client.send(
      new DeleteObjectsCommand({
        Bucket: bucketName,
        Delete: {
          Objects: batch.map((key) => ({ Key: key })),
          Quiet: true,
        },
      }),
    );

    deletedCount += response.Deleted?.length ?? 0;
    if ((response.Errors?.length ?? 0) > 0) {
      throw new RetentionArtifactCleanupError(
        'S3 returned partial deletion failures',
        's3',
        true,
        {
          failedKeys: response.Errors?.map((error) => error.Key).filter(Boolean),
          rawErrors: response.Errors,
        },
      );
    }
  }

  return deletedCount;
}

function getOrCreatePineconeClient(): Pinecone | null {
  const apiKey = process.env.PINECONE_API_KEY?.trim();
  if (!apiKey) {
    return null;
  }

  if (!pineconeClient) {
    pineconeClient = new Pinecone({ apiKey });
  }

  return pineconeClient;
}

function isPinecone404(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('404') || message.includes('HTTP status 404');
}

async function deletePineconeByMetadata(projectId: string): Promise<number> {
  const client = getOrCreatePineconeClient();
  if (!client) {
    return 0;
  }

  const indexName = process.env.PINECONE_INDEX_NAME || 'researchx-mrp-embeddings';
  const index = client.index(indexName);
  let deletedCount = 0;
  let hasMore = true;

  while (hasMore) {
    const queryResponse = await index.query({
      vector: new Array(PINECONE_VECTOR_DIMENSION).fill(0),
      topK: PINECONE_DELETE_BATCH_SIZE,
      includeMetadata: false,
      includeValues: false,
      filter: {
        research_project_id: { $eq: projectId },
      },
    });

    const vectorIds = queryResponse.matches?.map((match) => match.id) ?? [];
    if (vectorIds.length === 0) {
      hasMore = false;
      continue;
    }

    await index.deleteMany(vectorIds);
    deletedCount += vectorIds.length;
    hasMore = vectorIds.length === PINECONE_DELETE_BATCH_SIZE;
  }

  return deletedCount;
}

export async function getS3KeysForProject(
  prisma: PrismaClient,
  researchProjectId: string,
): Promise<string[]> {
  const [attachments, reportVersions] = await Promise.all([
    prisma.attachment.findMany({
      where: { researchProjectId },
      select: { s3Key: true },
    }),
    prisma.reportVersion.findMany({
      where: { researchProjectId },
      select: { mrpPdfAttachmentId: true },
    }),
  ]);

  const attachmentKeys = attachments.map((attachment) => attachment.s3Key);
  const pdfAttachmentIds = reportVersions
    .map((version) => version.mrpPdfAttachmentId)
    .filter((attachmentId): attachmentId is string => typeof attachmentId === 'string');

  let pdfKeys: string[] = [];
  if (pdfAttachmentIds.length > 0) {
    const pdfAttachments = await prisma.attachment.findMany({
      where: { id: { in: pdfAttachmentIds } },
      select: { s3Key: true },
    });
    pdfKeys = pdfAttachments.map((attachment) => attachment.s3Key);
  }

  return uniqueNonEmpty([...attachmentKeys, ...pdfKeys]);
}

export async function getPineconeVectorIdsForProject(
  prisma: PrismaClient,
  projectId: string,
): Promise<string[]> {
  const chunks = await prisma.mrpChunk.findMany({
    where: { researchProjectId: projectId },
    select: { pineconeVectorId: true },
  });

  return uniqueNonEmpty(chunks.map((chunk) => chunk.pineconeVectorId));
}

export async function deleteS3Keys(keys: string[]): Promise<number> {
  const normalizedKeys = uniqueNonEmpty(keys);
  if (normalizedKeys.length === 0) {
    return 0;
  }

  const bucketName = resolveS3BucketName();
  if (!bucketName) {
    if (shouldFailOnMissingArtifactStore()) {
      throw new RetentionArtifactCleanupError(
        'S3 bucket is not configured for retention cleanup',
        's3',
        true,
      );
    }
    logger.warn('S3 bucket is not configured; skipping S3 deletion');
    return 0;
  }

  if (shouldUseMockS3Filesystem()) {
    return deleteS3KeysFromMockFs(normalizedKeys, bucketName);
  }

  return deleteS3KeysFromS3(normalizedKeys, bucketName);
}

export async function deletePineconeVectorsByProject(
  prisma: PrismaClient,
  projectId: string,
): Promise<number> {
  const client = getOrCreatePineconeClient();
  if (!client) {
    if (shouldFailOnMissingArtifactStore()) {
      throw new RetentionArtifactCleanupError(
        'Pinecone API key is not configured for retention cleanup',
        'pinecone',
        true,
      );
    }
    logger.warn('Pinecone API key is not configured; skipping vector deletion');
    return 0;
  }

  const indexName = process.env.PINECONE_INDEX_NAME || 'researchx-mrp-embeddings';
  const index = client.index(indexName);

  try {
    const vectorIds = await getPineconeVectorIdsForProject(prisma, projectId);

    if (vectorIds.length === 0) {
      return await deletePineconeByMetadata(projectId);
    }

    let deletedCount = 0;
    for (let i = 0; i < vectorIds.length; i += PINECONE_DELETE_BATCH_SIZE) {
      const batch = vectorIds.slice(i, i + PINECONE_DELETE_BATCH_SIZE);
      await index.deleteMany(batch);
      deletedCount += batch.length;
    }

    return deletedCount;
  } catch (error) {
    if (isPinecone404(error)) {
      logger.warn('Pinecone returned 404; skipping vector deletion', { projectId });
      return 0;
    }
    throw error;
  }
}
