import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MonitoringService } from './monitoring.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { MonitoringQueue } from '../../../common/queues/monitoring.queue';
import { RbacService } from '../../collaboration/services/rbac.service';
import { BillingService } from '../../billing/services/billing.service';
import {
  MonitoringConfigDto,
  MonitoringFrequency,
  MonitoringSeverity,
} from '../dto/monitoring.dto';

// Partial configs are intentional here: these tests exercise the service's
// defaulting/sanitization of incomplete input that has already passed DTO
// validation at the controller boundary.
const asConfig = (partial: Partial<MonitoringConfigDto>): MonitoringConfigDto =>
  partial as MonitoringConfigDto;

type TxMock = {
  monitoringConfig: { upsert: jest.Mock; update: jest.Mock };
  monitoringTarget: { updateMany: jest.Mock; upsert: jest.Mock };
};

// Surfaces the private helper exercised directly without leaking `any`.
type MonitoringServiceInternals = {
  syncTargets(
    tx: TxMock,
    monitoringConfigId: string,
    researchProjectId: string,
    targets: Array<{ type: string; value: string; normalizedValue: string }>
  ): Promise<void>;
};

describe('MonitoringService', () => {
  const tx: TxMock = {
    monitoringConfig: {
      upsert: jest.fn(),
      update: jest.fn(),
    },
    monitoringTarget: {
      updateMany: jest.fn(),
      upsert: jest.fn(),
    },
  };
  const prisma = {
    $transaction: jest.fn((callback: (client: TxMock) => unknown) =>
      callback(tx)
    ),
    researchProject: {
      findUnique: jest.fn(),
    },
    monitoringConfig: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    monitoringAlert: {
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
  };
  const monitoringQueue = {
    monitoringQueue: {
      add: jest.fn(),
      getJobs: jest.fn().mockResolvedValue([]),
    },
  };
  const rbacService = {
    checkMinimumRole: jest.fn(),
  };
  const billingService = {
    getUserTier: jest.fn(),
  };

  let service: MonitoringService;
  const internals = () => service as unknown as MonitoringServiceInternals;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new MonitoringService(
      prisma as unknown as PrismaService,
      monitoringQueue as unknown as MonitoringQueue,
      rbacService as unknown as RbacService,
      billingService as unknown as BillingService
    );
    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'project-1',
      ownerId: 'owner-1',
    });
    billingService.getUserTier.mockResolvedValue({
      tier: 'premium',
      limits: { monitoring: true },
    });
    tx.monitoringConfig.upsert.mockResolvedValue({
      id: 'config-1',
      researchProjectId: 'project-1',
      enabled: true,
    });
  });

  it('enables monitoring with owner entitlement and queues an ID-only scrape job', async () => {
    await service.enableMonitoring('project-1', 'editor-1', {
      competitors: ['https://example.com'],
      keywords: ['AI compliance'],
      regulatory_jurisdictions: [],
      alert_thresholds: { medium: true, high: true },
      frequency: MonitoringFrequency.DAILY,
    });

    expect(rbacService.checkMinimumRole).toHaveBeenCalledWith(
      'project-1',
      'editor-1',
      'editor'
    );
    expect(billingService.getUserTier).toHaveBeenCalledWith('owner-1');
    expect(tx.monitoringTarget.upsert).toHaveBeenCalledTimes(2);
    expect(monitoringQueue.monitoringQueue.add).toHaveBeenCalledWith(
      'scrape-monitoring',
      { researchProjectId: 'project-1', monitoringConfigId: 'config-1' },
      expect.objectContaining({ delay: 0 })
    );
  });

  it('sanitizes duplicate whitespace, strips URL search/hash, and applies default thresholds', async () => {
    await service.enableMonitoring(
      'project-1',
      'editor-1',
      asConfig({
        competitors: [' https://Example.com/path/?utm=1#frag '],
        keywords: [' AI compliance ', 'AI compliance', ''],
        regulatory_jurisdictions: [' EU ', 'EU', ''],
      })
    );

    expect(tx.monitoringConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          config: expect.objectContaining({
            competitors: ['https://Example.com/path/?utm=1#frag'],
            keywords: ['AI compliance'],
            regulatory_jurisdictions: ['EU'],
            alert_thresholds: {
              low: false,
              medium: true,
              high: true,
              critical: true,
            },
            frequency: MonitoringFrequency.DAILY,
          }),
        }),
      })
    );
    expect(tx.monitoringTarget.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          type: 'competitor',
          normalizedValue: 'https://example.com/path',
        }),
      })
    );
  });

  it('handles sparse config objects by applying collection defaults', async () => {
    await service.enableMonitoring(
      'project-1',
      'editor-1',
      asConfig({
        keywords: ['AI'],
      })
    );

    expect(tx.monitoringConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          config: expect.objectContaining({
            competitors: [],
            keywords: ['AI'],
            regulatory_jurisdictions: [],
            frequency: MonitoringFrequency.DAILY,
          }),
        }),
      })
    );
  });

  it('rejects projects whose owner tier does not include monitoring', async () => {
    billingService.getUserTier.mockResolvedValueOnce({
      tier: 'basic',
      limits: { monitoring: false },
    });

    await expect(
      service.enableMonitoring('project-1', 'editor-1', {
        competitors: ['https://example.com'],
        keywords: [],
        regulatory_jurisdictions: [],
        alert_thresholds: {},
        frequency: MonitoringFrequency.DAILY,
      })
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects missing research projects before writing monitoring config', async () => {
    prisma.researchProject.findUnique.mockResolvedValueOnce(null);

    await expect(
      service.enableMonitoring('missing-project', 'editor-1', {
        competitors: ['https://example.com'],
        keywords: [],
        regulatory_jurisdictions: [],
        alert_thresholds: {},
        frequency: MonitoringFrequency.DAILY,
      })
    ).rejects.toThrow('Research project not found');

    expect(tx.monitoringConfig.upsert).not.toHaveBeenCalled();
  });

  it('rejects empty monitoring target sets before queueing jobs', async () => {
    await expect(
      service.enableMonitoring('project-1', 'editor-1', {
        competitors: [],
        keywords: [],
        regulatory_jurisdictions: [],
        alert_thresholds: {},
        frequency: MonitoringFrequency.DAILY,
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(monitoringQueue.monitoringQueue.add).not.toHaveBeenCalled();
  });

  it('rejects duplicate targets after normalization and supports jurisdiction targets', async () => {
    await expect(
      service.enableMonitoring('project-1', 'editor-1', {
        competitors: ['https://example.com', 'https://example.com/'],
        keywords: [],
        regulatory_jurisdictions: [],
        alert_thresholds: {},
        frequency: MonitoringFrequency.DAILY,
      })
    ).rejects.toThrow('Monitoring targets must be unique');

    jest.clearAllMocks();
    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'project-1',
      ownerId: 'owner-1',
    });
    billingService.getUserTier.mockResolvedValue({
      tier: 'premium',
      limits: { monitoring: true },
    });
    tx.monitoringConfig.upsert.mockResolvedValue({
      id: 'config-1',
      researchProjectId: 'project-1',
      enabled: true,
    });

    await service.enableMonitoring('project-1', 'editor-1', {
      competitors: [],
      keywords: [],
      regulatory_jurisdictions: ['European Union'],
      alert_thresholds: {},
      frequency: MonitoringFrequency.MONTHLY,
    });

    expect(tx.monitoringTarget.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          type: 'regulatory_jurisdiction',
          normalizedValue: 'european union',
        }),
      })
    );
  });

  it('updates preferences transactionally and refreshes queued scrape jobs', async () => {
    prisma.monitoringConfig.findUnique.mockResolvedValue({
      id: 'config-1',
      researchProjectId: 'project-1',
      enabled: true,
      config: {
        competitors: ['https://old.example.com'],
        keywords: [],
        regulatory_jurisdictions: [],
        alert_thresholds: { medium: true },
        frequency: 'daily',
        last_scrape_at: '2026-05-17T00:00:00.000Z',
      },
    });
    tx.monitoringConfig.update.mockResolvedValue({
      id: 'config-1',
      researchProjectId: 'project-1',
      enabled: true,
    });

    await service.updatePreferences('project-1', 'editor-1', {
      keywords: ['AI regulation'],
      frequency: MonitoringFrequency.WEEKLY,
    });

    expect(tx.monitoringConfig.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { researchProjectId: 'project-1' },
      })
    );
    expect(tx.monitoringTarget.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ type: 'news_keyword' }),
      })
    );
    expect(monitoringQueue.monitoringQueue.add).toHaveBeenCalledWith(
      'scrape-monitoring',
      { researchProjectId: 'project-1', monitoringConfigId: 'config-1' },
      expect.objectContaining({ delay: 0 })
    );
  });

  it('updates disabled configs without requeueing a scrape', async () => {
    prisma.monitoringConfig.findUnique.mockResolvedValue({
      id: 'config-1',
      researchProjectId: 'project-1',
      enabled: false,
      config: {
        competitors: ['https://old.example.com'],
        keywords: [],
        regulatory_jurisdictions: [],
        alert_thresholds: { low: true },
        frequency: 'daily',
      },
    });
    tx.monitoringConfig.update.mockResolvedValue({
      id: 'config-1',
      researchProjectId: 'project-1',
      enabled: false,
    });

    await service.updatePreferences('project-1', 'editor-1', {
      competitors: ['https://new.example.com'],
    });

    expect(monitoringQueue.monitoringQueue.add).not.toHaveBeenCalled();
  });

  it('merges preference updates when current and incoming thresholds are absent', async () => {
    prisma.monitoringConfig.findUnique.mockResolvedValue({
      id: 'config-1',
      researchProjectId: 'project-1',
      enabled: true,
      config: {
        competitors: ['https://old.example.com'],
        keywords: [],
        regulatory_jurisdictions: [],
        frequency: 'daily',
      },
    });
    tx.monitoringConfig.update.mockResolvedValue({
      id: 'config-1',
      researchProjectId: 'project-1',
      enabled: true,
    });

    await service.updatePreferences('project-1', 'editor-1', {
      keywords: ['AI'],
    });

    expect(tx.monitoringConfig.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          config: expect.objectContaining({
            alert_thresholds: {
              low: false,
              medium: true,
              high: true,
              critical: true,
            },
          }),
        }),
      })
    );
  });

  it('rejects preference updates when config is missing or owner entitlement is gone', async () => {
    prisma.monitoringConfig.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.updatePreferences('project-1', 'editor-1', {
        frequency: MonitoringFrequency.DAILY,
      })
    ).rejects.toThrow('Monitoring config not found');

    prisma.monitoringConfig.findUnique.mockResolvedValueOnce({
      id: 'config-1',
      researchProjectId: 'project-1',
      enabled: true,
      config: {
        competitors: ['https://example.com'],
        keywords: [],
        regulatory_jurisdictions: [],
        alert_thresholds: {},
        frequency: 'daily',
      },
    });
    billingService.getUserTier.mockResolvedValueOnce({
      tier: 'basic',
      limits: { monitoring: false },
    });

    await expect(
      service.updatePreferences('project-1', 'editor-1', {
        frequency: MonitoringFrequency.WEEKLY,
      })
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('disables monitoring idempotently and removes queued jobs for the project', async () => {
    const remove = jest.fn();
    monitoringQueue.monitoringQueue.getJobs.mockResolvedValue([
      { data: { researchProjectId: 'project-1' }, remove },
      { data: { researchProjectId: 'other-project' }, remove: jest.fn() },
    ]);

    await service.disableMonitoring('project-1', 'editor-1');

    expect(prisma.monitoringConfig.updateMany).toHaveBeenCalledWith({
      where: { researchProjectId: 'project-1' },
      data: { enabled: false },
    });
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('returns filtered alerts and marks project alerts as read', async () => {
    prisma.monitoringAlert.findMany.mockResolvedValue([
      {
        id: 'alert-1',
        alertType: 'news',
        title: 'News',
        description: null,
        sourceUrl: null,
        severity: 'low',
        fingerprint: 'abc',
        isRead: false,
        createdAt: new Date('2026-05-17T00:00:00.000Z'),
      },
    ]);
    prisma.monitoringAlert.count.mockResolvedValue(1);
    prisma.monitoringAlert.findUnique.mockResolvedValue({
      id: 'alert-1',
      researchProjectId: 'project-1',
    });

    const alerts = await service.getAlerts('project-1', 'viewer-1', 1, 20, {
      severity: MonitoringSeverity.LOW,
      isRead: false,
    });
    await service.markAlertAsRead('project-1', 'alert-1', 'viewer-1');

    expect(alerts.data[0]).toMatchObject({ id: 'alert-1', fingerprint: 'abc' });
    expect(prisma.monitoringAlert.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          researchProjectId: 'project-1',
          severity: 'low',
          isRead: false,
        },
      })
    );
    expect(prisma.monitoringAlert.update).toHaveBeenCalledWith({
      where: { id: 'alert-1' },
      data: { isRead: true },
    });
  });

  it('returns unfiltered alerts with optional URL and description fields preserved', async () => {
    prisma.monitoringAlert.findMany.mockResolvedValue([
      {
        id: 'alert-2',
        alertType: 'regulatory',
        title: 'Regulatory',
        description: 'Details',
        sourceUrl: 'https://reg.example',
        severity: 'high',
        fingerprint: null,
        isRead: true,
        createdAt: new Date('2026-05-17T00:00:00.000Z'),
      },
    ]);
    prisma.monitoringAlert.count.mockResolvedValue(1);

    const alerts = await service.getAlerts('project-1', 'viewer-1');

    expect(prisma.monitoringAlert.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { researchProjectId: 'project-1' },
        skip: 0,
        take: 20,
      })
    );
    expect(alerts.data[0]).toMatchObject({
      description: 'Details',
      sourceUrl: 'https://reg.example',
      fingerprint: undefined,
    });
  });

  it('rejects mark-read when the alert no longer exists', async () => {
    prisma.monitoringAlert.findUnique.mockResolvedValue(null);

    await expect(
      service.markAlertAsRead('project-1', 'missing-alert', 'viewer-1')
    ).rejects.toThrow('Alert not found');
  });

  it('can disable all existing targets when sync receives an empty target list', async () => {
    await internals().syncTargets(tx, 'config-1', 'project-1', []);

    expect(tx.monitoringTarget.updateMany).toHaveBeenCalledWith({
      where: {
        monitoringConfigId: 'config-1',
        NOT: undefined,
      },
      data: { enabled: false },
    });
    expect(tx.monitoringTarget.upsert).not.toHaveBeenCalled();
  });

  it('rejects mark-read for alerts outside the project', async () => {
    prisma.monitoringAlert.findUnique.mockResolvedValue({
      id: 'alert-1',
      researchProjectId: 'other-project',
    });

    await expect(
      service.markAlertAsRead('project-1', 'alert-1', 'viewer-1')
    ).rejects.toThrow('Alert not found');
  });

  it('returns saved monitoring preferences for viewers', async () => {
    prisma.monitoringConfig.findUnique.mockResolvedValue({
      id: 'config-1',
      researchProjectId: 'project-1',
      enabled: true,
      config: {
        competitors: ['https://example.com'],
        keywords: ['AI'],
        regulatory_jurisdictions: [],
        alert_thresholds: { medium: true, high: true },
        frequency: MonitoringFrequency.WEEKLY,
      },
    });

    const result = await service.getPreferences('project-1', 'viewer-1');

    expect(rbacService.checkMinimumRole).toHaveBeenCalledWith(
      'project-1',
      'viewer-1',
      'viewer'
    );
    expect(result).toMatchObject({
      id: 'config-1',
      enabled: true,
    });
  });

  it('returns 404 when monitoring has never been enabled', async () => {
    prisma.monitoringConfig.findUnique.mockResolvedValue(null);

    await expect(
      service.getPreferences('project-1', 'viewer-1')
    ).rejects.toThrow('Monitoring config not found');
  });
});
