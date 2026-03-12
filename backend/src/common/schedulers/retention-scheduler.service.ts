import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { RetentionQueue } from '../queues/retention.queue';
import { PrismaService } from '../prisma/prisma.service';
import { v4 as uuidv4 } from 'uuid';

const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const RETENTION_TIERS = ['free', 'basic', 'premium'] as const;

@Injectable()
export class RetentionSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionSchedulerService.name);
  private backstopStartTimeout: NodeJS.Timeout | null = null;
  private backstopInterval: NodeJS.Timeout | null = null;

  constructor(
    private readonly retentionQueue: RetentionQueue,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit() {
    try {
      await this.scheduleDailyBatchCleanupJobs();
      await this.runHardDeleteBackstop();
      this.scheduleDailyHardDeleteBackstop();
      this.logger.log('Retention scheduler initialized');
    } catch (error) {
      this.logger.error('Failed to initialize retention scheduler', error);
    }
  }

  onModuleDestroy() {
    if (this.backstopStartTimeout) {
      clearTimeout(this.backstopStartTimeout);
      this.backstopStartTimeout = null;
    }
    if (this.backstopInterval) {
      clearInterval(this.backstopInterval);
      this.backstopInterval = null;
    }
  }

  private async scheduleDailyBatchCleanupJobs() {
    for (const tier of RETENTION_TIERS) {
      const jobId = `retention-batch-${tier}`;
      const existingJobs = await this.retentionQueue.cleanupQueue.getRepeatableJobs();
      const existingJob = existingJobs.find((job) => job.id === jobId);

      if (existingJob) {
        await this.retentionQueue.cleanupQueue.removeRepeatableByKey(existingJob.key);
      }

      await this.retentionQueue.cleanupQueue.add(
        'retention-batch-cleanup',
        {
          job_id: uuidv4(),
          mode: 'batch',
          tier,
          batch_size: 100,
          dry_run: false,
        },
        {
          jobId,
          repeat: {
            pattern: '0 2 * * *',
            tz: 'UTC',
          },
        },
      );
    }

    this.logger.log('Scheduled daily retention batch cleanup jobs at 2 AM UTC');
  }

  private scheduleDailyHardDeleteBackstop() {
    const msUntilNextRun = this.getMsUntilNextUtcRun(2, 5);
    this.backstopStartTimeout = setTimeout(() => {
      void this.runHardDeleteBackstop();
      this.backstopInterval = setInterval(() => {
        void this.runHardDeleteBackstop();
      }, DAILY_INTERVAL_MS);
    }, msUntilNextRun);
  }

  private async runHardDeleteBackstop() {
    const threshold = new Date(Date.now() - THIRTY_DAYS_MS);
    const eligibleUsers = await this.prisma.user.findMany({
      where: {
        status: 'deleted',
        deletedAt: {
          lte: threshold,
        },
      },
      select: { id: true },
    });

    for (const user of eligibleUsers) {
      await this.retentionQueue.cleanupQueue.add(
        'cleanup-user-hard-delete-backstop',
        {
          job_id: uuidv4(),
          mode: 'user',
          user_id: user.id,
          hard_delete: true,
        },
        {
          jobId: `retention-hard-delete-backstop-${user.id}-${Date.now()}`,
        },
      );
    }

    if (eligibleUsers.length > 0) {
      this.logger.log(`Enqueued ${eligibleUsers.length} hard-delete backstop jobs`);
    }
  }

  private getMsUntilNextUtcRun(hour: number, minute: number): number {
    const now = new Date();
    const nextRun = new Date(now);
    nextRun.setUTCHours(hour, minute, 0, 0);

    if (nextRun.getTime() <= now.getTime()) {
      nextRun.setUTCDate(nextRun.getUTCDate() + 1);
    }

    return nextRun.getTime() - now.getTime();
  }
}
