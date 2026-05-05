import type { Job } from 'bullmq';

const prismaMocks = {
  researchProject: { findMany: jest.fn() },
};

jest.mock('@workers/shared/dependencies', () => ({
  getWorkerPrisma: jest.fn(() => prismaMocks),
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

import { createBudgetSweeperProcessor } from './budget-sweeper.processor';

const PROJECT_A = 'a1111111-1111-1111-1111-111111111111';
const PROJECT_B = 'b2222222-2222-2222-2222-222222222222';
const PROJECT_C = 'c3333333-3333-3333-3333-333333333333';

function makeJob(): Job {
  return { id: 'sweep-1', name: 'sweep-budget', data: {} } as unknown as Job;
}

function makeBudgetService(impl: jest.Mock<Promise<number>, [string]>) {
  return {
    sweepProject: impl,
  } as unknown as Parameters<typeof createBudgetSweeperProcessor>[0];
}

describe('budgetSweeperProcessor', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    prismaMocks.researchProject.findMany.mockResolvedValue([
      { id: PROJECT_A },
      { id: PROJECT_B },
      { id: PROJECT_C },
    ]);
  });

  describe('Project selection', () => {
    it('scopes the scan to recently-active, non-terminal projects only', async () => {
      const sweepProject = jest.fn().mockResolvedValue(0);
      const processor = createBudgetSweeperProcessor(makeBudgetService(sweepProject));

      await processor(makeJob());

      const findArgs = prismaMocks.researchProject.findMany.mock.calls[0]![0];
      expect(findArgs).toMatchObject({
        where: expect.objectContaining({
          updatedAt: expect.objectContaining({ gte: expect.any(Date) }),
          status: { notIn: ['failed', 'completed'] },
        }),
        select: { id: true },
      });
    });

    it('uses BUDGET_SWEEP_LOOKBACK_HOURS to compute the cutoff', async () => {
      const ORIGINAL = process.env.BUDGET_SWEEP_LOOKBACK_HOURS;
      process.env.BUDGET_SWEEP_LOOKBACK_HOURS = '6';
      jest.resetModules();
      const { createBudgetSweeperProcessor: rebuilt } = await import('./budget-sweeper.processor');

      try {
        const sweep = jest.fn().mockResolvedValue(0);
        const processor = rebuilt(makeBudgetService(sweep));
        const before = Date.now();
        await processor(makeJob());

        const findArgs = prismaMocks.researchProject.findMany.mock.calls[0]![0];
        const cutoff = findArgs.where.updatedAt.gte as Date;
        const expectedMin = before - 6 * 60 * 60 * 1000 - 1000;
        const expectedMax = before - 6 * 60 * 60 * 1000 + 1000;
        expect(cutoff.getTime()).toBeGreaterThanOrEqual(expectedMin);
        expect(cutoff.getTime()).toBeLessThanOrEqual(expectedMax);
      } finally {
        if (ORIGINAL === undefined) {
          delete process.env.BUDGET_SWEEP_LOOKBACK_HOURS;
        } else {
          process.env.BUDGET_SWEEP_LOOKBACK_HOURS = ORIGINAL;
        }
      }
    });
  });

  describe('Sweep execution', () => {
    it('invokes sweepProject once per active project', async () => {
      const sweep = jest.fn().mockResolvedValue(0);
      const processor = createBudgetSweeperProcessor(makeBudgetService(sweep));

      const result = await processor(makeJob());

      expect(sweep).toHaveBeenCalledTimes(3);
      expect(sweep).toHaveBeenNthCalledWith(1, PROJECT_A);
      expect(sweep).toHaveBeenNthCalledWith(2, PROJECT_B);
      expect(sweep).toHaveBeenNthCalledWith(3, PROJECT_C);
      expect(result).toEqual({ projectsScanned: 3, reservationsRefunded: 0 });
    });

    it('aggregates refund counts across all swept projects', async () => {
      const sweep = jest
        .fn()
        .mockResolvedValueOnce(2)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(5);
      const processor = createBudgetSweeperProcessor(makeBudgetService(sweep));

      const result = await processor(makeJob());

      expect(result).toEqual({ projectsScanned: 3, reservationsRefunded: 7 });
    });

    it('returns zero counts when no active projects exist', async () => {
      prismaMocks.researchProject.findMany.mockResolvedValue([]);
      const sweep = jest.fn().mockResolvedValue(0);
      const processor = createBudgetSweeperProcessor(makeBudgetService(sweep));

      const result = await processor(makeJob());

      expect(sweep).not.toHaveBeenCalled();
      expect(result).toEqual({ projectsScanned: 0, reservationsRefunded: 0 });
    });
  });

  describe('Resilience', () => {
    it('does not abort the sweep when one project throws', async () => {
      // Critical: the sweeper is best-effort. A single failed project must
      // not orphan reservations on every later project in the same tick.
      const sweep = jest
        .fn()
        .mockResolvedValueOnce(1)
        .mockRejectedValueOnce(new Error('Redis hiccup on project B'))
        .mockResolvedValueOnce(3);
      const processor = createBudgetSweeperProcessor(makeBudgetService(sweep));

      const result = await processor(makeJob());

      expect(sweep).toHaveBeenCalledTimes(3);
      expect(result).toEqual({ projectsScanned: 3, reservationsRefunded: 4 });
      expect(loggerChildMock.warn).toHaveBeenCalledWith(
        'Sweeper failed for project',
        expect.objectContaining({ projectId: PROJECT_B }),
      );
    });

    it('still returns a structured result when every project fails', async () => {
      const sweep = jest.fn().mockRejectedValue(new Error('Redis down'));
      const processor = createBudgetSweeperProcessor(makeBudgetService(sweep));

      const result = await processor(makeJob());

      expect(result).toEqual({ projectsScanned: 3, reservationsRefunded: 0 });
      expect(loggerChildMock.warn).toHaveBeenCalledTimes(3);
    });
  });

  describe('Metrics', () => {
    it('always emits the runs counter, even on a no-op tick', async () => {
      const sweep = jest.fn().mockResolvedValue(0);
      const processor = createBudgetSweeperProcessor(makeBudgetService(sweep));

      await processor(makeJob());

      expect(incrementMock).toHaveBeenCalledWith('budget_sweeper_runs_total', {});
    });

    it('emits the refunded counter only when refunds occurred (avoids 0-value spam)', async () => {
      const sweep = jest.fn().mockResolvedValue(0);
      const processor = createBudgetSweeperProcessor(makeBudgetService(sweep));

      await processor(makeJob());

      const calls = incrementMock.mock.calls.map((c) => c[0]);
      expect(calls).not.toContain('budget_sweeper_refunded_total');
    });

    it('emits the refunded counter with the aggregate count when refunds occurred', async () => {
      const sweep = jest
        .fn()
        .mockResolvedValueOnce(2)
        .mockResolvedValueOnce(3)
        .mockResolvedValueOnce(0);
      const processor = createBudgetSweeperProcessor(makeBudgetService(sweep));

      await processor(makeJob());

      expect(incrementMock).toHaveBeenCalledWith('budget_sweeper_refunded_total', {}, 5);
    });
  });
});
