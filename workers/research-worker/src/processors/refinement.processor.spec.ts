// ── Mock layer ───────────────────────────────────────────────────────────

const prismaMocks: any = {
  researchProject: { findUnique: jest.fn() },
  reportVersion: { findUnique: jest.fn() },
  researchTask: {
    createMany: jest.fn().mockResolvedValue({ count: 2 }),
    findMany: jest.fn(),
  },
  outboxEvent: {
    createMany: jest.fn().mockResolvedValue({ count: 2 }),
  },
  researchWorkflow: {
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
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

jest.mock('@workers/shared/redis', () => ({
  createConnection: jest.fn().mockReturnValue({}),
}));

const stateMachineMocks = {
  transitionProject: jest.fn().mockResolvedValue({ transitioned: true }),
  transitionReportVersion: jest.fn().mockResolvedValue({ transitioned: true }),
  ensureWorkflowSteps: jest.fn().mockResolvedValue(undefined),
  MAX_TASK_ATTEMPTS: 5,
  WORKFLOW_STEP_TYPES: {
    TASK_EXECUTION: 'task_execution',
    QUALITY_GATE: 'quality_gate',
  },
};
jest.mock('@workers/shared/state-machine', () => stateMachineMocks);

const mockWorkflowFlags = {
  WORKFLOW_SHADOW: false,
  WORKFLOW_CUTOVER: false,
};
jest.mock('@workers/shared/feature-flags', () => ({
  FLAGS: mockWorkflowFlags,
}));

const payloadParseMock = jest.fn((data: any) => data);
jest.mock('@workers/shared/schemas/job-payload.schemas', () => ({
  RefinementJobPayloadSchema: { parse: payloadParseMock },
}));

import { processRefinement } from './refinement.processor';

// ── Helpers ──────────────────────────────────────────────────────────────

const PROJECT_ID = 'a1111111-1111-1111-1111-111111111111';
const REPORT_VERSION_ID = 'b2222222-2222-2222-2222-222222222222';
const BASE_VERSION_ID = 'c3333333-3333-3333-3333-333333333333';
const CORRELATION_ID = 'd4444444-4444-4444-4444-444444444444';

const AFFECTED_TASKS = [
  { task_id: 'eng_analysis_v2', task_name: 'Engineering Analysis v2', assigned_agent: 'engineering_agent' },
  { task_id: 'mkt_intel_v2', task_name: 'Market Intel v2', assigned_agent: 'market_intelligence_agent' },
];

function makeJob(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      research_project_id: PROJECT_ID,
      report_version_id: REPORT_VERSION_ID,
      base_report_version_id: BASE_VERSION_ID,
      affected_tasks: AFFECTED_TASKS,
      sections: [],
      ...overrides,
    },
  } as any;
}

const CREATED_TASK_ROWS = AFFECTED_TASKS.map((t, i) => ({
  id: `row-${i}`,
  taskId: t.task_id,
  taskName: t.task_name,
  assignedAgent: t.assigned_agent,
}));

// ── Tests ────────────────────────────────────────────────────────────────

