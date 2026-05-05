// ── Mock layer ───────────────────────────────────────────────────────────

const prismaMocks = {
  researchTask: { findMany: jest.fn() },
  reportVersion: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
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

jest.mock('@workers/shared/metrics', () => ({
  metrics: {
    increment: jest.fn(),
    observe: jest.fn(),
  },
}));

jest.mock('dotenv', () => ({ config: jest.fn() }));
jest.mock('path', () => ({
  ...jest.requireActual('path'),
  resolve: jest.fn((...args: string[]) => args.join('/')),
}));

jest.mock('crypto', () => ({
  createHash: jest.fn().mockReturnValue({
    update: jest.fn().mockReturnValue({
      digest: jest.fn().mockReturnValue('sha256_mock'),
    }),
  }),
}));

jest.mock('@workers/shared/redis', () => ({
  createConnection: jest.fn().mockReturnValue({}),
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

import { processSynthesis } from './synthesis.processor';

// ── Helpers ──────────────────────────────────────────────────────────────

const PROJECT_ID = 'a1111111-1111-1111-1111-111111111111';
const VERSION_ID = 'b2222222-2222-2222-2222-222222222222';
const CORRELATION_ID = 'c3333333-3333-3333-3333-333333333333';
const REFINEMENT_VERSION_ID = 'd4444444-4444-4444-4444-444444444444';

function makeJob(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      research_project_id: PROJECT_ID,
      report_version_number: 1,
      ...overrides,
    },
  } as any;
}

// ── Tests ────────────────────────────────────────────────────────────────

describe('processSynthesis', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});

    prismaMocks.researchTask.findMany.mockResolvedValue([
      {
        id: 'task-1',
        taskId: 'ST-001',
        taskName: 'Engineering Analysis',
        assignedAgent: 'engineering_agent',
        status: 'completed',
        resultData: {},
        markdownReport: '## Engineering',
      },
    ]);

    callIntegrationAIMock.mockResolvedValue('## Synthesized Report\nContent here.');
    callIntegrationAIPartialMock.mockResolvedValue('## Refined Report\nUpdated content.');

    prismaMocks.reportVersion.upsert.mockResolvedValue({
      id: VERSION_ID,
      versionNumber: 1,
      status: 'generating',
    });
    prismaMocks.reportVersion.findUnique.mockResolvedValue({
      id: REFINEMENT_VERSION_ID,
      researchProjectId: PROJECT_ID,
      versionNumber: 2,
    });
    prismaMocks.reportVersion.update.mockResolvedValue({
      id: REFINEMENT_VERSION_ID,
      versionNumber: 2,
      status: 'generating',
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ─── Payload Validation ──────────────────────────────────────────────

  describe('Payload validation', () => {
    it('validates job data through Zod schema', async () => {
      await processSynthesis(makeJob());

      expect(payloadParseMock).toHaveBeenCalledWith(
        expect.objectContaining({ research_project_id: PROJECT_ID }),
      );
    });

    it('defaults report_version_number to 1 when undefined', async () => {
      payloadParseMock.mockReturnValueOnce({
        research_project_id: PROJECT_ID,
        report_version_number: undefined,
      });

      await processSynthesis(makeJob());

      expect(prismaMocks.reportVersion.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({ versionNumber: 1 }),
        }),
      );
    });

    it('uses explicit report_version_number when provided', async () => {
      payloadParseMock.mockReturnValueOnce({
        research_project_id: PROJECT_ID,
        report_version_number: 3,
      });

      await processSynthesis(makeJob({ report_version_number: 3 }));

      expect(prismaMocks.reportVersion.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({ versionNumber: 3 }),
        }),
      );
    });

    it('requires report_version_id for refinement synthesis', async () => {
      payloadParseMock.mockReturnValueOnce({
        research_project_id: PROJECT_ID,
        is_refinement: true,
      });

      await expect(processSynthesis(makeJob({ is_refinement: true }))).rejects.toThrow(
        'Refinement synthesis requires report_version_id',
      );
      expect(prismaMocks.reportVersion.upsert).not.toHaveBeenCalled();
      expect(prismaMocks.reportVersion.update).not.toHaveBeenCalled();
      expect(prismaMocks.reportVersion.updateMany).not.toHaveBeenCalled();
    });
  });

  // ─── Happy Path ──────────────────────────────────────────────────────

  describe('Happy path', () => {
    it('fetches completed tasks, calls integration AI, upserts report version', async () => {
      const result = await processSynthesis(makeJob());

      expect(prismaMocks.researchTask.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            researchProjectId: PROJECT_ID,
            status: 'completed',
          },
        }),
      );
      expect(callIntegrationAIMock).toHaveBeenCalledWith(PROJECT_ID);
      expect(result).toMatchObject({
        research_project_id: PROJECT_ID,
        report_version_id: VERSION_ID,
        status: 'synthesized',
      });
    });

    it('uses upsert for idempotent version creation on retry', async () => {
      await processSynthesis(makeJob());

      expect(prismaMocks.reportVersion.upsert).toHaveBeenCalledWith({
        where: {
          researchProjectId_versionNumber: {
            researchProjectId: PROJECT_ID,
            versionNumber: 1,
          },
        },
        create: expect.objectContaining({
          researchProjectId: PROJECT_ID,
          versionNumber: 1,
          status: 'generating',
        }),
        update: expect.objectContaining({
          status: 'generating',
        }),
      });
    });

    it('uses the target report version and partial synthesis for refinement jobs', async () => {
      const updatedTask = {
        id: 'task-refined',
        taskId: 'ST-001',
        taskName: 'Engineering Analysis',
        assignedAgent: 'engineering_agent',
        status: 'completed',
        resultData: { revised: true },
        markdownReport: '## Updated Engineering',
      };
      const cachedTask = {
        id: 'task-cached',
        taskId: 'ST-002',
        taskName: 'Market Intelligence',
        assignedAgent: 'market_intelligence_agent',
        status: 'completed',
        resultData: { cached: true },
        markdownReport: '## Cached Market',
      };
      prismaMocks.researchTask.findMany
        .mockResolvedValueOnce([updatedTask])
        .mockResolvedValueOnce([cachedTask]);

      await processSynthesis(
        makeJob({
          correlation_id: CORRELATION_ID,
          report_version_id: REFINEMENT_VERSION_ID,
          is_refinement: true,
        }),
      );

      expect(prismaMocks.reportVersion.findUnique).toHaveBeenCalledWith({
        where: { id: REFINEMENT_VERSION_ID },
        select: {
          id: true,
          researchProjectId: true,
          versionNumber: true,
        },
      });
      expect(prismaMocks.researchTask.findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: {
            researchProjectId: PROJECT_ID,
            status: 'completed',
            refinementVersionId: REFINEMENT_VERSION_ID,
          },
        }),
      );
      expect(prismaMocks.researchTask.findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: {
            researchProjectId: PROJECT_ID,
            status: 'completed',
            OR: [
              { refinementVersionId: null },
              { refinementVersionId: { not: REFINEMENT_VERSION_ID } },
            ],
          },
        }),
      );
      expect(callIntegrationAIPartialMock).toHaveBeenCalledWith(
        PROJECT_ID,
        [
          expect.objectContaining({
            id: 'task-refined',
            markdownReport: '## Updated Engineering',
          }),
        ],
        [
          expect.objectContaining({
            id: 'task-cached',
            markdownReport: '## Cached Market',
          }),
        ],
      );
      expect(callIntegrationAIMock).not.toHaveBeenCalled();
      expect(prismaMocks.reportVersion.update).toHaveBeenCalledWith({
        where: { id: REFINEMENT_VERSION_ID },
        data: expect.objectContaining({
          status: 'generating',
          markdownContent: '## Refined Report\nUpdated content.',
        }),
      });
      expect(prismaMocks.reportVersion.upsert).not.toHaveBeenCalled();
      expect(pdfQueueMock.add).toHaveBeenCalledWith(
        'generate-pdf',
        expect.objectContaining({
          report_version_id: REFINEMENT_VERSION_ID,
          correlation_id: CORRELATION_ID,
        }),
        expect.objectContaining({
          jobId: `pdf-${PROJECT_ID}-v2`,
        }),
      );
    });
  });

  // ─── Reference-Only PDF Enqueue ──────────────────────────────────────

  describe('Reference-only PDF enqueue', () => {
    it('enqueues PDF job with only IDs (no markdown_content)', async () => {
      await processSynthesis(makeJob());

      expect(pdfQueueMock.add).toHaveBeenCalledWith(
        'generate-pdf',
        expect.objectContaining({
          research_project_id: PROJECT_ID,
          report_version_id: VERSION_ID,
        }),
        expect.any(Object),
      );

      const payload = pdfQueueMock.add.mock.calls[0][1];
      expect(payload.markdown_content).toBeUndefined();
      expect(payload.content).toBeUndefined();
    });

    it('uses deterministic jobId for deduplication', async () => {
      await processSynthesis(makeJob());

      const options = pdfQueueMock.add.mock.calls[0][2];
      expect(options.jobId).toBe(`pdf-${PROJECT_ID}-v1`);
    });

    it('propagates correlation_id to the PDF job payload', async () => {
      await processSynthesis(makeJob({ correlation_id: CORRELATION_ID }));

      expect(pdfQueueMock.add).toHaveBeenCalledWith(
        'generate-pdf',
        expect.objectContaining({ correlation_id: CORRELATION_ID }),
        expect.any(Object),
      );
    });
  });

  // ─── Error Paths ─────────────────────────────────────────────────────

  describe('Error paths', () => {
    it('throws when no completed tasks found', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([]);

      await expect(processSynthesis(makeJob())).rejects.toThrow(
        /No completed tasks found/,
      );
    });

    it('marks report version as failed via updateMany on error', async () => {
      callIntegrationAIMock.mockRejectedValue(new Error('AI service down'));

      await expect(processSynthesis(makeJob())).rejects.toThrow('AI service down');

      expect(prismaMocks.reportVersion.updateMany).toHaveBeenCalledWith({
        where: {
          researchProjectId: PROJECT_ID,
          versionNumber: 1,
        },
        data: { status: 'failed' },
      });
    });

    it('marks the exact refinement report version as failed on refinement synthesis error', async () => {
      prismaMocks.researchTask.findMany
        .mockResolvedValueOnce([
          {
            id: 'task-refined',
            taskId: 'ST-001',
            taskName: 'Engineering Analysis',
            assignedAgent: 'engineering_agent',
            status: 'completed',
            resultData: {},
            markdownReport: '## Updated',
          },
        ])
        .mockResolvedValueOnce([]);
      callIntegrationAIPartialMock.mockRejectedValue(new Error('Partial AI down'));

      await expect(
        processSynthesis(
          makeJob({
            report_version_id: REFINEMENT_VERSION_ID,
            is_refinement: true,
          }),
        ),
      ).rejects.toThrow('Partial AI down');

      expect(prismaMocks.reportVersion.updateMany).toHaveBeenCalledWith({
        where: { id: REFINEMENT_VERSION_ID },
        data: { status: 'failed' },
      });
    });

    it('re-throws the original error after marking failure', async () => {
      callIntegrationAIMock.mockRejectedValue(new Error('AI timeout'));

      await expect(processSynthesis(makeJob())).rejects.toThrow('AI timeout');
    });

    it('still throws original error if updateMany fails', async () => {
      callIntegrationAIMock.mockRejectedValue(new Error('Original error'));
      prismaMocks.reportVersion.updateMany.mockRejectedValue(new Error('DB down'));

      await expect(processSynthesis(makeJob())).rejects.toThrow('Original error');
    });
  });
});
