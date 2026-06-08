import { ForbiddenException } from '@nestjs/common';
import { UsageCounterService } from './usage-counter.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { BillingService } from './billing.service';
import { Prisma } from '@prisma/client';

describe('UsageCounterService', () => {
  let service: UsageCounterService;
  let billingService: { getUserTier: jest.Mock };
  let prisma: {
    usageCounter: { findUnique: jest.Mock; updateMany: jest.Mock };
  };
  let tx: { $queryRaw: jest.Mock };

  beforeEach(() => {
    billingService = {
      getUserTier: jest.fn().mockResolvedValue({
        tier: 'free',
        limits: {
          researches_per_month: 1,
          chat_messages_per_project: 50,
          retention_days: 7,
          collaboration: false,
          monitoring: false,
        },
      }),
    };
    prisma = {
      usageCounter: {
        findUnique: jest.fn(),
        updateMany: jest.fn(),
      },
    };
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ used: 1, limit_value: 1 }]),
    };

    service = new UsageCounterService(
      prisma as unknown as PrismaService,
      billingService as unknown as BillingService
    );
  });

  it('claims research usage atomically inside the caller transaction', async () => {
    await service.claimResearchSubmission(
      '00000000-0000-0000-0000-000000000001',
      tx as unknown as Prisma.TransactionClient
    );

    expect(billingService.getUserTier).toHaveBeenCalledWith(
      '00000000-0000-0000-0000-000000000001'
    );
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('throws a structured upgrade error when the atomic claim is denied', async () => {
    tx.$queryRaw.mockResolvedValue([]);

    await expect(
      service.claimResearchSubmission(
        '00000000-0000-0000-0000-000000000001',
        tx as unknown as Prisma.TransactionClient
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not write a counter for unlimited chat usage', async () => {
    billingService.getUserTier.mockResolvedValue({
      tier: 'enterprise',
      limits: {
        researches_per_month: -1,
        chat_messages_per_project: -1,
        retention_days: -1,
        collaboration: true,
        monitoring: true,
      },
    });

    await service.claimChatMessage(
      '00000000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000002',
      tx as unknown as Prisma.TransactionClient
    );

    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('throws a chat-specific limit error when chat claim is denied', async () => {
    tx.$queryRaw.mockResolvedValue([]);

    await expect(
      service.claimChatMessage(
        '00000000-0000-0000-0000-000000000001',
        '00000000-0000-0000-0000-000000000002',
        tx as unknown as Prisma.TransactionClient
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('reads existing usage counters for UI/reporting surfaces', async () => {
    prisma.usageCounter.findUnique.mockResolvedValue({ used: 1, limit: 1 });

    await service.getResearchUsage('00000000-0000-0000-0000-000000000001');
    await service.getChatUsage(
      '00000000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000002'
    );

    expect(prisma.usageCounter.findUnique).toHaveBeenCalledTimes(2);
  });

  it('refunds a reserved chat message without decrementing below zero', async () => {
    await service.refundChatMessage(
      '00000000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000002'
    );

    expect(prisma.usageCounter.updateMany).toHaveBeenCalledWith({
      where: {
        userId: '00000000-0000-0000-0000-000000000001',
        resource: 'chat_messages_per_project',
        scopeKey: '00000000-0000-0000-0000-000000000002',
        periodKey: 'lifetime',
        used: { gt: 0 },
      },
      data: {
        used: { decrement: 1 },
      },
    });
  });
});
