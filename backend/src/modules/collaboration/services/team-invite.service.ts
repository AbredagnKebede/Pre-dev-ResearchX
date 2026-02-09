import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { NotificationQueue } from '../../../common/queues/notification.queue';
import { RedisService } from '../../../common/redis/redis.service';
import { RbacService } from './rbac.service';
import { ActivityLoggerService } from './activity-logger.service';
import { NotificationsService } from './notifications.service';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';

@Injectable()
export class TeamInviteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationQueue: NotificationQueue,
    private readonly redis: RedisService,
    private readonly rbacService: RbacService,
    private readonly activityLogger: ActivityLoggerService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Create a new team invite
   */
  async createInvite(
    researchProjectId: string,
    email: string,
    role: 'editor' | 'viewer' | 'commenter',
    invitedBy: string,
  ) {
    await this.rbacService.ensureCanInvite(researchProjectId, invitedBy);

    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
      select: { id: true, title: true },
    });

    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    const existingUser = await this.prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      const existingMember = await this.prisma.teamMember.findUnique({
        where: {
          researchProjectId_userId: {
            researchProjectId,
            userId: existingUser.id,
          },
        },
      });

      if (existingMember && existingMember.status === 'active') {
        throw new ConflictException('User is already a team member');
      }
    }

    const existingInvite = await this.prisma.projectInvite.findFirst({
      where: {
        researchProjectId,
        email,
        status: 'pending',
        expiresAt: {
          gt: new Date(),
        },
      },
    });

    if (existingInvite) {
      throw new ConflictException('A pending invite already exists for this email');
    }

    const token = this.generateSecureToken();
    const tokenHash = await bcrypt.hash(token, 12);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    const invite = await this.prisma.projectInvite.create({
      data: {
        researchProjectId,
        email,
        role,
        invitedBy,
        tokenHash,
        expiresAt,
        status: 'pending',
      },
    });

    await this.activityLogger.logActivity(researchProjectId, invitedBy, 'invited', {
      email,
      role,
      invite_id: invite.id,
    });

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    const inviteLink = `${frontendUrl}/invites/accept?token=${encodeURIComponent(token)}&invite_id=${invite.id}`;

    await this.notificationQueue.emailQueue.add(
      'send-invite-email',
      {
        type: 'invite',
        email,
        token,
        data: {
          researchTitle: project.title,
          inviteId: invite.id,
          inviteLink,
          role,
          expiresAt: expiresAt.toISOString(),
        },
      },
      {
        jobId: `invite-email-${invite.id}-${Date.now()}`,
      },
    );

    if (existingUser) {
      const inviter = await this.prisma.user.findUnique({
        where: { id: invitedBy },
        select: { id: true, email: true },
      });

      await this.notifications.notifyInviteReceived({
        recipientUserId: existingUser.id,
        researchProjectId: project.id,
        researchTitle: project.title,
        role,
        invitedByUserId: inviter?.id ?? null,
        invitedByEmail: inviter?.email ?? null,
        inviteId: invite.id,
        expiresAt: expiresAt.toISOString(),
      });
    }

    return {
      invite_id: invite.id,
      email: invite.email,
      role: invite.role,
      expires_at: invite.expiresAt.toISOString(),
    };
  }

  /**
   * Accept an invite
   */
  async acceptInvite(token: string, inviteId: string | undefined, userId: string) {
    let invite;

    if (inviteId) {
      invite = await this.prisma.projectInvite.findUnique({
        where: { id: inviteId },
      });
    } else {
      const invites = await this.prisma.projectInvite.findMany({
        where: {
          status: 'pending',
          expiresAt: {
            gt: new Date(),
          },
        },
      });

      for (const candidateInvite of invites) {
        const isValid = await bcrypt.compare(token, candidateInvite.tokenHash);
        if (isValid) {
          invite = candidateInvite;
          break;
        }
      }
    }

    if (!invite) {
      throw new NotFoundException('Invite not found or invalid');
    }

    const isValidToken = await bcrypt.compare(token, invite.tokenHash);
    if (!isValidToken) {
      throw new BadRequestException('Invalid invite token');
    }

    if (invite.status !== 'pending') {
      throw new BadRequestException('Invite has already been used or revoked');
    }

    if (invite.expiresAt < new Date()) {
      throw new BadRequestException('Invite has expired');
    }

    const user = await this.prisma.user.findUnique({
      where: { email: invite.email },
    });

    if (!user) {
      throw new BadRequestException(
        'User account not found. Please register first before accepting the invite.',
      );
    }

    if (user.id !== userId) {
      throw new BadRequestException('You can only accept invites sent to your email address');
    }

    const existingMember = await this.prisma.teamMember.findUnique({
      where: {
        researchProjectId_userId: {
          researchProjectId: invite.researchProjectId,
          userId: user.id,
        },
      },
    });

    if (existingMember && existingMember.status === 'active') {
      throw new ConflictException('You are already a team member');
    }

    if (existingMember && existingMember.status === 'removed') {
      await this.prisma.teamMember.update({
        where: { id: existingMember.id },
        data: {
          role: invite.role,
          status: 'active',
          invitedBy: invite.invitedBy,
          joinedAt: new Date(),
        },
      });
    } else {
      await this.prisma.teamMember.create({
        data: {
          researchProjectId: invite.researchProjectId,
          userId: user.id,
          role: invite.role,
          invitedBy: invite.invitedBy,
          status: 'active',
        },
      });
    }

    await this.prisma.projectInvite.update({
      where: { id: invite.id },
      data: {
        status: 'accepted',
        acceptedAt: new Date(),
      },
    });

    await this.activityLogger.logActivity(
      invite.researchProjectId,
      user.id,
      'invite_accepted',
      {
        invite_id: invite.id,
        role: invite.role,
      },
    );

    await this.publishMemberJoined(invite.researchProjectId, user.id, invite.role);

    try {
      const project = await this.prisma.researchProject.findUnique({
        where: { id: invite.researchProjectId },
        select: { id: true, title: true, ownerId: true },
      });

      if (project) {
        const recipients = new Set<string>();
        if (invite.invitedBy) recipients.add(invite.invitedBy);
        recipients.add(project.ownerId);
        recipients.delete(user.id);

        await Promise.all(
          [...recipients].map((recipientUserId) =>
            this.notifications.notifyInviteAccepted({
              recipientUserId,
              researchProjectId: project.id,
              researchTitle: project.title,
              acceptedByUserId: user.id,
              acceptedByEmail: user.email,
              role: invite.role,
              inviteId: invite.id,
            }),
          ),
        );
      }
    } catch (error) {
      console.error('Failed to publish invite accepted notifications:', error);
    }

    return {
      success: true,
      research_project_id: invite.researchProjectId,
      role: invite.role,
    };
  }

  /**
   * Revoke an invite
   */
  async revokeInvite(inviteId: string, researchProjectId: string, revokedBy: string) {
    await this.rbacService.ensureOwner(researchProjectId, revokedBy);

    const invite = await this.prisma.projectInvite.findUnique({
      where: { id: inviteId },
    });

    if (!invite || invite.researchProjectId !== researchProjectId) {
      throw new NotFoundException('Invite not found');
    }

    if (invite.status !== 'pending') {
      throw new BadRequestException('Can only revoke pending invites');
    }

    await this.prisma.projectInvite.update({
      where: { id: inviteId },
      data: {
        status: 'revoked',
      },
    });

    await this.activityLogger.logActivity(researchProjectId, revokedBy, 'invite_revoked', {
      invite_id: inviteId,
      email: invite.email,
    });

    try {
      const user = await this.prisma.user.findUnique({
        where: { email: invite.email },
        select: { id: true },
      });
      const project = await this.prisma.researchProject.findUnique({
        where: { id: researchProjectId },
        select: { id: true, title: true },
      });

      if (user && project) {
        await this.notifications.createAndPublish({
          userId: user.id,
          type: 'invite',
          title: `Invite revoked for “${project.title}”`,
          body: 'Your project invite was revoked.',
          data: {
            kind: 'invite:revoked',
            inviteId,
            researchProjectId,
          },
        });
      }
    } catch (error) {
      console.error('Failed to publish invite revoked notification:', error);
    }

    return { success: true };
  }

  /**
   * Resend an invite
   */
  async resendInvite(inviteId: string, researchProjectId: string, resentBy: string) {
    await this.rbacService.ensureOwner(researchProjectId, resentBy);

    const invite = await this.prisma.projectInvite.findUnique({
      where: { id: inviteId },
      include: {
        researchProject: {
          select: { id: true, title: true },
        },
      },
    });

    if (!invite || invite.researchProjectId !== researchProjectId) {
      throw new NotFoundException('Invite not found');
    }

    if (invite.status !== 'pending') {
      throw new BadRequestException('Can only resend pending invites');
    }

    if (invite.expiresAt < new Date()) {
      throw new BadRequestException('Invite has expired. Please create a new invite.');
    }

    const token = this.generateSecureToken();
    const tokenHash = await bcrypt.hash(token, 12);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    await this.prisma.projectInvite.update({
      where: { id: inviteId },
      data: {
        tokenHash,
        expiresAt,
      },
    });

    await this.activityLogger.logActivity(researchProjectId, resentBy, 'invite_resent', {
      invite_id: inviteId,
      email: invite.email,
    });

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    const inviteLink = `${frontendUrl}/invites/accept?token=${encodeURIComponent(token)}&invite_id=${invite.id}`;

    await this.notificationQueue.emailQueue.add(
      'send-invite-email',
      {
        type: 'invite',
        email: invite.email,
        token,
        data: {
          researchTitle: invite.researchProject.title,
          inviteId: invite.id,
          inviteLink,
          role: invite.role,
          expiresAt: expiresAt.toISOString(),
        },
      },
      {
        jobId: `invite-email-${invite.id}-${Date.now()}`,
      },
    );

    try {
      const user = await this.prisma.user.findUnique({
        where: { email: invite.email },
        select: { id: true },
      });
      const inviter = await this.prisma.user.findUnique({
        where: { id: resentBy },
        select: { id: true, email: true },
      });

      if (user) {
        await this.notifications.notifyInviteReceived({
          recipientUserId: user.id,
          researchProjectId: invite.researchProject.id,
          researchTitle: invite.researchProject.title,
          role: invite.role,
          invitedByUserId: inviter?.id ?? null,
          invitedByEmail: inviter?.email ?? null,
          inviteId: invite.id,
          expiresAt: expiresAt.toISOString(),
        });
      }
    } catch (error) {
      console.error('Failed to publish invite resent notification:', error);
    }

    return {
      success: true,
      expires_at: expiresAt.toISOString(),
    };
  }

  /**
   * Generate secure random token (32 bytes, URL-safe base64)
   */
  private generateSecureToken(): string {
    const bytes = randomBytes(32);
    return bytes.toString('base64url');
  }

  /**
   * Publish member joined event to Redis
   */
  private async publishMemberJoined(
    researchProjectId: string,
    userId: string,
    role: string,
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
        type: 'member:joined',
        research_id: researchProjectId,
        data: {
          user_id: user.id,
          email: user.email,
          name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || null,
          role,
          joined_at: new Date().toISOString(),
        },
        timestamp: new Date().toISOString(),
      };

      const channel = `collaboration:${researchProjectId}`;
      await this.redis.getClient().publish(channel, JSON.stringify(message));
    } catch (error) {
      console.error('Failed to publish member joined event:', error);
    }
  }
}
