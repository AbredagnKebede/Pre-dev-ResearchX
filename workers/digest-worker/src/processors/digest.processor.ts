import { Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';
import { createConnection } from '@workers/shared/redis';
import { QUEUE_NAMES } from '../../../../backend/src/common/queues/queue-names';

const prisma = new PrismaClient();
const redisConnection = createConnection();
const emailQueue = new Queue(QUEUE_NAMES.NOTIFICATIONS_EMAIL, {
  connection: redisConnection,
});

type DigestJobData = {
  userId?: string | null;
};

export async function processWeeklyDigest(job: Job<DigestJobData>) {
  const { userId } = job.data;

  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

  const where: any = {
    createdAt: { gte: sevenDaysAgo },
    OR: [{ isRead: false }, { severity: { in: ['high', 'critical'] } }],
  };

  if (userId) {
    const projects = await prisma.researchProject.findMany({
      where: { ownerId: userId },
      select: { id: true },
    });
    where.researchProjectId = { in: projects.map((p) => p.id) };
  }

  const alerts = await prisma.monitoringAlert.findMany({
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
  });

  const alertsByUser = new Map<string, Array<typeof alerts[0]>>();

  for (const alert of alerts) {
    const userEmail = alert.researchProject.owner.email;
    if (!alertsByUser.has(userEmail)) {
      alertsByUser.set(userEmail, []);
    }
    alertsByUser.get(userEmail)!.push(alert);
  }

  let usersProcessed = 0;
  let emailsQueued = 0;

  for (const [userEmail, userAlerts] of alertsByUser.entries()) {
    if (userAlerts.length === 0) {
      continue;
    }

    const alertsByProject = new Map<string, typeof userAlerts>();

    for (const alert of userAlerts) {
      const projectId = alert.researchProjectId;
      if (!alertsByProject.has(projectId)) {
        alertsByProject.set(projectId, []);
      }
      alertsByProject.get(projectId)!.push(alert);
    }

    const projectSummaries = Array.from(alertsByProject.entries()).map(
      ([projectId, projectAlerts]) => {
        const project = projectAlerts[0]?.researchProject;
        if (!project) {
          throw new Error(`No project found for alerts with projectId: ${projectId}`);
        }
        const unreadCount = projectAlerts.filter((a) => !a.isRead).length;
        const criticalCount = projectAlerts.filter((a) =>
          ['high', 'critical'].includes(a.severity),
        ).length;

        return {
          projectTitle: project.title,
          projectId,
          totalAlerts: projectAlerts.length,
          unreadCount,
          criticalCount,
          alerts: projectAlerts.slice(0, 10).map((a) => ({
            title: a.title,
            severity: a.severity,
            type: a.alertType,
            createdAt: a.createdAt,
          })),
        };
      },
    );

    const dateRange = `${sevenDaysAgo.toLocaleDateString()} - ${new Date().toLocaleDateString()}`;
    const subject = `Weekly Research Monitoring Digest - ${dateRange}`;

    const body = `
      <h2>Weekly Research Monitoring Digest</h2>
      <p>Date Range: ${dateRange}</p>
      
      ${projectSummaries
        .map(
          (summary) => `
        <h3>${summary.projectTitle}</h3>
        <p><strong>Total Alerts:</strong> ${summary.totalAlerts} (${summary.unreadCount} unread, ${summary.criticalCount} critical)</p>
        <ul>
          ${summary.alerts
            .map(
              (alert) => `
            <li>
              <strong>[${alert.severity.toUpperCase()}]</strong> ${alert.title}
              <br><small>${alert.type} - ${new Date(alert.createdAt).toLocaleDateString()}</small>
            </li>
          `,
            )
            .join('')}
        </ul>
      `,
        )
        .join('<hr>')}
      
      <p><a href="${process.env.FRONTEND_URL || 'http://localhost:3000'}/monitoring">View all alerts</a></p>
    `;

    const firstAlert = userAlerts[0];
    if (!firstAlert) continue;
    await emailQueue.add('send-email', {
      type: 'weekly_digest',
      to: userEmail,
      subject,
      body,
      data: {
        userId: firstAlert.researchProject.ownerId,
        alertCount: userAlerts.length,
      },
    });

    usersProcessed++;
    emailsQueued++;
  }

  return { usersProcessed, emailsQueued };
}
