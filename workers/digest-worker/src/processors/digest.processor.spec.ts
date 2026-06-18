import {
  buildProjectSummaries,
  closeDefaultDeps,
  groupAlertsByOwner,
  processWeeklyDigestWithDeps,
} from './digest.processor';
import { DigestProcessorDeps } from './digest.processor';
import { metrics } from '../../../shared/src/metrics';

const OWNER_ONE = '11111111-1111-4111-8111-111111111111';
const OWNER_TWO = '22222222-2222-4222-8222-222222222222';

const alert = (overrides: Record<string, unknown> = {}) => ({
  id: 'alert-1',
  researchProjectId: 'project-1',
  alertType: 'news',
  title: 'Market update',
  severity: 'high',
  isRead: false,
  createdAt: new Date('2026-05-16T00:00:00Z'),
  researchProject: {
    id: 'project-1',
    title: 'AI Market',
    ownerId: OWNER_ONE,
    owner: { email: 'owner@example.com' },
  },
  ...overrides,
});

function makeDeps(alerts: any[] = []): DigestProcessorDeps {
  return {
    now: () => new Date('2026-05-17T00:00:00Z'),
    prisma: {
      researchProject: {
        findMany: jest.fn().mockResolvedValue([{ id: 'project-1' }]),
      },
      monitoringAlert: {
        findMany: jest.fn().mockResolvedValue(alerts),
      },
    } as any,
    emailQueue: { add: jest.fn().mockResolvedValue({ id: 'email-job' }) } as any,
  };
}

describe('digest helpers', () => {
  it('groups alerts by stable owner id instead of mutable email', () => {
    const grouped = groupAlertsByOwner([
      alert({ researchProject: { ...alert().researchProject, ownerId: OWNER_ONE } }),
      alert({
        id: 'alert-2',
        researchProject: {
          ...alert().researchProject,
          ownerId: OWNER_ONE,
          owner: { email: 'changed@example.com' },
        },
      }),
      alert({
        id: 'alert-3',
        researchProject: { ...alert().researchProject, ownerId: OWNER_TWO },
      }),
    ] as any);

    expect(grouped.get(OWNER_ONE)).toHaveLength(2);
    expect(grouped.get(OWNER_TWO)).toHaveLength(1);
  });

  it('builds per-project summaries with high priority and top alert previews', () => {
    const summaries = buildProjectSummaries([
      alert({ id: 'alert-1', title: 'Critical', severity: 'critical', isRead: false }),
      alert({ id: 'alert-2', title: 'Read low', severity: 'low', isRead: true }),
    ] as any);

    expect(summaries).toEqual([
      expect.objectContaining({
        projectTitle: 'AI Market',
        totalAlerts: 2,
        unreadCount: 1,
        criticalCount: 1,
        alerts: expect.arrayContaining([
          expect.objectContaining({ title: 'Critical', severity: 'critical' }),
        ]),
      }),
    ]);
  });

  it('throws if an alert row is missing its project relation', () => {
    expect(() =>
      buildProjectSummaries([
        {
          ...alert(),
          researchProject: undefined,
        } as any,
      ]),
    ).toThrow('No project found');
  });
});

