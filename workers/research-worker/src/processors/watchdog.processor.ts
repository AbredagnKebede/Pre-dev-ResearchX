import { config } from 'dotenv';
import { resolve } from 'path';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { Job } from 'bullmq';
import {
  transitionProject,
  transitionReportVersion,
} from '@workers/shared/state-machine';
import { getWorkerPrisma, getWorkerRedisConnection } from '@workers/shared/dependencies';
import { createLogger } from '@workers/shared/logger';
import { metrics } from '@workers/shared/metrics';
import { publishProgressUpdate } from '@workers/shared/progress';

const prisma = getWorkerPrisma();
const redisConnection = getWorkerRedisConnection();
const logger = createLogger('watchdog-processor');

// Configurable thresholds (minutes) — override via env vars
const STUCK_THRESHOLD_QUEUED_MS =
  parseInt(process.env.WATCHDOG_QUEUED_TIMEOUT_MIN || '10', 10) * 60 * 1000;
const STUCK_THRESHOLD_PROCESSING_MS =
  parseInt(process.env.WATCHDOG_PROCESSING_TIMEOUT_MIN || '30', 10) * 60 * 1000;
const STUCK_THRESHOLD_REFINING_MS =
  parseInt(process.env.WATCHDOG_REFINING_TIMEOUT_MIN || '30', 10) * 60 * 1000;
const STUCK_THRESHOLD_GENERATING_MS =
  parseInt(process.env.WATCHDOG_GENERATING_TIMEOUT_MIN || '30', 10) * 60 * 1000;

interface WatchdogResult {
  stuckProjects: number;
  stuckReportVersions: number;
  details: Array<{
    entityType: string;
    entityId: string;
    previousStatus: string;
    stuckSinceMinutes: number;
  }>;
}

/**
 * Pipeline watchdog — detects and fails stuck entities.
 *
 * Runs every 5 minutes as a repeatable BullMQ job. Catches any failure mode
 * that leaves projects or report versions in intermediate states:
 *   - Redis loss (BullMQ jobs deleted)
 *   - Worker crash without recovery
 *   - Missed synthesis enqueue
 *   - Any unknown edge case
 */
export async function processWatchdog(job: Job): Promise<WatchdogResult> {
  const jobLogger = logger.child({ jobId: String(job.id ?? '') });
  const result: WatchdogResult = {
    stuckProjects: 0,
    stuckReportVersions: 0,
    details: [],
  };

  // ----- Stuck projects -----
  const statusThresholds: Array<{ status: string; thresholdMs: number }> = [
    { status: 'queued', thresholdMs: STUCK_THRESHOLD_QUEUED_MS },
    { status: 'processing', thresholdMs: STUCK_THRESHOLD_PROCESSING_MS },
    { status: 'refining', thresholdMs: STUCK_THRESHOLD_REFINING_MS },
  ];

  for (const { status, thresholdMs } of statusThresholds) {
    const cutoff = new Date(Date.now() - thresholdMs);

    const stuckProjects = await prisma.researchProject.findMany({
      where: {
        status,
        updatedAt: { lt: cutoff },
      },
      select: { id: true, status: true, updatedAt: true },
    });

    for (const project of stuckProjects) {
      const transitioned = await transitionProject(
        prisma,
        project.id,
        status,
        'failed',
        { completedAt: new Date() },
      );

      if (transitioned.transitioned) {
        const stuckMinutes = Math.round(
          (Date.now() - project.updatedAt.getTime()) / 60_000,
        );

        metrics.increment('pipeline_watchdog_detections', { previous_status: status });
        jobLogger.warn('Failed stuck project', {
          researchProjectId: project.id,
          previousStatus: status,
          stuckSinceMinutes: stuckMinutes,
          thresholdMinutes: thresholdMs / 60_000,
        });

        result.stuckProjects++;
        result.details.push({
          entityType: 'project',
          entityId: project.id,
          previousStatus: status,
          stuckSinceMinutes: stuckMinutes,
        });

        // Notify the user via progress channel
        await publishProgressUpdate(prisma, redisConnection, project.id).catch(
          (err) =>
            jobLogger.error('Failed to publish watchdog progress update', {
              researchProjectId: project.id,
              error: err instanceof Error ? err : new Error(String(err)),
            }),
        );
      }
    }
  }

  // ----- Stuck report versions -----
  const generatingCutoff = new Date(Date.now() - STUCK_THRESHOLD_GENERATING_MS);

  const stuckVersions = await prisma.reportVersion.findMany({
    where: {
      status: 'generating',
      createdAt: { lt: generatingCutoff },
    },
    select: { id: true, researchProjectId: true, createdAt: true },
  });

  for (const version of stuckVersions) {
    const transitioned = await transitionReportVersion(
      prisma,
      version.id,
      'generating',
      'failed',
    );

    if (transitioned.transitioned) {
      const stuckMinutes = Math.round(
        (Date.now() - version.createdAt.getTime()) / 60_000,
      );

      metrics.increment('pipeline_watchdog_detections', { previous_status: 'generating' });
      jobLogger.warn('Failed stuck report version', {
        researchProjectId: version.researchProjectId,
        reportVersionId: version.id,
        previousStatus: 'generating',
        stuckSinceMinutes: stuckMinutes,
      });

      result.stuckReportVersions++;
      result.details.push({
        entityType: 'reportVersion',
        entityId: version.id,
        previousStatus: 'generating',
        stuckSinceMinutes: stuckMinutes,
      });
    }
  }

  // ----- Orphan detection: tasks stuck in non-terminal states -----
  const STALE_PENDING_THRESHOLD_MS = 15 * 60 * 1000;
  const STALE_PROCESSING_THRESHOLD_MS = 20 * 60 * 1000;

  const stalePending = await prisma.researchTask.findMany({
    where: {
      status: 'pending',
      createdAt: { lt: new Date(Date.now() - STALE_PENDING_THRESHOLD_MS) },
    },
    select: { id: true, researchProjectId: true },
  });

  const staleProcessing = await prisma.researchTask.findMany({
    where: {
      status: 'processing',
      startedAt: { lt: new Date(Date.now() - STALE_PROCESSING_THRESHOLD_MS) },
    },
    select: { id: true, researchProjectId: true },
  });

  if (stalePending.length > 0 || staleProcessing.length > 0) {
    jobLogger.warn('Orphan tasks detected', {
      stalePending: stalePending.length,
      staleProcessing: staleProcessing.length,
    });
  }

  if (result.stuckProjects > 0 || result.stuckReportVersions > 0) {
    jobLogger.info('Watchdog resolved stuck entities', {
      stuckProjects: result.stuckProjects,
      stuckReportVersions: result.stuckReportVersions,
    });
  }

  return result;
}
