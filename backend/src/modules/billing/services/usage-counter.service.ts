import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { BillingService } from './billing.service';

type PrismaWriter = Prisma.TransactionClient | PrismaService;

const RESEARCH_RESOURCE = 'researches_per_month';
const CHAT_RESOURCE = 'chat_messages_per_project';
const GLOBAL_SCOPE = 'global';
const LIFETIME_PERIOD = 'lifetime';

@Injectable()
export class UsageCounterService {
  /* istanbul ignore next -- Nest dependency injection constructor has no runtime branch behavior. */
  constructor(
    private readonly prisma: PrismaService,
    private readonly billingService: BillingService
  ) {}

  async claimResearchSubmission(
    userId: string,
    tx: PrismaWriter
  ): Promise<void> {
    const { tier, limits } = await this.billingService.getUserTier(userId);
    await this.claimUsage({
      tx,
      userId,
      tier,
      resource: RESEARCH_RESOURCE,
      scopeKey: GLOBAL_SCOPE,
      periodKey: this.currentMonthKey(),
      limit: limits.researches_per_month,
    });
  }

  async claimChatMessage(
    userId: string,
    researchProjectId: string,
    tx: PrismaWriter
  ): Promise<void> {
    const { tier, limits } = await this.billingService.getUserTier(userId);
    await this.claimUsage({
      tx,
      userId,
      tier,
      resource: CHAT_RESOURCE,
      scopeKey: researchProjectId,
      periodKey: LIFETIME_PERIOD,
      limit: limits.chat_messages_per_project,
    });
  }

  async refundChatMessage(
    userId: string,
    researchProjectId: string,
    tx: PrismaWriter = this.prisma
  ): Promise<void> {
    await tx.usageCounter.updateMany({
      where: {
        userId,
        resource: CHAT_RESOURCE,
        scopeKey: researchProjectId,
        periodKey: LIFETIME_PERIOD,
        used: { gt: 0 },
      },
      data: {
        used: { decrement: 1 },
      },
    });
  }

  async getResearchUsage(userId: string) {
    return this.getCounter(
      userId,
      RESEARCH_RESOURCE,
      GLOBAL_SCOPE,
      this.currentMonthKey()
    );
  }

  async getChatUsage(userId: string, researchProjectId: string) {
    return this.getCounter(
      userId,
      CHAT_RESOURCE,
      researchProjectId,
      LIFETIME_PERIOD
    );
  }

  private async claimUsage(args: {
    tx: PrismaWriter;
    userId: string;
    tier: string;
    resource: string;
    scopeKey: string;
    periodKey: string;
    limit: number;
  }): Promise<void> {
    if (args.limit === -1) return;

    const rows = await args.tx.$queryRaw<
      Array<{ used: number; limit_value: number }>
    >`
      INSERT INTO usage_counters (
        user_id,
        resource,
        scope_key,
        period_key,
        used,
        limit_value,
        created_at,
        updated_at
      )
      VALUES (
        ${args.userId}::uuid,
        ${args.resource},
        ${args.scopeKey},
        ${args.periodKey},
        1,
        ${args.limit},
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT (user_id, resource, scope_key, period_key)
      DO UPDATE SET
        used = usage_counters.used + 1,
        limit_value = EXCLUDED.limit_value,
        updated_at = CURRENT_TIMESTAMP
      WHERE usage_counters.used < EXCLUDED.limit_value
      RETURNING used, limit_value
    `;

    if (rows.length === 0) {
      throw new ForbiddenException({
        statusCode: 403,
        message: this.limitMessage(args.resource, args.limit),
        error: 'Usage Limit Exceeded',
        current_tier: args.tier,
        usage: { limit: args.limit },
        resource: args.resource,
        upgrade_url: '/billing',
      });
    }
  }

  private async getCounter(
    userId: string,
    resource: string,
    scopeKey: string,
    periodKey: string
  ) {
    return this.prisma.usageCounter.findUnique({
      where: {
        ux_usage_counter_scope: {
          userId,
          resource,
          scopeKey,
          periodKey,
        },
      },
    });
  }

  private currentMonthKey(): string {
    const now = new Date();
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(
      2,
      '0'
    )}`;
  }

  private limitMessage(resource: string, limit: number): string {
    if (resource === RESEARCH_RESOURCE) {
      return `Monthly research limit reached (${limit}/${limit})`;
    }
    return `Chat message limit reached for this project (${limit}/${limit})`;
  }
}
