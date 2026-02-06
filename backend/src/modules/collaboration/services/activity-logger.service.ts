import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { RedisService } from '../../../common/redis/redis.service';

@Injectable()
export class ActivityLoggerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /**
   * Log activity and publish to Redis Pub/Sub if collaboration-related
   */
  async logActivity(
    researchProjectId: string,
    userId: string | null,
    action: string,
    details: Record<string, any> = {},
  ) {
    const activityLog = await this.prisma.activityLog.create({
      data: {
        researchProjectId,
        userId,
        action,
        details,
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

    const collaborationActions = [
      'invited',
      'invite_accepted',
      'invite_revoked',
      'invite_resent',
      'member_joined',
      'member_removed',
      'role_changed',
      'commented',
      'comment_updated',
      'comment_deleted',
    ];

    if (collaborationActions.includes(action)) {
      await this.publishToRedis(researchProjectId, {
        type: 'activity:new',
        research_id: researchProjectId,
        data: {
          id: activityLog.id,
          action: activityLog.action,
          details: activityLog.details,
          created_at: activityLog.createdAt.toISOString(),
          user: activityLog.user
            ? {
                id: activityLog.user.id,
                email: activityLog.user.email,
                name: `${activityLog.user.firstName || ''} ${activityLog.user.lastName || ''}`.trim() || null,
              }
            : null,
        },
        timestamp: activityLog.createdAt.toISOString(),
      });
    }

    return activityLog;
  }

  /**
   * Publish event to Redis Pub/Sub channel
   */
  private async publishToRedis(
    researchProjectId: string,
    message: any,
  ): Promise<void> {
    try {
      const channel = `collaboration:${researchProjectId}`;
      const client = this.redis.getClient();
      await client.publish(channel, JSON.stringify(message));
    } catch (error) {
      console.error('Failed to publish to Redis Pub/Sub:', error);
    }
  }
}
