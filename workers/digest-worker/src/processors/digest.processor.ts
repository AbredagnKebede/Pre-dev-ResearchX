import { PrismaClient } from '@prisma/client';
import { Job, Queue } from 'bullmq';

import { QUEUE_NAMES } from '../../../../backend/src/common/queues/queue-names';
import { createLogger } from '../../../shared/src/logger';
import { metrics } from '../../../shared/src/metrics';
import { createConnection } from '../../../shared/src/redis';
import {
  EmailJobPayloadSchema,
  WeeklyDigestJobPayloadSchema,
} from '../../../shared/src/schemas/job-payload.schemas';

type QueueLike = Pick<Queue, 'add'>;

const logger = createLogger('digest-worker');

/**
 * Upper bound on alerts pulled into a single digest run.
 *
 * The weekly scheduler enqueues a single `{ userId: null }` job, so this
 * processor fans out across EVERY user's eligible alerts at once. Without a cap
 * an unbounded `findMany` could load the entire platform's recent alerts into
 * memory and OOM the worker. The cap bounds peak memory; when it is hit we emit
 * a counter + warning (W1) so the degradation is observable rather than silent.
 * Removing the cap entirely wants a `monitoring_alerts(created_at)` index plus
 * per-owner batching — see README "Error Behavior".
 */
const DEFAULT_MAX_ALERTS = 10_000;

export interface DigestProcessorDeps {
  prisma: PrismaClient;
  emailQueue: QueueLike;
  now?: () => Date;
  /** Test/operational override for the per-run alert cap; falls back to env then {@link DEFAULT_MAX_ALERTS}. */
  maxAlerts?: number;
}

type AlertWithProject = {
  id: string;
  researchProjectId: string;
  alertType: string;
  title: string;
  severity: string;
  isRead: boolean;
  createdAt: Date;
  researchProject: {
    id: string;
    title: string;
    ownerId: string;
    owner: { email: string };
  };
};

let defaultDeps: DigestProcessorDeps | null = null;

/* istanbul ignore next -- bootstrap wiring is verified by typecheck/build; processor behavior is tested via injected dependencies. */
function getDefaultDeps(): DigestProcessorDeps {
  if (!defaultDeps) {
    const redisConnection = createConnection();
    defaultDeps = {
      prisma: new PrismaClient(),
      emailQueue: new Queue(QUEUE_NAMES.NOTIFICATIONS_EMAIL, {
        connection: redisConnection,
      }),
    };
  }

  return defaultDeps;
}

/**
 * Release the lazily-created production clients (Prisma + email Queue).
 *
 * Invoked from the worker's graceful-shutdown path (W4) so SIGTERM/SIGINT does
 * not leak connections. Safe to call when no default deps were ever created.
 */
export async function closeDefaultDeps(): Promise<void> {
  const deps = defaultDeps;
  if (!deps) return;

  /* istanbul ignore next -- only the lazily-created production clients reach here; unit tests inject their own deps and never populate defaultDeps. */
  defaultDeps = null;
  /* istanbul ignore next */
  const closable = deps.emailQueue as Partial<Queue>;
  /* istanbul ignore next */
  await Promise.allSettled([
    deps.prisma.$disconnect(),
    typeof closable.close === 'function' ? closable.close() : Promise.resolve(),
  ]);
}

/* istanbul ignore next -- thin BullMQ adapter around the injected processor. */
export async function processWeeklyDigest(job: Job) {
  return processWeeklyDigestWithDeps(job, getDefaultDeps());
}

function resolveMaxAlerts(explicit?: number): number {
  if (typeof explicit === 'number' && explicit > 0) {
    return Math.floor(explicit);
  }
  const raw = Number(process.env.DIGEST_MAX_ALERTS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_MAX_ALERTS;
}

/** UTC `YYYY-MM-DD`. Deterministic regardless of server locale/timezone (W6). */
function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Distinguishes failures that will recur identically on every retry (so the job
 * should NOT be failed/retried over them) from transient ones that warrant a
 * retry. Zod payload/email validation and a missing project relation are
 * deterministic data defects — retrying cannot fix them, so the affected owner
 * is skipped and surfaced via a counter instead of wedging the whole job.
 */
function isPermanentDataError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'ZodError' || error.message.includes('No project found');
}

