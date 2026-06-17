const prismaMocks = {
  researchProject: { findMany: jest.fn() },
  reportVersion: { findMany: jest.fn(), findFirst: jest.fn() },
  researchTask: { findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn() },
  outboxEvent: {
    upsert: jest.fn().mockResolvedValue({}),
    findFirst: jest.fn(),
  },
  workflowStep: {
    upsert: jest.fn(),
    findFirst: jest.fn(),
  },
  researchWorkflow: {
    upsert: jest.fn(),
    findMany: jest.fn(),
    updateMany: jest.fn(),
  },
};

jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn().mockImplementation(() => prismaMocks),
}));

jest.mock('@workers/shared/dependencies', () => ({
  getWorkerPrisma: jest.fn(() => prismaMocks),
  getWorkerRedisConnection: jest.fn(() => ({})),
}));

jest.mock('@workers/shared/redis', () => ({
  createConnection: jest.fn().mockReturnValue({}),
}));

const loggerChildMock = {
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};

jest.mock('@workers/shared/logger', () => ({
  createLogger: jest.fn(() => ({
    child: jest.fn(() => loggerChildMock),
    warn: loggerChildMock.warn,
  })),
}));

jest.mock('@workers/shared/metrics', () => ({
  metrics: {
    increment: jest.fn(),
    observe: jest.fn(),
  },
}));

const mockFlags = {
  DYNAMIC_THRESHOLDS: false,
  WORKFLOW_SHADOW: false,
  WORKFLOW_CUTOVER: false,
  RECONCILER_V2_DRYRUN: false,
};
jest.mock('@workers/shared/feature-flags', () => ({
  FLAGS: mockFlags,
}));

const stateMachineMocks = {
  transitionProject: jest.fn().mockResolvedValue({ transitioned: true }),
  transitionReportVersion: jest.fn().mockResolvedValue({ transitioned: true }),
  ensureWorkflowStep: jest.fn().mockResolvedValue({}),
  WORKFLOW_STEP_TYPES: {
    SUBMISSION: 'submission',
    TASK_EXECUTION: 'task_execution',
    QUALITY_GATE: 'quality_gate',
    SYNTHESIS: 'synthesis',
    PDF: 'pdf',
    EMBEDDINGS: 'embeddings',
  },
};
jest.mock('@workers/shared/state-machine', () => stateMachineMocks);

const publishProgressUpdateMock = jest.fn().mockResolvedValue(undefined);
jest.mock('@workers/shared/progress', () => ({
  publishProgressUpdate: publishProgressUpdateMock,
}));

import { processWatchdog, resetFailedPipelineObservationForTests } from './watchdog.processor';