describe('processRefinement', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});

    prismaMocks.researchProject.findUnique.mockResolvedValue({
      id: PROJECT_ID,
      status: 'completed',
    });
    prismaMocks.reportVersion.findUnique.mockResolvedValue({
      id: BASE_VERSION_ID,
      status: 'ready',
    });
    stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: true });
    prismaMocks.researchTask.createMany.mockResolvedValue({ count: CREATED_TASK_ROWS.length });
    prismaMocks.researchTask.findMany.mockResolvedValue(CREATED_TASK_ROWS);
    prismaMocks.researchWorkflow.updateMany.mockResolvedValue({ count: 1 });
    mockWorkflowFlags.WORKFLOW_SHADOW = false;
    mockWorkflowFlags.WORKFLOW_CUTOVER = false;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ─── Payload Validation ──────────────────────────────────────────────

  describe('Payload validation', () => {
    it('validates job data through Zod schema', async () => {
      await processRefinement(makeJob());

      expect(payloadParseMock).toHaveBeenCalledWith(
        expect.objectContaining({
          research_project_id: PROJECT_ID,
          report_version_id: REPORT_VERSION_ID,
          base_report_version_id: BASE_VERSION_ID,
        }),
      );
    });

    it('fails fast on invalid payload', async () => {
      payloadParseMock.mockImplementationOnce(() => {
        throw new Error('Missing base_report_version_id');
      });

      await expect(processRefinement(makeJob())).rejects.toThrow(
        'Missing base_report_version_id',
      );
      expect(stateMachineMocks.transitionProject).not.toHaveBeenCalled();
    });
  });

  // ─── Happy Path ──────────────────────────────────────────────────────

  describe('Happy path', () => {
    it('transitions completed → refining, creates tasks idempotently, enqueues jobs', async () => {
      const result = await processRefinement(makeJob());

      // Guarded transition
      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'completed',
        'refining',
      );

      // Uses createMany with skipDuplicates (idempotent)
      expect(prismaMocks.researchTask.createMany).toHaveBeenCalledWith(
        expect.objectContaining({ skipDuplicates: true }),
      );

      expect(prismaMocks.outboxEvent.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skipDuplicates: true,
          data: expect.arrayContaining([
            expect.objectContaining({
              aggregateType: 'research_task',
              payload: expect.objectContaining({
                queueName: 'research-tasks',
                jobName: 'process-task',
              }),
            }),
          ]),
        }),
      );

      expect(result).toMatchObject({
        research_project_id: PROJECT_ID,
        report_version_id: REPORT_VERSION_ID,
        tasks_created: 2,
        status: 'tasks_enqueued',
      });
    });

    it('enqueues each task with refinement context in payload', async () => {
      await processRefinement(makeJob({ correlation_id: CORRELATION_ID }));

      const firstCallPayload = prismaMocks.outboxEvent.createMany.mock.calls[0][0].data[0].payload.data;
      expect(firstCallPayload).toMatchObject({
        correlation_id: CORRELATION_ID,
        research_project_id: PROJECT_ID,
        refinement_version_id: REPORT_VERSION_ID,
        task_row_id: 'row-0',
      });
    });

    it('continues when the API already moved the project to refining', async () => {
      prismaMocks.researchProject.findUnique.mockResolvedValue({
        id: PROJECT_ID,
        status: 'refining',
      });

      const result = await processRefinement(makeJob());

      expect(stateMachineMocks.transitionProject).not.toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'completed',
        'refining',
      );
      expect(prismaMocks.researchTask.createMany).toHaveBeenCalledTimes(1);
      expect(prismaMocks.outboxEvent.createMany.mock.calls[0][0].data).toHaveLength(2);
      expect(result.status).toBe('tasks_enqueued');
    });

    it('is idempotent: re-delivery creates 0 new rows but still enqueues pending tasks', async () => {
      // Simulate re-delivery: createMany inserts 0 (all already exist as pending)
      prismaMocks.researchTask.createMany.mockResolvedValueOnce({ count: 0 });
      prismaMocks.researchTask.findMany.mockResolvedValueOnce(CREATED_TASK_ROWS);

      const result = await processRefinement(makeJob());

      expect(prismaMocks.researchTask.createMany).toHaveBeenCalledWith(
        expect.objectContaining({ skipDuplicates: true }),
      );
      expect(prismaMocks.outboxEvent.createMany.mock.calls[0][0].data).toHaveLength(2);
      expect(result.status).toBe('tasks_enqueued');
    });

    it('does not enqueue already-processing or completed tasks on re-delivery', async () => {
      // Only 1 pending task remains — the other already started
      prismaMocks.researchTask.createMany.mockResolvedValueOnce({ count: 0 });
      prismaMocks.researchTask.findMany.mockResolvedValueOnce([CREATED_TASK_ROWS[0]!]);

      const result = await processRefinement(makeJob());

      expect(prismaMocks.outboxEvent.createMany.mock.calls[0][0].data).toHaveLength(1);
      expect(result.tasks_created).toBe(1);
    });
  });

  // ─── Guard Behavior ─────────────────────────────────────────────────

  describe('Guard behavior', () => {
    it('skips when project is not in completed state', async () => {
      stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: false });

      const result = await processRefinement(makeJob());

      expect(result.status).toBe('skipped');
      expect(prismaMocks.researchTask.createMany).not.toHaveBeenCalled();
      expect(prismaMocks.outboxEvent.createMany).not.toHaveBeenCalled();
    });

    it('skips when project is neither completed nor refining', async () => {
      prismaMocks.researchProject.findUnique.mockResolvedValue({
        id: PROJECT_ID,
        status: 'processing',
      });

      const result = await processRefinement(makeJob());

      expect(result.status).toBe('skipped');
      expect(stateMachineMocks.transitionProject).not.toHaveBeenCalled();
      expect(prismaMocks.researchTask.createMany).not.toHaveBeenCalled();
      expect(prismaMocks.outboxEvent.createMany).not.toHaveBeenCalled();
    });
  });

  // ─── Error Paths ─────────────────────────────────────────────────────

  describe('Error paths', () => {
    it('throws when project not found', async () => {
      prismaMocks.researchProject.findUnique.mockResolvedValue(null);

      await expect(processRefinement(makeJob())).rejects.toThrow(/not found/);
    });

    it('throws when base report version not found', async () => {
      prismaMocks.reportVersion.findUnique.mockResolvedValue(null);

      await expect(processRefinement(makeJob())).rejects.toThrow(/not found/);
    });

    it('transitions both report version and project to failed on createMany error', async () => {
      prismaMocks.researchTask.createMany.mockRejectedValue(new Error('DB constraint'));

      await expect(processRefinement(makeJob())).rejects.toThrow('DB constraint');

      expect(stateMachineMocks.transitionReportVersion).toHaveBeenCalledWith(
        expect.anything(),
        REPORT_VERSION_ID,
        'generating',
        'failed',
      );
      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'refining',
        'failed',
      );
    });

    it('does not throw secondary error if failure transitions reject', async () => {
      prismaMocks.researchTask.createMany.mockRejectedValue(new Error('Original'));
      stateMachineMocks.transitionReportVersion.mockRejectedValueOnce(new Error('Secondary'));

      // Primary error should propagate
      await expect(processRefinement(makeJob())).rejects.toThrow('Original');
    });

    it('does not throw secondary error if the project-fail transition rejects', async () => {
      prismaMocks.researchTask.createMany.mockRejectedValue(new Error('Original'));
      // First call (completed -> refining) succeeds; the error-path call
      // (refining -> failed) rejects and must be swallowed.
      stateMachineMocks.transitionProject
        .mockResolvedValueOnce({ transitioned: true })
        .mockRejectedValueOnce(new Error('ProjectFail'));

      await expect(processRefinement(makeJob())).rejects.toThrow('Original');
    });
  });

  // ─── Workflow-step shadow mode ───────────────────────────────────────

  describe('Workflow-step shadow mode', () => {
    it('creates workflow steps and updates the workflow phase when enabled', async () => {
      mockWorkflowFlags.WORKFLOW_SHADOW = true;

      const result = await processRefinement(makeJob());

      expect(stateMachineMocks.ensureWorkflowSteps).toHaveBeenCalled();
      expect(prismaMocks.researchWorkflow.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ phase: 'refining', totalTasks: 2 }),
        }),
      );
      expect(result.status).toBe('tasks_enqueued');
    });

    it('continues (shadow) when workflow step creation fails and cutover is off', async () => {
      mockWorkflowFlags.WORKFLOW_SHADOW = true;
      stateMachineMocks.ensureWorkflowSteps.mockRejectedValueOnce(new Error('workflow down'));

      const result = await processRefinement(makeJob());

      // The refinement still succeeds; the shadow failure is swallowed + metered.
      expect(result.status).toBe('tasks_enqueued');
    });

    it('rethrows workflow step failures in cutover mode', async () => {
      mockWorkflowFlags.WORKFLOW_SHADOW = true;
      mockWorkflowFlags.WORKFLOW_CUTOVER = true;
      stateMachineMocks.ensureWorkflowSteps.mockRejectedValueOnce(new Error('workflow down'));

      // In cutover the workflow table is authoritative, so the job must fail.
      await expect(processRefinement(makeJob())).rejects.toThrow('workflow down');
    });
  });
});
