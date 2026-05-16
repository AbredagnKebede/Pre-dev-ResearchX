import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { RedisService } from '../../../common/redis/redis.service';
import { AuthService } from '../../auth/auth.service';

/**
 * Handles periodic billing-specific tasks (NOT retention — that's in SchedulersModule).
 *
 * Responsibilities:
 *  - Finalize cancellations at period end (downgrade to free tier)
 *  - Detect and flag stale past_due subscriptions
 *
 * Runs as a lightweight in-process interval (no BullMQ overhead needed
 * since these are simple DB update operations, not heavy background work).
 */
@Injectable()
export class BillingSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingSchedulerService.name);
  private checkInterval: ReturnType<typeof setInterval> | null = null;

  onModuleDestroy() {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly authService: AuthService
  ) {}

  async onModuleInit() {
    // Run once on startup, then every 6 hours
    await this.processExpiredSubscriptions();
    this.checkInterval = setInterval(
      () => void this.processExpiredSubscriptions(),
      6 * 60 * 60 * 1000
    );

    this.logger.log('Billing scheduler initialized (6-hour check interval)');
  }

  /**
   * Finds subscriptions marked cancel_at_period_end where the period has ended,
   * and downgrades them to free tier.
   */
  private async processExpiredSubscriptions(): Promise<void> {
    try {
      const now = new Date();

      const expired = await this.prisma.subscription.findMany({
        where: {
          cancelAtPeriodEnd: true,
          status: { in: ['active', 'past_due'] },
          currentPeriodEnd: { lte: now },
        },
        select: { id: true, userId: true, tier: true, status: true },
      });

      if (expired.length === 0) return;

      for (const sub of expired) {
        const updated = await this.prisma.subscription.update({
          where: { id: sub.id },
          data: {
            tier: 'free',
            status: 'cancelled',
            cancelAtPeriodEnd: false,
          },
        });

        await this.authService.revokeAllRefreshTokens(sub.userId);
        await this.redisService.delete(`user:${sub.userId}:tier`);
        await this.prisma.billingAuditEvent.create({
          data: {
            userId: sub.userId,
            subscriptionId: updated.id,
            source: 'scheduler',
            action: 'period_end_downgrade',
            oldTier: sub.tier,
            newTier: 'free',
            oldStatus: sub.status,
            newStatus: 'cancelled',
          },
        });
      }

      this.logger.log(
        `Processed ${expired.length} expired subscription(s) → downgraded to free`
      );
    } catch (error) {
      this.logger.error('Failed to process expired subscriptions', error);
    }
  }
}
