import { ActivityLoggerService } from './activity-logger.service';

describe('ActivityLoggerService', () => {
  it('writes activity rows and creates realtime outbox for collaboration actions', async () => {
    const prisma = {
      activityLog: {
        create: jest.fn().mockResolvedValue({
          id: 'activity-1',
          action: 'commented',
          details: { comment_id: 'comment-1' },
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          user: {
            id: 'user-1',
            email: 'user@example.com',
            firstName: 'Test',
            lastName: 'User',
          },
        }),
      },
      outboxEvent: {
        upsert: jest.fn().mockResolvedValue({}),
      },
    };
    const service = new ActivityLoggerService(prisma as any);

    const result = await service.logActivity('project-1', 'user-1', 'commented', {
      comment_id: 'comment-1',
    });

    expect(result.id).toBe('activity-1');
    expect(prisma.activityLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          researchProjectId: 'project-1',
          userId: 'user-1',
          action: 'commented',
        }),
      }),
    );
    expect(prisma.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: 'activity-activity-1-redis' },
        create: expect.objectContaining({
          eventType: 'collaboration.side_effect',
        }),
      }),
    );
  });

  it('does not publish realtime events for non-collaboration actions', async () => {
    const prisma = {
      activityLog: {
        create: jest.fn().mockResolvedValue({
          id: 'activity-2',
          action: 'internal_note',
          details: {},
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          user: null,
        }),
      },
      outboxEvent: {
        upsert: jest.fn(),
      },
    };
    const service = new ActivityLoggerService(prisma as any);

    await service.logActivity('project-1', null, 'internal_note', {});

    expect(prisma.outboxEvent.upsert).not.toHaveBeenCalled();
  });
});
