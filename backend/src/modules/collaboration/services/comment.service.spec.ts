import { ForbiddenException } from '@nestjs/common';
import { CommentService } from './comment.service';
import type { PrismaService } from '../../../common/prisma/prisma.service';
import type { ActivityLoggerService } from './activity-logger.service';
import type { NotificationsService } from './notifications.service';
import type { ResearchProjectAccessService } from '../../research-access/research-project-access.service';

type CommentRow = {
  id: string;
  researchProjectId: string;
  userId: string;
  parentCommentId: string | null;
  sectionName: string | null;
  content: string;
  isResolved: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  user: { id: string; email: string; firstName: string; lastName: string };
  childComments: CommentRow[];
};

function makeComment(
  id: string,
  userId: string,
  parentCommentId: string | null = null
): CommentRow {
  return {
    id,
    researchProjectId: 'project-1',
    userId,
    parentCommentId,
    sectionName: null,
    content: 'Comment text',
    isResolved: false,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    deletedAt: null,
    user: {
      id: userId,
      email: `${userId}@example.com`,
      firstName: 'Test',
      lastName: 'User',
    },
    childComments: [],
  };
}

describe('CommentService authorization and threading', () => {
  let prisma: {
    comment: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    outboxEvent: { upsert: jest.Mock };
  };
  let activityLogger: { logActivity: jest.Mock };
  let notifications: {
    notifyProjectMembersCommentCreated: jest.Mock;
    notifyMentionsInComment: jest.Mock;
  };
  let accessService: {
    assertCanCreateComment: jest.Mock;
    assertCanReadProject: jest.Mock;
    getAccessContext: jest.Mock;
    canUpdateComment: jest.Mock;
    canDeleteComment: jest.Mock;
  };
  let service: CommentService;

  beforeEach(() => {
    prisma = {
      comment: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      outboxEvent: {
        upsert: jest.fn().mockResolvedValue({}),
      },
    };
    activityLogger = { logActivity: jest.fn().mockResolvedValue({}) };
    notifications = {
      notifyProjectMembersCommentCreated: jest
        .fn()
        .mockResolvedValue(undefined),
      notifyMentionsInComment: jest.fn().mockResolvedValue(undefined),
    };
    accessService = {
      assertCanCreateComment: jest.fn().mockResolvedValue({}),
      assertCanReadProject: jest.fn().mockResolvedValue({}),
      getAccessContext: jest
        .fn()
        .mockResolvedValue({ userId: 'editor-1', role: 'editor' }),
      canUpdateComment: jest.fn().mockReturnValue(false),
      canDeleteComment: jest.fn().mockReturnValue(false),
    };

    service = new CommentService(
      prisma as unknown as PrismaService,
      activityLogger as unknown as ActivityLoggerService,
      notifications as unknown as NotificationsService,
      accessService as unknown as ResearchProjectAccessService
    );
  });

  it('rejects editor moderation of another user comment', async () => {
    prisma.comment.findUnique.mockResolvedValue(
      makeComment('comment-1', 'author-1')
    );

    await expect(
      service.updateComment('comment-1', 'editor-1', 'Updated')
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(prisma.comment.update).not.toHaveBeenCalled();
  });

  it('creates comments with activity, realtime outbox, and member notifications', async () => {
    const created = makeComment('comment-1', 'commenter-1');
    created.sectionName = 'Market';
    created.content = '@member@example.com hello';
    prisma.comment.create.mockResolvedValue(created);

    const result = await service.createComment(
      'project-1',
      'commenter-1',
      created.content,
      'Market',
      null
    );

    expect(accessService.assertCanCreateComment).toHaveBeenCalledWith(
      'project-1',
      'commenter-1'
    );
    expect(prisma.comment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          researchProjectId: 'project-1',
          userId: 'commenter-1',
          content: created.content,
          sectionName: 'Market',
        }),
      })
    );
    expect(activityLogger.logActivity).toHaveBeenCalledWith(
      'project-1',
      'commenter-1',
      'commented',
      expect.objectContaining({ comment_id: 'comment-1' })
    );
    expect(prisma.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          eventType: 'collaboration.side_effect',
        }),
      })
    );
    expect(notifications.notifyProjectMembersCommentCreated).toHaveBeenCalled();
    expect(notifications.notifyMentionsInComment).toHaveBeenCalledWith(
      expect.objectContaining({ commentText: created.content })
    );
    expect(result.comment_id).toBe('comment-1');
  });

  it('rejects replies to deleted parent comments', async () => {
    const parent = makeComment('parent-1', 'author-1');
    parent.deletedAt = new Date();
    prisma.comment.findUnique.mockResolvedValue(parent);

    await expect(
      service.createComment(
        'project-1',
        'commenter-1',
        'Reply',
        null,
        'parent-1'
      )
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(prisma.comment.create).not.toHaveBeenCalled();
  });

  it('allows owner moderation when the access service grants it', async () => {
    const updated = makeComment('comment-1', 'author-1');
    updated.content = 'Moderated';
    prisma.comment.findUnique.mockResolvedValue(
      makeComment('comment-1', 'author-1')
    );
    prisma.comment.update.mockResolvedValue(updated);
    accessService.getAccessContext.mockResolvedValue({
      userId: 'owner-1',
      role: 'owner',
    });
    accessService.canUpdateComment.mockReturnValue(true);

    const result = await service.updateComment(
      'comment-1',
      'owner-1',
      'Moderated'
    );

    expect(result.content).toBe('Moderated');
    expect(prisma.comment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { content: 'Moderated' },
      })
    );
  });

  it('updates resolved state without mention notifications when content is unchanged', async () => {
    const updated = makeComment('comment-1', 'author-1');
    updated.isResolved = true;
    prisma.comment.findUnique.mockResolvedValue(
      makeComment('comment-1', 'author-1')
    );
    prisma.comment.update.mockResolvedValue(updated);
    accessService.canUpdateComment.mockReturnValue(true);

    const result = await service.updateComment(
      'comment-1',
      'author-1',
      undefined,
      true
    );

    expect(prisma.comment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { isResolved: true },
      })
    );
    expect(result.is_resolved).toBe(true);
  });

  it('soft-deletes comments when access service grants delete capability', async () => {
    prisma.comment.findUnique.mockResolvedValue(
      makeComment('comment-1', 'author-1')
    );
    prisma.comment.update.mockResolvedValue({});
    accessService.canDeleteComment.mockReturnValue(true);

    await expect(
      service.deleteComment('comment-1', 'author-1')
    ).resolves.toEqual({ success: true });

    expect(prisma.comment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { deletedAt: expect.any(Date) },
      })
    );
    expect(prisma.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: 'comment-comment-1-deleted-redis' },
      })
    );
  });

  it('paginates root comments and includes replies without orphaning threads', async () => {
    const root = makeComment('root-1', 'author-1');
    const reply = makeComment('reply-1', 'author-2', 'root-1');
    root.childComments = [reply];
    prisma.comment.findMany.mockResolvedValue([root]);
    prisma.comment.count.mockResolvedValue(1);

    const result = await service.getComments(
      'project-1',
      'commenter-1',
      null,
      1,
      20
    );

    expect(accessService.assertCanReadProject).toHaveBeenCalledWith(
      'project-1',
      'commenter-1'
    );
    expect(prisma.comment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ parentCommentId: null }),
        skip: 0,
        take: 20,
      })
    );
    expect(result.data).toHaveLength(1);
    expect(result.data[0]?.childComments).toHaveLength(1);
  });
});
