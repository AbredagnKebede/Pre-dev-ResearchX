import { config } from 'dotenv';
import { resolve } from 'path';

const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}

import { Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import {
  transitionProject,
  transitionReportVersion,
} from '@workers/shared/state-machine';
import { createConnection } from '@workers/shared/redis';
import { publishProgressUpdate } from '@workers/shared/progress';

const prisma = new PrismaClient();
const redisConnection = createConnection();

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
export async function processWatchdog(_job: Job): Promise<WatchdogResult> {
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

        console.warn(
          `[Watchdog] Failed stuck project ${project.id}: ` +
          `status='${status}' for ${stuckMinutes} min (threshold: ${thresholdMs / 60_000} min)`,
        );

        result.stuckProjects++;
        result.details.push({
          entityType: 'project',
          entityId: project.id,
          previousStatus: status,
          stuckSinceMinutes: stuckMinutes,
        });

        // Notify the user via progress channel
        await publishProgressUpdate(prisma, redisConnection, project.id).catch(
          (err) => console.error(`[Watchdog] Failed to publish progress for ${project.id}:`, err),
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

      console.warn(
        `[Watchdog] Failed stuck report version ${version.id} ` +
        `(project ${version.researchProjectId}): generating for ${stuckMinutes} min`,
      );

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
    console.warn(
      `[Watchdog] Orphan tasks detected: ${stalePending.length} stale pending, ` +
      `${staleProcessing.length} stale processing`,
    );
  }

  if (result.stuckProjects > 0 || result.stuckReportVersions > 0) {
    console.log(
      `[Watchdog] Resolved ${result.stuckProjects} stuck projects, ` +
      `${result.stuckReportVersions} stuck report versions`,
    );
  }

  return result;
}