describe('processWeeklyDigestWithDeps', () => {
  beforeEach(() => {
    metrics.reset();
  });

  it('filters by owner projects when userId is provided and queues a typed digest email', async () => {
    const deps = makeDeps([alert()]);
    const ownerId = OWNER_ONE;

    const result = await processWeeklyDigestWithDeps(
      {
        data: {
          job_id: 'digest-job',
          userId: ownerId,
        },
      } as any,
      deps,
    );

    expect(deps.prisma.researchProject.findMany).toHaveBeenCalledWith({
      where: { ownerId },
      select: { id: true },
    });
    expect(deps.prisma.monitoringAlert.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          researchProjectId: { in: ['project-1'] },
          OR: [{ isRead: false }, { severity: { in: ['high', 'critical'] } }],
        }),
      }),
    );
    expect(deps.emailQueue.add).toHaveBeenCalledWith(
      'send-email',
      expect.objectContaining({
        type: 'weekly_digest',
        email: 'owner@example.com',
        idempotencyKey: `weekly-digest-${OWNER_ONE}-2026-05-10`,
        data: expect.objectContaining({ alertCount: 1 }),
      }),
      expect.objectContaining({ jobId: `weekly-digest-${OWNER_ONE}-2026-05-10` }),
    );
    expect(result).toEqual({ usersProcessed: 1, emailsQueued: 1 });
  });

  it('queues one digest for each owner when no user filter is provided', async () => {
    const deps = makeDeps([
      alert(),
      alert({
        id: 'alert-2',
        researchProjectId: 'project-2',
        researchProject: {
          id: 'project-2',
          title: 'Second Project',
          ownerId: OWNER_TWO,
          owner: { email: 'owner-two@example.com' },
        },
      }),
    ]);

    const result = await processWeeklyDigestWithDeps(
      { data: { job_id: 'digest-all' } } as any,
      deps,
    );

    expect(deps.prisma.researchProject.findMany).not.toHaveBeenCalled();
    expect(deps.emailQueue.add).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ usersProcessed: 2, emailsQueued: 2 });
  });

  it('uses the current clock when no test clock is injected', async () => {
    const deps = makeDeps([alert()]);
    delete deps.now;

    const result = await processWeeklyDigestWithDeps(
      { data: { job_id: 'digest-current-clock' } } as any,
      deps,
    );

    expect(result).toEqual({ usersProcessed: 1, emailsQueued: 1 });
    expect(deps.emailQueue.add).toHaveBeenCalled();
  });

  it('rejects malformed digest payloads before querying', async () => {
    const deps = makeDeps([]);

    await expect(processWeeklyDigestWithDeps({ data: { userId: 'not-a-uuid' } } as any, deps)).rejects.toThrow();
    expect(deps.prisma.monitoringAlert.findMany).not.toHaveBeenCalled();
  });

  it('does not queue email when there are no eligible alerts', async () => {
    const deps = makeDeps([]);

    await expect(
      processWeeklyDigestWithDeps({ data: { job_id: 'digest-job' } } as any, deps),
    ).resolves.toEqual({ usersProcessed: 0, emailsQueued: 0 });

    expect(deps.emailQueue.add).not.toHaveBeenCalled();
  });

  it('emits a truncation counter (not a silent drop) when the alert cap is hit', async () => {
    const deps = makeDeps([
      alert(),
      alert({
        id: 'alert-2',
        researchProjectId: 'project-2',
        researchProject: {
          id: 'project-2',
          title: 'Second Project',
          ownerId: OWNER_TWO,
          owner: { email: 'owner-two@example.com' },
        },
      }),
    ]);
    deps.maxAlerts = 1;

    await processWeeklyDigestWithDeps({ data: { job_id: 'digest-all' } } as any, deps);

    // take == maxAlerts is forwarded to Prisma, and the cap-hit metric fires.
    expect(deps.prisma.monitoringAlert.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 1 }),
    );
    expect(metrics.toPrometheus()).toContain('weekly_digest_alerts_truncated_total 1');
  });

  it('reads the alert cap from DIGEST_MAX_ALERTS when no override is provided', async () => {
    const deps = makeDeps([alert()]);
    const previous = process.env.DIGEST_MAX_ALERTS;
    process.env.DIGEST_MAX_ALERTS = '250';

    try {
      await processWeeklyDigestWithDeps({ data: { job_id: 'digest-all' } } as any, deps);
      expect(deps.prisma.monitoringAlert.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 250 }),
      );
    } finally {
      if (previous === undefined) delete process.env.DIGEST_MAX_ALERTS;
      else process.env.DIGEST_MAX_ALERTS = previous;
    }
  });

  it('skips an owner with an invalid email instead of failing the whole run', async () => {
    const deps = makeDeps([
      alert({
        researchProject: {
          ...alert().researchProject,
          owner: { email: 'not-an-email' },
        },
      }),
    ]);

    const result = await processWeeklyDigestWithDeps(
      { data: { job_id: 'digest-all' } } as any,
      deps,
    );

    expect(result).toEqual({ usersProcessed: 0, emailsQueued: 0 });
    expect(deps.emailQueue.add).not.toHaveBeenCalled();
    expect(metrics.toPrometheus()).toContain('weekly_digest_owner_skipped_total 1');
  });

  it('isolates a transient enqueue failure to one owner and re-throws so the job retries', async () => {
    const deps = makeDeps([
      alert(),
      alert({
        id: 'alert-2',
        researchProjectId: 'project-2',
        researchProject: {
          id: 'project-2',
          title: 'Second Project',
          ownerId: OWNER_TWO,
          owner: { email: 'owner-two@example.com' },
        },
      }),
    ]);
    deps.emailQueue.add = jest
      .fn()
      .mockRejectedValueOnce(new Error('redis unavailable'))
      .mockResolvedValueOnce({ id: 'email-job' });

    await expect(
      processWeeklyDigestWithDeps({ data: { job_id: 'digest-all' } } as any, deps),
    ).rejects.toThrow('transient enqueue failure');

    // The second owner is still attempted despite the first owner's failure.
    expect(deps.emailQueue.add).toHaveBeenCalledTimes(2);
    expect(metrics.toPrometheus()).toContain('weekly_digest_email_failed_total 1');
  });

  it('treats a non-Error rejection as transient and re-throws', async () => {
    const deps = makeDeps([alert()]);
    deps.emailQueue.add = jest.fn().mockRejectedValue('socket hang up');

    await expect(
      processWeeklyDigestWithDeps({ data: { job_id: 'digest-all' } } as any, deps),
    ).rejects.toThrow('transient enqueue failure');
    expect(metrics.toPrometheus()).toContain('weekly_digest_email_failed_total 1');
  });
});

describe('closeDefaultDeps', () => {
  it('resolves without error when no default deps were ever created', async () => {
    await expect(closeDefaultDeps()).resolves.toBeUndefined();
  });
});
