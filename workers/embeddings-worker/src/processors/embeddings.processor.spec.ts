// ── Mock layer: all external deps mocked before processor import ──────────

const txMocks = {
  mrpChunk: {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    createMany: jest.fn().mockResolvedValue({ count: 0 }),
  },
};

const prismaMocks = {
  reportVersion: { findUnique: jest.fn() },
  mrpChunk: {
    findMany: jest.fn().mockResolvedValue([]),
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    createMany: jest.fn().mockResolvedValue({ count: 0 }),
  },
  $transaction: jest.fn(async (fn: (tx: typeof txMocks) => Promise<void>) => fn(txMocks)),
  $disconnect: jest.fn().mockResolvedValue(undefined),
};

jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn().mockImplementation(() => prismaMocks),
}));

jest.mock('dotenv', () => ({ config: jest.fn() }));
jest.mock('path', () => ({
  ...jest.requireActual('path'),
  resolve: jest.fn((...args: string[]) => args.join('/')),
}));

jest.mock('@nestjs/config', () => ({
  ConfigService: jest.fn().mockImplementation(() => ({ get: jest.fn() })),
}));

// Mocked so module load does not open a real Redis connection for the key pool
// and so closeEmbeddingsResources can be asserted without external infra.
const redisServiceMock = {
  onModuleInit: jest.fn().mockResolvedValue(undefined),
  onModuleDestroy: jest.fn().mockResolvedValue(undefined),
  getClient: jest.fn().mockReturnValue({}),
};
jest.mock('../../../../backend/src/common/redis/redis.service', () => ({
  RedisService: jest.fn().mockImplementation(() => redisServiceMock),
}));

const pineconeServiceMock = {
  upsertVectors: jest.fn().mockResolvedValue(undefined),
  deleteVectorsByIds: jest.fn().mockResolvedValue(undefined),
};

jest.mock('../../../../backend/src/common/pinecone/pinecone.service', () => ({
  PineconeService: jest.fn().mockImplementation(() => pineconeServiceMock),
}));

// Returns one embedding per input — the processor now batches inputs
// into a single `embed({ input: string[] })` call per batch.
const geminiEmbedMock = jest.fn(async ({ input }: { input: string | string[] }) => {
  const inputs = Array.isArray(input) ? input : [input];
  return { embeddings: inputs.map(() => [0.1, 0.2, 0.3]) };
});

jest.mock('../../../../backend/src/modules/ai/llm/providers/gemini.provider', () => ({
  GeminiProvider: jest.fn().mockImplementation(() => ({
    embed: geminiEmbedMock,
  })),
}));

jest.mock('../../../shared/src/schemas/job-payload.schemas', () => ({
  EmbeddingsJobPayloadSchema: {
    parse: jest.fn((data: any) => data),
  },
}));

const stateMachineMocks = {
  claimWorkflowStep: jest.fn().mockResolvedValue({ claimed: true, stepId: 'step-1', attemptsMade: 1 }),
  transitionWorkflowStep: jest.fn().mockResolvedValue({ transitioned: true }),
  heartbeatWorkflowStep: jest.fn().mockResolvedValue({ updated: true }),
  WORKFLOW_STEP_TYPES: {
    EMBEDDINGS: 'embeddings',
  },
};

jest.mock('@workers/shared/state-machine', () => stateMachineMocks);

const mockWorkflowFlags = {
  WORKFLOW_SHADOW: true,
  WORKFLOW_CUTOVER: false,
};

jest.mock('@workers/shared/feature-flags', () => ({
  FLAGS: mockWorkflowFlags,
}));

import { processEmbeddings, closeEmbeddingsResources } from './embeddings.processor';

// ── Helpers ──────────────────────────────────────────────────────────────

const PROJECT_ID = 'a1111111-1111-1111-1111-111111111111';
const VERSION_ID = 'b2222222-2222-2222-2222-222222222222';
const OLD_VERSION_ID = 'c3333333-3333-3333-3333-333333333333';

function makeJob(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      researchProjectId: PROJECT_ID,
      reportVersionId: VERSION_ID,
      ...overrides,
    },
    updateProgress: jest.fn().mockResolvedValue(undefined),
  } as any;
}

const MARKDOWN_TWO_SECTIONS = [
  '## Section One',
  'Content for section one with enough words to form a chunk.',
  '',
  '## Section Two',
  'Content for section two with enough words to form a second chunk.',
].join('\n');

// ── Tests ────────────────────────────────────────────────────────────────