export async function processWeeklyDigestWithDeps(
  job: Pick<Job, 'data'>,
  deps: DigestProcessorDeps,
) {
  const { userId } = WeeklyDigestJobPayloadSchema.parse(job.data);
  const now = deps.now?.() ?? new Date();

  // Window math is done in UTC so it agrees with the UTC idempotency key below;
  // a local-time computation would drift by a day near midnight in non-UTC
  // deployments (W6).
  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setUTCDate(sevenDaysAgo.getUTCDate() - 7);

  const where: Record<string, unknown> = {
    createdAt: { gte: sevenDaysAgo },
    OR: [{ isRead: false }, { severity: { in: ['high', 'critical'] } }],
  };

  if (userId) {
    const projects = await deps.prisma.researchProject.findMany({
      where: { ownerId: userId },
      select: { id: true },
    });
    where.researchProjectId = { in: projects.map((p) => p.id) };
  }

  const maxAlerts = resolveMaxAlerts(deps.maxAlerts);
  const alerts = (await deps.prisma.monitoringAlert.findMany({
    where,
    include: {
      researchProject: {
        include: {
          owner: true,
        },
      },
    },
    // `id` is the deterministic tiebreaker so truncation at the cap is stable
    // across retries rather than arbitrarily reordering ties.
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: maxAlerts,
  })) as AlertWithProject[];

  if (alerts.length >= maxAlerts) {
    metrics.increment('weekly_digest_alerts_truncated_total');
    logger.warn('Weekly digest hit the alert cap; some alerts excluded from this run', {
      maxAlerts,
      userId: userId ?? null,
    });
  }

  const alertsByUser = groupAlertsByOwner(alerts);
  let usersProcessed = 0;
  let emailsQueued = 0;
  const transientFailures: string[] = [];

  for (const [ownerId, userAlerts] of alertsByUser.entries()) {
    /* istanbul ignore next -- groupAlertsByOwner only creates a group after pushing an alert. */
    if (userAlerts.length === 0) continue;

    const firstAlert = userAlerts[0];
    /* istanbul ignore next -- guarded by userAlerts.length above. */
    if (!firstAlert) continue;

    // Each owner is isolated: a single bad email or transient enqueue failure
    // must not abort digests for every other owner in the run (W2).
    try {
      const windowKey = formatUtcDate(sevenDaysAgo);
      const idempotencyKey = `weekly-digest-${ownerId}-${windowKey}`;
      const payload = EmailJobPayloadSchema.parse({
        job_id: idempotencyKey,
        type: 'weekly_digest',
        userId: ownerId,
        email: firstAlert.researchProject.owner.email,
        idempotencyKey,
        data: {
          userId: ownerId,
          alertCount: userAlerts.length,
          dateRange: `${windowKey} - ${formatUtcDate(now)}`,
          projectSummaries: buildProjectSummaries(userAlerts),
        },
      });

      await deps.emailQueue.add('send-email', payload, {
        // jobId == idempotencyKey makes retries safe: an owner already enqueued
        // this run is deduped by BullMQ, so re-throwing on partial failure
        // cannot double-send.
        jobId: payload.idempotencyKey,
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 500 },
      });

      usersProcessed++;
      emailsQueued++;
      metrics.increment('weekly_digest_emails_queued_total');
    } catch (error) {
      if (isPermanentDataError(error)) {
        metrics.increment('weekly_digest_owner_skipped_total');
        logger.warn('Skipping owner digest due to invalid data; a retry would not help', {
          ownerId,
          reason: error instanceof Error ? error.message : String(error),
        });
        continue;
      }

      metrics.increment('weekly_digest_email_failed_total');
      logger.error('Failed to enqueue owner digest email; job will be retried', {
        ownerId,
        error: error instanceof Error ? error.message : String(error),
      });
      transientFailures.push(ownerId);
    }
  }

  metrics.increment('weekly_digest_runs_total');

  if (transientFailures.length > 0) {
    // Surface the failure so BullMQ retries the run (and ultimately dead-letters
    // it if the transient condition persists). No silent partial success.
    throw new Error(
      `Weekly digest finished with ${transientFailures.length} transient enqueue failure(s); job will be retried`,
    );
  }

  return { usersProcessed, emailsQueued };
}

export function groupAlertsByOwner(alerts: AlertWithProject[]) {
  const alertsByUser = new Map<string, AlertWithProject[]>();

  for (const alert of alerts) {
    // Group by the immutable owner id, never by email (which can change and is
    // not a stable identity).
    const ownerId = alert.researchProject.ownerId;
    if (!alertsByUser.has(ownerId)) {
      alertsByUser.set(ownerId, []);
    }
    alertsByUser.get(ownerId)!.push(alert);
  }

  return alertsByUser;
}

export function buildProjectSummaries(userAlerts: AlertWithProject[]) {
  const alertsByProject = new Map<string, AlertWithProject[]>();

  for (const alert of userAlerts) {
    const projectId = alert.researchProjectId;
    if (!alertsByProject.has(projectId)) {
      alertsByProject.set(projectId, []);
    }
    alertsByProject.get(projectId)!.push(alert);
  }

  return Array.from(alertsByProject.entries()).map(([projectId, projectAlerts]) => {
    const project = projectAlerts[0]?.researchProject;
    if (!project) {
      throw new Error(`No project found for alerts with projectId: ${projectId}`);
    }

    const unreadCount = projectAlerts.filter((alert) => !alert.isRead).length;
    const criticalCount = projectAlerts.filter((alert) =>
      ['high', 'critical'].includes(alert.severity),
    ).length;

    return {
      projectTitle: project.title,
      projectId,
      totalAlerts: projectAlerts.length,
      unreadCount,
      criticalCount,
      // Preview is capped at 10 so a noisy project cannot bloat the email payload.
      alerts: projectAlerts.slice(0, 10).map((alert) => ({
        title: alert.title,
        severity: alert.severity,
        type: alert.alertType,
        createdAt: alert.createdAt,
      })),
    };
  });
}
