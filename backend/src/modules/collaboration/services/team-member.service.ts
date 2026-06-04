import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { RbacService } from './rbac.service';
import { ActivityLoggerService } from './activity-logger.service';
import { NotificationsService } from './notifications.service';
import { createCollaborationOutboxEvent } from '../../../common/outbox/outbox-events';

@Injectable()
export class TeamMemberService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbacService: RbacService,
    private readonly activityLogger: ActivityLoggerService,
    private readonly notifications: NotificationsService
  ) {}

  /**
   * Get paginated list of team members
   */
  async getMembers(
    researchProjectId: string,
    userId: string,
    page: number = 1,
    limit: number = 20
  ) {
    await this.rbacService.checkProjectAccess(researchProjectId, userId);

    const skip = (page - 1) * limit;

    const [members, total] = await Promise.all([
      this.prisma.teamMember.findMany({
        where: {
          researchProjectId,
          status: 'active',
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
          inviter: {
            select: {
              id: true,
            },
          },
        },
        orderBy: {
          joinedAt: 'desc',
        },
        skip,
        take: limit,
      }),
      this.prisma.teamMember.count({
        where: {
          researchProjectId,
          status: 'active',
        },
      }),
    ]);

    return {
      data: members.map(member => ({
        user_id: member.userId,
        email: member.user.email,
        name:
          `${member.user.firstName || ''} ${member.user.lastName || ''}`.trim() ||
          null,
        role: member.role,
        joined_at: member.joinedAt.toISOString(),
        invited_by: member.invitedBy,
      })),
      pagination: {
        page,
        limit,
        total,
      },
    };
  }

  /**
   * Update member role
   */
  async updateMemberRole(
    researchProjectId: string,
    userId: string,
    newRole: 'editor' | 'viewer' | 'commenter',
    updatedBy: string
  ) {
    await this.rbacService.ensureOwner(researchProjectId, updatedBy);

    const member = await this.prisma.teamMember.findUnique({
      where: {
        researchProjectId_userId: {
          researchProjectId,
          userId,
        },
      },
    });

    if (!member) {
      throw new NotFoundException('Team member not found');
    }

    if (member.role === 'owner') {
      throw new BadRequestException('Cannot change owner role');
    }

    const oldRole = member.role;

    await this.prisma.teamMember.update({
      where: {
        researchProjectId_userId: {
          researchProjectId,
          userId,
        },
      },
      data: {
        role: newRole,
      },
    });

    await this.activityLogger.logActivity(
      researchProjectId,
      updatedBy,
      'role_changed',
      {
        user_id: userId,
        old_role: oldRole,
        new_role: newRole,
      }
    );

    await this.publishRoleChanged(researchProjectId, userId, oldRole, newRole);
    await this.publishNotificationRoleChanged(
      researchProjectId,
      userId,
      oldRole,
      newRole
    );

    return {
      success: true,
      role: newRole,
    };
  }

  /**
   * Remove team member
   */
  async removeMember(
    researchProjectId: string,
    userId: string,
    removedBy: string
  ) {
    await this.rbacService.ensureOwner(researchProjectId, removedBy);

    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
    });

    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    if (project.ownerId === userId) {
      throw new BadRequestException('Cannot remove project owner');
    }

    if (userId === removedBy) {
      throw new BadRequestException('Cannot remove yourself');
    }

    const member = await this.prisma.teamMember.findUnique({
      where: {
        researchProjectId_userId: {
          researchProjectId,
          userId,
        },
      },
    });

    if (!member) {
      throw new NotFoundException('Team member not found');
    }

    if (member.role === 'owner') {
      throw new BadRequestException('Cannot remove owner');
    }

    await this.prisma.teamMember.update({
      where: {
        researchProjectId_userId: {
          researchProjectId,
          userId,
        },
      },
      data: {
        status: 'removed',
      },
    });

    await this.activityLogger.logActivity(
      researchProjectId,
      removedBy,
      'member_removed',
      {
        user_id: userId,
      }
    );

    await this.publishMemberLeft(researchProjectId, userId);
    await this.publishNotificationMemberRemoved(researchProjectId, userId);

    return {
      success: true,
    };
  }

  private async publishNotificationRoleChanged(
    researchProjectId: string,
    userId: string,
    oldRole: string,
    newRole: string
  ): Promise<void> {
    try {
      const project = await this.prisma.researchProject.findUnique({
        where: { id: researchProjectId },
        select: { id: true, title: true },
      });
      if (!project) return;

      await this.notifications.notifyMemberRoleChanged({
        recipientUserId: userId,
        researchProjectId: project.id,
        researchTitle: project.title,
        oldRole,
        newRole,
      });
    } catch (error) {
      console.error('Failed to publish role changed notification:', error);
    }
  }

  private async publishNotificationMemberRemoved(
    researchProjectId: string,
    userId: string
  ): Promise<void> {
    try {
      const project = await this.prisma.researchProject.findUnique({
        where: { id: researchProjectId },
        select: { id: true, title: true },
      });
      if (!project) return;

      await this.notifications.notifyMemberRemoved({
        recipientUserId: userId,
        researchProjectId: project.id,
        researchTitle: project.title,
      });
    } catch (error) {
      console.error('Failed to publish member removed notification:', error);
    }
  }

  /**
   * Publish role changed event to Redis
   */
  private async publishRoleChanged(
    researchProjectId: string,
    userId: string,
    oldRole: string,
    newRole: string
  ): Promise<void> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
        },
      });

      if (!user) return;

      const message = {
        type: 'member:role_changed',
        research_id: researchProjectId,
        data: {
          user_id: user.id,
          email: user.email,
          name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || null,
          old_role: oldRole,
          new_role: newRole,
        },
        timestamp: new Date().toISOString(),
      };

      await createCollaborationOutboxEvent(this.prisma, {
        idempotencyKey: `member-${researchProjectId}-${userId}-role-${newRole}-redis`,
        aggregateType: 'team_member',
        aggregateId: userId,
        payload: {
          kind: 'redis.publish',
          channel: `collaboration:${researchProjectId}`,
          message,
        },
      });
    } catch (error) {
      console.error('Failed to publish role changed event:', error);
    }
  }

  /**
   * Publish member left event to Redis
   */
  private async publishMemberLeft(
    researchProjectId: string,
    userId: string
  ): Promise<void> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
        },
      });

      if (!user) return;

      const message = {
        type: 'member:left',
        research_id: researchProjectId,
        data: {
          user_id: user.id,
          email: user.email,
          name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || null,
        },
        timestamp: new Date().toISOString(),
      };

      await createCollaborationOutboxEvent(this.prisma, {
        idempotencyKey: `member-${researchProjectId}-${userId}-left-redis`,
        aggregateType: 'team_member',
        aggregateId: userId,
        payload: {
          kind: 'redis.publish',
          channel: `collaboration:${researchProjectId}`,
          message,
        },
      });
    } catch (error) {
      console.error('Failed to publish member left event:', error);
    }
  }
}
