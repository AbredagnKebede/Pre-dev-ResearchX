import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ActivityLoggerService } from './activity-logger.service';
import { NotificationsService } from './notifications.service';
import { ResearchProjectAccessService } from '../../research-access/research-project-access.service';
import { createCollaborationOutboxEvent } from '../../../common/outbox/outbox-events';

type CommentUser = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
};

type CommentWithUser = {
  id: string;
  content: string;
  sectionName: string | null;
  parentCommentId: string | null;
  isResolved: boolean;
  userId: string;
  createdAt: Date;
  updatedAt: Date;
  user: CommentUser;
};

type CommentWithChildren = CommentWithUser & {
  childComments?: CommentWithChildren[];
};

type CommentResponse = {
  comment_id: string;
  content: string;
  section_name: string | null;
  parent_comment_id: string | null;
  is_resolved: boolean;
  created_at: string;
  updated_at: string;
  user: { id: string; name: string | null; email: string };
  childComments: CommentResponse[];
};

@Injectable()
export class CommentService {
  private readonly logger = new Logger(CommentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly activityLogger: ActivityLoggerService,
    private readonly notifications: NotificationsService,
    private readonly accessService: ResearchProjectAccessService
  ) {}

  /**
   * Create a new comment
   */
  async createComment(
    researchProjectId: string,
    userId: string,
    content: string,
    sectionName: string | null = null,
    parentCommentId: string | null = null
  ) {
    await this.accessService.assertCanCreateComment(researchProjectId, userId);

    if (parentCommentId) {
      const parentComment = await this.prisma.comment.findUnique({
        where: { id: parentCommentId },
      });

      if (
        !parentComment ||
        parentComment.researchProjectId !== researchProjectId
      ) {
        throw new NotFoundException('Parent comment not found');
      }

      if (parentComment.deletedAt) {
        throw new ForbiddenException('Cannot reply to deleted comment');
      }
    }

    const comment = await this.prisma.comment.create({
      data: {
        researchProjectId,
        userId,
        content,
        sectionName,
        parentCommentId,
        isResolved: false,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    await this.activityLogger.logActivity(
      researchProjectId,
      userId,
      'commented',
      {
        comment_id: comment.id,
        section_name: sectionName,
      }
    );

    await this.publishCommentCreated(researchProjectId, comment);
    await this.publishNotificationCommentCreated(researchProjectId, comment);
    await this.publishNotificationMentions(
      researchProjectId,
      comment,
      comment.content
    );

    return {
      comment_id: comment.id,
      content: comment.content,
      section_name: comment.sectionName,
      parent_comment_id: comment.parentCommentId,
      is_resolved: comment.isResolved,
      created_at: comment.createdAt.toISOString(),
      updated_at: comment.updatedAt.toISOString(),
      user: {
        id: comment.user.id,
        name:
          `${comment.user.firstName || ''} ${comment.user.lastName || ''}`.trim() ||
          null,
        email: comment.user.email,
      },
      childComments: [],
    };
  }

  /**
   * Get comments with threading
   */
  async getComments(
    researchProjectId: string,
    userId: string,
    sectionName: string | null = null,
    page: number = 1,
    limit: number = 50
  ) {
    await this.accessService.assertCanReadProject(researchProjectId, userId);

    const skip = (page - 1) * limit;

    const where: Prisma.CommentWhereInput = {
      researchProjectId,
      deletedAt: null,
      parentCommentId: null,
    };

    if (sectionName) {
      where.sectionName = sectionName;
    }

    const [comments, total] = await Promise.all([
      this.prisma.comment.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
            },
          },
          childComments: {
            where: {
              deletedAt: null,
            },
            include: {
              user: {
                select: {
                  id: true,
                  email: true,
                  firstName: true,
                  lastName: true,
                },
              },
            },
            orderBy: {
              createdAt: 'asc',
            },
          },
        },
        orderBy: {
          createdAt: 'asc',
        },
        skip,
        take: limit,
      }),
      this.prisma.comment.count({ where }),
    ]);

    const toResponse = (comment: CommentWithChildren): CommentResponse => ({
      comment_id: comment.id,
      content: comment.content,
      section_name: comment.sectionName,
      parent_comment_id: comment.parentCommentId,
      is_resolved: comment.isResolved,
      created_at: comment.createdAt.toISOString(),
      updated_at: comment.updatedAt.toISOString(),
      user: {
        id: comment.user.id,
        name:
          `${comment.user.firstName || ''} ${comment.user.lastName || ''}`.trim() ||
          null,
        email: comment.user.email,
      },
      childComments: (comment.childComments ?? []).map(toResponse),
    });

    return {
      data: comments.map(toResponse),
      pagination: {
        page,
        limit,
        total,
      },
    };
  }

  /**
   * Update comment
   */
  async updateComment(
    commentId: string,
    userId: string,
    content?: string,
    isResolved?: boolean
  ) {
    const comment = await this.prisma.comment.findUnique({
      where: { id: commentId },
      include: {
        user: true,
      },
    });

    if (!comment) {
      throw new NotFoundException('Comment not found');
    }

    if (comment.deletedAt) {
      throw new NotFoundException('Comment has been deleted');
    }

    const access = await this.accessService.getAccessContext(
      comment.researchProjectId,
      userId
    );

    if (!this.accessService.canUpdateComment(access, comment.userId)) {
      throw new ForbiddenException(
        'You do not have permission to edit this comment'
      );
    }

    const updateData: Prisma.CommentUpdateInput = {};
    if (content !== undefined) {
      updateData.content = content;
    }
    if (isResolved !== undefined) {
      updateData.isResolved = isResolved;
    }

    const updatedComment = await this.prisma.comment.update({
      where: { id: commentId },
      data: updateData,
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    await this.activityLogger.logActivity(
      comment.researchProjectId,
      userId,
      'comment_updated',
      {
        comment_id: commentId,
      }
    );

    await this.publishCommentUpdated(comment.researchProjectId, updatedComment);
    if (content !== undefined) {
      await this.publishNotificationMentions(
        comment.researchProjectId,
        updatedComment,
        content
      );
    }

    return {
      comment_id: updatedComment.id,
      content: updatedComment.content,
      section_name: updatedComment.sectionName,
      parent_comment_id: updatedComment.parentCommentId,
      is_resolved: updatedComment.isResolved,
      created_at: updatedComment.createdAt.toISOString(),
      updated_at: updatedComment.updatedAt.toISOString(),
      user: {
        id: updatedComment.user.id,
        name:
          `${updatedComment.user.firstName || ''} ${updatedComment.user.lastName || ''}`.trim() ||
          null,
        email: updatedComment.user.email,
      },
      childComments: [],
    };
  }

  /**
   * Delete comment (soft delete)
   */
  async deleteComment(commentId: string, userId: string) {
    const comment = await this.prisma.comment.findUnique({
      where: { id: commentId },
    });

    if (!comment) {
      throw new NotFoundException('Comment not found');
    }

    if (comment.deletedAt) {
      throw new NotFoundException('Comment has already been deleted');
    }

    const access = await this.accessService.getAccessContext(
      comment.researchProjectId,
      userId
    );

    if (!this.accessService.canDeleteComment(access, comment.userId)) {
      throw new ForbiddenException(
        'You do not have permission to delete this comment'
      );
    }

    await this.prisma.comment.update({
      where: { id: commentId },
      data: {
        deletedAt: new Date(),
      },
    });

    await this.activityLogger.logActivity(
      comment.researchProjectId,
      userId,
      'comment_deleted',
      {
        comment_id: commentId,
      }
    );

    await this.publishCommentDeleted(comment.researchProjectId, commentId);

    return {
      success: true,
    };
  }

  /**
   * Publish comment created event to Redis
   */
  private async publishCommentCreated(
    researchProjectId: string,
    comment: CommentWithUser
  ): Promise<void> {
    try {
      const message = {
        type: 'comment:created',
        research_id: researchProjectId,
        data: {
          comment_id: comment.id,
          content: comment.content,
          section_name: comment.sectionName,
          parent_comment_id: comment.parentCommentId,
          is_resolved: comment.isResolved,
          created_at: comment.createdAt.toISOString(),
          user: {
            id: comment.user.id,
            name:
              `${comment.user.firstName || ''} ${comment.user.lastName || ''}`.trim() ||
              null,
            email: comment.user.email,
          },
        },
        timestamp: new Date().toISOString(),
      };

      await createCollaborationOutboxEvent(this.prisma, {
        idempotencyKey: `comment-${comment.id}-created-redis`,
        aggregateType: 'comment',
        aggregateId: comment.id,
        payload: {
          kind: 'redis.publish',
          channel: `collaboration:${researchProjectId}`,
          message,
        },
      });
    } catch (error) {
      this.logger.error(
        'Failed to publish comment created event:',
        error instanceof Error ? error.stack : String(error)
      );
    }
  }

  private async publishNotificationCommentCreated(
    researchProjectId: string,
    comment: CommentWithUser
  ): Promise<void> {
    try {
      const actorName =
        `${comment.user.firstName || ''} ${comment.user.lastName || ''}`.trim() ||
        null;

      // Keep preview short; notification UIs should not render full comments.
      const preview = String(comment.content || '')
        .trim()
        .slice(0, 160);

      await this.notifications.notifyProjectMembersCommentCreated({
        researchProjectId,
        actorUserId: comment.user.id,
        commentId: comment.id,
        sectionName: comment.sectionName ?? null,
        actorName,
        actorEmail: comment.user.email,
        commentPreview: preview,
      });
    } catch (error) {
      this.logger.error(
        'Failed to publish comment notification:',
        error instanceof Error ? error.stack : String(error)
      );
    }
  }

  private async publishNotificationMentions(
    researchProjectId: string,
    comment: CommentWithUser,
    commentText: string
  ): Promise<void> {
    try {
      const actorName =
        `${comment.user.firstName || ''} ${comment.user.lastName || ''}`.trim() ||
        null;

      await this.notifications.notifyMentionsInComment({
        researchProjectId,
        actorUserId: comment.user.id,
        actorName,
        actorEmail: comment.user.email,
        commentId: comment.id,
        sectionName: comment.sectionName ?? null,
        commentText,
      });
    } catch (error) {
      this.logger.error(
        'Failed to publish mention notifications:',
        error instanceof Error ? error.stack : String(error)
      );
    }
  }

  /**
   * Publish comment updated event to Redis
   */
  private async publishCommentUpdated(
    researchProjectId: string,
    comment: CommentWithUser
  ): Promise<void> {
    try {
      const message = {
        type: 'comment:updated',
        research_id: researchProjectId,
        data: {
          comment_id: comment.id,
          content: comment.content,
          section_name: comment.sectionName,
          is_resolved: comment.isResolved,
          updated_at: comment.updatedAt.toISOString(),
          user: {
            id: comment.user.id,
            name:
              `${comment.user.firstName || ''} ${comment.user.lastName || ''}`.trim() ||
              null,
            email: comment.user.email,
          },
        },
        timestamp: new Date().toISOString(),
      };

      await createCollaborationOutboxEvent(this.prisma, {
        idempotencyKey: `comment-${comment.id}-updated-${comment.updatedAt.getTime()}-redis`,
        aggregateType: 'comment',
        aggregateId: comment.id,
        payload: {
          kind: 'redis.publish',
          channel: `collaboration:${researchProjectId}`,
          message,
        },
      });
    } catch (error) {
      this.logger.error(
        'Failed to publish comment updated event:',
        error instanceof Error ? error.stack : String(error)
      );
    }
  }

  /**
   * Publish comment deleted event to Redis
   */
  private async publishCommentDeleted(
    researchProjectId: string,
    commentId: string
  ): Promise<void> {
    try {
      const message = {
        type: 'comment:deleted',
        research_id: researchProjectId,
        data: {
          comment_id: commentId,
        },
        timestamp: new Date().toISOString(),
      };

      await createCollaborationOutboxEvent(this.prisma, {
        idempotencyKey: `comment-${commentId}-deleted-redis`,
        aggregateType: 'comment',
        aggregateId: commentId,
        payload: {
          kind: 'redis.publish',
          channel: `collaboration:${researchProjectId}`,
          message,
        },
      });
    } catch (error) {
      this.logger.error(
        'Failed to publish comment deleted event:',
        error instanceof Error ? error.stack : String(error)
      );
    }
  }
}
