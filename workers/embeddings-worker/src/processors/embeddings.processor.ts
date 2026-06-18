// Polyfill fetch (via undici) before any import whose transitive SDK expects a
// global fetch on older Node runtimes. Must run before the provider imports.
if (typeof globalThis.fetch === 'undefined') {
  const { fetch, Headers, Request, Response } = require('undici');
  globalThis.fetch = fetch;
  globalThis.Headers = Headers;
  globalThis.Request = Request;
  globalThis.Response = Response;
}

// Load .env FIRST before any other imports that might need it
import { resolve } from 'path';

import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { FLAGS } from '@workers/shared/feature-flags';
import { createLogger } from '@workers/shared/logger';
import {
  claimWorkflowStep,
  transitionWorkflowStep,
  WORKFLOW_STEP_TYPES,
} from '@workers/shared/state-machine';
import { runWithWorkflowStepHeartbeat } from '@workers/shared/workflow-step-heartbeat';
import { Job } from 'bullmq';
import { config } from 'dotenv';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');

config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}


import { PineconeService } from '../../../../backend/src/common/pinecone/pinecone.service';
import { RedisService } from '../../../../backend/src/common/redis/redis.service';
import { KeyPoolConfigLoader } from '../../../../backend/src/modules/ai/llm/keypool/key-pool.config';
import { LLMKeyPoolService } from '../../../../backend/src/modules/ai/llm/keypool/key-pool.service';
import { GeminiProvider } from '../../../../backend/src/modules/ai/llm/providers/gemini.provider';
import { EmbeddingsJobPayloadSchema } from '../../../shared/src/schemas/job-payload.schemas';


const logger = createLogger('embeddings-worker');

// Reference-only payload — content is fetched from DB, not passed via Redis
type EmbeddingsJobData = {
  researchProjectId: string;
  reportVersionId: string;
  correlationId?: string;
};

export type EmbeddingsProcessorDeps = {
  pineconeService: PineconeService;
};

const prisma = new PrismaClient();
const configService = new ConfigService();
const defaultPineconeService = new PineconeService(configService);

// Lazy key-pool wiring: constructed at module load so subsequent embed calls
// route through `withKey` when the pool is enabled. When `LLM_KEY_POOL_ENABLED`
// is false (default), GeminiProvider falls back to the legacy single client.
const _embeddingsKeyPoolConfig = KeyPoolConfigLoader.load(process.env);
const _embeddingsRedisService = new RedisService();
// init failure must not crash module load or surface as an unhandled rejection;
// the key pool degrades to the legacy single-client path if Redis is unavailable.
void _embeddingsRedisService.onModuleInit().catch((error: unknown) => {
  logger.warn('Key-pool Redis init failed; falling back to single-client embeds', {
    error: error instanceof Error ? error.message : String(error),
  });
});
const _embeddingsKeyPool = new LLMKeyPoolService({
  redis: _embeddingsRedisService.getClient(),
  config: _embeddingsKeyPoolConfig,
});
const geminiProvider = new GeminiProvider(
  configService,
  _embeddingsKeyPool,
  _embeddingsKeyPoolConfig,
);

/**
 * Release module-level resources (Prisma client + key-pool Redis connection) on
 * shutdown. These are created at module load (not injected), so the worker's
 * graceful-shutdown path must close them explicitly to avoid leaking connections
 * on SIGTERM/SIGINT.
 */
export async function closeEmbeddingsResources(): Promise<void> {
  await Promise.allSettled([
    prisma.$disconnect(),
    _embeddingsRedisService.onModuleDestroy(),
  ]);
}

function workflowStepsEnabled(): boolean {
  return FLAGS.WORKFLOW_SHADOW || FLAGS.WORKFLOW_CUTOVER;
}

