import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { RedisService } from '../../../common/redis/redis.service';

type NotificationCreateInput = {
  userId: string;
  type: string;
  title: string;
  body?: string | null;
  data?: Record<string, any>;
};

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /**
   * Canonical in-app notification:
   * - persisted in DB (source of truth)
   * - also published to Redis for realtime delivery via WS gateway
   */
  async createAndPublish(input: NotificationCreateInput): Promise<void> {
    const created = await this.prisma.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body ?? null,
        data: input.data ?? {},
      },
    });

    // We publish the persisted payload so clients can trust it exists in DB
    // (important for "unread" counts and reconnect hydration later).
    await this.publishToUser(created.userId, {
      type: 'notification:new',
      data: {
        id: created.id,
        userId: created.userId,
        notificationType: created.type,
        title: created.title,
        body: created.body,
        data: created.data,
        isRead: created.isRead,
        createdAt: created.createdAt.toISOString(),
      },
    });
  }

  async notifyInviteReceived(params: {
    recipientUserId: string;
    researchProjectId: string;
    researchTitle: string;
    role: string;
    invitedByUserId: string | null;
    invitedByEmail: string | null;
    inviteId: string;
    expiresAt: string;
  }): Promise<void> {
    await this.createAndPublish({
      userId: params.recipientUserId,
      type: 'invite',
      title: `You’ve been invited to “${params.researchTitle}”`,
      body: `Role: ${params.role}`,
      data: {
        kind: 'invite:received',
        inviteId: params.inviteId,
        researchProjectId: params.researchProjectId,
        role: params.role,
        invitedBy: {
          id: params.invitedByUserId,
          email: params.invitedByEmail,
        },
        expiresAt: params.expiresAt,
      },
    });
  }

  async notifyInviteAccepted(params: {
    recipientUserId: string;
    researchProjectId: string;
    researchTitle: string;
    acceptedByUserId: string;
    acceptedByEmail: string;
    role: string;
    inviteId: string;
  }): Promise<void> {
    await this.createAndPublish({
      userId: params.recipientUserId,
      type: 'invite',
      title: `Invite accepted for “${params.researchTitle}”`,
      body: `${params.acceptedByEmail} joined as ${params.role}`,
      data: {
        kind: 'invite:accepted',
        inviteId: params.inviteId,
        researchProjectId: params.researchProjectId,
        role: params.role,
        acceptedBy: {
          id: params.acceptedByUserId,
          email: params.acceptedByEmail,
        },
      },
    });
  }

  async notifyMemberRoleChanged(params: {
    recipientUserId: string;
    researchProjectId: string;
    researchTitle: string;
    oldRole: string;
    newRole: string;
  }): Promise<void> {
    await this.createAndPublish({
      userId: params.recipientUserId,
      type: 'system',
      title: `Your role changed in “${params.researchTitle}”`,
      body: `${params.oldRole} → ${params.newRole}`,
      data: {
        kind: 'member:role_changed',
        researchProjectId: params.researchProjectId,
        oldRole: params.oldRole,
        newRole: params.newRole,
      },
    });
  }

  async notifyMemberRemoved(params: {
    recipientUserId: string;
    researchProjectId: string;
    researchTitle: string;
  }): Promise<void> {
    await this.createAndPublish({
      userId: params.recipientUserId,
      type: 'system',
      title: `Removed from “${params.researchTitle}”`,
      body: 'Your access to this project was removed.',
      data: {
        kind: 'member:removed',
        researchProjectId: params.researchProjectId,
      },
    });
  }

  async notifyProjectMembersCommentCreated(params: {
    researchProjectId: string;
    actorUserId: string;
    commentId: string;
    sectionName: string | null;
    actorName: string | null;
    actorEmail: string;
    commentPreview: string;
  }): Promise<void> {
    const project = await this.prisma.researchProject.findUnique({
      where: { id: params.researchProjectId },
      select: {
        id: true,
        title: true,
        ownerId: true,
        teamMembers: {
          where: { status: 'active' },
          select: { userId: true },
        },
      },
    });

    if (!project) return;

    const recipientIds = new Set<string>([
      project.ownerId,
      ...project.teamMembers.map((m) => m.userId),
    ]);
    recipientIds.delete(params.actorUserId);

    const title = `New comment in “${project.title}”`;
    const body =
      params.sectionName?.trim()
        ? `${params.actorName || params.actorEmail} commented on ${params.sectionName}`
        : `${params.actorName || params.actorEmail} added a comment`;

    await Promise.all(
      [...recipientIds].map((userId) =>
        this.createAndPublish({
          userId,
          type: 'system',
          title,
          body,
          data: {
            kind: 'comment:created',
            researchProjectId: project.id,
            commentId: params.commentId,
            sectionName: params.sectionName,
            actor: {
              id: params.actorUserId,
              name: params.actorName,
              email: params.actorEmail,
            },
            preview: params.commentPreview,
          },
        }),
      ),
    );
  }

  async notifyMentionsInComment(params: {
    researchProjectId: string;
    actorUserId: string;
    actorName: string | null;
    actorEmail: string;
    commentId: string;
    sectionName: string | null;
    commentText: string;
  }): Promise<void> {
    const mentionedEmails = this.extractMentionedEmails(params.commentText);
    if (mentionedEmails.length === 0) return;

    const project = await this.prisma.researchProject.findUnique({
      where: { id: params.researchProjectId },
      select: {
        id: true,
        title: true,
        ownerId: true,
        teamMembers: {
          where: { status: 'active' },
          select: { userId: true },
        },
      },
    });
    if (!project) return;

    const allowedUserIds = new Set<string>([
      project.ownerId,
      ...project.teamMembers.map((m) => m.userId),
    ]);

    const users = await this.prisma.user.findMany({
      where: { email: { in: mentionedEmails } },
      select: { id: true, email: true, firstName: true, lastName: true },
    });

    const recipientUsers = users
      .filter((u) => u.id !== params.actorUserId)
      .filter((u) => allowedUserIds.has(u.id));

    if (recipientUsers.length === 0) return;

    const actorLabel = params.actorName || params.actorEmail;
    const title = `You were mentioned in “${project.title}”`;
    const body = params.sectionName?.trim()
      ? `${actorLabel} mentioned you in ${params.sectionName}`
      : `${actorLabel} mentioned you`;

    await Promise.all(
      recipientUsers.map((recipient) =>
        this.createAndPublish({
          userId: recipient.id,
          type: 'system',
          title,
          body,
          data: {
            kind: 'comment:mention',
            researchProjectId: project.id,
            commentId: params.commentId,
            sectionName: params.sectionName,
            actor: {
              id: params.actorUserId,
              name: params.actorName,
              email: params.actorEmail,
            },
            mentionedEmail: recipient.email,
          },
        }),
      ),
    );
  }

  async notifyMonitoringAlert(params: {
    recipientUserId: string;
    researchProjectId: string;
    researchTitle: string;
    alertId: string;
    alertType: string;
    title: string;
    description?: string | null;
    severity: 'low' | 'medium' | 'high' | 'critical' | string;
    sourceUrl?: string | null;
  }): Promise<void> {
    await this.createAndPublish({
      userId: params.recipientUserId,
      type: 'monitoring_alert',
      title: params.title,
      body: params.description ?? null,
      data: {
        kind: 'monitoring_alert:new',
        alertId: params.alertId,
        alertType: params.alertType,
        severity: params.severity,
        sourceUrl: params.sourceUrl ?? null,
        researchProjectId: params.researchProjectId,
        researchTitle: params.researchTitle,
      },
    });
  }

  async notifyBillingEvent(params: {
    recipientUserId: string;
    eventType: string;
    title: string;
    body?: string | null;
    data?: Record<string, any>;
  }): Promise<void> {
    await this.createAndPublish({
      userId: params.recipientUserId,
      type: 'billing',
      title: params.title,
      body: params.body ?? null,
      data: {
        kind: 'billing:event',
        eventType: params.eventType,
        ...(params.data ?? {}),
      },
    });
  }

  async notifySystemFailure(params: {
    recipientUserId: string;
    title: string;
    body?: string | null;
    data?: Record<string, any>;
  }): Promise<void> {
    await this.createAndPublish({
      userId: params.recipientUserId,
      type: 'system',
      title: params.title,
      body: params.body ?? null,
      data: {
        kind: 'system:failure',
        ...(params.data ?? {}),
      },
    });
  }

  private async publishToUser(userId: string, message: any): Promise<void> {
    const channel = `notifications:${userId}`;
    await this.redis.getClient().publish(channel, JSON.stringify(message));
  }

  private extractMentionedEmails(text: string): string[] {
    // Intentional restriction to email mentions (e.g. "@user@domain.com") to avoid ambiguous name parsing.
    const matches = text.matchAll(/@([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi);
    const emails = new Set<string>();
    for (const m of matches) {
      const email = m[1];
      if (email) emails.add(email.toLowerCase());
    }
    return [...emails];
  }
}

