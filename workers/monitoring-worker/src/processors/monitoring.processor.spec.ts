import {
  closeDefaultDeps,
  hashValue,
  newsArticleToAlert,
  processMonitoringScrapeWithDeps,
  processTarget,
  regulatoryUpdateToAlert,
  resolveThresholds,
  MonitoringProcessorDeps,
  MonitoringTarget,
} from './monitoring.processor';
import { metrics } from '@workers/shared/metrics';

const makeTarget = (overrides: Partial<MonitoringTarget> = {}): MonitoringTarget => ({
  id: 'target-1',
  type: 'competitor',
  value: 'https://competitor.example',
  normalizedValue: 'https://competitor.example/',
  lastContentHash: null,
  ...overrides,
});

function makeDeps(overrides: Partial<MonitoringProcessorDeps> = {}): MonitoringProcessorDeps {
  const prisma = {
    monitoringConfig: {
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    monitoringTarget: {
      findMany: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    monitoringAlert: {
      create: jest.fn(),
      findFirstOrThrow: jest.fn(),
    },
    notification: {
      create: jest.fn().mockResolvedValue({}),
    },
  };
  const scraperService = {
    scrapeWithCheerio: jest.fn(),
    scrapeWithPlaywright: jest.fn(),
    detectChanges: jest.fn(),
    searchNews: jest.fn(),
    checkRegulatoryUpdates: jest.fn(),
  };

  return {
    prisma: prisma as any,
    scraperService,
    emailQueue: { add: jest.fn().mockResolvedValue({ id: 'email-job' }) } as any,
    monitoringQueue: { add: jest.fn().mockResolvedValue({ id: 'next-job' }) } as any,
    ...overrides,
  };
}

const makeJob = (data: Record<string, unknown> = {}) =>
  ({
    id: 'job-1',
    data: {
      researchProjectId: '11111111-1111-4111-8111-111111111111',
      monitoringConfigId: '22222222-2222-4222-8222-222222222222',
      ...data,
    },
  }) as any;

const makeConfig = (overrides: Record<string, unknown> = {}) => ({
  id: '22222222-2222-4222-8222-222222222222',
  researchProjectId: '11111111-1111-4111-8111-111111111111',
  enabled: true,
  config: {
    frequency: 'daily',
    alert_thresholds: { medium: true, high: true, low: false },
  },
  researchProject: {
    ownerId: '33333333-3333-4333-8333-333333333333',
    title: 'Step 18 Project',
    owner: { email: 'owner@example.com' },
  },
  ...overrides,
});

describe('monitoring processor helpers', () => {
  beforeEach(() => {
    metrics.reset();
  });

  it('resolves default alert thresholds conservatively', () => {
    expect(resolveThresholds()).toEqual({
      low: false,
      medium: true,
      high: true,
      critical: true,
    });
    expect(resolveThresholds({ low: true, high: false })).toMatchObject({
      low: true,
      high: false,
      medium: true,
    });
  });

  it('creates competitor alerts only when content changes', async () => {
    const deps = makeDeps();
    deps.scraperService.scrapeWithCheerio = jest.fn().mockResolvedValue('new content');
    deps.scraperService.detectChanges = jest.fn().mockResolvedValue(true);

    const changed = await processTarget(makeTarget(), deps.scraperService);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({
      alertType: 'competitor_update',
      severity: 'medium',
      metadata: { contentHash: hashValue('new content') },
    });

    deps.scraperService.detectChanges = jest.fn().mockResolvedValue(false);
    await expect(processTarget(makeTarget(), deps.scraperService)).resolves.toEqual([]);
  });

  it('falls back to Playwright when Cheerio scraping fails', async () => {
    const deps = makeDeps();
    deps.scraperService.scrapeWithCheerio = jest.fn().mockRejectedValue(new Error('static failed'));
    deps.scraperService.scrapeWithPlaywright = jest.fn().mockResolvedValue('dynamic content');
    deps.scraperService.detectChanges = jest.fn().mockResolvedValue(true);

    await processTarget(makeTarget(), deps.scraperService);

    expect(deps.scraperService.scrapeWithPlaywright).toHaveBeenCalledWith(
      'https://competitor.example',
    );
  });

  it('maps news and regulatory items to deterministic fingerprints', () => {
    const news = newsArticleToAlert(makeTarget({ type: 'news_keyword', value: 'AI' }), {
      title: 'AI funding',
      url: 'https://news.example/a',
      publishedAt: new Date('2026-05-17T00:00:00Z'),
      source: 'Test News',
    });
    const regulatory = regulatoryUpdateToAlert(
      makeTarget({ type: 'regulatory_jurisdiction', value: 'EU' }),
      {
        title: 'New rule',
        url: 'https://reg.example/r',
        publishedAt: new Date('2026-05-17T00:00:00Z'),
        jurisdiction: 'EU',
      },
    );

    expect(news.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(regulatory).toMatchObject({ alertType: 'regulatory', severity: 'high' });
  });

  it('rejects unsupported target types', async () => {
    const deps = makeDeps();

    await expect(
      processTarget(makeTarget({ type: 'unsupported' }), deps.scraperService),
    ).rejects.toThrow('Unsupported monitoring target type');
  });
});

describe('processMonitoringScrapeWithDeps', () => {
  beforeEach(() => {
    metrics.reset();
    jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('creates alerts, notification, email job, target state, and next scrape schedule', async () => {
    const deps = makeDeps();
    deps.prisma.monitoringConfig.findUnique = jest
      .fn()
      .mockResolvedValueOnce(makeConfig())
      .mockResolvedValueOnce({ enabled: true });
    deps.prisma.monitoringTarget.findMany = jest.fn().mockResolvedValue([makeTarget()]);
    deps.scraperService.scrapeWithCheerio = jest.fn().mockResolvedValue('new content');
    deps.scraperService.detectChanges = jest.fn().mockResolvedValue(true);
    deps.prisma.monitoringAlert.create = jest.fn().mockResolvedValue({
      id: 'alert-1',
      alertType: 'competitor_update',
      title: 'Competitor website updated',
      description: 'changed',
      severity: 'medium',
      sourceUrl: 'https://competitor.example',
      researchProjectId: '11111111-1111-4111-8111-111111111111',
    });

    const result = await processMonitoringScrapeWithDeps(makeJob(), deps);

    expect(result).toMatchObject({
      alertsGenerated: 1,
      emailsQueued: 1,
      targetsAttempted: 1,
      targetsSucceeded: 1,
      targetsFailed: 0,
    });
    expect(deps.prisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ type: 'monitoring_alert' }),
      }),
    );
    expect(deps.emailQueue.add).toHaveBeenCalledWith(
      'send-email',
      expect.objectContaining({ type: 'monitoring_alert', email: 'owner@example.com' }),
      expect.objectContaining({ jobId: 'monitoring-alert-alert-1' }),
    );
    expect(deps.monitoringQueue.add).toHaveBeenCalledWith(
      'scrape-monitoring',
      expect.objectContaining({ monitoringConfigId: '22222222-2222-4222-8222-222222222222' }),
      expect.objectContaining({ delay: 24 * 60 * 60 * 1000 }),
    );
  });

  it('suppresses duplicate alerts and does not queue duplicate notifications or emails', async () => {
    const deps = makeDeps();
    deps.prisma.monitoringConfig.findUnique = jest
      .fn()
      .mockResolvedValueOnce(makeConfig())
      .mockResolvedValueOnce({ enabled: true });
    deps.prisma.monitoringTarget.findMany = jest.fn().mockResolvedValue([makeTarget()]);
    deps.scraperService.scrapeWithCheerio = jest.fn().mockResolvedValue('new content');
    deps.scraperService.detectChanges = jest.fn().mockResolvedValue(true);
    deps.prisma.monitoringAlert.create = jest.fn().mockRejectedValue({ code: 'P2002' });
    deps.prisma.monitoringAlert.findFirstOrThrow = jest.fn().mockResolvedValue({
      id: 'alert-existing',
      researchProjectId: '11111111-1111-4111-8111-111111111111',
    });

    const result = await processMonitoringScrapeWithDeps(makeJob(), deps);

    expect(result.alertsGenerated).toBe(0);
    expect(deps.prisma.notification.create).not.toHaveBeenCalled();
    expect(deps.emailQueue.add).not.toHaveBeenCalled();
  });

  it('records target failure when alert creation fails for a non-duplicate database error', async () => {
    const deps = makeDeps();
    deps.prisma.monitoringConfig.findUnique = jest.fn().mockResolvedValue(makeConfig());
    deps.prisma.monitoringTarget.findMany = jest.fn().mockResolvedValue([makeTarget()]);
    deps.scraperService.scrapeWithCheerio = jest.fn().mockResolvedValue('new content');
    deps.scraperService.detectChanges = jest.fn().mockResolvedValue(true);
    deps.prisma.monitoringAlert.create = jest.fn().mockRejectedValue(new Error('db down'));

    await expect(processMonitoringScrapeWithDeps(makeJob(), deps)).rejects.toThrow(
      'All monitoring targets failed',
    );

    expect(deps.prisma.monitoringTarget.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lastError: 'db down' }),
      }),
    );
  });

  it('does not queue email when the severity threshold is disabled', async () => {
    const deps = makeDeps();
    deps.prisma.monitoringConfig.findUnique = jest
      .fn()
      .mockResolvedValueOnce(
        makeConfig({ config: { frequency: 'weekly', alert_thresholds: { low: false } } }),
      )
      .mockResolvedValueOnce({ enabled: true });
    deps.prisma.monitoringTarget.findMany = jest.fn().mockResolvedValue([
      makeTarget({ type: 'news_keyword', value: 'AI', normalizedValue: 'ai' }),
    ]);
    deps.scraperService.searchNews = jest.fn().mockResolvedValue([
      {
        title: 'AI news',
        url: 'https://news.example/a',
        publishedAt: new Date('2026-05-17T00:00:00Z'),
        source: 'News',
      },
    ]);
    deps.prisma.monitoringAlert.create = jest.fn().mockResolvedValue({
      id: 'alert-1',
      alertType: 'news',
      title: 'AI news',
      description: 'news',
      severity: 'low',
      sourceUrl: 'https://news.example/a',
      researchProjectId: '11111111-1111-4111-8111-111111111111',
    });

    const result = await processMonitoringScrapeWithDeps(makeJob(), deps);

    expect(result.alertsGenerated).toBe(1);
    expect(result.emailsQueued).toBe(0);
    expect(deps.emailQueue.add).not.toHaveBeenCalled();
    expect(deps.monitoringQueue.add).toHaveBeenCalledWith(
      'scrape-monitoring',
      expect.any(Object),
      expect.objectContaining({ delay: 7 * 24 * 60 * 60 * 1000 }),
    );
  });

  it('fails visibly when all targets fail and does not mark config success', async () => {
    const deps = makeDeps();
    deps.prisma.monitoringConfig.findUnique = jest.fn().mockResolvedValue(makeConfig());
    deps.prisma.monitoringTarget.findMany = jest.fn().mockResolvedValue([makeTarget()]);
    deps.scraperService.scrapeWithCheerio = jest.fn().mockRejectedValue(new Error('blocked'));
    deps.scraperService.scrapeWithPlaywright = jest.fn().mockRejectedValue(new Error('blocked'));

    await expect(processMonitoringScrapeWithDeps(makeJob(), deps)).rejects.toThrow(
      'All monitoring targets failed',
    );

    expect(deps.prisma.monitoringTarget.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          failureCount: { increment: 1 },
          lastError: 'blocked',
        }),
      }),
    );
    expect(deps.prisma.monitoringConfig.update).not.toHaveBeenCalled();
    expect(deps.monitoringQueue.add).not.toHaveBeenCalled();
  });

  it('records non-Error target failures and still uses a stable missing job id fallback', async () => {
    const deps = makeDeps();
    deps.prisma.monitoringConfig.findUnique = jest.fn().mockResolvedValue(makeConfig());
    deps.prisma.monitoringTarget.findMany = jest.fn().mockResolvedValue([makeTarget()]);
    deps.scraperService.scrapeWithCheerio = jest.fn().mockRejectedValue('static blocked');
    deps.scraperService.scrapeWithPlaywright = jest.fn().mockRejectedValue('dynamic blocked');

    await expect(
      processMonitoringScrapeWithDeps({ data: makeJob().data } as any, deps),
    ).rejects.toThrow('All monitoring targets failed');

    expect(deps.prisma.monitoringTarget.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          lastError: 'dynamic blocked',
        }),
      }),
    );
  });

  it('returns early for disabled configs and rejects mismatched payloads', async () => {
    const deps = makeDeps();
    deps.prisma.monitoringConfig.findUnique = jest
      .fn()
      .mockResolvedValueOnce(makeConfig({ enabled: false }))
      .mockResolvedValueOnce(makeConfig({ researchProjectId: 'other-project' }));

    await expect(processMonitoringScrapeWithDeps(makeJob(), deps)).resolves.toEqual({
      alertsGenerated: 0,
      emailsQueued: 0,
    });
    await expect(processMonitoringScrapeWithDeps(makeJob(), deps)).rejects.toThrow(
      'payload does not match',
    );
  });

  it('returns early when the config is missing and rejects configs without project relation', async () => {
    const deps = makeDeps();
    deps.prisma.monitoringConfig.findUnique = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeConfig({ researchProject: undefined }));

    await expect(processMonitoringScrapeWithDeps(makeJob(), deps)).resolves.toEqual({
      alertsGenerated: 0,
      emailsQueued: 0,
    });
    await expect(processMonitoringScrapeWithDeps(makeJob(), deps)).rejects.toThrow(
      'missing its research project relation',
    );
  });

  it('rejects malformed ID-only payloads before DB access', async () => {
    const deps = makeDeps();

    await expect(
      processMonitoringScrapeWithDeps({ id: 'job', data: { researchProjectId: 'bad' } } as any, deps),
    ).rejects.toThrow();
    expect(deps.prisma.monitoringConfig.findUnique).not.toHaveBeenCalled();
  });

  it('does not reschedule when config is disabled after processing', async () => {
    const deps = makeDeps();
    deps.prisma.monitoringConfig.findUnique = jest
      .fn()
      .mockResolvedValueOnce(makeConfig({ config: { frequency: 'monthly' } }))
      .mockResolvedValueOnce({ enabled: false });
    deps.prisma.monitoringTarget.findMany = jest.fn().mockResolvedValue([
      makeTarget({ type: 'regulatory_jurisdiction', value: 'EU', normalizedValue: 'eu' }),
    ]);
    deps.scraperService.checkRegulatoryUpdates = jest.fn().mockResolvedValue([]);

    await processMonitoringScrapeWithDeps(makeJob(), deps);

    expect(deps.prisma.monitoringTarget.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ failureCount: 0 }) }),
    );
    expect(deps.monitoringQueue.add).not.toHaveBeenCalled();
  });

  it('falls back to daily scheduling delay for unknown persisted frequency values', async () => {
    const deps = makeDeps();
    deps.prisma.monitoringConfig.findUnique = jest
      .fn()
      .mockResolvedValueOnce(makeConfig({ config: { frequency: 'hourly' } }))
      .mockResolvedValueOnce({ enabled: true });
    deps.prisma.monitoringTarget.findMany = jest.fn().mockResolvedValue([
      makeTarget({ type: 'regulatory_jurisdiction', value: 'EU', normalizedValue: 'eu' }),
    ]);
    deps.scraperService.checkRegulatoryUpdates = jest.fn().mockResolvedValue([]);

    await processMonitoringScrapeWithDeps(makeJob(), deps);

    expect(deps.monitoringQueue.add).toHaveBeenCalledWith(
      'scrape-monitoring',
      expect.any(Object),
      expect.objectContaining({ delay: 24 * 60 * 60 * 1000 }),
    );
  });
});

describe('closeDefaultDeps', () => {
  it('resolves without error when no default deps were ever created', async () => {
    await expect(closeDefaultDeps()).resolves.toBeUndefined();
  });
});
