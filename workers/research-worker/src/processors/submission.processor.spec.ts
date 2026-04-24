// ── Mock layer ───────────────────────────────────────────────────────────

const prismaMocks: any = {
  researchProject: { findUnique: jest.fn(), updateMany: jest.fn() },
  researchTask: {
    createMany: jest.fn().mockResolvedValue({ count: 2 }),
    findMany: jest.fn().mockResolvedValue([]),
  },
  outboxEvent: {
    createMany: jest.fn().mockResolvedValue({ count: 2 }),
  },
  $transaction: jest.fn((cb) => cb(prismaMocks)),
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

jest.mock('@workers/shared/progress', () => ({
  publishProgressUpdate: jest.fn().mockResolvedValue(undefined),
}));

const callProjectManagerAIMock = jest.fn();
jest.mock('@backend/modules/ai/clients/project-manager-client', () => ({
  callProjectManagerAI: callProjectManagerAIMock,
}));

const stateMachineMocks = {
  transitionProject: jest.fn().mockResolvedValue({ transitioned: true }),
  claimWorkflowStep: jest.fn().mockResolvedValue({ claimed: true, stepId: 'step-1', attemptsMade: 1 }),
  ensureWorkflowSteps: jest.fn().mockResolvedValue(undefined),
  transitionWorkflowStep: jest.fn().mockResolvedValue({ transitioned: true }),
  heartbeatWorkflowStep: jest.fn().mockResolvedValue({ updated: true }),
  MAX_TASK_ATTEMPTS: 5,
  WORKFLOW_STEP_TYPES: {
    SUBMISSION: 'submission',
    TASK_EXECUTION: 'task_execution',
    QUALITY_GATE: 'quality_gate',
  },
};
jest.mock('@workers/shared/state-machine', () => stateMachineMocks);

const payloadParseMock = jest.fn((data: any) => data);
jest.mock('@workers/shared/schemas/job-payload.schemas', () => ({
  SubmissionJobPayloadSchema: { parse: payloadParseMock },
}));

import { processSubmission } from './submission.processor';

// ── Helpers ──────────────────────────────────────────────────────────────

const PROJECT_ID = 'a1111111-1111-1111-1111-111111111111';

function makeJob(
  overrides: Record<string, unknown> = {},
  jobOverrides: Record<string, unknown> = {},
) {
  return {
    data: {
      research_project_id: PROJECT_ID,
      ...overrides,
    },
    attemptsMade: 0,
    opts: { attempts: 2 },
    ...jobOverrides,
  } as any;
}

const PM_TASKS = [
  {
    task_id: 'engineering_analysis',
    task_name: 'Engineering Analysis',
    assigned_agent: 'engineering_agent',
    coverage_tags: ['tech'],
  },
  {
    task_id: 'market_intel',
    task_name: 'Market Intelligence',
    assigned_agent: 'market_intelligence_agent',
    coverage_tags: ['market'],
  },
];

const CREATED_TASK_ROWS = PM_TASKS.map((t, i) => ({
  id: `row-${i}`,
  taskId: t.task_id,
  taskName: t.task_name,
  assignedAgent: t.assigned_agent,
}));

// ── Tests ────────────────────────────────────────────────────────────────

describe('processSubmission', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});

    stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: true });
    stateMachineMocks.heartbeatWorkflowStep.mockResolvedValue({ updated: true });
    prismaMocks.researchProject.findUnique.mockResolvedValue({
      id: PROJECT_ID,
      ownerId: 'd4444444-4444-4444-4444-444444444444',
      title: 'Test Project',
      description: 'Test desc',
      industry: 'Tech',
      implementationIntent: 'launch',
      owner: { subscriptions: [{ tier: 'basic' }] },
    });
    prismaMocks.researchProject.updateMany.mockResolvedValue({ count: 1 });
    callProjectManagerAIMock.mockResolvedValue(PM_TASKS);
    prismaMocks.researchTask.createMany.mockResolvedValue({ count: CREATED_TASK_ROWS.length });
    prismaMocks.researchTask.findMany.mockResolvedValue(CREATED_TASK_ROWS);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ─── Payload Validation ──────────────────────────────────────────────

  describe('Payload validation', () => {
    it('validates job data through Zod schema', async () => {
      await processSubmission(makeJob());

      expect(payloadParseMock).toHaveBeenCalledWith(
        expect.objectContaining({ research_project_id: PROJECT_ID }),
      );
    });

    it('fails fast on invalid payload', async () => {
      payloadParseMock.mockImplementationOnce(() => {
        throw new Error('Invalid UUID');
      });

      await expect(processSubmission(makeJob())).rejects.toThrow('Invalid UUID');
      expect(callProjectManagerAIMock).not.toHaveBeenCalled();
    });
  });

  // ─── Happy Path ──────────────────────────────────────────────────────

  describe('Happy path', () => {
    it('transitions project to processing, creates tasks, and returns them', async () => {
      const result = await processSubmission(makeJob());

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        ['submitted', 'queued'],
        'processing',
      );

      expect(result.research_project_id).toBe(PROJECT_ID);
      expect(result.tasks).toHaveLength(2);
      expect(result.tasks[0]).toHaveProperty('task_row_id');
      expect(prismaMocks.outboxEvent.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skipDuplicates: true,
          data: expect.arrayContaining([
            expect.objectContaining({
              idempotencyKey: 'task-row-0',
              aggregateType: 'research_task',
              payload: expect.objectContaining({
                queueName: 'research-tasks',
                jobName: 'process-task',
              }),
            }),
          ]),
        }),
      );
    });

    it('calls PM AI with project context', async () => {
      await processSubmission(makeJob());

      expect(callProjectManagerAIMock).toHaveBeenCalledWith(
        expect.objectContaining({
          researchProjectId: PROJECT_ID,
          tenantId: 'd4444444-4444-4444-4444-444444444444',
          subscriptionTier: 'basic',
          title: 'Test Project',
          description: 'Test desc',
          industry: 'Tech',
          implementationIntent: 'launch',
        }),
      );
    });

    it('uses idempotent createMany with skipDuplicates', async () => {
      await processSubmission(makeJob());

      expect(prismaMocks.researchTask.createMany).toHaveBeenCalledWith(
        expect.objectContaining({ skipDuplicates: true }),
      );
    });

    it('propagates Step 11 coverage_tags into research_tasks rows', async () => {
      await processSubmission(makeJob());

      const call = prismaMocks.researchTask.createMany.mock.calls[0][0];
      expect(call.data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            taskId: 'engineering_analysis',
            coverageTags: ['tech'],
          }),
          expect.objectContaining({
            taskId: 'market_intel',
            coverageTags: ['market'],
          }),
        ]),
      );
    });

    it('defaults coverageTags to [] when PM AI omits them (legacy/flag-OFF)', async () => {
      callProjectManagerAIMock.mockResolvedValueOnce([
        { task_id: 'st1', task_name: 'A', assigned_agent: 'engineering_agent' },
      ]);
      await processSubmission(makeJob());

      const call = prismaMocks.researchTask.createMany.mock.calls[0][0];
      expect(call.data[0]).toEqual(
        expect.objectContaining({ taskId: 'st1', coverageTags: [] }),
      );
    });

    it('does not persist hallucinated OSINT tasks for non-Premium+ projects', async () => {
      callProjectManagerAIMock.mockResolvedValueOnce([
        {
          task_id: 'osint',
          task_name: 'Open-Source Intelligence Brief',
          assigned_agent: 'osint_ai',
          coverage_tags: ['osint'],
        },
      ]);

      await processSubmission(makeJob());

      const call = prismaMocks.researchTask.createMany.mock.calls[0][0];
      expect(call.data).toEqual([
        expect.objectContaining({
          taskId: 'osint',
          assignedAgent: 'market_intelligence_ai',
          coverageTags: [],
        }),
      ]);
      const { metrics } = jest.requireMock('@workers/shared/metrics');
      expect(metrics.increment).toHaveBeenCalledWith(
        'pm_unauthorized_agent_total',
        {
          agent: 'osint_ai',
          replacement: 'market_intelligence_ai',
          tier: 'basic',
        },
      );
    });

    it('defaults missing subscription data to free and blocks persisted OSINT tasks', async () => {
      prismaMocks.researchProject.findUnique.mockResolvedValueOnce({
        id: PROJECT_ID,
        title: 'Missing Tier Project',
        description: 'Missing tier desc',
        industry: 'Tech',
        implementationIntent: 'fundraise',
        owner: { subscriptions: [] },
      });
      callProjectManagerAIMock.mockResolvedValueOnce([
        {
          task_id: 'osint',
          task_name: 'Open-Source Intelligence Brief',
          assigned_agent: 'osint_ai',
          coverage_tags: ['osint'],
        },
      ]);

      await processSubmission(makeJob());

      expect(callProjectManagerAIMock).toHaveBeenCalledWith(
        expect.objectContaining({ subscriptionTier: 'free' }),
      );
      const call = prismaMocks.researchTask.createMany.mock.calls[0][0];
      expect(call.data).toEqual([
        expect.objectContaining({
          assignedAgent: 'market_intelligence_ai',
          coverageTags: [],
        }),
      ]);
    });

    it('allows Premium+ submission flow to persist OSINT tasks from PM routing', async () => {
      prismaMocks.researchProject.findUnique.mockResolvedValueOnce({
        id: PROJECT_ID,
        title: 'Premium Project',
        description: 'Premium desc',
        industry: 'Tech',
        implementationIntent: 'fundraise',
        owner: { subscriptions: [{ tier: 'premium' }] },
      });
      callProjectManagerAIMock.mockResolvedValueOnce([
        {
          task_id: 'osint',
          task_name: 'Open-Source Intelligence Brief',
          assigned_agent: 'osint_ai',
          coverage_tags: ['osint'],
        },
      ]);

      await processSubmission(makeJob());

      expect(callProjectManagerAIMock).toHaveBeenCalledWith(
        expect.objectContaining({ subscriptionTier: 'premium' }),
      );
      const call = prismaMocks.researchTask.createMany.mock.calls[0][0];
      expect(call.data).toEqual([
        expect.objectContaining({
          taskId: 'osint',
          assignedAgent: 'osint_ai',
          coverageTags: ['osint'],
        }),
      ]);
    });

    it('includes human-readable task_name in every returned task (not the synthetic task_id)', async () => {
      const result = await processSubmission(makeJob());

      expect(result.tasks).toHaveLength(2);
      expect(result.tasks[0]!.task_name).toBe('Engineering Analysis');
      expect(result.tasks[1]!.task_name).toBe('Market Intelligence');
      // Must NOT fall back to the synthetic taskId unless task_name is absent
      expect(result.tasks[0]!.task_name).not.toBe('engineering_analysis');
    });
  });

  // ─── Idempotency ────────────────────────────────────────────────────

  describe('Idempotency', () => {
    it('returns existing pending tasks when project already processing', async () => {
      stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: false });
      prismaMocks.researchProject.findUnique.mockResolvedValue({
        id: PROJECT_ID,
        status: 'processing',
      });
      // findMany is called twice in idempotency path: once for existingTasks check,
      // once to get pending tasks after the transition guard
      prismaMocks.researchTask.findMany.mockResolvedValue([
        { id: 'existing-1', taskId: 'eng', taskName: 'Engineering Analysis', assignedAgent: 'eng_agent', status: 'pending' },
        { id: 'existing-2', taskId: 'mkt', taskName: 'Market Intelligence', assignedAgent: 'mkt_agent', status: 'completed' },
      ]);

      const result = await processSubmission(makeJob());

      // Only pending tasks should be returned for re-enqueue
      expect(result.tasks).toHaveLength(1);
      expect(result.tasks[0]!.task_id).toBe('existing-1');
      // task_name must be forwarded so agents receive a meaningful name
      expect(result.tasks[0]!.task_name).toBe('Engineering Analysis');
      expect(callProjectManagerAIMock).not.toHaveBeenCalled();
    });

    it('skips when project is in an unexpected state', async () => {
      stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: false });
      prismaMocks.researchProject.findUnique.mockResolvedValue({
        id: PROJECT_ID,
        status: 'failed',
      });

      const result = await processSubmission(makeJob());

      expect(result.tasks).toHaveLength(0);
    });

    it('retries PM decomposition when project is processing without created tasks on a BullMQ retry', async () => {
      stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: false });
      prismaMocks.researchProject.findUnique.mockResolvedValue({
        id: PROJECT_ID,
        title: 'Retry Project',
        description: 'Retry desc',
        industry: 'Tech',
        status: 'processing',
      });
      // findMany is called twice in the retry path:
      //   1. existingTasks check (returns [] — no tasks yet, triggering the retry path)
      //   2. createdTasks after createMany (returns the newly created rows)
      prismaMocks.researchTask.findMany
        .mockResolvedValueOnce([]) // existingTasks check — empty triggers retry
        .mockResolvedValueOnce(CREATED_TASK_ROWS); // createdTasks after PM AI + createMany

      const result = await processSubmission(makeJob({}, { attemptsMade: 1 }));

      expect(callProjectManagerAIMock).toHaveBeenCalledWith(
        expect.objectContaining({
          researchProjectId: PROJECT_ID,
          title: 'Retry Project',
          description: 'Retry desc',
        }),
      );
      expect(result.tasks).toHaveLength(2);
    });

    it('retries PM decomposition for watchdog zero-task recovery jobs', async () => {
      stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: false });
      prismaMocks.researchProject.findUnique.mockResolvedValue({
        id: PROJECT_ID,
        ownerId: 'd4444444-4444-4444-4444-444444444444',
        title: 'Recovered Project',
        description: 'Recovered desc',
        industry: 'Tech',
        implementationIntent: 'launch',
        status: 'processing',
        owner: { subscriptions: [{ tier: 'basic' }] },
      });
      prismaMocks.researchTask.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(CREATED_TASK_ROWS);

      const result = await processSubmission(
        makeJob({ recovery_reason: 'processing_zero_tasks' }),
      );

      expect(callProjectManagerAIMock).toHaveBeenCalledWith(
        expect.objectContaining({
          researchProjectId: PROJECT_ID,
          title: 'Recovered Project',
          description: 'Recovered desc',
        }),
      );
      expect(result.tasks).toHaveLength(2);
    });
  });

  // ─── Error Paths ─────────────────────────────────────────────────────

  describe('Error paths', () => {
    it('throws and transitions to failed when PM AI call fails on final attempt', async () => {
      callProjectManagerAIMock.mockRejectedValue(new Error('project not found'));

      await expect(
        processSubmission(makeJob({}, { attemptsMade: 1, opts: { attempts: 2 } })),
      ).rejects.toThrow(/not found/);

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
      );
    });

    it('throws without failing the project when PM AI fails before the final BullMQ attempt', async () => {
      callProjectManagerAIMock.mockRejectedValue(new Error('LLM down'));

      await expect(processSubmission(makeJob())).rejects.toThrow('LLM down');

      expect(stateMachineMocks.transitionProject).not.toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
      );
    });

    it('throws and transitions to failed when PM AI fails on the final BullMQ attempt', async () => {
      callProjectManagerAIMock.mockRejectedValue(new Error('LLM down'));

      await expect(
        processSubmission(makeJob({}, { attemptsMade: 1, opts: { attempts: 2 } })),
      ).rejects.toThrow('LLM down');

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
      );
    });

    it('does not retry PM budget exhaustion and marks the project budget-exhausted', async () => {
      const budgetError = new Error('Project exceeded llm_calls budget');
      budgetError.name = 'LLMBudgetExceededError';
      const discard = jest.fn();
      callProjectManagerAIMock.mockRejectedValue(budgetError);

      await expect(processSubmission(makeJob({}, { discard }))).rejects.toThrow(
        'Project exceeded llm_calls budget',
      );

      expect(discard).toHaveBeenCalledTimes(1);
      expect(prismaMocks.researchProject.updateMany).toHaveBeenCalledWith({
        where: { id: PROJECT_ID, budgetExceededAt: null },
        data: { budgetExceededAt: expect.any(Date) },
      });
      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        'processing',
        'failed',
      );
    });
  });
});
