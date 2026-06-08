import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UsageLimitGuard } from './usage-limit.guard';
import { BillingService } from '../services/billing.service';
import { UsageCounterService } from '../services/usage-counter.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { CHECK_CHAT_LIMIT_KEY } from '../decorators/check-chat-limit.decorator';
import { CHECK_RESEARCH_LIMIT_KEY } from '../decorators/check-research-limit.decorator';

function context(request: Record<string, unknown>): ExecutionContext {
  return {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe('UsageLimitGuard', () => {
  let reflector: { getAllAndOverride: jest.Mock };
  let billingService: { getUserTier: jest.Mock };
  let prisma: {
    researchProject: { count: jest.Mock };
    chatMessage: { count: jest.Mock };
  };
  let usageCounterService: { getChatUsage: jest.Mock };
  let guard: UsageLimitGuard;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() };
    billingService = {
      getUserTier: jest.fn().mockResolvedValue({
        tier: 'free',
        limits: {
          researches_per_month: 1,
          chat_messages_per_project: 50,
        },
      }),
    };
    prisma = {
      researchProject: { count: jest.fn().mockResolvedValue(0) },
      chatMessage: { count: jest.fn().mockResolvedValue(0) },
    };
    usageCounterService = {
      getChatUsage: jest.fn().mockResolvedValue(null),
    };
    guard = new UsageLimitGuard(
      reflector as unknown as Reflector,
      billingService as unknown as BillingService,
      prisma as unknown as PrismaService,
      usageCounterService as unknown as UsageCounterService
    );
  });

  it('uses the implemented :id chat route parameter for chat quota checks', async () => {
    reflector.getAllAndOverride.mockImplementation(key =>
      key === CHECK_CHAT_LIMIT_KEY ? true : undefined
    );

    await expect(
      guard.canActivate(
        context({
          user: { id: 'user-1' },
          params: { id: 'project-1' },
          body: {},
        })
      )
    ).resolves.toBe(true);

    expect(prisma.chatMessage.count).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        researchProjectId: 'project-1',
        role: 'user',
      },
    });
    expect(usageCounterService.getChatUsage).toHaveBeenCalledWith(
      'user-1',
      'project-1'
    );
  });

  it('throws when research usage is at the free tier limit', async () => {
    reflector.getAllAndOverride.mockImplementation(key =>
      key === CHECK_RESEARCH_LIMIT_KEY ? true : undefined
    );
    prisma.researchProject.count.mockResolvedValue(1);

    await expect(
      guard.canActivate(
        context({ user: { id: 'user-1' }, params: {}, body: {} })
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('skips chat counter checks for unlimited tiers', async () => {
    reflector.getAllAndOverride.mockImplementation(key =>
      key === CHECK_CHAT_LIMIT_KEY ? true : undefined
    );
    billingService.getUserTier.mockResolvedValueOnce({
      tier: 'enterprise',
      limits: {
        researches_per_month: -1,
        chat_messages_per_project: -1,
      },
    });

    await expect(
      guard.canActivate(
        context({
          user: { id: 'user-1' },
          params: { id: 'project-1' },
          body: {},
        })
      )
    ).resolves.toBe(true);

    expect(usageCounterService.getChatUsage).not.toHaveBeenCalled();
    expect(prisma.chatMessage.count).not.toHaveBeenCalled();
  });

  it('allows requests without quota metadata and denies missing users', async () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);

    await expect(
      guard.canActivate(context({ user: { id: 'user-1' } }))
    ).resolves.toBe(true);

    reflector.getAllAndOverride.mockImplementation(key =>
      key === CHECK_RESEARCH_LIMIT_KEY ? true : undefined
    );
    await expect(
      guard.canActivate(context({ params: {}, body: {} }))
    ).resolves.toBe(false);
  });

  it('skips quota checks for unlimited tiers and missing chat project IDs', async () => {
    billingService.getUserTier.mockResolvedValue({
      tier: 'enterprise',
      limits: {
        researches_per_month: -1,
        chat_messages_per_project: -1,
      },
    });
    reflector.getAllAndOverride.mockImplementation(key =>
      key === CHECK_RESEARCH_LIMIT_KEY || key === CHECK_CHAT_LIMIT_KEY
        ? true
        : undefined
    );

    await expect(
      guard.canActivate(
        context({ user: { id: 'user-1' }, params: {}, body: {} })
      )
    ).resolves.toBe(true);
    expect(prisma.researchProject.count).not.toHaveBeenCalled();
    expect(prisma.chatMessage.count).not.toHaveBeenCalled();
  });

  it('throws when chat usage is at the project limit', async () => {
    reflector.getAllAndOverride.mockImplementation(key =>
      key === CHECK_CHAT_LIMIT_KEY ? true : undefined
    );
    prisma.chatMessage.count.mockResolvedValue(50);

    await expect(
      guard.canActivate(
        context({
          user: { id: 'user-1' },
          params: { projectId: 'project-1' },
          body: {},
        })
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('uses counter usage over historical chat rows and supports body project ids with sub users', async () => {
    reflector.getAllAndOverride.mockImplementation(key =>
      key === CHECK_CHAT_LIMIT_KEY ? true : undefined
    );
    usageCounterService.getChatUsage.mockResolvedValue({ used: 50, limit: 50 });
    prisma.chatMessage.count.mockResolvedValue(2);

    await expect(
      guard.canActivate(
        context({
          user: { sub: 'user-1' },
          params: {},
          body: { research_project_id: 'project-1' },
        })
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
