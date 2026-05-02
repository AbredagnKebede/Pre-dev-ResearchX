// ── Mock layer ───────────────────────────────────────────────────────────

const prismaMocks = {
  researchTask: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
  },
  researchProject: { findUnique: jest.fn() },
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

const synthesisQueueMock = { add: jest.fn().mockResolvedValue(undefined) };

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => synthesisQueueMock),
}));

jest.mock('@workers/shared/redis', () => ({
  createConnection: jest.fn().mockReturnValue({}),
}));

jest.mock('@workers/shared/progress', () => ({
  publishProgressUpdate: jest.fn().mockResolvedValue(undefined),
}));

const callExpertAgentMock = jest.fn();
jest.mock('@backend/modules/ai/clients/expert-agent-client', () => ({
  callExpertAgent: callExpertAgentMock,
}));

const stateMachineMocks = {
  transitionTask: jest.fn().mockResolvedValue({ transitioned: true }),
  transitionProject: jest.fn().mockResolvedValue({ transitioned: true }),
};
jest.mock('@workers/shared/state-machine', () => stateMachineMocks);

const payloadParseMock = jest.fn((data: any) => data);
jest.mock('@workers/shared/schemas/job-payload.schemas', () => ({
  TaskJobPayloadSchema: { parse: payloadParseMock },
}));

import { processTask } from './task.processor';

// ── Helpers ──────────────────────────────────────────────────────────────

const PROJECT_ID = 'a1111111-1111-1111-1111-111111111111';
const TASK_ROW_ID = 'b2222222-2222-2222-2222-222222222222';
const TASK_ID = 'engineering_analysis';
const AGENT_ID = 'engineering_agent';
const CORRELATION_ID = 'c3333333-3333-3333-3333-333333333333';

function makeJob(
  overrides: Record<string, unknown> = {},
  jobOverrides: Record<string, unknown> = {},
) {
  return {
    data: {
      research_project_id: PROJECT_ID,
      task_row_id: TASK_ROW_ID,
      task_id: TASK_ID,
      task_name: 'Engineering Analysis',
      assigned_agent: AGENT_ID,
      ...overrides,
    },
    attemptsMade: 0,
    opts: { attempts: 3 },
    ...jobOverrides,
  } as any;
}

const SUCCESSFUL_AGENT_RESULT = {
  success: true,
  result_data: { key: 'value' },
  markdown_report: '## Engineering Analysis\nResults here.',
};

const RETRYABLE_FAILED_AGENT_RESULT = {
  success: false,
  result_data: { error: 'Agent execution failed' },
  markdown_report: '## Error',
  error: { code: 'LLM_TIMEOUT', message: 'Timed out', retryable: true },
};

const NON_RETRYABLE_FAILED_AGENT_RESULT = {
  success: false,
  result_data: { error: 'Agent execution failed' },
  markdown_report: '## Error',
  error: { code: 'VALIDATION_ERROR', message: 'Invalid agent output', retryable: false },
};

// ── Tests ────────────────────────────────────────────────────────────────

