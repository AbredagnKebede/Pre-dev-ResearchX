import { PrismaClient } from '@prisma/client';
import { S3Client, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { Pinecone } from '@pinecone-database/pinecone';
import { resolve } from 'path';
import * as fs from 'fs/promises';

const S3_DELETE_BATCH_SIZE = 1000;
const PINECONE_DELETE_BATCH_SIZE = 1000;
const PINECONE_VECTOR_DIMENSION = parseInt(process.env.PINECONE_VECTOR_DIMENSION || '3072', 10);

let pineconeClient: Pinecone | null = null;

function uniqueNonEmpty(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter((value) => value.length > 0)));
}

function getS3BucketName(): string | null {
  return process.env.S3_BUCKET || process.env.S3_BUCKET_NAME || process.env.BUCKET_NAME || null;
}

function shouldUseS3MockMode(): boolean {
  return process.env.NODE_ENV === 'development' || !process.env.AWS_ACCESS_KEY_ID;
}

function getS3MockRoot(bucketName: string): string {
  const monorepoRoot = resolve(__dirname, '../../../../');
  return resolve(monorepoRoot, 'storage', 's3-mock', bucketName);
}

async function deleteS3KeysMock(keys: string[], bucketName: string): Promise<number> {
  const mockRoot = getS3MockRoot(bucketName);
  let deletedCount = 0;

  for (const key of keys) {
    const filePath = resolve(mockRoot, key);
    try {
      await fs.unlink(filePath);
      deletedCount += 1;
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code !== 'ENOENT') {
        console.error(`[Retention Cleanup] Failed to delete mock S3 key ${key}:`, error);
      }
    }
  }

  return deletedCount;
}

async function deleteS3KeysAws(keys: string[], bucketName: string): Promise<number> {
  const region = process.env.AWS_REGION || 'us-east-1';
  const client = new S3Client({ region });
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
      console.error('[Retention Cleanup] Some S3 keys failed to delete:', response.Errors);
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

export async function deleteS3Keys(keys: string[]): Promise<number> {
  const normalizedKeys = uniqueNonEmpty(keys);
  if (normalizedKeys.length === 0) {
    return 0;
  }

  const bucketName = getS3BucketName();
  if (!bucketName) {
    console.warn('[Retention Cleanup] S3 bucket is not configured, skipping S3 deletion');
    return 0;
  }

  if (shouldUseS3MockMode()) {
    return deleteS3KeysMock(normalizedKeys, bucketName);
  }

  return deleteS3KeysAws(normalizedKeys, bucketName);
}

export async function deletePineconeVectorsByProject(
  prisma: PrismaClient,
  projectId: string,
): Promise<number> {
  const client = getOrCreatePineconeClient();
  if (!client) {
    console.warn('[Retention Cleanup] Pinecone API key is not configured, skipping vector deletion');
    return 0;
  }

  const indexName = process.env.PINECONE_INDEX_NAME || 'researchx-mrp-embeddings';
  const index = client.index(indexName);

  try {
    const chunks = await prisma.mrpChunk.findMany({
      where: { researchProjectId: projectId },
      select: { pineconeVectorId: true },
    });
    const vectorIds = uniqueNonEmpty(chunks.map((chunk) => chunk.pineconeVectorId));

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
      console.warn('[Retention Cleanup] Pinecone returned 404, skipping vector deletion');
      return 0;
    }
    throw error;
  }
}
