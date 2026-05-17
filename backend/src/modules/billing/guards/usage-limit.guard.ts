import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { BillingService } from '../services/billing.service';
import { UsageCounterService } from '../services/usage-counter.service';
import { CHECK_RESEARCH_LIMIT_KEY } from '../decorators/check-research-limit.decorator';
import { CHECK_CHAT_LIMIT_KEY } from '../decorators/check-chat-limit.decorator';

@Injectable()
export class UsageLimitGuard implements CanActivate {
  /* istanbul ignore next -- Nest dependency injection constructor has no runtime branch behavior. */
  constructor(
    private readonly reflector: Reflector,
    private readonly billingService: BillingService,
    private readonly prisma: PrismaService,
    private readonly usageCounterService: UsageCounterService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const checkResearch = this.reflector.getAllAndOverride<boolean>(
      CHECK_RESEARCH_LIMIT_KEY,
      [context.getHandler(), context.getClass()]
    );

    const checkChat = this.reflector.getAllAndOverride<boolean>(
      CHECK_CHAT_LIMIT_KEY,
      [context.getHandler(), context.getClass()]
    );

    if (!checkResearch && !checkChat) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const userId = request.user?.id || request.user?.sub;

    if (!userId) {
      return false;
    }

    const { tier, limits } = await this.billingService.getUserTier(userId);

    if (checkResearch) {
      await this.enforceResearchLimit(
        userId,
        tier,
        limits.researches_per_month
      );
    }

    if (checkChat) {
      const projectId =
        request.params?.researchProjectId ||
        request.params?.projectId ||
        request.params?.id ||
        request.body?.research_project_id;

      if (projectId) {
        await this.enforceChatLimit(
          userId,
          projectId,
          tier,
          limits.chat_messages_per_project
        );
      }
    }

    return true;
  }

  private async enforceResearchLimit(
    userId: string,
    tier: string,
    limit: number
  ): Promise<void> {
    if (limit === -1) return; // unlimited

    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const count = await this.prisma.researchProject.count({
      where: {
        ownerId: userId,
        createdAt: { gte: startOfMonth },
      },
    });

    if (count >= limit) {
      throw new ForbiddenException({
        statusCode: 403,
        message: `Monthly research limit reached (${count}/${limit})`,
        error: 'Usage Limit Exceeded',
        current_tier: tier,
        usage: { current: count, limit },
        resource: 'researches_per_month',
        upgrade_url: '/billing',
      });
    }
  }

  private async enforceChatLimit(
    userId: string,
    projectId: string,
    tier: string,
    limit: number
  ): Promise<void> {
    if (limit === -1) return; // unlimited

    const [counter, historicalCount] = await Promise.all([
      this.usageCounterService.getChatUsage(userId, projectId),
      this.prisma.chatMessage.count({
        where: {
          userId,
          researchProjectId: projectId,
          role: 'user',
        },
      }),
    ]);
    const count = Math.max(counter?.used ?? 0, historicalCount);

    if (count >= limit) {
      throw new ForbiddenException({
        statusCode: 403,
        message: `Chat message limit reached for this project (${count}/${limit})`,
        error: 'Usage Limit Exceeded',
        current_tier: tier,
        usage: { current: count, limit },
        resource: 'chat_messages_per_project',
        upgrade_url: '/billing',
      });
    }
  }
}
