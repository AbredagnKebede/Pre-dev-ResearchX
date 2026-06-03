import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { RetentionQueue } from '../queues/retention.queue';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { retentionSchedulerMetrics } from './retention-scheduler.metrics';
import { v4 as uuidv4 } from 'uuid';

const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const RETENTION_TIERS = ['free', 'basic', 'premium'] as const;
const SCHEDULER_LOCK_KEY = 'retention:scheduler:leader-lock';
const SCHEDULER_LOCK_TTL_MS = 5 * 60 * 1000;

@Injectable()
export class RetentionSchedulerService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(RetentionSchedulerService.name);
  private backstopStartTimeout: NodeJS.Timeout | null = null;
  private backstopInterval: NodeJS.Timeout | null = null;

  constructor(
    private readonly retentionQueue: RetentionQueue,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService
  ) {}

  async onModuleInit() {
    try {
      await this.runWithSchedulerLock('initialization', async () => {
        await this.scheduleDailyBatchCleanupJobs();
        await this.runHardDeleteBackstop();
      });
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

  private async runWithSchedulerLock(
    reason: string,
    work: () => Promise<void>
  ): Promise<void> {
    const token = uuidv4();
    const acquired = await this.redis
      .getClient()
      .set(SCHEDULER_LOCK_KEY, token, 'PX', SCHEDULER_LOCK_TTL_MS, 'NX');

    if (acquired !== 'OK') {
      retentionSchedulerMetrics.recordLockResult('skipped');
      this.logger.log(
        `Retention scheduler lock not acquired for ${reason}; another instance is active`
      );
      return;
    }

    retentionSchedulerMetrics.recordLockResult('acquired');
    try {
      await work();
    } finally {
      await this.redis
        .getClient()
        .eval(
          "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
          1,
          SCHEDULER_LOCK_KEY,
          token
        );
    }
  }

  private async scheduleDailyBatchCleanupJobs() {
    for (const tier of RETENTION_TIERS) {
      const jobId = `retention-batch-${tier}`;
      const existingJobs =
        await this.retentionQueue.cleanupQueue.getRepeatableJobs();
      const existingJob = existingJobs.find(job => job.id === jobId);
      let shouldAddJob = !existingJob;

      if (
        existingJob &&
        ((existingJob as { pattern?: string }).pattern !== '0 2 * * *' ||
          (existingJob as { tz?: string }).tz !== 'UTC')
      ) {
        await this.retentionQueue.cleanupQueue.removeRepeatableByKey(
          existingJob.key
        );
        shouldAddJob = true;
      }

      if (!shouldAddJob) {
        continue;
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
        }
      );
    }

    this.logger.log('Scheduled daily retention batch cleanup jobs at 2 AM UTC');
  }

  private scheduleDailyHardDeleteBackstop() {
    const msUntilNextRun = this.getMsUntilNextUtcRun(2, 5);
    this.backstopStartTimeout = setTimeout(() => {
      void this.runWithSchedulerLock('hard-delete backstop', () =>
        this.runHardDeleteBackstop()
      );
      this.backstopInterval = setInterval(() => {
        void this.runWithSchedulerLock('hard-delete backstop', () =>
          this.runHardDeleteBackstop()
        );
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
    retentionSchedulerMetrics.recordHardDeleteBacklog(eligibleUsers.length);

    for (const user of eligibleUsers) {
      const jobId = `retention-hard-delete-backstop-${user.id}`;
      await this.retentionQueue.cleanupQueue.add(
        'cleanup-user-hard-delete-backstop',
        {
          job_id: jobId,
          mode: 'user',
          user_id: user.id,
          hard_delete: true,
        },
        {
          jobId,
        }
      );
    }

    if (eligibleUsers.length > 0) {
      this.logger.log(
        `Enqueued ${eligibleUsers.length} hard-delete backstop jobs`
      );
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