describe('processEmbeddings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Reset the embed implementation each test: clearAllMocks resets call records
    // but NOT implementations, so a `mockResolvedValue` set by one test would
    // otherwise leak into later tests (test-order coupling).
    geminiEmbedMock.mockImplementation(async ({ input }: { input: string | string[] }) => {
      const inputs = Array.isArray(input) ? input : [input];
      return { embeddings: inputs.map(() => [0.1, 0.2, 0.3]) };
    });
    prismaMocks.mrpChunk.findMany.mockResolvedValue([]);
    prismaMocks.mrpChunk.deleteMany.mockResolvedValue({ count: 0 });
    txMocks.mrpChunk.deleteMany.mockResolvedValue({ count: 0 });
    txMocks.mrpChunk.createMany.mockResolvedValue({ count: 0 });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    stateMachineMocks.claimWorkflowStep.mockResolvedValue({
      claimed: true,
      stepId: 'step-1',
      attemptsMade: 1,
    });
    stateMachineMocks.transitionWorkflowStep.mockResolvedValue({ transitioned: true });
    stateMachineMocks.heartbeatWorkflowStep.mockResolvedValue({ updated: true });
    mockWorkflowFlags.WORKFLOW_SHADOW = true;
    mockWorkflowFlags.WORKFLOW_CUTOVER = false;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ─── Reference-Only Payload ──────────────────────────────────────────

  describe('Reference-only payload', () => {
    it('fetches markdown from DB instead of reading from job payload', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: MARKDOWN_TWO_SECTIONS,
      });

      await processEmbeddings(makeJob(), { pineconeService: pineconeServiceMock as any });

      expect(prismaMocks.reportVersion.findUnique).toHaveBeenCalledWith({
        where: { id: VERSION_ID },
        select: { id: true, researchProjectId: true, markdownContent: true },
      });
    });

    it('normalizes legacy snake_case keys to camelCase', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: MARKDOWN_TWO_SECTIONS,
      });

      const job = makeJob({
        researchProjectId: undefined,
        reportVersionId: undefined,
        research_project_id: PROJECT_ID,
        report_version_id: VERSION_ID,
      });

      // The processor normalizes before parsing — should not throw
      await expect(
        processEmbeddings(job, { pineconeService: pineconeServiceMock as any }),
      ).resolves.toBeDefined();
    });
  });

  // ─── Happy Path ──────────────────────────────────────────────────────

  describe('Happy path', () => {
    beforeEach(() => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: MARKDOWN_TWO_SECTIONS,
      });
    });

    it('creates chunks and vectors for each section', async () => {
      const result = await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(result.chunksCreated).toBe(2);
      expect(result.vectorsStored).toBe(2);
    });

    it('upserts vectors to Pinecone before writing DB rows (safe swap Phase 1)', async () => {
      await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(pineconeServiceMock.upsertVectors).toHaveBeenCalled();
      const upsertCallOrder = pineconeServiceMock.upsertVectors.mock.invocationCallOrder[0];
      const txCallOrder = prismaMocks.$transaction.mock.invocationCallOrder[0];
      expect(upsertCallOrder!).toBeLessThan(txCallOrder!);
    });

    it('writes and deletes DB chunks inside a transaction (safe swap Phase 2)', async () => {
      await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(prismaMocks.$transaction).toHaveBeenCalledTimes(1);
      expect(txMocks.mrpChunk.deleteMany).toHaveBeenCalledWith({
        where: { reportVersionId: VERSION_ID },
      });
      expect(txMocks.mrpChunk.createMany).toHaveBeenCalled();
    });

    it('updates job progress during processing', async () => {
      const job = makeJob();

      await processEmbeddings(job, {
        pineconeService: pineconeServiceMock as any,
      });

      expect(job.updateProgress).toHaveBeenCalled();
    });
  });

  // ─── Safe Swap: Retry-Corruption Fix ─────────────────────────────────

  describe('Safe swap retry-corruption prevention (Phase 3)', () => {
    it('does NOT delete new vector IDs when existing IDs overlap with new IDs', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: MARKDOWN_TWO_SECTIONS,
      });

      // Simulate retry: existing chunks have the SAME vector IDs as what we're about to create
      // This happens when Phase 2 committed but Phase 3 didn't run before crash
      prismaMocks.mrpChunk.findMany
        .mockResolvedValueOnce([
          { pineconeVectorId: `mrp:${PROJECT_ID}:v${VERSION_ID}:chunk:0` },
          { pineconeVectorId: `mrp:${PROJECT_ID}:v${VERSION_ID}:chunk:1` },
        ])
        // Second call for cross-version cleanup
        .mockResolvedValueOnce([]);

      await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      // Phase 3 should NOT delete any vectors because all "existing" IDs
      // match the "new" IDs — deleting them would corrupt the data
      expect(pineconeServiceMock.deleteVectorsByIds).not.toHaveBeenCalled();
    });

    it('only deletes truly stale vector IDs that are not in the new set', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: MARKDOWN_TWO_SECTIONS,
      });

      // Existing chunks have 3 vectors: 2 will be recreated, 1 is stale
      const staleVectorId = `mrp:${PROJECT_ID}:v${VERSION_ID}:chunk:99`;
      prismaMocks.mrpChunk.findMany
        .mockResolvedValueOnce([
          { pineconeVectorId: `mrp:${PROJECT_ID}:v${VERSION_ID}:chunk:0` },
          { pineconeVectorId: `mrp:${PROJECT_ID}:v${VERSION_ID}:chunk:1` },
          { pineconeVectorId: staleVectorId },
        ])
        .mockResolvedValueOnce([]);

      await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      // Only the stale vector should be deleted
      expect(pineconeServiceMock.deleteVectorsByIds).toHaveBeenCalledWith([staleVectorId]);
    });
  });

  // ─── Cross-Version Garbage Collection ────────────────────────────────

  describe('Cross-version garbage collection (Phase 4)', () => {
    it('cleans up chunks from older report versions', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: MARKDOWN_TWO_SECTIONS,
      });

      const oldVectorId = `mrp:${PROJECT_ID}:v${OLD_VERSION_ID}:chunk:0`;

      prismaMocks.mrpChunk.findMany
        // First call: existing chunks for current version
        .mockResolvedValueOnce([])
        // Second call: older version chunks (cross-version GC)
        .mockResolvedValueOnce([{ pineconeVectorId: oldVectorId }]);

      await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(pineconeServiceMock.deleteVectorsByIds).toHaveBeenCalledWith([oldVectorId]);
      expect(prismaMocks.mrpChunk.deleteMany).toHaveBeenCalledWith({
        where: {
          researchProjectId: PROJECT_ID,
          reportVersionId: { not: VERSION_ID },
        },
      });
    });
  });

  describe('Workflow-step shadow mode', () => {
    beforeEach(() => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: MARKDOWN_TWO_SECTIONS,
      });
    });

    it('continues when workflow claim shadow write fails', async () => {
      stateMachineMocks.claimWorkflowStep.mockRejectedValueOnce(new Error('workflow unavailable'));

      const result = await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(result.chunksCreated).toBe(2);
      expect(pineconeServiceMock.upsertVectors).toHaveBeenCalled();
    });

    it('continues when workflow completion shadow write fails', async () => {
      stateMachineMocks.transitionWorkflowStep.mockRejectedValueOnce(new Error('workflow transition down'));

      const result = await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(result.vectorsStored).toBe(2);
      expect(txMocks.mrpChunk.createMany).toHaveBeenCalled();
    });

    it('skips embeddings in cutover mode when workflow step is not claimable', async () => {
      mockWorkflowFlags.WORKFLOW_CUTOVER = true;
      stateMachineMocks.claimWorkflowStep.mockResolvedValueOnce({
        claimed: false,
        reason: 'terminal_status',
        status: 'completed',
      });

      const result = await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(result.status).toBe('workflow_step_not_claimed');
      expect(pineconeServiceMock.upsertVectors).not.toHaveBeenCalled();
    });
  });

  // ─── Error Paths ─────────────────────────────────────────────────────

  describe('Error paths', () => {
    it('throws when report version not found', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue(null);

      await expect(
        processEmbeddings(makeJob(), { pineconeService: pineconeServiceMock as any }),
      ).rejects.toThrow(/not found/);
    });

    it('throws when report version belongs to a different project', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: 'different-project-id',
        markdownContent: 'some content',
      });

      await expect(
        processEmbeddings(makeJob(), { pineconeService: pineconeServiceMock as any }),
      ).rejects.toThrow(/does not belong/);
    });

    it('returns zero counts when markdown is null', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: null,
      });

      const result = await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(result.chunksCreated).toBe(0);
      expect(result.vectorsStored).toBe(0);
      expect(pineconeServiceMock.upsertVectors).not.toHaveBeenCalled();
    });

    it('returns zero counts when no sections are parsed', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: 'No headings here, just plain text.',
      });

      const result = await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(result.chunksCreated).toBe(0);
      expect(result.vectorsStored).toBe(0);
    });

    it('returns zero counts when all sections have empty content', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: '## Empty Section\n\n## Another Empty',
      });

      const result = await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(result.chunksCreated).toBe(0);
      expect(result.vectorsStored).toBe(0);
    });

    it('skips chunks when embedding returns empty array', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: MARKDOWN_TWO_SECTIONS,
      });

      geminiEmbedMock.mockResolvedValue({ embeddings: [] });

      const result = await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(result.chunksCreated).toBe(0);
      expect(result.vectorsStored).toBe(0);
    });

    it('marks the workflow step failed on the final attempt when embedding throws', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: MARKDOWN_TWO_SECTIONS,
      });
      pineconeServiceMock.upsertVectors.mockRejectedValueOnce(new Error('pinecone down'));

      const job = makeJob();
      job.attemptsMade = 2;
      job.opts = { attempts: 3 };

      await expect(
        processEmbeddings(job, { pineconeService: pineconeServiceMock as any }),
      ).rejects.toThrow('pinecone down');

      expect(stateMachineMocks.transitionWorkflowStep).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'embeddings',
        VERSION_ID,
        'processing',
        'failed',
        expect.objectContaining({ failureCode: 'embeddings_failed' }),
      );
    });

    it('marks the workflow step pending on a non-final attempt when embedding throws', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: MARKDOWN_TWO_SECTIONS,
      });
      pineconeServiceMock.upsertVectors.mockRejectedValueOnce(new Error('pinecone blip'));

      const job = makeJob();
      job.attemptsMade = 0;
      job.opts = { attempts: 3 };

      await expect(
        processEmbeddings(job, { pineconeService: pineconeServiceMock as any }),
      ).rejects.toThrow('pinecone blip');

      expect(stateMachineMocks.transitionWorkflowStep).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'embeddings',
        VERSION_ID,
        'processing',
        'pending',
        expect.objectContaining({ failureCode: 'embeddings_failed' }),
      );
    });
  });

  describe('Workflow disabled', () => {
    it('skips all workflow-step bookkeeping when both flags are off', async () => {
      mockWorkflowFlags.WORKFLOW_SHADOW = false;
      mockWorkflowFlags.WORKFLOW_CUTOVER = false;
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: MARKDOWN_TWO_SECTIONS,
      });

      const result = await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(result.chunksCreated).toBe(2);
      expect(stateMachineMocks.claimWorkflowStep).not.toHaveBeenCalled();
      expect(stateMachineMocks.transitionWorkflowStep).not.toHaveBeenCalled();
    });
  });

  describe('Empty section filtering', () => {
    it('warns and proceeds when some sections are empty but others are valid', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: [
          '## Valid Section',
          'This section has enough words to chunk properly.',
          '',
          '## Empty Section',
          '',
        ].join('\n'),
      });

      const result = await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(result.chunksCreated).toBe(1);
    });
  });

  describe('Chunking', () => {
    it('splits a long section into multiple overlapping chunks', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        // > 1000 words forces approximateChunks past a single chunk and exercises
        // the overlap step.
        markdownContent: `## Big Section\n${'word '.repeat(1200)}`,
      });

      const result = await processEmbeddings(makeJob(), {
        pineconeService: pineconeServiceMock as any,
      });

      expect(result.chunksCreated).toBeGreaterThan(1);
    });
  });

  describe('Cutover mode', () => {
    it('rethrows a claim failure in cutover mode instead of swallowing it', async () => {
      mockWorkflowFlags.WORKFLOW_CUTOVER = true;
      prismaMocks.reportVersion.findUnique.mockResolvedValue({
        id: VERSION_ID,
        researchProjectId: PROJECT_ID,
        markdownContent: MARKDOWN_TWO_SECTIONS,
      });
      stateMachineMocks.claimWorkflowStep.mockRejectedValueOnce(new Error('claim db down'));

      await expect(
        processEmbeddings(makeJob(), { pineconeService: pineconeServiceMock as any }),
      ).rejects.toThrow('claim db down');
    });
  });

  describe('Resource cleanup', () => {
    it('disconnects Prisma and the key-pool Redis service', async () => {
      await expect(closeEmbeddingsResources()).resolves.toBeUndefined();
      expect(prismaMocks.$disconnect).toHaveBeenCalled();
      expect(redisServiceMock.onModuleDestroy).toHaveBeenCalled();
    });
  });
});
