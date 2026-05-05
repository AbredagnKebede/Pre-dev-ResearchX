/**
 * Lives separately from `synthesis.processor.spec.ts` so we can:
 *   1. Drive the `RESILIENCE_V1_SYNTHESIS_CHECKSUM` env flag and reload
 *      the `FLAGS` module (which is frozen at import time).
 *   2. Avoid the global `jest.mock('crypto', ...)` used by the legacy spec
 *      — we want REAL sha256 here so the cache lookup matches.
 */

const ORIGINAL_ENV = { ...process.env };

afterAll(() => {
  process.env = { ...ORIGINAL_ENV };
});

const prismaMocks = {
  researchTask: { findMany: jest.fn() },
  reportVersion: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    upsert: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
};

jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn().mockImplementation(() => prismaMocks),
}));

jest.mock('@workers/shared/dependencies', () => ({
  getWorkerPrisma: jest.fn(() => prismaMocks),
  getWorkerRedisConnection: jest.fn(() => ({})),
}));

jest.mock('@workers/shared/logger', () => ({
  createLogger: jest.fn(() => ({
    child: jest.fn(() => ({
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    })),
  })),
}));

const incrementMock = jest.fn();
jest.mock('@workers/shared/metrics', () => ({
  metrics: {
    increment: incrementMock,
    observe: jest.fn(),
  },
}));

jest.mock('dotenv', () => ({ config: jest.fn() }));
jest.mock('path', () => ({
  ...jest.requireActual('path'),
  resolve: jest.fn((...args: string[]) => args.join('/')),
}));

const pdfQueueMock = { add: jest.fn().mockResolvedValue(undefined) };

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => pdfQueueMock),
}));

const callIntegrationAIMock = jest.fn();
const callIntegrationAIPartialMock = jest.fn();
jest.mock('@backend/modules/ai/clients/integration-client', () => ({
  callIntegrationAI: callIntegrationAIMock,
  callIntegrationAIPartial: callIntegrationAIPartialMock,
}));

const payloadParseMock = jest.fn((data: any) => data);
jest.mock('@workers/shared/schemas/job-payload.schemas', () => ({
  SynthesisJobPayloadSchema: { parse: payloadParseMock },
}));

const PROJECT_ID = 'a1111111-1111-1111-1111-111111111111';
const VERSION_ID = 'b2222222-2222-2222-2222-222222222222';

const COMPLETED_TASK = {
  id: 'task-1',
  taskId: 'ST-001',
  taskName: 'Engineering Analysis',
  assignedAgent: 'engineering_agent',
  status: 'completed',
  resultData: { foo: 'bar' },
  markdownReport: '## Engineering',
};

function makeJob(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      research_project_id: PROJECT_ID,
      report_version_number: 1,
      ...overrides,
    },
  } as any;
}

async function loadProcessor() {
  jest.resetModules();
  // Re-import the FLAGS module under the new env so synthesis sees the flag.
  await import('@workers/shared/feature-flags');
  return import('./synthesis.processor');
}

