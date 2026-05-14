import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  let prisma: any;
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
    service = new NotificationsService(prisma);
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
      }),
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

    const payloads = prisma.outboxEvent.upsert.mock.calls.map(([args]: any[]) => args.create.payload);
    expect(payloads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: 'owner-1' }),
        expect.objectContaining({ userId: 'member-1' }),
      ]),
    );
    expect(payloads).not.toEqual(expect.arrayContaining([expect.objectContaining({ userId: 'actor-1' })]));
  });

  it('only sends mention notifications to project members', async () => {
    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project',
      ownerId: 'owner-1',
      teamMembers: [{ userId: 'member-1' }],
    });
    prisma.user.findMany.mockResolvedValue([
      { id: 'member-1', email: 'member@example.com', firstName: 'Team', lastName: 'Member' },
      { id: 'stranger-1', email: 'stranger@example.com', firstName: 'Strange', lastName: 'User' },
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

    const payloads = prisma.outboxEvent.upsert.mock.calls.map(([args]: any[]) => args.create.payload);
    expect(payloads).toEqual([expect.objectContaining({ userId: 'member-1' })]);
  });
});
