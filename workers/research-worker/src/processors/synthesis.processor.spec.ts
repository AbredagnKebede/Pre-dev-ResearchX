// ── Mock layer ───────────────────────────────────────────────────────────

const prismaMocks = {
  researchTask: { findMany: jest.fn() },
  reportVersion: {
    upsert: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
};

jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn().mockImplementation(() => prismaMocks),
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
jest.mock('@backend/modules/ai/clients/integration-client', () => ({
  callIntegrationAI: callIntegrationAIMock,
}));

const payloadParseMock = jest.fn((data: any) => data);
jest.mock('@workers/shared/schemas/job-payload.schemas', () => ({
  SynthesisJobPayloadSchema: { parse: payloadParseMock },
}));

import { processSynthesis } from './synthesis.processor';

// ── Helpers ──────────────────────────────────────────────────────────────

const PROJECT_ID = 'a1111111-1111-1111-1111-111111111111';
const VERSION_ID = 'b2222222-2222-2222-2222-222222222222';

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
      { id: 'task-1', status: 'completed', resultData: {} },
    ]);

    callIntegrationAIMock.mockResolvedValue('## Synthesized Report\nContent here.');

    prismaMocks.reportVersion.upsert.mockResolvedValue({
      id: VERSION_ID,
      versionNumber: 1,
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
