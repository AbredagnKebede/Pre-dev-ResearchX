import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { createCollaborationOutboxEvent } from '../../../common/outbox/outbox-events';

@Injectable()
export class ActivityLoggerService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Log activity and publish to Redis Pub/Sub if collaboration-related
   */
  async logActivity(
    researchProjectId: string,
    userId: string | null,
    action: string,
    details: Record<string, unknown> = {}
  ) {
    return this.logActivityWithClient(
      this.prisma,
      researchProjectId,
      userId,
      action,
      details
    );
  }

  async logActivityWithClient(
    prisma: Prisma.TransactionClient,
    researchProjectId: string,
    userId: string | null,
    action: string,
    details: Record<string, unknown> = {}
  ) {
    const activityLog = await prisma.activityLog.create({
      data: {
        researchProjectId,
        userId,
        action,
        details: details as Prisma.InputJsonValue,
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
      await createCollaborationOutboxEvent(prisma, {
        idempotencyKey: `activity-${activityLog.id}-redis`,
        aggregateType: 'activity_log',
        aggregateId: activityLog.id,
        payload: {
          kind: 'redis.publish',
          channel: `collaboration:${researchProjectId}`,
          message: {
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
                    name:
                      `${activityLog.user.firstName || ''} ${activityLog.user.lastName || ''}`.trim() ||
                      null,
                  }
                : null,
            },
            timestamp: activityLog.createdAt.toISOString(),
          },
        },
      });
    }

    return activityLog;
  }
}
