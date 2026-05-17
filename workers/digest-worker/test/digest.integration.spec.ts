import { PrismaClient } from '@prisma/client';
import { processWeeklyDigestWithDeps } from '../src/processors/digest.processor';

const prisma = new PrismaClient();
const ownerOne = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const ownerTwo = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const projectOne = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const projectTwo = '99999999-9999-4999-8999-999999999999';
let shouldSkip = false;
const allowIntegrationSkip = process.env.ALLOW_INTEGRATION_SKIP === 'true';

async function ensurePostgres(): Promise<boolean> {
  try {
    await prisma.$connect();
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

async function cleanup(): Promise<void> {
  await prisma.user.deleteMany({ where: { id: { in: [ownerOne, ownerTwo] } } });
}

function shouldSkipForMissingInfrastructure(): boolean {
  if (!shouldSkip) return false;
  if (allowIntegrationSkip) {
    console.warn('[digest integration] skipped because Postgres is unavailable');
    return true;
  }
  throw new Error(
    'Postgres infrastructure is required. Start docker compose or set ALLOW_INTEGRATION_SKIP=true intentionally.',
  );
}

async function seedDigestData(): Promise<void> {
  await cleanup();
  await prisma.user.createMany({
    data: [
      { id: ownerOne, email: 'owner-one@example.com', status: 'active' },
      { id: ownerTwo, email: 'owner-two@example.com', status: 'active' },
    ],
  });
  await prisma.researchProject.createMany({
    data: [
      {
        id: projectOne,
        ownerId: ownerOne,
        title: 'Owner One Project',
        description: 'Project one',
        targetLocations: ['US'],
        constraints: [],
        status: 'completed',
      },
      {
        id: projectTwo,
        ownerId: ownerTwo,
        title: 'Owner Two Project',
        description: 'Project two',
        targetLocations: ['EU'],
        constraints: [],
        status: 'completed',
      },
    ],
  });
  await prisma.monitoringAlert.createMany({
    data: [
      {
        researchProjectId: projectOne,
        alertType: 'news',
        title: 'Unread news',
        description: 'Unread alert',
        severity: 'low',
        fingerprint: 'owner-one-low',
        isRead: false,
      },
      {
        researchProjectId: projectOne,
        alertType: 'regulatory',
        title: 'Read high',
        description: 'High priority alert',
        severity: 'high',
        fingerprint: 'owner-one-high',
        isRead: true,
      },
      {
        researchProjectId: projectTwo,
        alertType: 'news',
        title: 'Other owner',
        description: 'Other owner alert',
        severity: 'critical',
        fingerprint: 'owner-two-critical',
        isRead: false,
      },
    ],
  });
}

describe('digest worker integration', () => {
  beforeAll(async () => {
    shouldSkip = !(await ensurePostgres());
  });

  afterEach(async () => {
    if (!shouldSkip) await cleanup();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('uses the actual Prisma query shape and groups digest payloads per owner', async () => {
    if (shouldSkipForMissingInfrastructure()) return;
    await seedDigestData();
    const add = jest.fn().mockResolvedValue({ id: 'email-job' });

    const result = await processWeeklyDigestWithDeps(
      { data: { job_id: 'digest-all' } } as any,
      {
        prisma,
        emailQueue: { add } as any,
        now: () => new Date('2026-05-17T00:00:00Z'),
      },
    );

    expect(result).toEqual({ usersProcessed: 2, emailsQueued: 2 });
    expect(add).toHaveBeenCalledWith(
      'send-email',
      expect.objectContaining({
        email: 'owner-one@example.com',
        data: expect.objectContaining({
          alertCount: 2,
          projectSummaries: [
            expect.objectContaining({
              projectTitle: 'Owner One Project',
              unreadCount: 1,
              criticalCount: 1,
            }),
          ],
        }),
      }),
      expect.any(Object),
    );
  });
});
