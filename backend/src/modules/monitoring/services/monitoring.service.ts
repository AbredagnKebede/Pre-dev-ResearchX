import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { MonitoringQueue } from '../../../common/queues/monitoring.queue';
import { RbacService } from '../../collaboration/services/rbac.service';
import { MonitoringConfigDto, PaginatedAlertsDto } from '../dto/monitoring.dto';

@Injectable()
export class MonitoringService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly monitoringQueue: MonitoringQueue,
    private readonly rbacService: RbacService,
  ) {}

  async enableMonitoring(
    researchProjectId: string,
    userId: string,
    config: MonitoringConfigDto,
  ) {
    await this.rbacService.checkMinimumRole(researchProjectId, userId, 'editor');

    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
      include: {
        owner: {
          include: {
            subscriptions: {
              where: { status: 'active' },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    const tier = project.owner.subscriptions[0]?.tier || 'free';
    if (tier !== 'premium' && tier !== 'enterprise') {
      throw new ForbiddenException('Monitoring is only available for Premium+ tiers');
    }

    const monitoringConfig = await this.prisma.monitoringConfig.upsert({
      where: { researchProjectId },
      create: {
        researchProjectId,
        enabled: true,
        config: {
          ...config,
          last_scrape_at: null,
        },
      },
      update: {
        enabled: true,
        config: {
          ...config,
          last_scrape_at: null,
        },
      },
    });

    await this.monitoringQueue.monitoringQueue.add(
      'scrape-monitoring',
      {
        researchProjectId,
        monitoringConfig: config,
      },
      {
        jobId: `monitoring-${researchProjectId}`,
      },
    );

    return monitoringConfig;
  }

  async updatePreferences(
    researchProjectId: string,
    userId: string,
    config: Partial<MonitoringConfigDto>,
  ) {
    await this.rbacService.checkMinimumRole(researchProjectId, userId, 'editor');

    const existing = await this.prisma.monitoringConfig.findUnique({
      where: { researchProjectId },
    });

    if (!existing) {
      throw new NotFoundException('Monitoring config not found. Enable monitoring first.');
    }

    const currentConfig = existing.config as any;
    const updatedConfig = {
      ...currentConfig,
      ...config,
      last_scrape_at: currentConfig.last_scrape_at,
    };

    return this.prisma.monitoringConfig.update({
      where: { researchProjectId },
      data: {
        config: updatedConfig,
      },
    });
  }

  async disableMonitoring(researchProjectId: string, userId: string): Promise<void> {
    await this.rbacService.checkMinimumRole(researchProjectId, userId, 'editor');

    await this.prisma.monitoringConfig.update({
      where: { researchProjectId },
      data: { enabled: false },
    });

    const jobs = await this.monitoringQueue.monitoringQueue.getJobs(['waiting', 'delayed']);
    for (const job of jobs) {
      if (job.data.researchProjectId === researchProjectId) {
        await job.remove();
      }
    }
  }

  async getAlerts(
    researchProjectId: string,
    userId: string,
    page: number = 1,
    limit: number = 20,
    filters?: { severity?: string; isRead?: boolean },
  ): Promise<PaginatedAlertsDto> {
    await this.rbacService.checkMinimumRole(researchProjectId, userId, 'viewer');

    const skip = (page - 1) * limit;
    const where: any = { researchProjectId };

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
      data: alerts.map((alert) => ({
        id: alert.id,
        alertType: alert.alertType,
        title: alert.title,
        description: alert.description || undefined,
        sourceUrl: alert.sourceUrl || undefined,
        severity: alert.severity as 'low' | 'medium' | 'high' | 'critical',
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
    userId: string,
  ): Promise<void> {
    await this.rbacService.checkMinimumRole(researchProjectId, userId, 'viewer');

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
}
