import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { MonitoringQueue } from '../../../common/queues/monitoring.queue';
import { RbacService } from '../../collaboration/services/rbac.service';
import { BillingService } from '../../billing/services/billing.service';
import {
  MonitoringConfigDto,
  MonitoringFrequency,
  MonitoringSeverity,
  PaginatedAlertsDto,
  UpdateMonitoringPreferencesDto,
} from '../dto/monitoring.dto';

type MonitoringTargetInput = {
  type: 'competitor' | 'news_keyword' | 'regulatory_jurisdiction';
  value: string;
  normalizedValue: string;
};

@Injectable()
export class MonitoringService {
  /* istanbul ignore next -- Nest dependency injection constructor has no runtime branch behavior. */
  constructor(
    private readonly prisma: PrismaService,
    private readonly monitoringQueue: MonitoringQueue,
    private readonly rbacService: RbacService,
    private readonly billingService: BillingService
  ) {}

  async enableMonitoring(
    researchProjectId: string,
    userId: string,
    config: MonitoringConfigDto
  ) {
    await this.rbacService.checkMinimumRole(
      researchProjectId,
      userId,
      'editor'
    );

    const project = await this.getProjectOrThrow(researchProjectId);

    const { limits } = await this.billingService.getUserTier(project.ownerId);
    if (!limits.monitoring) {
      throw new ForbiddenException(
        'Monitoring is only available for Premium+ tiers'
      );
    }

    this.assertHasAtLeastOneTarget(config);
    const sanitizedConfig = this.sanitizeConfig(config);
    const targets = this.buildTargetInputs(sanitizedConfig);

    const monitoringConfig = await this.prisma.$transaction(async tx => {
      const saved = await tx.monitoringConfig.upsert({
        where: { researchProjectId },
        create: {
          researchProjectId,
          enabled: true,
          config: {
            ...sanitizedConfig,
            last_scrape_at: null,
          } as unknown as Prisma.InputJsonValue,
        },
        update: {
          enabled: true,
          config: {
            ...sanitizedConfig,
            last_scrape_at: null,
          } as unknown as Prisma.InputJsonValue,
        },
      });

      await this.syncTargets(tx, saved.id, researchProjectId, targets);
      return saved;
    });

    await this.removeQueuedMonitoringJobs(researchProjectId);
    await this.enqueueMonitoringScrape(
      researchProjectId,
      monitoringConfig.id,
      0
    );

    return monitoringConfig;
  }

  async updatePreferences(
    researchProjectId: string,
    userId: string,
    config: UpdateMonitoringPreferencesDto
  ) {
    await this.rbacService.checkMinimumRole(
      researchProjectId,
      userId,
      'editor'
    );

    const existing = await this.prisma.monitoringConfig.findUnique({
      where: { researchProjectId },
    });

    if (!existing) {
      throw new NotFoundException(
        'Monitoring config not found. Enable monitoring first.'
      );
    }

    const project = await this.getProjectOrThrow(researchProjectId);
    const { limits } = await this.billingService.getUserTier(project.ownerId);
    if (!limits.monitoring) {
      throw new ForbiddenException(
        'Monitoring is only available for Premium+ tiers'
      );
    }

    const currentConfig = existing.config as unknown as MonitoringConfigDto & {
      last_scrape_at?: string | null;
    };
    const updatedConfig = this.sanitizeConfig({
      ...currentConfig,
      ...config,
      alert_thresholds: {
        ...(currentConfig.alert_thresholds || {}),
        ...(config.alert_thresholds || {}),
      },
    });

    this.assertHasAtLeastOneTarget(updatedConfig);
    const targets = this.buildTargetInputs(updatedConfig);

    const saved = await this.prisma.$transaction(async tx => {
      const updated = await tx.monitoringConfig.update({
        where: { researchProjectId },
        data: {
          config: {
            ...updatedConfig,
            last_scrape_at: currentConfig.last_scrape_at ?? null,
          } as unknown as Prisma.InputJsonValue,
        },
      });

      await this.syncTargets(tx, existing.id, researchProjectId, targets);
      return updated;
    });

    if (saved.enabled) {
      await this.removeQueuedMonitoringJobs(researchProjectId);
      await this.enqueueMonitoringScrape(researchProjectId, saved.id, 0);
    }

    return saved;
  }

  async getPreferences(researchProjectId: string, userId: string) {
    await this.rbacService.checkMinimumRole(
      researchProjectId,
      userId,
      'viewer'
    );

    const monitoringConfig = await this.prisma.monitoringConfig.findUnique({
      where: { researchProjectId },
    });

    if (!monitoringConfig) {
      throw new NotFoundException(
        'Monitoring config not found. Enable monitoring first.'
      );
    }

    return monitoringConfig;
  }

  async disableMonitoring(
    researchProjectId: string,
    userId: string
  ): Promise<void> {
    await this.rbacService.checkMinimumRole(
      researchProjectId,
      userId,
      'editor'
    );

    await this.prisma.monitoringConfig.updateMany({
      where: { researchProjectId },
      data: { enabled: false },
    });

    await this.removeQueuedMonitoringJobs(researchProjectId);
  }

