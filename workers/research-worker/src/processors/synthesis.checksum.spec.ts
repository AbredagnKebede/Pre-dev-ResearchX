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

const prismaMocks: any = {
  researchTask: { findMany: jest.fn() },
  reportVersion: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    upsert: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  outboxEvent: {
    upsert: jest.fn().mockResolvedValue({}),
  },
  benchmarkScore: {
    findUnique: jest.fn(),
    upsert: jest.fn().mockResolvedValue({}),
  },
  $transaction: jest.fn((callback) => callback(prismaMocks)),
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

const callIntegrationAIMock = jest.fn();
const callIntegrationAIPartialMock = jest.fn();
jest.mock('@backend/modules/ai/clients/integration-client', () => ({
  callIntegrationAIWithMetadata: callIntegrationAIMock,
  callIntegrationAIPartialWithMetadata: callIntegrationAIPartialMock,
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

function makeSynthesisResult(markdownReport: string) {
  return {
    markdownReport,
    synthesisResults: {
      holisticAnalysis: {
        gaps: [],
        cross_references: [],
        thematic_connections: [],
        coherence_issues: [],
      },
      executiveSummary: 'Executive summary',
      nextSteps: 'Next steps',
      benchmarkScores: {
        scores: {
          market_viability: 7,
          implementation_difficulty: 5,
          competitive_advantage: 6,
          financial_feasibility: 6,
          overall_success_probability: 7,
        },
        reasoning: {
          market_viability: { score: 7, factors: [], evidence: [], concerns: [] },
          implementation_difficulty: { score: 5, factors: [], evidence: [], concerns: [] },
          competitive_advantage: { score: 6, factors: [], evidence: [], concerns: [] },
          financial_feasibility: { score: 6, factors: [], evidence: [], concerns: [] },
          overall_success_probability: { score: 7, factors: [], evidence: [], concerns: [] },
        },
      },
      components: {
        holisticAnalysis: {
          status: 'success',
          content: {
            gaps: [],
            cross_references: [],
            thematic_connections: [],
            coherence_issues: [],
          },
          quality_score: 1,
        },
        executiveSummary: {
          status: 'success',
          content: 'Executive summary',
          quality_score: 1,
        },
        nextSteps: {
          status: 'success',
          content: 'Next steps',
          quality_score: 1,
        },
      },
      quality: {
        status: 'passed',
        score: 1,
        findings: [],
        pdfAllowed: true,
      },
    },
  };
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
    callIntegrationAIMock.mockResolvedValue(makeSynthesisResult('## Synthesized\nContent'));
    callIntegrationAIPartialMock.mockResolvedValue(makeSynthesisResult('## Refined\nContent'));

    prismaMocks.researchTask.findMany.mockResolvedValue([COMPLETED_TASK]);
    prismaMocks.reportVersion.upsert.mockResolvedValue({
      id: VERSION_ID,
      versionNumber: 1,
      status: 'generating',
    });
    prismaMocks.reportVersion.findFirst.mockResolvedValue(null);
    prismaMocks.reportVersion.findUnique.mockResolvedValue(null);
    prismaMocks.outboxEvent.upsert.mockResolvedValue({});
    prismaMocks.benchmarkScore.findUnique.mockResolvedValue(null);
    prismaMocks.benchmarkScore.upsert.mockResolvedValue({});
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

    it('writes synthesis audit metadata without consulting the cache', async () => {
      const { processSynthesis } = await loadProcessor();
      await processSynthesis(makeJob());

      const upsertArgs = prismaMocks.reportVersion.upsert.mock.calls[0][0];
      expect(upsertArgs.create.synthesisInputChecksum).toMatch(/^[0-9a-f]{64}$/);
      expect(upsertArgs.update.synthesisInputChecksum).toMatch(/^[0-9a-f]{64}$/);
      expect(upsertArgs.create.synthesisPromptVersion).toBe(
        'integration-synthesis-prompt-v1',
      );
      expect(upsertArgs.create.synthesisSchemaVersion).toBe(
        'integration-synthesis-schema-v1',
      );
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
            synthesisPromptVersion: 'integration-synthesis-prompt-v1',
            synthesisSchemaVersion: 'integration-synthesis-schema-v1',
          }),
        }),
      );
      expect(callIntegrationAIMock).toHaveBeenCalledTimes(1);

      const upsertArgs = prismaMocks.reportVersion.upsert.mock.calls[0][0];
      expect(upsertArgs.create.synthesisInputChecksum).toMatch(/^[0-9a-f]{64}$/);
      expect(upsertArgs.create.synthesisPromptVersion).toBe(
        'integration-synthesis-prompt-v1',
      );
      expect(upsertArgs.create.synthesisSchemaVersion).toBe(
        'integration-synthesis-schema-v1',
      );
      expect(upsertArgs.update.synthesisPromptVersion).toBe(
        'integration-synthesis-prompt-v1',
      );
      expect(upsertArgs.update.synthesisSchemaVersion).toBe(
        'integration-synthesis-schema-v1',
      );

      const incrementCalls = incrementMock.mock.calls.map((c) => c[0]);
      expect(incrementCalls).toContain('synthesis_checksum_cache_miss_total');
      expect(incrementCalls).not.toContain('synthesis_checksum_cache_hit_total');
    });

    it('cache hit: skips integration AI, reuses cached markdown, emits hit metric', async () => {
      const cachedMarkdown = '## Cached Synthesis\nReused content';
      const cachedBenchmarkScore = {
        marketViability: 8,
        implementationDifficulty: 4,
        competitiveAdvantage: 7,
        financialFeasibility: 6,
        overallSuccessProbability: 8,
        reasoning: { market_viability: { score: 8 } },
      };
      prismaMocks.reportVersion.findFirst.mockResolvedValue({
        id: 'cached-version-id',
        versionNumber: 4,
        markdownContent: cachedMarkdown,
      });
      prismaMocks.benchmarkScore.findUnique.mockResolvedValue(cachedBenchmarkScore);

      const { processSynthesis } = await loadProcessor();
      await processSynthesis(makeJob());

      expect(callIntegrationAIMock).not.toHaveBeenCalled();
      expect(callIntegrationAIPartialMock).not.toHaveBeenCalled();

      const upsertArgs = prismaMocks.reportVersion.upsert.mock.calls[0][0];
      expect(upsertArgs.create.markdownContent).toBe(cachedMarkdown);

      const incrementCalls = incrementMock.mock.calls.map((c) => c[0]);
      expect(incrementCalls).toContain('synthesis_checksum_cache_hit_total');
      expect(incrementCalls).not.toContain('synthesis_checksum_cache_miss_total');

      // Cache hit must still persist PDF publish intent (the user gets a fresh
      // version row with the same markdown — PDF rendering is downstream).
      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalled();
      expect(prismaMocks.benchmarkScore.findUnique).toHaveBeenCalledWith({
        where: { reportVersionId: 'cached-version-id' },
        select: {
          marketViability: true,
          implementationDifficulty: true,
          competitiveAdvantage: true,
          financialFeasibility: true,
          overallSuccessProbability: true,
          reasoning: true,
        },
      });
      expect(prismaMocks.benchmarkScore.upsert).toHaveBeenCalledWith({
        where: { reportVersionId: VERSION_ID },
        create: {
          researchProjectId: PROJECT_ID,
          reportVersionId: VERSION_ID,
          ...cachedBenchmarkScore,
        },
        update: cachedBenchmarkScore,
      });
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
