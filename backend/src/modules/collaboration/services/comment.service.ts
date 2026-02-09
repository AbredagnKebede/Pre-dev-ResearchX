import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { RedisService } from '../../../common/redis/redis.service';
import { RbacService } from './rbac.service';
import { ActivityLoggerService } from './activity-logger.service';
import { NotificationsService } from './notifications.service';

@Injectable()
export class CommentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly rbacService: RbacService,
    private readonly activityLogger: ActivityLoggerService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Create a new comment
   */
  async createComment(
    researchProjectId: string,
    userId: string,
    content: string,
    sectionName: string | null = null,
    parentCommentId: string | null = null,
  ) {
    await this.rbacService.checkMinimumRole(researchProjectId, userId, 'commenter');

    if (parentCommentId) {
      const parentComment = await this.prisma.comment.findUnique({
        where: { id: parentCommentId },
      });

      if (!parentComment || parentComment.researchProjectId !== researchProjectId) {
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

    await this.activityLogger.logActivity(researchProjectId, userId, 'commented', {
      comment_id: comment.id,
      section_name: sectionName,
    });

    await this.publishCommentCreated(researchProjectId, comment);
    await this.publishNotificationCommentCreated(researchProjectId, comment);
    await this.publishNotificationMentions(researchProjectId, comment, comment.content);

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
        name: `${comment.user.firstName || ''} ${comment.user.lastName || ''}`.trim() || null,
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
    limit: number = 50,
  ) {
    await this.rbacService.checkMinimumRole(researchProjectId, userId, 'viewer');

    const skip = (page - 1) * limit;

    const where: any = {
      researchProjectId,
      deletedAt: null,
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
        },
        orderBy: {
          createdAt: 'asc',
        },
        skip,
        take: limit,
      }),
      this.prisma.comment.count({ where }),
    ]);

    const commentMap = new Map();
    const rootComments: any[] = [];

    comments.forEach((comment) => {
      const commentData = {
        comment_id: comment.id,
        content: comment.content,
        section_name: comment.sectionName,
        is_resolved: comment.isResolved,
        created_at: comment.createdAt.toISOString(),
        updated_at: comment.updatedAt.toISOString(),
        user: {
          id: comment.user.id,
          name: `${comment.user.firstName || ''} ${comment.user.lastName || ''}`.trim() || null,
          email: comment.user.email,
        },
        childComments: [],
      };

      commentMap.set(comment.id, commentData);

      if (!comment.parentCommentId) {
        rootComments.push(commentData);
      } else {
        const parent = commentMap.get(comment.parentCommentId);
        if (parent) {
          parent.childComments.push(commentData);
        } else {
          rootComments.push(commentData);
        }
      }
    });

    return {
      data: rootComments,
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
    isResolved?: boolean,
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

    const userRole = await this.rbacService.getUserRole(
      comment.researchProjectId,
      userId,
    );

    if (!userRole) {
      throw new ForbiddenException('You do not have access to this project');
    }

    const isOwner = comment.userId === userId;
    const canEdit = isOwner || userRole === 'owner' || userRole === 'editor';

    if (!canEdit) {
      throw new ForbiddenException('You do not have permission to edit this comment');
    }

    const updateData: any = {};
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
      },
    );

    await this.publishCommentUpdated(comment.researchProjectId, updatedComment);
    if (content !== undefined) {
      await this.publishNotificationMentions(
        comment.researchProjectId,
        updatedComment,
        content,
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
        name: `${updatedComment.user.firstName || ''} ${updatedComment.user.lastName || ''}`.trim() || null,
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

    const userRole = await this.rbacService.getUserRole(
      comment.researchProjectId,
      userId,
    );

    if (!userRole) {
      throw new ForbiddenException('You do not have access to this project');
    }

    const isOwner = comment.userId === userId;
    const canDelete = isOwner || userRole === 'owner' || userRole === 'editor';

    if (!canDelete) {
      throw new ForbiddenException('You do not have permission to delete this comment');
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
      },
    );

    await this.publishCommentDeleted(comment.researchProjectId, commentId);

    return {
      success: true,
    };
  }

  /**
   * Publish comment created event to Redis
   */
  private async publishCommentCreated(researchProjectId: string, comment: any): Promise<void> {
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
            name: `${comment.user.firstName || ''} ${comment.user.lastName || ''}`.trim() || null,
            email: comment.user.email,
          },
        },
        timestamp: new Date().toISOString(),
      };

      const channel = `collaboration:${researchProjectId}`;
      await this.redis.getClient().publish(channel, JSON.stringify(message));
    } catch (error) {
      console.error('Failed to publish comment created event:', error);
    }
  }

  private async publishNotificationCommentCreated(
    researchProjectId: string,
    comment: any,
  ): Promise<void> {
    try {
      const actorName =
        `${comment.user.firstName || ''} ${comment.user.lastName || ''}`.trim() || null;

      // Keep preview short; notification UIs should not render full comments.
      const preview = String(comment.content || '').trim().slice(0, 160);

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
      console.error('Failed to publish comment notification:', error);
    }
  }

  private async publishNotificationMentions(
    researchProjectId: string,
    comment: any,
    commentText: string,
  ): Promise<void> {
    try {
      const actorName =
        `${comment.user.firstName || ''} ${comment.user.lastName || ''}`.trim() || null;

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
      console.error('Failed to publish mention notifications:', error);
    }
  }

  /**
   * Publish comment updated event to Redis
   */
  private async publishCommentUpdated(researchProjectId: string, comment: any): Promise<void> {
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
            name: `${comment.user.firstName || ''} ${comment.user.lastName || ''}`.trim() || null,
            email: comment.user.email,
          },
        },
        timestamp: new Date().toISOString(),
      };

      const channel = `collaboration:${researchProjectId}`;
      await this.redis.getClient().publish(channel, JSON.stringify(message));
    } catch (error) {
      console.error('Failed to publish comment updated event:', error);
    }
  }

  /**
   * Publish comment deleted event to Redis
   */
  private async publishCommentDeleted(researchProjectId: string, commentId: string): Promise<void> {
    try {
      const message = {
        type: 'comment:deleted',
        research_id: researchProjectId,
        data: {
          comment_id: commentId,
        },
        timestamp: new Date().toISOString(),
      };

      const channel = `collaboration:${researchProjectId}`;
      await this.redis.getClient().publish(channel, JSON.stringify(message));
    } catch (error) {
      console.error('Failed to publish comment deleted event:', error);
    }
  }
}
