const prismaMocks = {
  researchProject: { findMany: jest.fn() },
  reportVersion: { findMany: jest.fn() },
  researchTask: { findMany: jest.fn() },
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

    prismaMocks.researchProject.findMany.mockResolvedValue([]);
    prismaMocks.reportVersion.findMany.mockResolvedValue([]);
    prismaMocks.researchTask.findMany.mockResolvedValue([]);
    stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: true });
    stateMachineMocks.transitionReportVersion.mockResolvedValue({ transitioned: true });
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

  // ─── Stuck Projects ───────────────────────────────────────────────
  describe('Stuck projects', () => {
    it('detects queued project past threshold and transitions to failed', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([{ id: PROJECT_A, status: 'queued', updatedAt: staleDate }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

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
      const staleDate = new Date(Date.now() - 35 * 60 * 1000);
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: PROJECT_B, status: 'processing', updatedAt: staleDate }])
        .mockResolvedValueOnce([]);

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

    it('detects refining project past threshold', async () => {
      const staleDate = new Date(Date.now() - 35 * 60 * 1000);
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: PROJECT_C, status: 'refining', updatedAt: staleDate }]);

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
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([
          { id: PROJECT_A, status: 'queued', updatedAt: staleDate },
          { id: PROJECT_B, status: 'queued', updatedAt: staleDate },
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      const result = await processWatchdog(mockJob);

      expect(result.stuckProjects).toBe(2);
      expect(result.details).toHaveLength(2);
    });
  });

  // ─── Stuck Report Versions ────────────────────────────────────────
  describe('Stuck report versions', () => {
    it('detects generating version past threshold', async () => {
      const staleDate = new Date(Date.now() - 35 * 60 * 1000);
      prismaMocks.reportVersion.findMany.mockResolvedValue([
        { id: VERSION_A, researchProjectId: PROJECT_A, createdAt: staleDate },
      ]);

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

    it('transitions stuck version to failed', async () => {
      const staleDate = new Date(Date.now() - 35 * 60 * 1000);
      prismaMocks.reportVersion.findMany.mockResolvedValue([
        { id: VERSION_A, researchProjectId: PROJECT_A, createdAt: staleDate },
      ]);

      await processWatchdog(mockJob);

      expect(stateMachineMocks.transitionReportVersion).toHaveBeenCalledWith(
        expect.anything(),
        VERSION_A,
        'generating',
        'failed',
      );
    });
  });

  // ─── Orphan Detection ─────────────────────────────────────────────
  describe('Orphan detection', () => {
    it('detects stale pending tasks and logs warning', async () => {
      prismaMocks.researchTask.findMany
        .mockResolvedValueOnce([{ id: TASK_A, researchProjectId: PROJECT_A }])
        .mockResolvedValueOnce([]);

      await processWatchdog(mockJob);

      expect(loggerChildMock.warn).toHaveBeenCalledWith(
        'Orphan tasks detected',
        expect.objectContaining({ stalePending: 1 }),
      );
    });

    it('detects stale processing tasks and logs warning', async () => {
      prismaMocks.researchTask.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: TASK_B, researchProjectId: PROJECT_A }]);

      await processWatchdog(mockJob);

      expect(loggerChildMock.warn).toHaveBeenCalledWith(
        'Orphan tasks detected',
        expect.objectContaining({ staleProcessing: 1 }),
      );
    });

    it('does not log when no stale tasks', async () => {
      prismaMocks.researchTask.findMany.mockResolvedValue([]);

      await processWatchdog(mockJob);

      const orphanWarnings = loggerChildMock.warn.mock.calls.filter(
        (call) => String(call[0]).includes('Orphan tasks detected'),
      );
      expect(orphanWarnings).toHaveLength(0);
    });
  });

  // ─── Guard Behavior ───────────────────────────────────────────────
  describe('Guard behavior', () => {
    it('does not count when transitionProject returns transitioned: false', async () => {
      const staleDate = new Date(Date.now() - 15 * 60 * 1000);
      prismaMocks.researchProject.findMany
        .mockResolvedValueOnce([{ id: PROJECT_A, status: 'queued', updatedAt: staleDate }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      stateMachineMocks.transitionProject.mockResolvedValue({ transitioned: false });

      const result = await processWatchdog(mockJob);

      expect(stateMachineMocks.transitionProject).toHaveBeenCalledTimes(1);
      expect(result.stuckProjects).toBe(0);
      expect(result.details).toHaveLength(0);
    });

    it('does not count when transitionReportVersion returns transitioned: false', async () => {
      const staleDate = new Date(Date.now() - 35 * 60 * 1000);
      prismaMocks.reportVersion.findMany.mockResolvedValue([
        { id: VERSION_A, researchProjectId: PROJECT_A, createdAt: staleDate },
      ]);
      stateMachineMocks.transitionReportVersion.mockResolvedValue({ transitioned: false });

      const result = await processWatchdog(mockJob);

      expect(result.stuckReportVersions).toBe(0);
    });
  });
});
