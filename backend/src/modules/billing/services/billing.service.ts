import {
  Injectable,
  Inject,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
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
import {
  CURRENT_SUBSCRIPTION_STATUSES,
  ENTITLEMENT_STATUSES,
  limitsForTier,
  normalizeSubscriptionStatus,
} from '../constants/billing-policy';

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

    const existing = await this.findCurrentSubscription(userId);
    if (
      existing &&
      existing.tier !== 'free' &&
      (ENTITLEMENT_STATUSES as readonly string[]).includes(existing.status)
    ) {
      throw new ConflictException(
        'You already have an active paid subscription. Use the update endpoint to change tiers.'
      );
    }

    const customerId = await this.getExistingCustomerId(userId);
    const result = await this.billingProvider.createSubscription(userId, tier, {
      customerId,
    });
    await this.upsertBillingCustomer(userId, result.customerId);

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

      await this.logBillingAudit({
        userId,
        actorUserId: userId,
        subscriptionId: pendingSubscription.id,
        source: 'user',
        action: 'checkout_started',
        oldTier: pending?.tier,
        newTier: tier,
        oldStatus: pending?.status,
        newStatus: 'checkout_pending',
        metadata: {
          checkout_session_id: result.checkoutSessionId || result.providerId,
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
    await this.logBillingAudit({
      userId,
      actorUserId: userId,
      subscriptionId: subscription.id,
      source: 'user',
      action: 'subscription_created',
      oldTier: existing?.tier,
      newTier: tier,
      oldStatus: existing?.status,
      newStatus: 'active',
    });

    this.logger.log(`Subscription created: user=${userId}, tier=${tier}`);

    return this.formatSubscriptionResponse(subscription);
  }

  async updateSubscription(userId: string, newTier: string) {
    this.validatePaidTier(newTier);

    const subscription = await this.requireEntitledSubscription(userId);

    if (subscription.tier === newTier) {
      throw new ConflictException(`You are already on the ${newTier} tier`);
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
    await this.logBillingAudit({
      userId,
      actorUserId: userId,
      subscriptionId: updated.id,
      source: 'user',
      action: 'subscription_updated',
      oldTier: subscription.tier,
      newTier,
      oldStatus: subscription.status,
      newStatus: result.status,
    });

    this.logger.log(
      `Subscription updated: user=${userId}, ${subscription.tier} → ${newTier}`
    );

    return this.formatSubscriptionResponse(updated);
  }

  async cancelSubscription(userId: string) {
    const subscription = await this.requireEntitledSubscription(userId);

    const result = await this.billingProvider.cancelSubscription(
      subscription.stripeSubscriptionId!,
      true
    );

    await this.prisma.subscription.update({
      where: { id: subscription.id },
      data: { cancelAtPeriodEnd: true },
    });
    await this.logBillingAudit({
      userId,
      actorUserId: userId,
      subscriptionId: subscription.id,
      source: 'user',
      action: 'subscription_cancel_scheduled',
      oldTier: subscription.tier,
      newTier: subscription.tier,
      oldStatus: subscription.status,
      newStatus: subscription.status,
      metadata: {
        effective_date:
          result.cancelAt?.toISOString() ||
          subscription.currentPeriodEnd?.toISOString(),
      },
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
    const subscription = await this.findCurrentSubscription(userId);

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
      limits: limitsForTier(subscription.tier),
    };
  }

  async getInvoices(userId: string, limit?: number): Promise<Invoice[]> {
    const subscription = await this.findCurrentSubscription(userId);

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
        limits: limitsForTier(tier),
      };
    }

    const subscription = await this.findEntitledSubscription(userId);
    const tier = subscription?.tier || 'free';

    await this.redisService.set(cacheKey, tier, TIER_CACHE_TTL_SECONDS);

    return {
      tier,
      limits: limitsForTier(tier),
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
    const resolvedTier = newTier || providerDetails?.tier;
    if (!resolvedTier) {
      throw new Error(
        `Unable to resolve subscription tier for ${stripeSubscriptionId}`
      );
    }
    const resolvedStatus = normalizeSubscriptionStatus(
      newStatus || providerDetails?.status || 'active'
    );
    const resolvedCustomerId =
      context?.customerId || providerDetails?.customerId || null;
    const resolvedPeriodStart = providerDetails?.currentPeriodStart || null;
    const resolvedPeriodEnd = providerDetails?.currentPeriodEnd || null;

    const subscription = await this.prisma.subscription.findFirst({
      where: {
        OR: [
          { stripeSubscriptionId },
          ...(resolvedCustomerId
            ? [
                {
                  stripeCustomerId: resolvedCustomerId,
                  status: 'checkout_pending',
                },
              ]
            : []),
        ],
      },
    });

    if (subscription) {
      const updated = await this.prisma.subscription.update({
        where: { id: subscription.id },
        data: {
          tier: resolvedTier,
          status: resolvedStatus,
          stripeCustomerId: resolvedCustomerId || subscription.stripeCustomerId,
          stripeSubscriptionId,
          currentPeriodStart:
            resolvedPeriodStart || subscription.currentPeriodStart,
          currentPeriodEnd: resolvedPeriodEnd || subscription.currentPeriodEnd,
          cancelAtPeriodEnd: false,
        },
      });
      await this.upsertBillingCustomer(
        updated.userId,
        updated.stripeCustomerId
      );

      await this.onTierChange(subscription.userId);
      await this.logBillingAudit({
        userId: subscription.userId,
        subscriptionId: subscription.id,
        source: 'webhook',
        action: 'subscription_updated',
        oldTier: subscription.tier,
        newTier: resolvedTier,
        oldStatus: subscription.status,
        newStatus: resolvedStatus,
        metadata: { stripe_subscription_id: stripeSubscriptionId },
      });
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
      const updated = await this.prisma.subscription.update({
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
      await this.upsertBillingCustomer(targetUserId, updated.stripeCustomerId);
    } else {
      const created = await this.prisma.subscription.create({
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
      await this.upsertBillingCustomer(targetUserId, created.stripeCustomerId);
    }

    await this.onTierChange(targetUserId);
    await this.logBillingAudit({
      userId: targetUserId,
      source: 'webhook',
      action: 'subscription_upserted',
      oldTier: userSubscription?.tier,
      newTier: resolvedTier,
      oldStatus: userSubscription?.status,
      newStatus: resolvedStatus,
      metadata: { stripe_subscription_id: stripeSubscriptionId },
    });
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

    const updated = await this.prisma.subscription.update({
      where: { id: subscription.id },
      data: { tier: 'free', status: 'cancelled' },
    });

    await this.onTierChange(subscription.userId);
    await this.logBillingAudit({
      userId: subscription.userId,
      subscriptionId: updated.id,
      source: 'webhook',
      action: 'subscription_deleted',
      oldTier: subscription.tier,
      newTier: 'free',
      oldStatus: subscription.status,
      newStatus: 'cancelled',
      metadata: { stripe_subscription_id: stripeSubscriptionId },
    });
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

    const updated = await this.prisma.subscription.update({
      where: { id: subscription.id },
      data: { status: 'past_due' },
    });
    await this.onTierChange(subscription.user.id);
    await this.logBillingAudit({
      userId: subscription.user.id,
      subscriptionId: updated.id,
      source: 'webhook',
      action: 'payment_failed',
      oldTier: subscription.tier,
      newTier: subscription.tier,
      oldStatus: subscription.status,
      newStatus: 'past_due',
      metadata: { stripe_subscription_id: stripeSubscriptionId },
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

  private async findEntitledSubscription(userId: string) {
    return this.prisma.subscription.findFirst({
      where: {
        userId,
        status: { in: [...ENTITLEMENT_STATUSES] },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async findCurrentSubscription(userId: string) {
    return this.prisma.subscription.findFirst({
      where: {
        userId,
        status: { in: [...CURRENT_SUBSCRIPTION_STATUSES] },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async requireEntitledSubscription(userId: string) {
    const subscription = await this.findEntitledSubscription(userId);
    if (!subscription || !subscription.stripeSubscriptionId) {
      throw new NotFoundException(
        'No active subscription found. Subscribe first.'
      );
    }
    return subscription;
  }

  private async getExistingCustomerId(
    userId: string
  ): Promise<string | undefined> {
    const customer = await this.prisma.billingCustomer.findUnique({
      where: { userId },
      select: { stripeCustomerId: true },
    });

    return customer?.stripeCustomerId;
  }

  private async upsertBillingCustomer(
    userId: string,
    stripeCustomerId: string | null
  ): Promise<void> {
    if (!stripeCustomerId) return;

    await this.prisma.billingCustomer.upsert({
      where: { userId },
      create: {
        userId,
        stripeCustomerId,
        provider: this.isStripeProvider() ? 'stripe' : 'fake',
      },
      update: {
        stripeCustomerId,
        provider: this.isStripeProvider() ? 'stripe' : 'fake',
      },
    });
  }

  private async logBillingAudit(input: {
    userId: string;
    actorUserId?: string;
    subscriptionId?: string;
    stripeEventId?: string;
    source: string;
    action: string;
    oldTier?: string | null;
    newTier?: string | null;
    oldStatus?: string | null;
    newStatus?: string | null;
    metadata?: Prisma.InputJsonValue;
  }): Promise<void> {
    await this.prisma.billingAuditEvent.create({
      data: {
        userId: input.userId,
        actorUserId: input.actorUserId,
        subscriptionId: input.subscriptionId,
        stripeEventId: input.stripeEventId,
        source: input.source,
        action: input.action,
        oldTier: input.oldTier,
        newTier: input.newTier,
        oldStatus: input.oldStatus,
        newStatus: input.newStatus,
        metadata: input.metadata,
      },
    });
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