describe('processSynthesis — Step 13 content idempotency', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    incrementMock.mockClear();
    pdfQueueMock.add.mockClear();
    callIntegrationAIMock.mockResolvedValue('## Synthesized\nContent');
    callIntegrationAIPartialMock.mockResolvedValue('## Refined\nContent');

    prismaMocks.researchTask.findMany.mockResolvedValue([COMPLETED_TASK]);
    prismaMocks.reportVersion.upsert.mockResolvedValue({
      id: VERSION_ID,
      versionNumber: 1,
      status: 'generating',
    });
    prismaMocks.reportVersion.findFirst.mockResolvedValue(null);
    prismaMocks.reportVersion.findUnique.mockResolvedValue(null);
  });

  describe('flag OFF (default)', () => {
    beforeEach(() => {
      delete process.env.RESILIENCE_V1_SYNTHESIS_CHECKSUM;
    });

    it('does NOT consult the cache and always calls integration AI', async () => {
      const { processSynthesis } = await loadProcessor();
      await processSynthesis(makeJob());

      expect(prismaMocks.reportVersion.findFirst).not.toHaveBeenCalled();
      expect(callIntegrationAIMock).toHaveBeenCalledTimes(1);
      // No cache metrics emitted in OFF mode.
      const calls = incrementMock.mock.calls.map((c) => c[0]);
      expect(calls).not.toContain('synthesis_checksum_cache_hit_total');
      expect(calls).not.toContain('synthesis_checksum_cache_miss_total');
    });

    it('does NOT write synthesisInputChecksum on the new report version', async () => {
      const { processSynthesis } = await loadProcessor();
      await processSynthesis(makeJob());

      const upsertArgs = prismaMocks.reportVersion.upsert.mock.calls[0][0];
      expect(upsertArgs.create.synthesisInputChecksum).toBeUndefined();
      expect(upsertArgs.update.synthesisInputChecksum).toBeUndefined();
    });
  });

  describe('flag ON', () => {
    beforeEach(() => {
      process.env.RESILIENCE_V1_SYNTHESIS_CHECKSUM = 'true';
    });

    it('cache miss: calls integration AI, persists synthesisInputChecksum, emits miss metric', async () => {
      prismaMocks.reportVersion.findFirst.mockResolvedValue(null);

      const { processSynthesis } = await loadProcessor();
      await processSynthesis(makeJob());

      expect(prismaMocks.reportVersion.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            researchProjectId: PROJECT_ID,
            status: { in: ['ready', 'pdf_pending'] },
            markdownContent: { not: null },
            synthesisInputChecksum: expect.stringMatching(/^[0-9a-f]{64}$/),
          }),
        }),
      );
      expect(callIntegrationAIMock).toHaveBeenCalledTimes(1);

      const upsertArgs = prismaMocks.reportVersion.upsert.mock.calls[0][0];
      expect(upsertArgs.create.synthesisInputChecksum).toMatch(/^[0-9a-f]{64}$/);

      const incrementCalls = incrementMock.mock.calls.map((c) => c[0]);
      expect(incrementCalls).toContain('synthesis_checksum_cache_miss_total');
      expect(incrementCalls).not.toContain('synthesis_checksum_cache_hit_total');
    });

    it('cache hit: skips integration AI, reuses cached markdown, emits hit metric', async () => {
      const cachedMarkdown = '## Cached Synthesis\nReused content';
      prismaMocks.reportVersion.findFirst.mockResolvedValue({
        id: 'cached-version-id',
        versionNumber: 4,
        markdownContent: cachedMarkdown,
      });

      const { processSynthesis } = await loadProcessor();
      await processSynthesis(makeJob());

      expect(callIntegrationAIMock).not.toHaveBeenCalled();
      expect(callIntegrationAIPartialMock).not.toHaveBeenCalled();

      const upsertArgs = prismaMocks.reportVersion.upsert.mock.calls[0][0];
      expect(upsertArgs.create.markdownContent).toBe(cachedMarkdown);

      const incrementCalls = incrementMock.mock.calls.map((c) => c[0]);
      expect(incrementCalls).toContain('synthesis_checksum_cache_hit_total');
      expect(incrementCalls).not.toContain('synthesis_checksum_cache_miss_total');

      // Cache hit must still enqueue the PDF job (the user gets a fresh
      // version row with the same markdown — PDF rendering is downstream).
      expect(pdfQueueMock.add).toHaveBeenCalled();
    });

    it('changes in task content invalidate the cache lookup deterministically', async () => {
      prismaMocks.reportVersion.findFirst.mockResolvedValue(null);

      const { processSynthesis } = await loadProcessor();
      await processSynthesis(makeJob());
      const firstChecksum = prismaMocks.reportVersion.findFirst.mock.calls[0][0]
        .where.synthesisInputChecksum;

      // Mutate the task output and re-run synthesis.
      prismaMocks.researchTask.findMany.mockResolvedValueOnce([
        { ...COMPLETED_TASK, resultData: { foo: 'baz' } },
      ]);
      prismaMocks.reportVersion.findFirst.mockClear();
      await processSynthesis(makeJob());
      const secondChecksum = prismaMocks.reportVersion.findFirst.mock.calls[0][0]
        .where.synthesisInputChecksum;

      expect(secondChecksum).not.toBe(firstChecksum);
    });
  });
});
