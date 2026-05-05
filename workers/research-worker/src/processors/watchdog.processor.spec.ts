const prismaMocks = {
  researchProject: { findMany: jest.fn() },
  reportVersion: { findMany: jest.fn() },
  researchTask: { findMany: jest.fn() },
};

const synthesisQueueMock = { add: jest.fn().mockResolvedValue(undefined) };
const tasksQueueMock = { add: jest.fn().mockResolvedValue(undefined) };
const pdfQueueMock = { add: jest.fn().mockResolvedValue(undefined) };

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
};

jest.mock('@workers/shared/logger', () => ({
  createLogger: jest.fn(() => ({
    child: jest.fn(() => loggerChildMock),
  })),
}));

jest.mock('@workers/shared/metrics', () => ({
  metrics: {
    increment: jest.fn(),
    observe: jest.fn(),
  },
}));

const stateMachineMocks = {
  transitionProject: jest.fn().mockResolvedValue({ transitioned: true }),
  transitionReportVersion: jest.fn().mockResolvedValue({ transitioned: true }),
};
jest.mock('@workers/shared/state-machine', () => stateMachineMocks);

jest.mock('@workers/shared/progress', () => ({
  publishProgressUpdate: jest.fn().mockResolvedValue(undefined),
}));

let queueCallCount = 0;
jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => {
    queueCallCount++;
    if (queueCallCount === 1) return synthesisQueueMock;
    if (queueCallCount === 2) return tasksQueueMock;
    return pdfQueueMock;
  }),
}));

import { processWatchdog } from './watchdog.processor';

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

    // Default: all findMany calls return empty (no stuck/orphan entities)
    // The watchdog runs multiple passes — each uses mockResolvedValue (not Once) as default.
    prismaMocks.researchProject.findMany.mockResolvedValue([]);
    prismaMocks.reportVersion.findMany.mockResolvedValue([]);
    prismaMocks.researchTask.findMany.mockResolvedValue([]);
    stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: true });
    stateMachineMocks.transitionReportVersion.mockResolvedValue({ transitioned: true });
    synthesisQueueMock.add.mockResolvedValue(undefined);
    tasksQueueMock.add.mockResolvedValue(undefined);
    pdfQueueMock.add.mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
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
   *   1. S2 recovery: researchProject.findMany({status:'processing'})  <-- returns []
   *   2. S3 recovery: researchTask.findMany({status:'pending', currentJobId:null}) <-- returns []
   *   3. PDF recovery: reportVersion.findMany({status:'pdf_pending'}) <-- returns []
   *   4. Stuck project loops (5 statuses): researchProject.findMany × 5
   *   5. Stuck version loops (2 statuses): reportVersion.findMany × 2
   *   6. Orphan detection: researchTask.findMany × 2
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
      // call 0 = S2 recovery (processing projects)
      // calls 1..5 = stuck project loops
      const result = callIdx === statusIndex + 1 ? matchedRows : [];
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
      // Call 0 = S2 recovery (processing projects), Call 1 = queued stuck loop
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([]) // S2 recovery — no processing projects
        .mockResolvedValueOnce([
          { id: PROJECT_A, status: 'queued', updatedAt: staleDate },
          { id: PROJECT_B, status: 'queued', updatedAt: staleDate },
        ]) // queued stuck loop
        .mockResolvedValue([]); // rest return empty

      const result = await processWatchdog(mockJob);

      expect(result.stuckProjects).toBe(2);
      expect(result.details).toHaveLength(2);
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

      expect(synthesisQueueMock.add).toHaveBeenCalledWith(
        'synthesize-report',
        expect.objectContaining({ research_project_id: PROJECT_A }),
        expect.objectContaining({ jobId: `synthesis-${PROJECT_A}` }),
      );
      expect(result.recovered).toBeGreaterThanOrEqual(1);
    });

    it('does not enqueue synthesis when tasks still in-flight', async () => {
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([{ id: PROJECT_A, status: 'processing' }])
        .mockResolvedValue([]);
      prismaMocks.researchTask.findMany
        .mockResolvedValueOnce([
          { id: 'task-1', status: 'completed' },
          { id: 'task-2', status: 'processing' }, // still running
        ])
        .mockResolvedValue([]);

      await processWatchdog(mockJob);

      expect(synthesisQueueMock.add).not.toHaveBeenCalled();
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

      expect(tasksQueueMock.add).toHaveBeenCalledWith(
        'process-task',
        expect.objectContaining({
          task_row_id: TASK_A,
          research_project_id: PROJECT_A,
        }),
        expect.objectContaining({ jobId: `task-${TASK_A}` }),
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
});
