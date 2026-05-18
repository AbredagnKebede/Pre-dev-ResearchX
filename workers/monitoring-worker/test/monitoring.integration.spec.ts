import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { PrismaClient } from '@prisma/client';
import { createConnection } from '@workers/shared/redis';
import { QUEUE_NAMES } from '../../../backend/src/common/queues/queue-names';
import { processMonitoringScrapeWithDeps } from '../src/processors/monitoring.processor';

const prisma = new PrismaClient();
const ownerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const projectId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const configId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
let shouldSkip = false;
let redisConnection: IORedis | null = null;
let emailQueue: Queue | null = null;
let monitoringQueue: Queue | null = null;
const allowIntegrationSkip = process.env.ALLOW_INTEGRATION_SKIP === 'true';

async function ensureInfrastructure(): Promise<boolean> {
  try {
    await prisma.$connect();
    await prisma.$queryRaw`SELECT 1`;
    redisConnection = createConnection();
    await redisConnection.ping();
    emailQueue = new Queue(QUEUE_NAMES.NOTIFICATIONS_EMAIL, { connection: redisConnection });
    monitoringQueue = new Queue(QUEUE_NAMES.MONITORING_SCRAPE, { connection: redisConnection });
    await emailQueue.drain(true);
    await monitoringQueue.drain(true);
    return true;
  } catch {
    return false;
  }
}

async function cleanup(): Promise<void> {
  await prisma.user.deleteMany({ where: { id: ownerId } });
  await emailQueue?.drain(true);
  await monitoringQueue?.drain(true);
}

function shouldSkipForMissingInfrastructure(): boolean {
  if (!shouldSkip) return false;
  if (allowIntegrationSkip) {
    console.warn('[monitoring integration] skipped because Postgres/Redis is unavailable');
    return true;
  }
  throw new Error(
    'Postgres/Redis infrastructure is required. Start docker compose or set ALLOW_INTEGRATION_SKIP=true intentionally.',
  );
}

async function seedMonitoring(targets = ['https://competitor.example']) {
  await cleanup();
  await prisma.user.create({
    data: {
      id: ownerId,
      email: 'monitoring-owner@example.com',
      status: 'active',
    },
  });
  await prisma.researchProject.create({
    data: {
      id: projectId,
      ownerId,
      title: 'Monitoring Integration Project',
      description: 'Integration test project',
      industry: 'AI',
      targetLocations: ['US'],
      constraints: [],
      status: 'completed',
      completedAt: new Date(),
    },
  });
  await prisma.monitoringConfig.create({
    data: {
      id: configId,
      researchProjectId: projectId,
      enabled: true,
      config: {
        frequency: 'daily',
        alert_thresholds: { medium: true, high: true, low: false, critical: true },
      },
    },
  });
  for (const value of targets) {
    await prisma.monitoringTarget.create({
      data: {
        monitoringConfigId: configId,
        researchProjectId: projectId,
        type: 'competitor',
        value,
        normalizedValue: `${value}/`,
      },
    });
  }
}

describe('monitoring worker integration', () => {
  beforeAll(async () => {
    shouldSkip = !(await ensureInfrastructure());
  });

  afterEach(async () => {
    if (!shouldSkip) await cleanup();
  });

  afterAll(async () => {
    await emailQueue?.close();
    await monitoringQueue?.close();
    await redisConnection?.quit();
    await prisma.$disconnect();
  });

  it('creates alert, updates target state, creates notification, queues email, and suppresses duplicates', async () => {
    if (shouldSkipForMissingInfrastructure()) return;
    await seedMonitoring();

    const scraperService = {
      scrapeWithCheerio: jest.fn().mockResolvedValue('changed content'),
      scrapeWithPlaywright: jest.fn(),
      detectChanges: jest.fn().mockResolvedValue(true),
      searchNews: jest.fn(),
      checkRegulatoryUpdates: jest.fn(),
    };
    const deps = {
      prisma,
      scraperService,
      emailQueue: emailQueue!,
      monitoringQueue: monitoringQueue!,
    };

    const first = await processMonitoringScrapeWithDeps(
      { id: 'integration-1', data: { researchProjectId: projectId, monitoringConfigId: configId } },
      deps,
    );
    const duplicate = await processMonitoringScrapeWithDeps(
      { id: 'integration-2', data: { researchProjectId: projectId, monitoringConfigId: configId } },
      deps,
    );

    const alerts = await prisma.monitoringAlert.findMany({ where: { researchProjectId: projectId } });
    const notificationCount = await prisma.notification.count({ where: { userId: ownerId } });
    const target = await prisma.monitoringTarget.findFirstOrThrow({
      where: { monitoringConfigId: configId },
    });
    const alert = alerts[0]!;
    const emailJob = await emailQueue!.getJob(`monitoring-alert-${alert.id}`);

    expect(first.alertsGenerated).toBe(1);
    expect(duplicate.alertsGenerated).toBe(0);
    expect(alerts).toHaveLength(1);
    expect(notificationCount).toBe(1);
    expect(target.lastSuccessAt).toBeTruthy();
    expect(target.failureCount).toBe(0);
    expect(emailJob?.name).toBe('send-email');
  });

  it('throws when all targets fail and preserves failure state', async () => {
    if (shouldSkipForMissingInfrastructure()) return;
    await seedMonitoring(['https://broken.example']);

    await expect(
      processMonitoringScrapeWithDeps(
        { id: 'integration-fail', data: { researchProjectId: projectId, monitoringConfigId: configId } },
        {
          prisma,
          scraperService: {
            scrapeWithCheerio: jest.fn().mockRejectedValue(new Error('network blocked')),
            scrapeWithPlaywright: jest.fn().mockRejectedValue(new Error('network blocked')),
            detectChanges: jest.fn(),
            searchNews: jest.fn(),
            checkRegulatoryUpdates: jest.fn(),
          },
          emailQueue: emailQueue!,
          monitoringQueue: monitoringQueue!,
        },
      ),
    ).rejects.toThrow('All monitoring targets failed');

    const target = await prisma.monitoringTarget.findFirstOrThrow({
      where: { monitoringConfigId: configId },
    });
    expect(target.lastFailureAt).toBeTruthy();
    expect(target.failureCount).toBe(1);
  });
});
