import { NotificationsService } from './notifications.service';
import type { PrismaService } from '../../../common/prisma/prisma.service';

describe('NotificationsService', () => {
  let prisma: {
    outboxEvent: { upsert: jest.Mock };
    researchProject: { findUnique: jest.Mock };
    user: { findMany: jest.Mock };
  };
  let service: NotificationsService;

  beforeEach(() => {
    prisma = {
      outboxEvent: {
        upsert: jest.fn().mockResolvedValue({}),
      },
      researchProject: {
        findUnique: jest.fn(),
      },
      user: {
        findMany: jest.fn(),
      },
    };
    service = new NotificationsService(prisma as unknown as PrismaService);
  });

  it('creates notification side-effect outbox instead of writing notifications inline', async () => {
    await service.createAndPublish({
      userId: 'user-1',
      type: 'invite',
      title: 'Invite received',
      data: { inviteId: 'invite-1' },
    });

    expect(prisma.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          eventType: 'collaboration.side_effect',
          payload: expect.objectContaining({
            kind: 'notification.create',
            userId: 'user-1',
            notificationType: 'invite',
          }),
        }),
      })
    );
  });

  it('notifies all project members except the actor for new comments', async () => {
    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project',
      ownerId: 'owner-1',
      teamMembers: [{ userId: 'actor-1' }, { userId: 'member-1' }],
    });

    await service.notifyProjectMembersCommentCreated({
      researchProjectId: 'project-1',
      actorUserId: 'actor-1',
      commentId: 'comment-1',
      sectionName: 'Market',
      actorName: 'Actor',
      actorEmail: 'actor@example.com',
      commentPreview: 'Preview',
    });

    const payloads = prisma.outboxEvent.upsert.mock.calls.map(
      (call: unknown[]) =>
        (call[0] as { create: { payload: unknown } }).create.payload
    );
    expect(payloads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: 'owner-1' }),
        expect.objectContaining({ userId: 'member-1' }),
      ])
    );
    expect(payloads).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ userId: 'actor-1' })])
    );
  });

  it('only sends mention notifications to project members', async () => {
    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project',
      ownerId: 'owner-1',
      teamMembers: [{ userId: 'member-1' }],
    });
    prisma.user.findMany.mockResolvedValue([
      {
        id: 'member-1',
        email: 'member@example.com',
        firstName: 'Team',
        lastName: 'Member',
      },
      {
        id: 'stranger-1',
        email: 'stranger@example.com',
        firstName: 'Strange',
        lastName: 'User',
      },
    ]);

    await service.notifyMentionsInComment({
      researchProjectId: 'project-1',
      actorUserId: 'actor-1',
      actorName: 'Actor',
      actorEmail: 'actor@example.com',
      commentId: 'comment-1',
      sectionName: null,
      commentText: '@member@example.com @stranger@example.com',
    });

    const payloads = prisma.outboxEvent.upsert.mock.calls.map(
      (call: unknown[]) =>
        (call[0] as { create: { payload: unknown } }).create.payload
    );
    expect(payloads).toEqual([expect.objectContaining({ userId: 'member-1' })]);
  });

  it('routes each typed notification helper through createAndPublish with the right type', async () => {
    const publish = jest
      .spyOn(service, 'createAndPublish')
      .mockResolvedValue(undefined);

    await service.notifyInviteReceived({
      recipientUserId: 'u1',
      researchProjectId: 'p1',
      researchTitle: 'P',
      role: 'viewer',
      invitedByUserId: 'owner-1',
      invitedByEmail: 'owner@example.com',
      inviteId: 'i1',
      expiresAt: '2026-01-08T00:00:00.000Z',
    });
    await service.notifyInviteAccepted({
      recipientUserId: 'u1',
      researchProjectId: 'p1',
      researchTitle: 'P',
      acceptedByUserId: 'u2',
      acceptedByEmail: 'u2@example.com',
      role: 'viewer',
      inviteId: 'i1',
    });
    await service.notifyMemberRoleChanged({
      recipientUserId: 'u1',
      researchProjectId: 'p1',
      researchTitle: 'P',
      oldRole: 'viewer',
      newRole: 'editor',
    });
    await service.notifyMemberRemoved({
      recipientUserId: 'u1',
      researchProjectId: 'p1',
      researchTitle: 'P',
    });
    await service.notifyMonitoringAlert({
      recipientUserId: 'u1',
      researchProjectId: 'p1',
      researchTitle: 'P',
      alertId: 'a1',
      alertType: 'competitor_change',
      title: 'Alert',
      severity: 'high',
    });
    await service.notifyBillingEvent({
      recipientUserId: 'u1',
      eventType: 'payment_failed',
      title: 'Payment failed',
    });
    await service.notifySystemFailure({
      recipientUserId: 'u1',
      title: 'System failure',
    });

    const types = publish.mock.calls.map(call => call[0].type);
    expect(types).toEqual([
      'invite',
      'invite',
      'system',
      'system',
      'monitoring_alert',
      'billing',
      'system',
    ]);
  });
});
