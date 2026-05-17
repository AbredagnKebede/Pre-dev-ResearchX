import { Job, Queue } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { createConnection } from '../../../shared/src/redis';
import { metrics } from '../../../shared/src/metrics';
import {
  EmailJobPayloadSchema,
  WeeklyDigestJobPayloadSchema,
} from '../../../shared/src/schemas/job-payload.schemas';
import { QUEUE_NAMES } from '../../../../backend/src/common/queues/queue-names';

type QueueLike = Pick<Queue, 'add'>;

export interface DigestProcessorDeps {
  prisma: PrismaClient;
  emailQueue: QueueLike;
  now?: () => Date;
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

/* istanbul ignore next -- thin BullMQ adapter around the injected processor. */
export async function processWeeklyDigest(job: Job) {
  return processWeeklyDigestWithDeps(job, getDefaultDeps());
}

export async function processWeeklyDigestWithDeps(
  job: Pick<Job, 'data'>,
  deps: DigestProcessorDeps,
) {
  const { userId } = WeeklyDigestJobPayloadSchema.parse(job.data);
  const now = deps.now?.() ?? new Date();
  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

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

  const alerts = (await deps.prisma.monitoringAlert.findMany({
    where,
    include: {
      researchProject: {
        include: {
          owner: true,
        },
      },
    },
    orderBy: {
      createdAt: 'desc',
    },
  })) as AlertWithProject[];

  const alertsByUser = groupAlertsByOwner(alerts);
  let usersProcessed = 0;
  let emailsQueued = 0;

  for (const [ownerId, userAlerts] of alertsByUser.entries()) {
    /* istanbul ignore next -- groupAlertsByOwner only creates groups after pushing an alert. */
    if (userAlerts.length === 0) continue;

    const firstAlert = userAlerts[0];
    /* istanbul ignore next -- guarded by userAlerts.length above. */
    if (!firstAlert) continue;

    const dateRange = `${sevenDaysAgo.toLocaleDateString()} - ${now.toLocaleDateString()}`;
    const payload = EmailJobPayloadSchema.parse({
      job_id: `weekly-digest-${ownerId}-${sevenDaysAgo.toISOString().slice(0, 10)}`,
      type: 'weekly_digest',
      userId: ownerId,
      email: firstAlert.researchProject.owner.email,
      idempotencyKey: `weekly-digest-${ownerId}-${sevenDaysAgo.toISOString().slice(0, 10)}`,
      data: {
        userId: ownerId,
        alertCount: userAlerts.length,
        dateRange,
        projectSummaries: buildProjectSummaries(userAlerts),
      },
    });

    await deps.emailQueue.add('send-email', payload, {
      jobId: payload.idempotencyKey,
      attempts: 5,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 500 },
    });

    usersProcessed++;
    emailsQueued++;
    metrics.increment('weekly_digest_email_queued_total', { ownerId });
  }

  metrics.increment('weekly_digest_completed_total', { usersProcessed, emailsQueued });
  return { usersProcessed, emailsQueued };
}

export function groupAlertsByOwner(alerts: AlertWithProject[]) {
  const alertsByUser = new Map<string, AlertWithProject[]>();

  for (const alert of alerts) {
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
      alerts: projectAlerts.slice(0, 10).map((alert) => ({
        title: alert.title,
        severity: alert.severity,
        type: alert.alertType,
        createdAt: alert.createdAt,
      })),
    };
  });
}
