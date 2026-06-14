import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const ownerId = '12121212-1212-4121-8121-121212121212';
const projectId = '34343434-3434-4343-8343-343434343434';
const configId = '56565656-5656-4565-8565-565656565656';
let shouldSkip = false;
const allowIntegrationSkip = process.env.ALLOW_INTEGRATION_SKIP === 'true';

async function ensurePostgres(): Promise<boolean> {
  try {
    await prisma.$connect();
    await prisma.$queryRaw`SELECT 1`;
    const tables = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = 'monitoring_targets'
    `;
    return tables.length === 1;
  } catch {
    return false;
  }
}

async function cleanup(): Promise<void> {
  await prisma.user.deleteMany({ where: { id: ownerId } });
}

function shouldSkipForMissingPostgres(): boolean {
  if (!shouldSkip) return false;
  if (allowIntegrationSkip) {
    console.warn(
      '[monitoring migration] skipped because Postgres/migrations are unavailable'
    );
    return true;
  }
  throw new Error(
    'Postgres with Step 18 migrations is required. Run migrate deploy or set ALLOW_INTEGRATION_SKIP=true intentionally.'
  );
}

async function seedProject(): Promise<void> {
  await cleanup();
  await prisma.user.create({
    data: {
      id: ownerId,
      email: 'migration-owner@example.com',
      status: 'active',
    },
  });
  await prisma.researchProject.create({
    data: {
      id: projectId,
      ownerId,
      title: 'Migration Validation Project',
      description: 'Validates Step 18 migration behavior',
      targetLocations: ['US'],
      constraints: [],
      status: 'completed',
    },
  });
  await prisma.monitoringConfig.create({
    data: {
      id: configId,
      researchProjectId: projectId,
      enabled: true,
      config: {
        competitors: ['https://competitor.example'],
        keywords: ['AI'],
        frequency: 'daily',
      },
    },
  });
}

describe('Step 18 monitoring migration validation', () => {
  beforeAll(async () => {
    shouldSkip = !(await ensurePostgres());
  });

  afterEach(async () => {
    if (!shouldSkip) await cleanup();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('has monitoring target, alert fingerprint, and notification project cascade structures', async () => {
    if (shouldSkipForMissingPostgres()) return;

    const tables = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('monitoring_targets', 'monitoring_alerts', 'notifications')
    `;
    const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN (
          'ux_monitoring_target_config_type_value',
          'ux_monitoring_alert_project_fingerprint',
          'idx_notifications_project'
        )
    `;

    expect(tables.map(row => row.table_name).sort()).toEqual([
      'monitoring_alerts',
      'monitoring_targets',
      'notifications',
    ]);
    expect(indexes.map(row => row.indexname).sort()).toEqual([
      'idx_notifications_project',
      'ux_monitoring_alert_project_fingerprint',
      'ux_monitoring_target_config_type_value',
    ]);
  });

  it('enforces target and alert uniqueness per config/project', async () => {
    if (shouldSkipForMissingPostgres()) return;
    await seedProject();

    await prisma.monitoringTarget.create({
      data: {
        monitoringConfigId: configId,
        researchProjectId: projectId,
        type: 'competitor',
        value: 'https://competitor.example',
        normalizedValue: 'https://competitor.example/',
      },
    });
    await expect(
      prisma.monitoringTarget.create({
        data: {
          monitoringConfigId: configId,
          researchProjectId: projectId,
          type: 'competitor',
          value: 'https://competitor.example',
          normalizedValue: 'https://competitor.example/',
        },
      })
    ).rejects.toMatchObject({ code: 'P2002' });

    await prisma.monitoringAlert.create({
      data: {
        researchProjectId: projectId,
        alertType: 'news',
        title: 'Duplicate fingerprint',
        severity: 'medium',
        fingerprint: 'same-fingerprint',
      },
    });
    await expect(
      prisma.monitoringAlert.create({
        data: {
          researchProjectId: projectId,
          alertType: 'news',
          title: 'Duplicate fingerprint',
          severity: 'medium',
          fingerprint: 'same-fingerprint',
        },
      })
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('cascades project deletion through monitoring config, targets, alerts, and notifications', async () => {
    if (shouldSkipForMissingPostgres()) return;
    await seedProject();
    await prisma.monitoringTarget.create({
      data: {
        monitoringConfigId: configId,
        researchProjectId: projectId,
        type: 'competitor',
        value: 'https://competitor.example',
        normalizedValue: 'https://competitor.example/',
      },
    });
    await prisma.monitoringAlert.create({
      data: {
        researchProjectId: projectId,
        alertType: 'news',
        title: 'Alert',
        severity: 'medium',
        fingerprint: 'cascade-fingerprint',
      },
    });
    await prisma.notification.create({
      data: {
        userId: ownerId,
        researchProjectId: projectId,
        type: 'monitoring_alert',
        title: 'Alert',
        body: 'Body',
      },
    });

    await prisma.researchProject.delete({ where: { id: projectId } });

    await expect(
      prisma.monitoringConfig.findUnique({ where: { id: configId } })
    ).resolves.toBeNull();
    await expect(
      prisma.monitoringTarget.count({ where: { researchProjectId: projectId } })
    ).resolves.toBe(0);
    await expect(
      prisma.monitoringAlert.count({ where: { researchProjectId: projectId } })
    ).resolves.toBe(0);
    await expect(
      prisma.notification.count({ where: { researchProjectId: projectId } })
    ).resolves.toBe(0);
  });
});
