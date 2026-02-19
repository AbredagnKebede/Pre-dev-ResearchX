// Polyfill fetch for @google/generative-ai SDK before any other imports
if (typeof globalThis.fetch === 'undefined') {
  const { fetch, Headers, Request, Response } = require('undici');
  globalThis.fetch = fetch;
  globalThis.Headers = Headers;
  globalThis.Request = Request;
  globalThis.Response = Response;
}

// Load .env FIRST before any other imports that might need it
import { config } from 'dotenv';
import { resolve } from 'path';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');

config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { PineconeService } from '../../../../backend/src/common/pinecone/pinecone.service';
import { GeminiProvider } from '../../../../backend/src/modules/ai/llm/providers/gemini.provider';

type EmbeddingsJobData = {
  researchProjectId: string;
  reportVersionId: string;
  content: string;
  sections: Array<{
    name: string;
    content: string;
    index: number;
  }>;
};

export type EmbeddingsProcessorDeps = {
  pineconeService: PineconeService;
};

const prisma = new PrismaClient();
const configService = new ConfigService();
const defaultPineconeService = new PineconeService(configService);
const geminiProvider = new GeminiProvider(configService);

function approximateChunks(text: string, maxTokens: number, overlap: number): string[] {
  const trimmedText = text.trim();
  if (!trimmedText) return [];

  const words = trimmedText.split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) return [];

  const chunks: string[] = [];
  let start = 0;

  while (start < words.length) {
    const end = Math.min(start + maxTokens, words.length);
    const chunkWords = words.slice(start, end);
    const chunk = chunkWords.join(' ').trim();
    if (chunk) {
      chunks.push(chunk);
    }
    if (end === words.length) break;
    start = Math.max(0, end - overlap);
  }

  return chunks;
}

export async function processEmbeddings(
  job: Job<EmbeddingsJobData>,
  deps?: EmbeddingsProcessorDeps,
) {
  const pineconeService = deps?.pineconeService ?? defaultPineconeService;
  const jobData = job.data;

  const researchProjectId = jobData.researchProjectId || (jobData as any).research_project_id;
  const reportVersionId = jobData.reportVersionId || (jobData as any).report_version_id;
  const sections = jobData.sections || [];

  if (!researchProjectId || !reportVersionId) {
    console.error(`[Embeddings Processor] Invalid job payload:`, {
      jobId: job.id,
      hasResearchProjectId: !!researchProjectId,
      hasReportVersionId: !!reportVersionId,
      payloadKeys: Object.keys(jobData),
    });
    throw new Error(
      `Missing required fields: researchProjectId and reportVersionId are required. ` +
        `Received keys: ${Object.keys(jobData).join(', ')}`,
    );
  }

  if (!sections || !Array.isArray(sections) || sections.length === 0) {
    console.warn(
      `[Embeddings Processor] No sections provided for project ${researchProjectId}, version ${reportVersionId}`,
    );
    return { chunksCreated: 0, vectorsStored: 0 };
  }

  const validSections = sections.filter(
    (section) => section && section.content && section.content.trim().length > 0,
  );

  if (validSections.length === 0) {
    console.warn(
      `[Embeddings Processor] All sections have empty content for project ${researchProjectId}, version ${reportVersionId}`,
    );
    return { chunksCreated: 0, vectorsStored: 0 };
  }

  if (validSections.length < sections.length) {
    console.warn(
      `[Embeddings Processor] Filtered out ${sections.length - validSections.length} empty sections for project ${researchProjectId}, version ${reportVersionId}`,
    );
  }

  const reportVersion = await prisma.reportVersion.findUnique({
    where: { id: reportVersionId },
    select: { id: true, researchProjectId: true },
  });

  if (!reportVersion || reportVersion.researchProjectId !== researchProjectId) {
    throw new Error(
      `ReportVersion ${reportVersionId} not found or does not belong to project ${researchProjectId}`,
    );
  }

  const existingChunks = await prisma.mrpChunk.findMany({
    where: { reportVersionId },
    select: { pineconeVectorId: true },
  });
  const existingVectorIds = existingChunks.map((c) => c.pineconeVectorId);

  const sectionChunkCounts = validSections.map((section) =>
    approximateChunks(section.content, 1000, 50).length,
  );
  const totalChunks = sectionChunkCounts.reduce((sum, count) => sum + count, 0) || 1;

  type ChunkRecord = {
    researchProjectId: string;
    reportVersionId: string;
    sectionName: string;
    chunkIndex: number;
    content: string;
    pineconeVectorId: string;
  };
  type VectorPayload = {
    id: string;
    values: number[];
    metadata: { research_project_id: string; report_version_id: string; section_name: string; chunk_index: number };
  };

  const chunkRecords: ChunkRecord[] = [];
  const vectorPayloads: VectorPayload[] = [];
  let chunkOrdinal = 0;

  for (let s = 0; s < validSections.length; s++) {
    const section = validSections[s];
    if (!section) continue;
    const sectionChunks = approximateChunks(section.content, 1000, 50);
    const sectionNameForDb = `${section.name}__${s}`;

    for (let i = 0; i < sectionChunks.length; i++) {
      const chunkContent = sectionChunks[i];
      if (!chunkContent || chunkContent.trim().length === 0) continue;

      const embedResponse = await geminiProvider.embed({ input: chunkContent });
      const [embedding] = embedResponse.embeddings;
      if (!embedding) continue;

      const vectorId = `mrp:${researchProjectId}:v${reportVersionId}:chunk:${chunkOrdinal}`;

      chunkRecords.push({
        researchProjectId,
        reportVersionId,
        sectionName: sectionNameForDb,
        chunkIndex: i,
        content: chunkContent,
        pineconeVectorId: vectorId,
      });

      vectorPayloads.push({
        id: vectorId,
        values: embedding,
        metadata: {
          research_project_id: researchProjectId,
          report_version_id: reportVersionId,
          section_name: sectionNameForDb,
          chunk_index: i,
        },
      });

      chunkOrdinal += 1;
      const progress = Math.round((chunkOrdinal / totalChunks) * 100);
      await job.updateProgress(progress);
    }
  }

  await prisma.mrpChunk.deleteMany({ where: { reportVersionId } });

  const createManyBatchSize = 500;
  for (let i = 0; i < chunkRecords.length; i += createManyBatchSize) {
    const batch = chunkRecords.slice(i, i + createManyBatchSize);
    await prisma.mrpChunk.createMany({ data: batch });
  }

  if (existingVectorIds.length > 0) {
    await pineconeService.deleteVectorsByIds(existingVectorIds);
  }
  if (vectorPayloads.length > 0) {
    const batchSize = 100;
    for (let i = 0; i < vectorPayloads.length; i += batchSize) {
      const batch = vectorPayloads.slice(i, i + batchSize);
      await pineconeService.upsertVectors(
        batch.map((v) => ({ id: v.id, values: v.values, metadata: v.metadata })),
      );
    }
  }

  const olderChunks = await prisma.mrpChunk.findMany({
    where: {
      researchProjectId,
      reportVersionId: { not: reportVersionId },
    },
    select: { pineconeVectorId: true },
  });

  if (olderChunks.length > 0) {
    const oldVectorIds = olderChunks.map((c) => c.pineconeVectorId);
    await pineconeService.deleteVectorsByIds(oldVectorIds);
    await prisma.mrpChunk.deleteMany({
      where: {
        researchProjectId,
        reportVersionId: { not: reportVersionId },
      },
    });
  }

  return {
    chunksCreated: chunkRecords.length,
    vectorsStored: vectorPayloads.length,
  };
}