describe('processWatchdog', () => {
  const PROJECT_A = 'a1111111-1111-1111-1111-111111111111';
  const PROJECT_B = 'b2222222-2222-2222-2222-222222222222';
  const PROJECT_C = 'c3333333-3333-3333-3333-333333333333';
  const VERSION_A = 'd4444444-4444-4444-4444-444444444444';
  const TASK_A = 'e5555555-5555-5555-5555-555555555555';
  const TASK_B = 'f6666666-6666-6666-6666-666666666666';

  const mockJob = { id: 'watchdog-1', name: 'watchdog' } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    resetFailedPipelineObservationForTests();

    // Default: all findMany calls return empty (no stuck/orphan entities)
    // The watchdog runs multiple passes — each uses mockResolvedValue (not Once) as default.
    prismaMocks.researchProject.findMany.mockResolvedValue([]);
    prismaMocks.reportVersion.findMany.mockResolvedValue([]);
    prismaMocks.reportVersion.findFirst.mockResolvedValue(null);
    prismaMocks.researchTask.findMany.mockResolvedValue([]);
    prismaMocks.researchTask.count.mockResolvedValue(1);
    prismaMocks.researchTask.findFirst.mockResolvedValue(null);
    prismaMocks.outboxEvent.findFirst.mockResolvedValue(null);
    prismaMocks.workflowStep.findFirst.mockResolvedValue(null);
    prismaMocks.workflowStep.upsert.mockResolvedValue({});
    prismaMocks.researchWorkflow.upsert.mockResolvedValue({ id: 'workflow-1' });
    prismaMocks.researchWorkflow.findMany.mockResolvedValue([]);
    prismaMocks.researchWorkflow.updateMany.mockResolvedValue({ count: 0 });
    stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: true });
    stateMachineMocks.transitionReportVersion.mockResolvedValue({ transitioned: true });
    stateMachineMocks.ensureWorkflowStep.mockResolvedValue({});
    publishProgressUpdateMock.mockResolvedValue(undefined);
    mockFlags.DYNAMIC_THRESHOLDS = false;
    mockFlags.WORKFLOW_SHADOW = false;
    mockFlags.WORKFLOW_CUTOVER = false;
    mockFlags.RECONCILER_V2_DRYRUN = false;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('Step 13 recovery hardening', () => {
    it('replays orphaned submitted projects through outbox when no original event is active', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([{ id: PROJECT_A, updatedAt: staleDate }])
        .mockResolvedValue([]);
      prismaMocks.outboxEvent.findFirst.mockResolvedValueOnce(null);

      const result = await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            idempotencyKey: expect.stringMatching(
              new RegExp(`^watchdog:submission:${PROJECT_A}:`),
            ),
          },
          create: expect.objectContaining({
            payload: expect.objectContaining({
              queueName: 'research-submissions',
              jobName: 'process-submission',
              data: expect.objectContaining({
                research_project_id: PROJECT_A,
                recovery_reason: 'orphaned_submitted_project',
              }),
              options: expect.objectContaining({
                jobId: expect.stringMatching(
                  new RegExp(`^watchdog-submission-submission-${PROJECT_A}-`),
                ),
              }),
            }),
          }),
        }),
      );
      expect(result.recovered).toBeGreaterThanOrEqual(1);
    });

    it('creates the submission workflow step during shadow-mode recovery', async () => {
      mockFlags.WORKFLOW_SHADOW = true;
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([{ id: PROJECT_A, updatedAt: staleDate }])
        .mockResolvedValue([]);

      await processWatchdog(mockJob);

      expect(stateMachineMocks.ensureWorkflowStep).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          researchProjectId: PROJECT_A,
          stepType: 'submission',
          stepKey: PROJECT_A,
          metadata: expect.objectContaining({
            recovery_reason: 'orphaned_submitted_project',
          }),
        }),
      );
    });

    it('continues recovery when workflow-step shadow writes fail', async () => {
      mockFlags.WORKFLOW_SHADOW = true;
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([{ id: PROJECT_A, updatedAt: staleDate }])
        .mockResolvedValue([]);
      stateMachineMocks.ensureWorkflowStep.mockRejectedValueOnce(
        new Error('workflow write down'),
      );

      await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            idempotencyKey: expect.stringMatching(
              new RegExp(`^watchdog:submission:${PROJECT_A}:`),
            ),
          },
        }),
      );
      expect(loggerChildMock.warn).toHaveBeenCalledWith(
        'Watchdog recovery workflow step shadow write failed',
        expect.objectContaining({
          researchProjectId: PROJECT_A,
          stepType: 'submission',
          error: 'workflow write down',
        }),
      );
    });

    it('does not replay submitted projects while an original submission outbox event is active', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([{ id: PROJECT_A, updatedAt: staleDate }])
        .mockResolvedValue([]);
      prismaMocks.outboxEvent.findFirst.mockResolvedValueOnce({ id: 'outbox-1' });

      await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).not.toHaveBeenCalled();
    });

    it('replays processing projects with zero initial tasks through submission recovery', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: PROJECT_B, updatedAt: staleDate }])
        .mockResolvedValue([]);
      prismaMocks.researchTask.count.mockResolvedValueOnce(0);

      await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            idempotencyKey: expect.stringMatching(
              new RegExp(`^watchdog:submission-zero-tasks:${PROJECT_B}:`),
            ),
          },
          create: expect.objectContaining({
            payload: expect.objectContaining({
              queueName: 'research-submissions',
              data: expect.objectContaining({
                research_project_id: PROJECT_B,
                recovery_reason: 'processing_zero_tasks',
              }),
              options: expect.objectContaining({
                jobId: expect.stringMatching(
                  new RegExp(`^watchdog-submission-zero-tasks-submission-${PROJECT_B}-`),
                ),
              }),
            }),
          }),
        }),
      );
    });

    it('does not replay zero-task projects while submission workflow heartbeat is fresh', async () => {
      mockFlags.WORKFLOW_SHADOW = true;
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: PROJECT_B, updatedAt: staleDate }])
        .mockResolvedValue([]);
      prismaMocks.researchTask.count.mockResolvedValueOnce(0);
      prismaMocks.workflowStep.findFirst.mockResolvedValueOnce({ id: 'submission-step' });

      await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).not.toHaveBeenCalled();
    });

    it('replays stale pending tasks even when currentJobId is non-null', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValueOnce([
        {
          id: TASK_B,
          taskId: 'task_002',
          taskName: 'Market Analysis',
          assignedAgent: 'market_intelligence_agent',
          researchProjectId: PROJECT_B,
          refinementVersionId: null,
          currentJobId: `task-${TASK_B}`,
        },
      ]);

      await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            idempotencyKey: expect.stringMatching(
              new RegExp(`^watchdog:task:${TASK_B}:`),
            ),
          },
          create: expect.objectContaining({
            metadata: expect.objectContaining({
              recovery_reason: 'stale_pending_task_job',
              stale_current_job_id: `task-${TASK_B}`,
            }),
            payload: expect.objectContaining({
              queueName: 'research-tasks',
              data: expect.objectContaining({ task_row_id: TASK_B }),
            }),
          }),
        }),
      );
    });

    it('replays stuck synthesis when completed tasks exist and no active workflow heartbeat is present', async () => {
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: PROJECT_C }])
        .mockResolvedValue([]);
      prismaMocks.researchTask.findFirst.mockResolvedValueOnce({ id: TASK_A });
      prismaMocks.reportVersion.findFirst.mockResolvedValueOnce({
        id: VERSION_A,
        versionNumber: 1,
        parentReportVersionId: null,
      });

      await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            idempotencyKey: expect.stringMatching(
              new RegExp(`^watchdog:synthesis-stuck:${VERSION_A}:`),
            ),
          },
          create: expect.objectContaining({
            payload: expect.objectContaining({
              queueName: 'research-synthesis',
              jobName: 'synthesize-report',
              data: expect.objectContaining({
                research_project_id: PROJECT_C,
                report_version_number: 1,
              }),
              options: expect.objectContaining({
                jobId: expect.stringMatching(
                  new RegExp(`^watchdog-synthesis-stuck-synthesis-${PROJECT_C}-`),
                ),
              }),
            }),
          }),
        }),
      );
    });

    it('does not replay stuck synthesis when a fresh workflow heartbeat owns the step', async () => {
      mockFlags.WORKFLOW_SHADOW = true;
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: PROJECT_C }])
        .mockResolvedValue([]);
      prismaMocks.researchTask.findFirst.mockResolvedValueOnce({ id: TASK_A });
      prismaMocks.reportVersion.findFirst.mockResolvedValueOnce({
        id: VERSION_A,
        versionNumber: 1,
        parentReportVersionId: null,
      });
      prismaMocks.workflowStep.findFirst.mockResolvedValueOnce({ id: 'active-step' });

      await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).not.toHaveBeenCalled();
    });

    it('replays stuck refinement synthesis with the report-version payload', async () => {
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: PROJECT_C }])
        .mockResolvedValue([]);
      prismaMocks.researchTask.findFirst.mockResolvedValueOnce({ id: TASK_A });
      prismaMocks.reportVersion.findFirst.mockResolvedValueOnce({
        id: VERSION_A,
        versionNumber: 4,
        parentReportVersionId: 'parent-version',
      });

      await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            payload: expect.objectContaining({
              data: expect.objectContaining({
                report_version_id: VERSION_A,
                is_refinement: true,
              }),
              options: expect.objectContaining({
                jobId: expect.stringMatching(
                  new RegExp(`^watchdog-synthesis-stuck-synthesis-refine-${VERSION_A}-`),
                ),
              }),
            }),
          }),
        }),
      );
    });

    it('replays stuck synthesis without a report version as initial version one', async () => {
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: PROJECT_C }])
        .mockResolvedValue([]);
      prismaMocks.researchTask.findFirst.mockResolvedValueOnce({ id: TASK_A });
      prismaMocks.reportVersion.findFirst.mockResolvedValueOnce(null);

      await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            idempotencyKey: expect.stringMatching(
              new RegExp(`^watchdog:synthesis-stuck:${PROJECT_C}:`),
            ),
          },
          create: expect.objectContaining({
            aggregateType: 'research_project',
            aggregateId: PROJECT_C,
            payload: expect.objectContaining({
              data: expect.objectContaining({
                report_version_number: 1,
              }),
            }),
          }),
        }),
      );
    });

    it('does not replay stuck synthesis when the project has no completed tasks', async () => {
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: PROJECT_C }])
        .mockResolvedValue([]);
      prismaMocks.researchTask.findFirst.mockResolvedValueOnce(null);

      await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).not.toHaveBeenCalled();
    });

    it('falls back to static thresholds when dynamic threshold reads fail', async () => {
      mockFlags.DYNAMIC_THRESHOLDS = true;

      await processWatchdog(mockJob);

      expect(prismaMocks.researchProject.findMany).toHaveBeenCalled();
    });

    it('logs and continues when missing synthesis replay cannot be written', async () => {
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: PROJECT_A, status: 'processing' }])
        .mockResolvedValue([]);
      prismaMocks.researchTask.findMany
        .mockResolvedValueOnce([
          { id: 'task-1', status: 'completed' },
          { id: 'task-2', status: 'completed' },
        ])
        .mockResolvedValue([]);
      prismaMocks.outboxEvent.upsert.mockRejectedValueOnce(new Error('outbox down'));

      await processWatchdog(mockJob);

      expect(loggerChildMock.error).toHaveBeenCalledWith(
        'Watchdog failed to enqueue recovery synthesis',
        expect.objectContaining({
          researchProjectId: PROJECT_A,
          error: 'outbox down',
        }),
      );
    });

    it('logs and continues when stale task replay cannot be written', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValueOnce([
        {
          id: TASK_A,
          taskId: 'task_001',
          taskName: 'Engineering Analysis',
          assignedAgent: 'engineering_agent',
          researchProjectId: PROJECT_A,
          refinementVersionId: null,
          currentJobId: null,
        },
      ]);
      prismaMocks.outboxEvent.upsert.mockRejectedValueOnce(new Error('task outbox down'));

      await processWatchdog(mockJob);

      expect(loggerChildMock.error).toHaveBeenCalledWith(
        'Watchdog failed to re-enqueue orphaned task',
        expect.objectContaining({
          taskId: TASK_A,
          error: 'task outbox down',
        }),
      );
    });

    it('logs and continues when PDF replay cannot be written', async () => {
      prismaMocks.reportVersion.findMany
        .mockResolvedValueOnce([
          {
            id: VERSION_A,
            researchProjectId: PROJECT_A,
            versionNumber: 3,
          },
        ])
        .mockResolvedValue([]);
      prismaMocks.outboxEvent.upsert.mockRejectedValueOnce(new Error('pdf outbox down'));

      await processWatchdog(mockJob);

      expect(loggerChildMock.error).toHaveBeenCalledWith(
        'Watchdog failed to re-enqueue PDF job',
        expect.objectContaining({
          reportVersionId: VERSION_A,
          error: 'pdf outbox down',
        }),
      );
    });

    it('logs and continues when stuck synthesis recovery evaluation fails', async () => {
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: PROJECT_C }])
        .mockResolvedValue([]);
      prismaMocks.researchTask.findFirst.mockRejectedValueOnce(new Error('task query down'));

      await processWatchdog(mockJob);

      expect(loggerChildMock.error).toHaveBeenCalledWith(
        'Watchdog synthesis recovery pass failed',
        expect.objectContaining({ error: 'task query down' }),
      );
    });

    it('logs and continues when submitted-project recovery query fails', async () => {
      prismaMocks.researchProject.findMany
        .mockRejectedValueOnce(new Error('submitted query down'))
        .mockResolvedValue([]);

      await processWatchdog(mockJob);

      expect(loggerChildMock.error).toHaveBeenCalledWith(
        'Watchdog submission recovery pass failed',
        expect.objectContaining({ error: 'submitted query down' }),
      );
    });

    it('logs and continues when S2 recovery query fails', async () => {
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(new Error('s2 query down'))
        .mockResolvedValue([]);

      await processWatchdog(mockJob);

      expect(loggerChildMock.error).toHaveBeenCalledWith(
        'Watchdog S2 recovery pass failed',
        expect.objectContaining({ error: 's2 query down' }),
      );
    });

    it('logs and continues when orphan task recovery query fails', async () => {
      prismaMocks.researchTask.findMany
        .mockRejectedValueOnce(new Error('orphan query down'))
        .mockResolvedValue([]);

      await processWatchdog(mockJob);

      expect(loggerChildMock.error).toHaveBeenCalledWith(
        'Watchdog S3 orphan recovery pass failed',
        expect.objectContaining({ error: 'orphan query down' }),
      );
    });

    it('logs and continues when PDF recovery query fails', async () => {
      prismaMocks.reportVersion.findMany
        .mockRejectedValueOnce(new Error('pdf query down'))
        .mockResolvedValue([]);

      await processWatchdog(mockJob);

      expect(loggerChildMock.error).toHaveBeenCalledWith(
        'Watchdog PDF recovery pass failed',
        expect.objectContaining({ error: 'pdf query down' }),
      );
    });
  });

  // ─── No Stuck Entities ────────────────────────────────────────────
  describe('No stuck entities', () => {
    it('returns all zeros when no stuck projects/versions/tasks found', async () => {
      const result = await processWatchdog(mockJob);

      expect(result.stuckProjects).toBe(0);
      expect(result.stuckReportVersions).toBe(0);
      expect(result.details).toHaveLength(0);
    });
  });

  /**
   * Helper for "fail stuck projects" tests.
   *
   * The watchdog flow (simplified):
   *   1. submitted-project recovery
   *   2. processing-zero-task recovery
   *   3. S2 recovery: researchProject.findMany({status:'processing'})
   *   4. stuck-synthesis recovery
   *   5. Stuck project loops (5 statuses): researchProject.findMany × 5
   *   6. Stuck version loops (2 statuses): reportVersion.findMany × 2
   *   7. Orphan detection: researchTask.findMany × 2
   *
   * mockProjectFindMany configures call #(4 + statusIndex) to return matchedRows.
   * statusIndex: 0=queued, 1=processing, 2=synthesizing, 3=rendering, 4=refining
   */
  function mockProjectFindMany(
    statusIndex: 0 | 1 | 2 | 3 | 4,
    matchedRows: unknown[],
  ) {
    let callIdx = 0;
    prismaMocks.researchProject.findMany.mockImplementation(() => {
      // calls 0..3 = recovery passes, calls 4..8 = stuck project loops
      const result = callIdx === statusIndex + 4 ? matchedRows : [];
      callIdx++;
      return Promise.resolve(result);
    });
  }

  /**
   * mockVersionFindMany configures the stuck-version loops.
   *
   * reportVersion.findMany call sequence:
   *   0: PDF recovery pass (pdf_pending)
   *   1: stuck generating loop
   *   2: stuck pdf_pending loop
   *
   * statusIndex: 0=generating(call 1), 1=pdf_pending(call 2)
   */
  function mockVersionFindMany(
    statusIndex: 0 | 1,
    matchedRows: unknown[],
  ) {
    let callIdx = 0;
    prismaMocks.reportVersion.findMany.mockImplementation(() => {
      // call 0 = PDF recovery pass
      // calls 1..2 = stuck version loops
      const result = callIdx === statusIndex + 1 ? matchedRows : [];
      callIdx++;
      return Promise.resolve(result);
    });
  }

  // ─── Stuck Projects ───────────────────────────────────────────────
  describe('Stuck projects', () => {
    it('detects queued project past threshold and transitions to failed', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      mockProjectFindMany(0, [{ id: PROJECT_A, status: 'queued', updatedAt: staleDate }]);

      const result = await processWatchdog(mockJob);

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_A,
        'queued',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
      expect(result.stuckProjects).toBe(1);
      expect(result.details).toContainEqual(
        expect.objectContaining({
          entityType: 'project',
          entityId: PROJECT_A,
          previousStatus: 'queued',
        }),
      );
    });

    it('detects processing project past threshold', async () => {
      const staleDate = new Date(Date.now() - 50 * 60 * 1000);
      mockProjectFindMany(1, [{ id: PROJECT_B, status: 'processing', updatedAt: staleDate }]);

      const result = await processWatchdog(mockJob);

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_B,
        'processing',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
      expect(result.stuckProjects).toBe(1);
    });

    it('detects synthesizing project past threshold', async () => {
      const staleDate = new Date(Date.now() - 20 * 60 * 1000);
      mockProjectFindMany(2, [{ id: PROJECT_A, status: 'synthesizing', updatedAt: staleDate }]);

      const result = await processWatchdog(mockJob);

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_A,
        'synthesizing',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
      expect(result.stuckProjects).toBe(1);
    });

    it('detects rendering project past threshold', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      mockProjectFindMany(3, [{ id: PROJECT_B, status: 'rendering', updatedAt: staleDate }]);

      const result = await processWatchdog(mockJob);

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_B,
        'rendering',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
      expect(result.stuckProjects).toBe(1);
    });

    it('detects refining project past threshold', async () => {
      const staleDate = new Date(Date.now() - 50 * 60 * 1000);
      mockProjectFindMany(4, [{ id: PROJECT_C, status: 'refining', updatedAt: staleDate }]);

      const result = await processWatchdog(mockJob);

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_C,
        'refining',
        'failed',
        expect.objectContaining({ completedAt: expect.any(Date) }),
      );
      expect(result.stuckProjects).toBe(1);
    });

    it('counts correctly when multiple projects stuck', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      // Calls 0..3 are recovery passes, Call 4 = queued stuck loop
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([]) // submitted-project recovery
        .mockResolvedValueOnce([]) // processing-zero-task recovery
        .mockResolvedValueOnce([]) // S2 recovery
        .mockResolvedValueOnce([]) // stuck-synthesis recovery
        .mockResolvedValueOnce([
          { id: PROJECT_A, status: 'queued', updatedAt: staleDate },
          { id: PROJECT_B, status: 'queued', updatedAt: staleDate },
        ]) // queued stuck loop
        .mockResolvedValue([]); // rest return empty

      const result = await processWatchdog(mockJob);

      expect(result.stuckProjects).toBe(2);
      expect(result.details).toHaveLength(2);
    });

    it('logs progress publish failures after failing a stuck project', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      mockProjectFindMany(0, [{ id: PROJECT_A, status: 'queued', updatedAt: staleDate }]);
      publishProgressUpdateMock.mockRejectedValueOnce(new Error('redis unavailable'));

      await processWatchdog(mockJob);

      expect(loggerChildMock.error).toHaveBeenCalledWith(
        'Failed to publish watchdog progress update',
        expect.objectContaining({
          researchProjectId: PROJECT_A,
          error: expect.any(Error),
        }),
      );
    });
  });

  // ─── Stuck Report Versions ────────────────────────────────────────
  describe('Stuck report versions', () => {
    it('detects generating version past threshold', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      mockVersionFindMany(0, [{ id: VERSION_A, researchProjectId: PROJECT_A, createdAt: staleDate }]);

      const result = await processWatchdog(mockJob);

      expect(result.stuckReportVersions).toBe(1);
      expect(result.details).toContainEqual(
        expect.objectContaining({
          entityType: 'reportVersion',
          entityId: VERSION_A,
          previousStatus: 'generating',
        }),
      );
    });

    it('detects pdf_pending version past threshold', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      mockVersionFindMany(1, [{ id: VERSION_A, researchProjectId: PROJECT_A, createdAt: staleDate }]);

      const result = await processWatchdog(mockJob);

      expect(result.stuckReportVersions).toBe(1);
      expect(result.details).toContainEqual(
        expect.objectContaining({
          entityType: 'reportVersion',
          entityId: VERSION_A,
          previousStatus: 'pdf_pending',
        }),
      );
    });

    it('transitions stuck generating version to failed', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      mockVersionFindMany(0, [{ id: VERSION_A, researchProjectId: PROJECT_A, createdAt: staleDate }]);

      await processWatchdog(mockJob);

      expect(stateMachineMocks.transitionReportVersion).toHaveBeenCalledWith(
        expect.anything(),
        VERSION_A,
        'generating',
        'failed',
      );
    });

    it('transitions stuck pdf_pending version to failed', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      mockVersionFindMany(1, [{ id: VERSION_A, researchProjectId: PROJECT_A, createdAt: staleDate }]);

      await processWatchdog(mockJob);

      expect(stateMachineMocks.transitionReportVersion).toHaveBeenCalledWith(
        expect.anything(),
        VERSION_A,
        'pdf_pending',
        'failed',
      );
    });
  });

  // ─── Orphan Detection ─────────────────────────────────────────────
  describe('Orphan detection', () => {
    it('detects stale pending tasks and logs warning', async () => {
      // researchTask.findMany call order: S3 orphan recovery(0), stale-pending(1), stale-processing(2)
      prismaMocks.researchTask.findMany
        .mockResolvedValueOnce([]) // S3 orphan recovery — no orphans
        .mockResolvedValueOnce([{ id: TASK_A, researchProjectId: PROJECT_A }]) // stale pending
        .mockResolvedValueOnce([]); // stale processing

      await processWatchdog(mockJob);

      expect(loggerChildMock.warn).toHaveBeenCalledWith(
        'Orphan tasks detected',
        expect.objectContaining({ stalePending: 1 }),
      );
    });

    it('detects stale processing tasks and logs warning', async () => {
      // researchTask.findMany call order: S3 orphan recovery(0), stale-pending(1), stale-processing(2)
      prismaMocks.researchTask.findMany
        .mockResolvedValueOnce([]) // S3 orphan recovery — no orphans
        .mockResolvedValueOnce([]) // stale pending — none
        .mockResolvedValueOnce([{ id: TASK_B, researchProjectId: PROJECT_A }]); // stale processing

      await processWatchdog(mockJob);

      expect(loggerChildMock.warn).toHaveBeenCalledWith(
        'Orphan tasks detected',
        expect.objectContaining({ staleProcessing: 1 }),
      );
    });

    it('does not log when no stale tasks', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([]);

      await processWatchdog(mockJob);

      const orphanWarnings = (loggerChildMock.warn.mock.calls as unknown[][]).filter(
        (call) => String(call[0]).includes('Orphan tasks detected'),
      );
      expect(orphanWarnings).toHaveLength(0);
    });
  });

  // ─── Recovery: S2 — missing synthesis ────────────────────────────
  describe('Recovery: S2 — missing synthesis enqueue', () => {
    it('enqueues synthesis when all tasks completed but project still in processing', async () => {
      // Recovery pass: project in processing with all tasks completed
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([]) // submitted-project recovery
        .mockResolvedValueOnce([]) // processing-zero-task recovery
        .mockResolvedValueOnce([{ id: PROJECT_A, status: 'processing' }]) // S2 recovery pass
        .mockResolvedValue([]); // Remaining watchdog status checks
      prismaMocks.researchTask.findMany
        .mockResolvedValueOnce([
          { id: 'task-1', status: 'completed' },
          { id: 'task-2', status: 'completed' },
        ]); // S2 tasks query
      // The subsequent task findMany calls for orphan detection should return empty
      prismaMocks.researchTask.findMany.mockResolvedValue([]);

      const result = await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            idempotencyKey: expect.stringMatching(
              new RegExp(`^watchdog:synthesis:${PROJECT_A}:`),
            ),
          },
          create: expect.objectContaining({
            payload: expect.objectContaining({
              queueName: 'research-synthesis',
              jobName: 'synthesize-report',
              data: expect.objectContaining({ research_project_id: PROJECT_A }),
              options: expect.objectContaining({
                jobId: expect.stringMatching(
                  new RegExp(`^watchdog-synthesis-synthesis-${PROJECT_A}-`),
                ),
              }),
            }),
          }),
        }),
      );
      expect(result.recovered).toBeGreaterThanOrEqual(1);
    });

    it('does not enqueue synthesis when tasks still in-flight', async () => {
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: PROJECT_A, status: 'processing' }])
        .mockResolvedValue([]);
      prismaMocks.researchTask.findMany
        .mockResolvedValueOnce([
          { id: 'task-1', status: 'completed' },
          { id: 'task-2', status: 'processing' }, // still running
        ])
        .mockResolvedValue([]);

      await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).not.toHaveBeenCalled();
    });
  });

  // ─── Recovery: S3 — orphaned pending tasks ────────────────────────
  describe('Recovery: S3 — orphaned pending tasks', () => {
    it('re-enqueues pending tasks with no currentJobId after threshold', async () => {
      // S3 recovery is call 0 for researchTask.findMany (no S2 processing projects in default)
      prismaMocks.researchTask.findMany.mockResolvedValueOnce([
        {
          id: TASK_A,
          taskId: 'task_001',
          taskName: 'Engineering Analysis',
          assignedAgent: 'engineering_agent',
          researchProjectId: PROJECT_A,
          refinementVersionId: null,
        },
      ]); // S3 orphan recovery returns one stale task
      // subsequent calls (stale pending, stale processing) use default mockResolvedValue([])

      await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            idempotencyKey: expect.stringMatching(
              new RegExp(`^watchdog:task:${TASK_A}:`),
            ),
          },
          create: expect.objectContaining({
            payload: expect.objectContaining({
              queueName: 'research-tasks',
              jobName: 'process-task',
              data: expect.objectContaining({
                task_row_id: TASK_A,
                research_project_id: PROJECT_A,
              }),
              options: expect.objectContaining({
                jobId: expect.stringMatching(
                  new RegExp(`^watchdog-task-task-${TASK_A}-`),
                ),
              }),
            }),
          }),
        }),
      );
    });
  });

  describe('Recovery: PDF outbox', () => {
    it('creates a PDF outbox event for stuck pdf_pending report versions', async () => {
      prismaMocks.reportVersion.findMany
        .mockResolvedValueOnce([
          {
            id: VERSION_A,
            researchProjectId: PROJECT_A,
            versionNumber: 3,
          },
        ])
        .mockResolvedValue([]);

      await processWatchdog(mockJob);

      expect(prismaMocks.outboxEvent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            idempotencyKey: expect.stringMatching(
              new RegExp(`^watchdog:pdf:${VERSION_A}:`),
            ),
          },
          create: expect.objectContaining({
            payload: expect.objectContaining({
              queueName: 'pdf-generation',
              jobName: 'generate-pdf',
              data: expect.objectContaining({
                research_project_id: PROJECT_A,
                report_version_id: VERSION_A,
              }),
              options: expect.objectContaining({
                jobId: expect.stringMatching(
                  new RegExp(`^watchdog-pdf-pdf-${PROJECT_A}-v3-`),
                ),
              }),
            }),
          }),
        }),
      );
    });
  });

  describe('Reconciler v2 dry-run', () => {
    it('logs agreement when workflow-led dry-run matches v1 decisions', async () => {
      mockFlags.RECONCILER_V2_DRYRUN = true;
      prismaMocks.researchWorkflow.findMany.mockResolvedValueOnce([]);

      await processWatchdog(mockJob);

      expect(loggerChildMock.debug).toHaveBeenCalledWith(
        '[Step 19] Reconciler v1/v2 agreement on stuck project count',
        expect.objectContaining({ count: 0 }),
      );
    });

    it('records disagreement when workflow-led dry-run would fail different projects', async () => {
      mockFlags.RECONCILER_V2_DRYRUN = true;
      prismaMocks.researchWorkflow.findMany.mockResolvedValueOnce([
        {
          id: 'workflow-1',
          phase: 'processing',
          researchProjectId: PROJECT_A,
          updatedAt: new Date(Date.now() - 60 * 60 * 1000),
        },
      ]);

      await processWatchdog(mockJob);

      expect(loggerChildMock.warn).toHaveBeenCalledWith(
        '[Step 19] Reconciler v1/v2 disagreement detected',
        expect.objectContaining({
          v1StuckProjects: 0,
          v2WouldFail: 1,
        }),
      );
      expect(prismaMocks.researchWorkflow.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: ['workflow-1'] } },
          data: { v2LastEvaluatedAt: expect.any(Date) },
        }),
      );
    });

    it('logs dry-run errors without affecting watchdog completion', async () => {
      mockFlags.RECONCILER_V2_DRYRUN = true;
      prismaMocks.researchWorkflow.findMany.mockRejectedValueOnce(
        new Error('workflow query down'),
      );

      const result = await processWatchdog(mockJob);

      expect(result.stuckProjects).toBe(0);
      expect(loggerChildMock.error).toHaveBeenCalledWith(
        '[Step 19] Reconciler v2 dry-run failed',
        expect.objectContaining({ error: 'workflow query down' }),
      );
    });
  });

  // ─── Guard Behavior ───────────────────────────────────────────────
  describe('Guard behavior', () => {
    it('does not count when transitionProject returns transitioned: false', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      mockProjectFindMany(0, [{ id: PROJECT_A, status: 'queued', updatedAt: staleDate }]);

      stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: false });

      const result = await processWatchdog(mockJob);

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledTimes(1);
      expect(result.stuckProjects).toBe(0);
      expect(result.details).toHaveLength(0);
    });

    it('does not count when transitionReportVersion returns transitioned: false', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      mockVersionFindMany(0, [{ id: VERSION_A, researchProjectId: PROJECT_A, createdAt: staleDate }]);
      stateMachineMocks.transitionReportVersion.mockResolvedValue({ transitioned: false });

      const result = await processWatchdog(mockJob);

      expect(result.stuckReportVersions).toBe(0);
    });
  });

  describe('Failed pipeline observation', () => {
    it('logs each terminal failed project once per worker process', async () => {
      const failedAt = new Date('2026-06-24T10:00:00.000Z');
      prismaMocks.researchProject.findMany.mockImplementation((args: { where?: { status?: string } }) => {
        if (args?.where?.status === 'failed') {
          return Promise.resolve([
            {
              id: PROJECT_A,
              title: 'Stylist App',
              updatedAt: failedAt,
            },
          ]);
        }
        return Promise.resolve([]);
      });

      await processWatchdog(mockJob);
      await processWatchdog(mockJob);

      expect(loggerChildMock.warn).toHaveBeenCalledWith(
        'Watchdog observed failed pipeline',
        expect.objectContaining({
          researchProjectId: PROJECT_A,
          title: 'Stylist App',
        }),
      );
      expect(
        loggerChildMock.warn.mock.calls.filter(
          (call) => call[0] === 'Watchdog observed failed pipeline',
        ),
      ).toHaveLength(1);
    });
  });
});