async function claimEmbeddingsStep(args: {
  researchProjectId: string;
  reportVersionId: string;
  jobId: string;
  correlationId?: string;
  maxAttempts: number;
}): Promise<boolean> {
  if (!workflowStepsEnabled()) return true;

  try {
    const claim = await claimWorkflowStep(prisma as any, {
      researchProjectId: args.researchProjectId,
      stepType: WORKFLOW_STEP_TYPES.EMBEDDINGS,
      stepKey: args.reportVersionId,
      jobId: args.jobId,
      maxAttempts: args.maxAttempts,
      correlationId: args.correlationId,
      phase: 'completed',
    });
    if (!claim.claimed && FLAGS.WORKFLOW_CUTOVER) {
      logger.warn('Skipping embeddings because workflow step is not claimable', {
        researchProjectId: args.researchProjectId,
        reportVersionId: args.reportVersionId,
        reason: claim.reason,
      });
      return false;
    }
  } catch (error) {
    // In shadow mode the workflow table is best-effort: a claim failure must not
    // block the real embeddings work. In cutover mode it is authoritative, so
    // rethrow.
    if (FLAGS.WORKFLOW_CUTOVER) throw error;
    logger.warn('Workflow embeddings step shadow claim failed', {
      researchProjectId: args.researchProjectId,
      reportVersionId: args.reportVersionId,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return true;
}

async function transitionEmbeddingsStep(args: {
  researchProjectId: string;
  reportVersionId: string;
  toStatus: 'completed' | 'failed' | 'pending';
  outputChecksum?: string;
  failureCode?: string;
  failureMessage?: string;
}): Promise<void> {
  if (!workflowStepsEnabled()) return;

  try {
    await transitionWorkflowStep(
      prisma as any,
      args.researchProjectId,
      WORKFLOW_STEP_TYPES.EMBEDDINGS,
      args.reportVersionId,
      'processing',
      args.toStatus,
      {
        currentJobId: null,
        outputChecksum: args.outputChecksum,
        failureCode: args.failureCode,
        failureMessage: args.failureMessage,
        lastHeartbeatAt: new Date(),
      },
    );
  } catch (error) {
    if (FLAGS.WORKFLOW_CUTOVER) throw error;
    logger.warn('Workflow embeddings step shadow transition failed', {
      researchProjectId: args.researchProjectId,
      reportVersionId: args.reportVersionId,
      toStatus: args.toStatus,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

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

/**
 * Parse markdown content into sections for embedding chunking.
 * Splits on ## headings, collecting content under each heading.
 */
function parseMarkdownSections(markdown: string): Array<{ name: string; content: string; index: number }> {
  const sections: Array<{ name: string; content: string; index: number }> = [];
  const lines = markdown.split('\n');
  let currentSection: { name: string; content: string[] } | null = null;
  let sectionIndex = 0;

  for (const line of lines) {
    const headingMatch = line.match(/^##\s+(.+)$/);
    if (headingMatch && headingMatch[1]) {
      if (currentSection) {
        sections.push({
          name: currentSection.name,
          content: currentSection.content.join('\n').trim(),
          index: sectionIndex++,
        });
      }
      currentSection = { name: headingMatch[1].trim(), content: [] };
    } else if (currentSection) {
      currentSection.content.push(line);
    }
  }

  if (currentSection) {
    sections.push({
      name: currentSection.name,
      content: currentSection.content.join('\n').trim(),
      index: sectionIndex,
    });
  }

  return sections;
}

export async function processEmbeddings(
  job: Job<EmbeddingsJobData>,
  deps?: EmbeddingsProcessorDeps,
) {
  const pineconeService = deps?.pineconeService ?? defaultPineconeService;

  // Validate payload upfront — normalise legacy snake_case keys into camelCase
  const raw = job.data as Record<string, unknown>;
  const normalised = {
    correlationId: (raw.correlationId || raw.correlation_id) as string | undefined,
    researchProjectId: (raw.researchProjectId || raw.research_project_id) as string,
    reportVersionId: (raw.reportVersionId || raw.report_version_id) as string,
  };
  const payload = EmbeddingsJobPayloadSchema.parse(normalised);
  const { correlationId, researchProjectId, reportVersionId } = payload;

  const workflowClaimed = await claimEmbeddingsStep({
    researchProjectId,
    reportVersionId,
    correlationId,
    jobId: String(job.id ?? `embeddings-${researchProjectId}-v${reportVersionId}`),
    maxAttempts: job.opts?.attempts ?? 3,
  });
  if (!workflowClaimed) {
    return { chunksCreated: 0, vectorsStored: 0, status: 'workflow_step_not_claimed' };
  }

  try {
    // Load markdown content from DB (reference-only payload pattern)
    const reportVersion = await prisma.reportVersion.findUnique({
      where: { id: reportVersionId },
      select: { id: true, researchProjectId: true, markdownContent: true },
    });

    if (!reportVersion || reportVersion.researchProjectId !== researchProjectId) {
      throw new Error(
        `ReportVersion ${reportVersionId} not found or does not belong to project ${researchProjectId}`,
      );
    }

    if (!reportVersion.markdownContent) {
      logger.warn('No markdown content for report version; nothing to embed', {
        researchProjectId,
        reportVersionId,
      });
      await transitionEmbeddingsStep({
        researchProjectId,
        reportVersionId,
        toStatus: 'completed',
        outputChecksum: '0'.repeat(64),
      });
      return { chunksCreated: 0, vectorsStored: 0 };
    }

    const sections = parseMarkdownSections(reportVersion.markdownContent);

    if (sections.length === 0) {
      logger.warn('No sections parsed from markdown; nothing to embed', {
        researchProjectId,
        reportVersionId,
      });
      await transitionEmbeddingsStep({
        researchProjectId,
        reportVersionId,
        toStatus: 'completed',
        outputChecksum: '0'.repeat(64),
      });
      return { chunksCreated: 0, vectorsStored: 0 };
    }

    const validSections = sections.filter(
      (section) => section && section.content && section.content.trim().length > 0,
    );

    if (validSections.length === 0) {
      logger.warn('All parsed sections have empty content; nothing to embed', {
        researchProjectId,
        reportVersionId,
      });
      await transitionEmbeddingsStep({
        researchProjectId,
        reportVersionId,
        toStatus: 'completed',
        outputChecksum: '0'.repeat(64),
      });
      return { chunksCreated: 0, vectorsStored: 0 };
    }

    if (validSections.length < sections.length) {
      logger.warn('Filtered out empty sections before embedding', {
        researchProjectId,
        reportVersionId,
        filtered: sections.length - validSections.length,
      });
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

  // Pending chunks accumulate metadata across sections so we can issue
  // a single batched embed call per EMBED_BATCH_SIZE inputs. The legacy
  // implementation called Gemini once per chunk inside two nested loops,
  // which for a typical multi-section report meant hundreds of sequential
  // HTTP round-trips per job. Batching cuts that to one round-trip per
  // EMBED_BATCH_SIZE chunks, dropping job wall time by ~50–100x and slashing
  // rate-limit exposure on the key pool by the same factor.
  type PendingChunk = {
    content: string;
    sectionNameForDb: string;
    chunkIndexInSection: number;
  };
  const pendingChunks: PendingChunk[] = [];
  for (let s = 0; s < validSections.length; s++) {
    const section = validSections[s];
    if (!section) continue;
    const sectionChunks = approximateChunks(section.content, 1000, 50);
    const sectionNameForDb = `${section.name}__${s}`;
    for (let i = 0; i < sectionChunks.length; i++) {
      const chunkContent = sectionChunks[i];
      if (!chunkContent || chunkContent.trim().length === 0) continue;
      pendingChunks.push({
        content: chunkContent,
        sectionNameForDb,
        chunkIndexInSection: i,
      });
    }
  }

  // Aligned with Gemini's documented `batchEmbedContents` ceiling (100/req).
  // Smaller values waste round-trips; larger values throw 400 INVALID_ARGUMENT.
  const EMBED_BATCH_SIZE = 100;
  let chunkOrdinal = 0;

  await runWithWorkflowStepHeartbeat({
    enabled: workflowStepsEnabled(),
    prisma,
    researchProjectId,
    stepType: WORKFLOW_STEP_TYPES.EMBEDDINGS,
    stepKey: reportVersionId,
    jobId: String(job.id ?? `embeddings-${researchProjectId}-v${reportVersionId}`),
    logger: {
      warn: (message: string, meta?: Record<string, unknown>) => logger.warn(message, meta),
    },
    operation: async () => {
      for (let batchStart = 0; batchStart < pendingChunks.length; batchStart += EMBED_BATCH_SIZE) {
        const batch = pendingChunks.slice(batchStart, batchStart + EMBED_BATCH_SIZE);
        const embedResponse = await geminiProvider.embed({
          input: batch.map((p) => p.content),
        });
        const batchEmbeddings = embedResponse.embeddings ?? [];

        for (let k = 0; k < batch.length; k++) {
          const pending = batch[k];
          if (!pending) continue;
          const embedding = batchEmbeddings[k];
          // Skip any input whose embedding came back empty rather than failing
          // the whole job — matches legacy "skip empty embedding" semantics.
          if (!embedding || embedding.length === 0) continue;

          const vectorId = `mrp:${researchProjectId}:v${reportVersionId}:chunk:${chunkOrdinal}`;
          chunkRecords.push({
            researchProjectId,
            reportVersionId,
            sectionName: pending.sectionNameForDb,
            chunkIndex: pending.chunkIndexInSection,
            content: pending.content,
            pineconeVectorId: vectorId,
          });
          vectorPayloads.push({
            id: vectorId,
            values: embedding,
            metadata: {
              research_project_id: researchProjectId,
              report_version_id: reportVersionId,
              section_name: pending.sectionNameForDb,
              chunk_index: pending.chunkIndexInSection,
            },
          });
          chunkOrdinal += 1;
        }

        const progress = Math.round((chunkOrdinal / totalChunks) * 100);
        await job.updateProgress(Math.min(progress, 100));
      }

      // Phase 1: Upsert new vectors into Pinecone (idempotent, safe to retry).
      // The service performs byte-aware sub-batching + 5xx retry internally;
      // here we just hand it the full payload list.
      if (vectorPayloads.length > 0) {
        await pineconeService.upsertVectors(
          vectorPayloads.map((v) => ({ id: v.id, values: v.values, metadata: v.metadata })),
        );
      }
    }
  });

  // ── Safe Swap: write new data first, delete old data after ──

  // Phase 2: Write new DB chunks, then delete old ones in a single transaction.
  // If this crashes mid-way, the old chunks are still intact (queries still work)
  // and the next retry will overwrite the partial new chunks via Pinecone upsert.
  await prisma.$transaction(async (tx) => {
    // Delete existing chunks for THIS version only (safe: new vectors already in Pinecone)
    await tx.mrpChunk.deleteMany({ where: { reportVersionId } });

    const createManyBatchSize = 500;
    for (let i = 0; i < chunkRecords.length; i += createManyBatchSize) {
      const batch = chunkRecords.slice(i, i + createManyBatchSize);
      await tx.mrpChunk.createMany({ data: batch });
    }
  });

  // Phase 3: Clean up old Pinecone vectors only AFTER new DB rows are committed.
  // Filter out any IDs that are also in the NEW set — on retry after Phase 2
  // committed, "existing" chunks ARE the new ones and must not be deleted.
  const newVectorIdSet = new Set(chunkRecords.map((c) => c.pineconeVectorId));
  const staleVectorIds = existingVectorIds.filter((id) => !newVectorIdSet.has(id));
  if (staleVectorIds.length > 0) {
    await pineconeService.deleteVectorsByIds(staleVectorIds);
  }

  // Phase 4: Clean up older version chunks (cross-version garbage collection)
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

    const outputChecksum = `${chunkRecords.length}`.padStart(64, '0');
    await transitionEmbeddingsStep({
      researchProjectId,
      reportVersionId,
      toStatus: 'completed',
      outputChecksum,
    });

    return {
      chunksCreated: chunkRecords.length,
      vectorsStored: vectorPayloads.length,
    };
  } catch (error) {
    // Default to the queue's configured attempts (3) so a missing `opts.attempts`
    // does not prematurely mark the workflow step `failed` while BullMQ would
    // still retry. Matches the default used when claiming the step.
    const finalAttempt = ((job.attemptsMade ?? 0) + 1) >= (job.opts?.attempts ?? 3);
    await transitionEmbeddingsStep({
      researchProjectId,
      reportVersionId,
      toStatus: finalAttempt ? 'failed' : 'pending',
      failureCode: 'embeddings_failed',
      failureMessage: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