describe('processTask', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});

    prismaMocks.researchTask.findUnique.mockResolvedValue({ status: 'pending' });
    stateMachineMocks.transitionTask.mockResolvedValue({ transitioned: true });
    stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: true });
    callExpertAgentMock.mockResolvedValue(SUCCESSFUL_AGENT_RESULT);

    // Default fan-in: only this task completed, no others
    prismaMocks.researchTask.findMany.mockResolvedValue([
      { id: TASK_ROW_ID, status: 'completed' },
      { id: 'other-task', status: 'pending' },
    ]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ─── Payload Validation ──────────────────────────────────────────────

  describe('Payload validation', () => {
    it('validates job data through Zod schema', async () => {
      await processTask(makeJob());

      expect(payloadParseMock).toHaveBeenCalledWith(
        expect.objectContaining({
          research_project_id: PROJECT_ID,
          task_row_id: TASK_ROW_ID,
        }),
      );
    });

    it('fails fast when Zod rejects invalid payload', async () => {
      payloadParseMock.mockImplementationOnce(() => {
        throw new Error('Zod validation failed');
      });

      await expect(processTask(makeJob())).rejects.toThrow('Zod validation failed');
      expect(callExpertAgentMock).not.toHaveBeenCalled();
    });

    it('uses validated payload values, not raw job.data', async () => {
      const sanitized = {
        research_project_id: PROJECT_ID,
        task_row_id: TASK_ROW_ID,
        task_id: TASK_ID,
        task_name: 'Sanitized Name',
        assigned_agent: AGENT_ID,
        refinement_version_id: undefined,
      };
      payloadParseMock.mockReturnValueOnce(sanitized);

      await processTask(makeJob({ task_name: 'Unsanitized Name' }));

      expect(callExpertAgentMock).toHaveBeenCalledWith(
        expect.objectContaining({
          task_name: 'Sanitized Name',
        }),
      );
    });
  });

  // ─── Happy Path ──────────────────────────────────────────────────────

  describe('Happy path', () => {
    it('transitions pending → processing → completed on agent success', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'completed' },
      ]);

      await processTask(makeJob());

      // pending → processing
      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'pending',
        'processing',
        expect.objectContaining({ startedAt: expect.any(Date) }),
      );

      // processing → completed
      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'completed',
        expect.objectContaining({
          completedAt: expect.any(Date),
          resultData: { key: 'value' },
          markdownReport: expect.stringContaining('Engineering Analysis'),
        }),
      );
    });

    it('returns completed status on success', async () => {
      const result = await processTask(makeJob());

      expect(result.task_id).toBe(TASK_ID);
      expect(result.status).toBe('completed');
    });
  });

  // ─── Idempotency Guards ──────────────────────────────────────────────

  describe('Idempotency guards', () => {
    it('skips already completed tasks', async () => {
      prismaMocks.researchTask.findUnique.mockResolvedValue({ status: 'completed' });

      const result = await processTask(makeJob());

      expect(result.skipped).toBe(true);
      expect(result.status).toBe('already_completed');
      expect(callExpertAgentMock).not.toHaveBeenCalled();
    });

    it('skips when task not found (stale job)', async () => {
      prismaMocks.researchTask.findUnique.mockResolvedValue(null);

      const result = await processTask(makeJob());

      expect(result.skipped).toBe(true);
      expect(result.status).toBe('not_found');
      expect(callExpertAgentMock).not.toHaveBeenCalled();
    });

    it('resets failed → pending on BullMQ retry before processing', async () => {
      prismaMocks.researchTask.findUnique.mockResolvedValue({ status: 'failed' });

      await processTask(makeJob());

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'failed',
        'pending',
      );
    });

    it('skips when failed→pending reset does not transition', async () => {
      prismaMocks.researchTask.findUnique.mockResolvedValue({ status: 'failed' });
      stateMachineMocks.transitionTask.mockResolvedValueOnce({ transitioned: false });

      const result = await processTask(makeJob());

      expect(result.reason).toBe('reset_failed');
      expect(callExpertAgentMock).not.toHaveBeenCalled();
    });

    it('skips when pending→processing guard fails (double delivery)', async () => {
      prismaMocks.researchTask.findUnique.mockResolvedValue({ status: 'pending' });
      stateMachineMocks.transitionTask.mockResolvedValueOnce({ transitioned: false });

      const result = await processTask(makeJob());

      expect(result.reason).toBe('not_pending');
      expect(callExpertAgentMock).not.toHaveBeenCalled();
    });
  });

  // ─── Agent Failure Path ──────────────────────────────────────────────

  describe('Agent failure', () => {
    it('throws for BullMQ retry when agent returns retryable failure before final attempt', async () => {
      callExpertAgentMock.mockResolvedValue(RETRYABLE_FAILED_AGENT_RESULT);

      await expect(processTask(makeJob())).rejects.toThrow('Timed out');

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'pending',
        expect.objectContaining({
          errorMessage: 'Timed out',
        }),
      );
      expect(prismaMocks.researchTask.findMany).not.toHaveBeenCalled();
      expect(stateMachineMocks.transitionProject).not.toHaveBeenCalled();
      expect(synthesisQueueMock.add).not.toHaveBeenCalled();
    });

    it('terminally fails retryable agent failures on the final BullMQ attempt', async () => {
      callExpertAgentMock.mockResolvedValue(RETRYABLE_FAILED_AGENT_RESULT);
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
        { id: 'task-2', status: 'completed' },
      ]);

      const result = await processTask(makeJob({}, { attemptsMade: 2, opts: { attempts: 3 } }));

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'failed',
        expect.objectContaining({
          errorMessage: 'Timed out',
        }),
      );
      expect(result.status).toBe('failed');
      expect(result.project_outcome).toBe('project_failed');
      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
    });

    it('terminally fails non-retryable agent failures immediately', async () => {
      callExpertAgentMock.mockResolvedValue(NON_RETRYABLE_FAILED_AGENT_RESULT);
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
        { id: 'task-2', status: 'completed' },
      ]);

      const result = await processTask(makeJob());

      expect(result.status).toBe('failed');
      expect(result.project_outcome).toBe('project_failed');
      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
    });

    it('throws without project fan-in when agent throws before final BullMQ attempt', async () => {
      callExpertAgentMock.mockRejectedValue(new Error('Network error'));

      await expect(processTask(makeJob())).rejects.toThrow('Network error');

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'pending',
        expect.objectContaining({
          errorMessage: 'Network error',
        }),
      );
      expect(prismaMocks.researchTask.findMany).not.toHaveBeenCalled();
      expect(stateMachineMocks.transitionProject).not.toHaveBeenCalled();
    });

    it('transitions to failed, evaluates fan-in, and re-throws on final thrown exception', async () => {
      callExpertAgentMock.mockRejectedValue(new Error('Network error'));
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
        { id: 'task-2', status: 'completed' },
      ]);

      await expect(
        processTask(makeJob({}, { attemptsMade: 2, opts: { attempts: 3 } })),
      ).rejects.toThrow('Network error');

      expect(stateMachineMocks.transitionTask).toHaveBeenCalledWith(
        expect.anything(),
        TASK_ROW_ID,
        'processing',
        'failed',
        expect.objectContaining({
          errorMessage: 'Network error',
        }),
      );
      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
    });
  });

  // ─── Fan-In (evaluateProjectState) ───────────────────────────────────

  describe('Fan-in: evaluateProjectState', () => {
    it('enqueues synthesis when all tasks completed', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'completed' },
        { id: 'task-2', status: 'completed' },
        { id: 'task-3', status: 'completed' },
      ]);

      const result = await processTask(makeJob());

      expect(synthesisQueueMock.add).toHaveBeenCalledWith(
        'synthesize-report',
        expect.objectContaining({
          research_project_id: PROJECT_ID,
          report_version_number: 1,
        }),
        expect.any(Object),
      );
      expect(result.project_outcome).toBe('synthesis_enqueued');
    });

    it('propagates correlation_id to synthesis jobs', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'completed' },
      ]);

      await processTask(makeJob({ correlation_id: CORRELATION_ID }));

      expect(synthesisQueueMock.add).toHaveBeenCalledWith(
        'synthesize-report',
        expect.objectContaining({ correlation_id: CORRELATION_ID }),
        expect.any(Object),
      );
    });

    it('fails project when no in-flight tasks and some failed', async () => {
      callExpertAgentMock.mockResolvedValue(NON_RETRYABLE_FAILED_AGENT_RESULT);

      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
        { id: 'task-2', status: 'completed' },
      ]);

      const result = await processTask(makeJob());

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
      expect(result.project_outcome).toBe('project_failed');
    });

    it('waits when tasks are still in-flight', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'completed' },
        { id: 'task-2', status: 'processing' },
      ]);

      const result = await processTask(makeJob());

      expect(synthesisQueueMock.add).not.toHaveBeenCalled();
      expect(result.project_outcome).toBe('waiting');
    });

    it('enqueues refinement synthesis for refinement tasks', async () => {
      const REFINEMENT_VERSION_ID = 'd4444444-4444-4444-4444-444444444444';

      payloadParseMock.mockReturnValueOnce({
        research_project_id: PROJECT_ID,
        task_row_id: TASK_ROW_ID,
        task_id: TASK_ID,
        task_name: 'Engineering Analysis',
        assigned_agent: AGENT_ID,
        correlation_id: CORRELATION_ID,
        refinement_version_id: REFINEMENT_VERSION_ID,
      });

      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'completed' },
      ]);

      await processTask(makeJob({ refinement_version_id: REFINEMENT_VERSION_ID }));

      expect(synthesisQueueMock.add).toHaveBeenCalledWith(
        'synthesize-report',
        expect.objectContaining({
          is_refinement: true,
          correlation_id: CORRELATION_ID,
          report_version_id: REFINEMENT_VERSION_ID,
        }),
        expect.any(Object),
      );
    });

    it('still evaluates project state after exception (task failure may complete project)', async () => {
      callExpertAgentMock.mockRejectedValue(new Error('Boom'));

      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: TASK_ROW_ID, status: 'failed' },
      ]);

      await expect(
        processTask(makeJob({}, { attemptsMade: 2, opts: { attempts: 3 } })),
      ).rejects.toThrow('Boom');

      // evaluateProjectState should still have been called
      expect(prismaMocks.researchTask.findMany).toHaveBeenCalled();
    });
  });
});