  async getAlerts(
    researchProjectId: string,
    userId: string,
    page: number = 1,
    limit: number = 20,
    filters?: { severity?: MonitoringSeverity; isRead?: boolean }
  ): Promise<PaginatedAlertsDto> {
    await this.rbacService.checkMinimumRole(
      researchProjectId,
      userId,
      'viewer'
    );

    const skip = (page - 1) * limit;
    const where: Prisma.MonitoringAlertWhereInput = { researchProjectId };

    if (filters?.severity) {
      where.severity = filters.severity;
    }
    if (filters?.isRead !== undefined) {
      where.isRead = filters.isRead;
    }

    const [alerts, total] = await Promise.all([
      this.prisma.monitoringAlert.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.monitoringAlert.count({ where }),
    ]);

    return {
      data: alerts.map(alert => ({
        id: alert.id,
        alertType: alert.alertType,
        title: alert.title,
        description: alert.description || undefined,
        sourceUrl: alert.sourceUrl || undefined,
        severity: alert.severity as MonitoringSeverity,
        fingerprint: alert.fingerprint || undefined,
        isRead: alert.isRead,
        createdAt: alert.createdAt,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async markAlertAsRead(
    researchProjectId: string,
    alertId: string,
    userId: string
  ): Promise<void> {
    await this.rbacService.checkMinimumRole(
      researchProjectId,
      userId,
      'viewer'
    );

    const alert = await this.prisma.monitoringAlert.findUnique({
      where: { id: alertId },
    });

    if (!alert || alert.researchProjectId !== researchProjectId) {
      throw new NotFoundException('Alert not found');
    }

    await this.prisma.monitoringAlert.update({
      where: { id: alertId },
      data: { isRead: true },
    });
  }

  private async getProjectOrThrow(researchProjectId: string) {
    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
      select: { id: true, ownerId: true },
    });

    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    return project;
  }

  private sanitizeConfig(config: MonitoringConfigDto): MonitoringConfigDto {
    return {
      competitors: [
        ...new Set((config.competitors || []).map(url => url.trim())),
      ],
      keywords: [
        ...new Set(
          (config.keywords || []).map(keyword => keyword.trim()).filter(Boolean)
        ),
      ],
      regulatory_jurisdictions: [
        ...new Set(
          (config.regulatory_jurisdictions || [])
            .map(jurisdiction => jurisdiction.trim())
            .filter(Boolean)
        ),
      ],
      alert_thresholds: {
        low: config.alert_thresholds?.low ?? false,
        medium: config.alert_thresholds?.medium ?? true,
        high: config.alert_thresholds?.high ?? true,
        critical: config.alert_thresholds?.critical ?? true,
      },
      frequency: config.frequency || MonitoringFrequency.DAILY,
    };
  }

  private assertHasAtLeastOneTarget(config: MonitoringConfigDto): void {
    const targetCount =
      (config.competitors?.length || 0) +
      (config.keywords?.length || 0) +
      (config.regulatory_jurisdictions?.length || 0);

    if (targetCount === 0) {
      throw new BadRequestException(
        'Monitoring requires at least one competitor URL, keyword, or regulatory jurisdiction.'
      );
    }
  }

  private buildTargetInputs(
    config: MonitoringConfigDto
  ): MonitoringTargetInput[] {
    return [
      ...config.competitors.map(value => ({
        type: 'competitor' as const,
        value,
        normalizedValue: this.normalizeUrl(value),
      })),
      ...config.keywords.map(value => ({
        type: 'news_keyword' as const,
        value,
        normalizedValue: value.toLowerCase(),
      })),
      ...config.regulatory_jurisdictions.map(value => ({
        type: 'regulatory_jurisdiction' as const,
        value,
        normalizedValue: value.toLowerCase(),
      })),
    ];
  }

  private normalizeUrl(value: string): string {
    const url = new URL(value);
    url.hash = '';
    url.search = '';
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.toString().toLowerCase();
  }

  private async syncTargets(
    tx: Prisma.TransactionClient,
    monitoringConfigId: string,
    researchProjectId: string,
    targets: MonitoringTargetInput[]
  ): Promise<void> {
    const normalizedKeys = new Set(
      targets.map(target => `${target.type}:${target.normalizedValue}`)
    );

    if (normalizedKeys.size !== targets.length) {
      throw new BadRequestException(
        'Monitoring targets must be unique after normalization.'
      );
    }

    await tx.monitoringTarget.updateMany({
      where: {
        monitoringConfigId,
        NOT: targets.length
          ? {
              OR: targets.map(target => ({
                type: target.type,
                normalizedValue: target.normalizedValue,
              })),
            }
          : undefined,
      },
      data: { enabled: false },
    });

    for (const target of targets) {
      await tx.monitoringTarget.upsert({
        where: {
          ux_monitoring_target_config_type_value: {
            monitoringConfigId,
            type: target.type,
            normalizedValue: target.normalizedValue,
          },
        },
        create: {
          monitoringConfigId,
          researchProjectId,
          type: target.type,
          value: target.value,
          normalizedValue: target.normalizedValue,
          enabled: true,
        },
        update: {
          value: target.value,
          enabled: true,
        },
      });
    }
  }

  private async removeQueuedMonitoringJobs(
    researchProjectId: string
  ): Promise<void> {
    const jobs = await this.monitoringQueue.monitoringQueue.getJobs([
      'waiting',
      'delayed',
      'paused',
    ]);

    await Promise.all(
      jobs
        .filter(job => job.data?.researchProjectId === researchProjectId)
        .map(job => job.remove())
    );
  }

  private async enqueueMonitoringScrape(
    researchProjectId: string,
    monitoringConfigId: string,
    delay: number
  ): Promise<void> {
    await this.monitoringQueue.monitoringQueue.add(
      'scrape-monitoring',
      {
        researchProjectId,
        monitoringConfigId,
      },
      {
        jobId: `monitoring-${researchProjectId}-${Date.now()}`,
        delay,
      }
    );
  }
}
