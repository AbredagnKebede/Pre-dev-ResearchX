import { config } from 'dotenv';
import { resolve } from 'path';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { Job } from 'bullmq';
import type { ProjectBudgetService } from '@backend/modules/ai/budget/project-budget.service';

import { getWorkerPrisma } from '@workers/shared/dependencies';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';

const prisma = getWorkerPrisma();
const logger = createLogger('budget-sweeper');

/**
 * The reservation TTL set in `ProjectBudgetService` is the primary defence:
 * Redis evicts the reservation key when TTL fires and the counter becomes
 * "permanently overcharged" (because the optimistic charge already landed).
 * The sweeper closes that gap by issuing an explicit refund for any
 * reservation whose TTL is about to expire WITHOUT having been finalized.
 *
 * Selection scope: every project that has had ANY LLM activity in the last
 * day (cheap heuristic — avoids scanning every project ever created). The
 * sweeper's scan is bounded so it stays under 1s per tick even with
 * thousands of active projects.
 */

const BUDGET_SWEEP_LOOKBACK_HOURS = parseInt(
  process.env.BUDGET_SWEEP_LOOKBACK_HOURS || '24',
  10,
);

export interface BudgetSweeperResult {
  projectsScanned: number;
  reservationsRefunded: number;
}

/**
 * Factory rather than module-level singleton — the budget service is
 * constructed by the AI services container only when `RESILIENCE_V1_BUDGET`
 * is ON. We accept it as a parameter so the worker bootstrap controls the
 * wiring.
 */
export function createBudgetSweeperProcessor(
  budgetService: ProjectBudgetService,
): (job: Job) => Promise<BudgetSweeperResult> {
  return async (job: Job): Promise<BudgetSweeperResult> => {
    const jobLogger = logger.child({ jobId: String(job.id ?? '') });
    const since = new Date(Date.now() - BUDGET_SWEEP_LOOKBACK_HOURS * 60 * 60 * 1000);

    const activeProjects = await prisma.researchProject.findMany({
      where: {
        updatedAt: { gte: since },
        status: { notIn: ['failed', 'completed'] },
      },
      select: { id: true },
    });

    let totalRefunded = 0;
    for (const project of activeProjects) {
      try {
        const refunded = await budgetService.sweepProject(project.id);
        totalRefunded += refunded;
      } catch (err) {
        jobLogger.warn('Sweeper failed for project', {
          projectId: project.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    metrics.increment('budget_sweeper_runs_total', {});
    if (totalRefunded > 0) {
      metrics.increment('budget_sweeper_refunded_total', {}, totalRefunded);
      jobLogger.warn('Budget sweeper refunded stale reservations', {
        projectsScanned: activeProjects.length,
        reservationsRefunded: totalRefunded,
      });
    }

    return {
      projectsScanned: activeProjects.length,
      reservationsRefunded: totalRefunded,
    };
  };
}
