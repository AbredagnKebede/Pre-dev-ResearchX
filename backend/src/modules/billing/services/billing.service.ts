import {
  Injectable,
  Inject,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { RedisService } from '../../../common/redis/redis.service';
import { AuthService } from '../../auth/auth.service';
import {
  BillingProvider,
  BILLING_PROVIDER,
  Invoice,
} from '../interfaces/billing-provider.interface';
import {
  TIER_LIMITS,
  TierLimits,
  VALID_PAID_TIERS,
} from '../constants/tier-limits';

const TIER_CACHE_TTL_SECONDS = 3600; // 1 hour

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    @Inject(BILLING_PROVIDER)
    private readonly billingProvider: BillingProvider,
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly authService: AuthService
  ) {}

  async subscribe(userId: string, tier: string) {
    this.validatePaidTier(tier);

    // Prevent duplicate active subscriptions for the same tier
    const existing = await this.findActiveSubscription(userId);
    if (existing && existing.tier === tier && existing.status === 'active') {
      throw new ConflictException(
        `You already have an active ${tier} subscription`
      );
    }

    const result = await this.billingProvider.createSubscription(userId, tier);

    if (this.isStripeProvider() && result.requiresConfirmation) {
      if (!result.checkoutUrl) {
        throw new BadRequestException(
          'Stripe checkout session could not be created. Missing checkout URL.'
        );
      }

      const pending = await this.prisma.subscription.findFirst({
        where: { userId, status: 'checkout_pending' },
        orderBy: { createdAt: 'desc' },
      });

      const pendingSubscription = pending
        ? await this.prisma.subscription.update({
            where: { id: pending.id },
            data: {
              tier,
              status: 'checkout_pending',
              stripeCustomerId: result.customerId,
              stripeSubscriptionId: null,
              currentPeriodStart: null,
              currentPeriodEnd: null,
              cancelAtPeriodEnd: false,
            },
          })
        : await this.prisma.subscription.create({
            data: {
              userId,
              tier,
              status: 'checkout_pending',
              stripeCustomerId: result.customerId,
            },
          });

      return {
        requires_confirmation: true,
        subscription_id: pendingSubscription.id,
        checkout_session_id: result.checkoutSessionId || result.providerId,
        checkout_url: result.checkoutUrl,
        tier_pending: tier,
        message:
          'Complete the Stripe checkout session to activate your subscription and tier access.',
      };
    }

    const subscription = await this.prisma.subscription.upsert({
      where: existing ? { id: existing.id } : { id: 'non-existent-id' },
      update: {
        tier,
        status: 'active',
        stripeCustomerId: result.customerId,
        stripeSubscriptionId: result.providerId,
        currentPeriodStart: result.currentPeriodStart,
        currentPeriodEnd: result.currentPeriodEnd,
        cancelAtPeriodEnd: false,
      },
      create: {
        userId,
        tier,
        status: 'active',
        stripeCustomerId: result.customerId,
        stripeSubscriptionId: result.providerId,
        currentPeriodStart: result.currentPeriodStart,
        currentPeriodEnd: result.currentPeriodEnd,
      },
    });

    await this.onTierChange(userId);

    this.logger.log(`Subscription created: user=${userId}, tier=${tier}`);

    return this.formatSubscriptionResponse(subscription);
  }

  async updateSubscription(userId: string, newTier: string) {
    this.validatePaidTier(newTier);

    const subscription = await this.requireActiveSubscription(userId);

    if (subscription.tier === newTier) {
      throw new ConflictException(`You are already on the ${newTier} tier`);
    }

    // Cannot downgrade to free through this endpoint
    if (newTier === 'free') {
      throw new BadRequestException(
        'Use the cancel endpoint to revert to the free tier'
      );
    }

    const result = await this.billingProvider.updateSubscription(
      subscription.stripeSubscriptionId!,
      newTier
    );

    if (this.isStripeProvider()) {
      this.logger.log(
        `Stripe subscription update initiated: user=${userId}, ${subscription.tier} → ${newTier}. Awaiting webhook confirmation`
      );

      return {
        requires_confirmation: true,
        current_tier: subscription.tier,
        requested_tier: newTier,
        status: result.status,
        message:
          'Subscription change initiated. Access will update after Stripe confirms via webhook.',
      };
    }

    const updated = await this.prisma.subscription.update({
      where: { id: subscription.id },
      data: {
        tier: newTier,
        status: result.status,
        currentPeriodStart: result.currentPeriodStart,
        currentPeriodEnd: result.currentPeriodEnd,
        cancelAtPeriodEnd: false,
      },
    });

    await this.onTierChange(userId);

    this.logger.log(
      `Subscription updated: user=${userId}, ${subscription.tier} → ${newTier}`
    );

    return this.formatSubscriptionResponse(updated);
  }

  async cancelSubscription(userId: string) {
    const subscription = await this.requireActiveSubscription(userId);

    const result = await this.billingProvider.cancelSubscription(
      subscription.stripeSubscriptionId!,
      true
    );

    await this.prisma.subscription.update({
      where: { id: subscription.id },
      data: { cancelAtPeriodEnd: true },
    });

    this.logger.log(
      `Subscription cancelled: user=${userId}, effective at period end`
    );

    return {
      success: result.success,
      cancel_at_period_end: result.cancelAtPeriodEnd,
      effective_date:
        result.cancelAt?.toISOString() ||
        subscription.currentPeriodEnd?.toISOString(),
    };
  }

  async getSubscription(userId: string) {
    const subscription = await this.findActiveSubscription(userId);

    if (!subscription) {
      const limits = TIER_LIMITS['free']!;
      return {
        tier: 'free',
        status: 'active',
        current_period_start: null,
        current_period_end: null,
        cancel_at_period_end: false,
        limits,
      };
    }

    return {
      ...this.formatSubscriptionResponse(subscription),
      limits: TIER_LIMITS[subscription.tier] || TIER_LIMITS['free']!,
    };
  }

  async getInvoices(userId: string, limit?: number): Promise<Invoice[]> {
    const subscription = await this.findActiveSubscription(userId);

    if (!subscription?.stripeCustomerId) {
      return [];
    }

    return this.billingProvider.getInvoices(
      subscription.stripeCustomerId,
      limit || 10
    );
  }

  /**
   * Fetches user tier with 1-hour Redis caching.
   * Used by guards for fast tier lookups on every request.
   */
  async getUserTier(
    userId: string
  ): Promise<{ tier: string; limits: TierLimits }> {
    const cacheKey = `user:${userId}:tier`;
    const cached = await this.redisService.get(cacheKey);

    if (cached) {
      const tier = cached;
      return {
        tier,
        limits: TIER_LIMITS[tier] || TIER_LIMITS['free']!,
      };
    }

    const subscription = await this.findActiveSubscription(userId);
    const tier = subscription?.tier || 'free';

    await this.redisService.set(cacheKey, tier, TIER_CACHE_TTL_SECONDS);

    return {
      tier,
      limits: TIER_LIMITS[tier] || TIER_LIMITS['free']!,
    };
  }

  /**
   * Handles tier changes from webhook events.
   * Called by WebhookService when processing subscription lifecycle events.
   */
  async handleSubscriptionUpdate(
    stripeSubscriptionId: string,
    newTier: string,
    newStatus: string,
    context?: { userId?: string; customerId?: string }
  ) {
    const providerDetails =
      await this.getProviderSubscriptionSafe(stripeSubscriptionId);
    const resolvedTier = newTier || providerDetails?.tier || 'basic';
    const resolvedStatus = newStatus || providerDetails?.status || 'active';
    const resolvedCustomerId =
      context?.customerId || providerDetails?.customerId || null;
    const resolvedPeriodStart = providerDetails?.currentPeriodStart || null;
    const resolvedPeriodEnd = providerDetails?.currentPeriodEnd || null;

    const subscription = await this.prisma.subscription.findFirst({
      where: { stripeSubscriptionId },
    });

    if (subscription) {
      await this.prisma.subscription.update({
        where: { id: subscription.id },
        data: {
          tier: resolvedTier,
          status: resolvedStatus,
          stripeCustomerId: resolvedCustomerId || subscription.stripeCustomerId,
          currentPeriodStart:
            resolvedPeriodStart || subscription.currentPeriodStart,
          currentPeriodEnd: resolvedPeriodEnd || subscription.currentPeriodEnd,
          cancelAtPeriodEnd: false,
        },
      });

      await this.onTierChange(subscription.userId);
      return;
    }

    const targetUserId = context?.userId;
    if (!targetUserId) {
      this.logger.warn(
        `Webhook: cannot upsert unknown subscription ${stripeSubscriptionId} without a userId`
      );
      return;
    }

    const userSubscription = await this.prisma.subscription.findFirst({
      where: { userId: targetUserId },
      orderBy: { createdAt: 'desc' },
    });

    if (userSubscription) {
      await this.prisma.subscription.update({
        where: { id: userSubscription.id },
        data: {
          tier: resolvedTier,
          status: resolvedStatus,
          stripeCustomerId:
            resolvedCustomerId || userSubscription.stripeCustomerId,
          stripeSubscriptionId,
          currentPeriodStart:
            resolvedPeriodStart || userSubscription.currentPeriodStart,
          currentPeriodEnd:
            resolvedPeriodEnd || userSubscription.currentPeriodEnd,
          cancelAtPeriodEnd: false,
        },
      });
    } else {
      await this.prisma.subscription.create({
        data: {
          userId: targetUserId,
          tier: resolvedTier,
          status: resolvedStatus,
          stripeCustomerId: resolvedCustomerId,
          stripeSubscriptionId,
          currentPeriodStart: resolvedPeriodStart,
          currentPeriodEnd: resolvedPeriodEnd,
        },
      });
    }

    await this.onTierChange(targetUserId);
  }

  /**
   * Handles subscription deletion from webhook events.
   * Resets user to free tier.
   */
  async handleSubscriptionDeleted(stripeSubscriptionId: string) {
    const subscription = await this.prisma.subscription.findFirst({
      where: { stripeSubscriptionId },
    });

    if (!subscription) {
      this.logger.warn(
        `Webhook: subscription not found for provider ID ${stripeSubscriptionId}`
      );
      return;
    }

    await this.prisma.subscription.update({
      where: { id: subscription.id },
      data: { tier: 'free', status: 'cancelled' },
    });

    await this.onTierChange(subscription.userId);
  }

  /**
   * Handles payment failure from webhook events.
   */
  async handlePaymentFailed(stripeSubscriptionId: string) {
    const subscription = await this.prisma.subscription.findFirst({
      where: { stripeSubscriptionId },
      include: { user: { select: { id: true, email: true } } },
    });

    if (!subscription) {
      this.logger.warn(
        `Webhook: subscription not found for provider ID ${stripeSubscriptionId}`
      );
      return null;
    }

    await this.prisma.subscription.update({
      where: { id: subscription.id },
      data: { status: 'past_due' },
    });

    return {
      userId: subscription.user.id,
      email: subscription.user.email,
    };
  }

  // ------- Private helpers -------

  private validatePaidTier(tier: string): void {
    if (!(VALID_PAID_TIERS as readonly string[]).includes(tier)) {
      throw new BadRequestException(
        `Invalid tier: ${tier}. Must be one of: ${VALID_PAID_TIERS.join(', ')}`
      );
    }
  }

  private async findActiveSubscription(userId: string) {
    return this.prisma.subscription.findFirst({
      where: {
        userId,
        status: { in: ['active', 'past_due', 'trial'] },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async requireActiveSubscription(userId: string) {
    const subscription = await this.findActiveSubscription(userId);
    if (!subscription || !subscription.stripeSubscriptionId) {
      throw new NotFoundException(
        'No active subscription found. Subscribe first.'
      );
    }
    return subscription;
  }

  /**
   * Common side effects when a user's tier changes:
   * 1. Revoke all refresh tokens → forces re-auth with updated tier in JWT
   * 2. Invalidate Redis tier cache → guards pick up the new tier immediately
   */
  private async onTierChange(userId: string): Promise<void> {
    await this.authService.revokeAllRefreshTokens(userId);
    await this.redisService.delete(`user:${userId}:tier`);
  }

  private async getProviderSubscriptionSafe(stripeSubscriptionId: string) {
    try {
      return await this.billingProvider.getSubscription(stripeSubscriptionId);
    } catch (error) {
      this.logger.warn(
        `Failed to fetch provider subscription details for ${stripeSubscriptionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return null;
    }
  }

  private isStripeProvider(): boolean {
    return (process.env.BILLING_PROVIDER || 'fake').toLowerCase() === 'stripe';
  }

  private formatSubscriptionResponse(subscription: {
    id: string;
    tier: string;
    status: string;
    currentPeriodStart: Date | null;
    currentPeriodEnd: Date | null;
    cancelAtPeriodEnd: boolean;
  }) {
    return {
      subscription_id: subscription.id,
      tier: subscription.tier,
      status: subscription.status,
      current_period_start:
        subscription.currentPeriodStart?.toISOString() || null,
      current_period_end: subscription.currentPeriodEnd?.toISOString() || null,
      cancel_at_period_end: subscription.cancelAtPeriodEnd,
    };
  }
}
