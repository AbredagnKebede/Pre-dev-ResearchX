import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { RbacService } from './rbac.service';
import { ActivityLoggerService } from './activity-logger.service';
import { NotificationsService } from './notifications.service';
import { BillingService } from '../../billing/services/billing.service';
import { InviteAssignableProjectRole } from '../../research-access/research-access.types';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import {
  buildQueueOutboxPayload,
  createCollaborationOutboxEvent,
  createQueueOutboxEvent,
} from '../../../common/outbox/outbox-events';
import { QUEUE_NAMES } from '../../../common/queues/queue-names';

@Injectable()
export class TeamInviteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbacService: RbacService,
    private readonly activityLogger: ActivityLoggerService,
    private readonly notifications: NotificationsService,
    private readonly billingService: BillingService
  ) {}

  /**
   * Create a new team invite
   */
  async createInvite(
    researchProjectId: string,
    email: string,
    role: InviteAssignableProjectRole,
    invitedBy: string
  ) {
    const normalizedEmail = this.normalizeEmail(email);
    await this.rbacService.ensureCanInviteRole(
      researchProjectId,
      invitedBy,
      role
    );

    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
      select: { id: true, title: true, ownerId: true },
    });

    if (!project) {
      throw new NotFoundException('Research project not found');
    }
    await this.ensureProjectOwnerHasCollaboration(project.ownerId);

    const existingUser = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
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

    const token = this.generateSecureToken();
    const tokenHash = await bcrypt.hash(token, 12);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';

    const invite = await this.prisma.$transaction(async tx => {
      await tx.projectInvite.updateMany({
        where: {
          researchProjectId,
          email: normalizedEmail,
          status: 'pending',
          expiresAt: {
            lte: new Date(),
          },
        },
        data: {
          status: 'expired',
        },
      });

      const existingInvite = await tx.projectInvite.findFirst({
        where: {
          researchProjectId,
          email: normalizedEmail,
          status: 'pending',
          expiresAt: {
            gt: new Date(),
          },
        },
      });

      if (existingInvite) {
        throw new ConflictException(
          'A pending invite already exists for this email'
        );
      }

      const createdInvite = await this.createPendingInvite(tx, {
        researchProjectId,
        email: normalizedEmail,
        role,
        invitedBy,
        tokenHash,
        expiresAt,
      });

      await this.activityLogger.logActivityWithClient(
        tx,
        researchProjectId,
        invitedBy,
        'invited',
        {
          email: normalizedEmail,
          role,
          invite_id: createdInvite.id,
        }
      );

      const inviteLink = `${frontendUrl}/invites/accept?token=${encodeURIComponent(token)}&invite_id=${createdInvite.id}`;
      await this.createInviteEmailOutbox(tx, {
        inviteId: createdInvite.id,
        email: normalizedEmail,
        token,
        projectTitle: project.title,
        inviteLink,
        role,
        expiresAt,
      });

      return createdInvite;
    });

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
  async acceptInvite(
    token: string,
    inviteId: string | undefined,
    userId: string
  ) {
    if (!inviteId) {
      throw new BadRequestException('invite_id is required');
    }

    const invite = await this.prisma.projectInvite.findUnique({
      where: { id: inviteId },
    });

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
        'User account not found. Please register first before accepting the invite.'
      );
    }

    if (user.id !== userId) {
      throw new BadRequestException(
        'You can only accept invites sent to your email address'
      );
    }

    try {
      await this.prisma.$transaction(async tx => {
        const accepted = await tx.projectInvite.updateMany({
          where: {
            id: invite.id,
            status: 'pending',
            expiresAt: { gt: new Date() },
          },
          data: {
            status: 'accepted',
            acceptedAt: new Date(),
          },
        });

        if (accepted.count !== 1) {
          throw new ConflictException(
            'Invite has already been used, revoked, or expired'
          );
        }

        const existingMember = await tx.teamMember.findUnique({
          where: {
            researchProjectId_userId: {
              researchProjectId: invite.researchProjectId,
              userId: user.id,
            },
          },
        });

        if (existingMember?.status === 'active') {
          throw new ConflictException('You are already a team member');
        }

        if (existingMember) {
          await tx.teamMember.update({
            where: { id: existingMember.id },
            data: {
              role: invite.role,
              status: 'active',
              invitedBy: invite.invitedBy,
              joinedAt: new Date(),
            },
          });
        } else {
          await tx.teamMember.create({
            data: {
              researchProjectId: invite.researchProjectId,
              userId: user.id,
              role: invite.role,
              invitedBy: invite.invitedBy,
              status: 'active',
            },
          });
        }

        await this.activityLogger.logActivityWithClient(
          tx,
          invite.researchProjectId,
          user.id,
          'invite_accepted',
          {
            invite_id: invite.id,
            role: invite.role,
          }
        );

        await this.createMemberJoinedOutbox(tx, {
          researchProjectId: invite.researchProjectId,
          user: {
            id: user.id,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
          },
          role: invite.role,
        });
      });
    } catch (error) {
      if (error instanceof ConflictException) {
        throw error;
      }
      if (
        error instanceof PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('You are already a team member');
      }
      throw error;
    }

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
          [...recipients].map(recipientUserId =>
            this.notifications.notifyInviteAccepted({
              recipientUserId,
              researchProjectId: project.id,
              researchTitle: project.title,
              acceptedByUserId: user.id,
              acceptedByEmail: user.email,
              role: invite.role,
              inviteId: invite.id,
            })
          )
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
   * List project invites for owner management views.
   */
  async listInvites(
    researchProjectId: string,
    userId: string,
    page: number = 1,
    limit: number = 20,
    status?: 'pending' | 'accepted' | 'revoked' | 'expired'
  ) {
    await this.rbacService.ensureOwner(researchProjectId, userId);

    const skip = (page - 1) * limit;
    const where: {
      researchProjectId: string;
      status?: string;
    } = { researchProjectId };

    if (status) {
      where.status = status;
    }

    const [invites, total] = await Promise.all([
      this.prisma.projectInvite.findMany({
        where,
        include: {
          inviter: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.projectInvite.count({ where }),
    ]);

    return {
      data: invites.map(invite => ({
        invite_id: invite.id,
        email: invite.email,
        role: invite.role,
        status: invite.status,
        expires_at: invite.expiresAt.toISOString(),
        created_at: invite.createdAt.toISOString(),
        invited_by: invite.inviter
          ? {
              id: invite.inviter.id,
              email: invite.inviter.email,
              first_name: invite.inviter.firstName || undefined,
              last_name: invite.inviter.lastName || undefined,
            }
          : undefined,
      })),
      pagination: {
        page,
        limit,
        total,
        total_pages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  /**
   * Revoke an invite
   */
  async revokeInvite(
    inviteId: string,
    researchProjectId: string,
    revokedBy: string
  ) {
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

    await this.activityLogger.logActivity(
      researchProjectId,
      revokedBy,
      'invite_revoked',
      {
        invite_id: inviteId,
        email: invite.email,
      }
    );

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
  async resendInvite(
    inviteId: string,
    researchProjectId: string,
    resentBy: string
  ) {
    await this.rbacService.ensureOwner(researchProjectId, resentBy);

    const invite = await this.prisma.projectInvite.findUnique({
      where: { id: inviteId },
      include: {
        researchProject: {
          select: { id: true, title: true, ownerId: true },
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
      throw new BadRequestException(
        'Invite has expired. Please create a new invite.'
      );
    }
    await this.ensureProjectOwnerHasCollaboration(
      invite.researchProject.ownerId
    );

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

    await this.activityLogger.logActivity(
      researchProjectId,
      resentBy,
      'invite_resent',
      {
        invite_id: inviteId,
        email: invite.email,
      }
    );

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    const inviteLink = `${frontendUrl}/invites/accept?token=${encodeURIComponent(token)}&invite_id=${invite.id}`;

    await createQueueOutboxEvent(this.prisma, {
      idempotencyKey: `invite-email-${invite.id}-${expiresAt.getTime()}`,
      aggregateType: 'project_invite',
      aggregateId: invite.id,
      payload: buildQueueOutboxPayload(
        QUEUE_NAMES.NOTIFICATIONS_EMAIL,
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
          jobId: `invite-email-${invite.id}-${expiresAt.getTime()}`,
        }
      ),
    });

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

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private async ensureProjectOwnerHasCollaboration(
    ownerId: string
  ): Promise<void> {
    const { limits } = await this.billingService.getUserTier(ownerId);
    if (!limits.collaboration) {
      throw new ForbiddenException(
        'The project owner must have a subscription tier that includes collaboration'
      );
    }
  }

  private async createPendingInvite(
    prisma: Prisma.TransactionClient,
    data: {
      researchProjectId: string;
      email: string;
      role: InviteAssignableProjectRole;
      invitedBy: string;
      tokenHash: string;
      expiresAt: Date;
    }
  ) {
    try {
      return await prisma.projectInvite.create({
        data: {
          ...data,
          status: 'pending',
        },
      });
    } catch (error) {
      if (
        error instanceof PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A pending invite already exists for this email'
        );
      }
      throw error;
    }
  }

  private async createInviteEmailOutbox(
    prisma: Prisma.TransactionClient,
    input: {
      inviteId: string;
      email: string;
      token: string;
      projectTitle: string;
      inviteLink: string;
      role: InviteAssignableProjectRole | string;
      expiresAt: Date;
    }
  ): Promise<void> {
    await createQueueOutboxEvent(prisma, {
      idempotencyKey: `invite-email-${input.inviteId}`,
      aggregateType: 'project_invite',
      aggregateId: input.inviteId,
      payload: buildQueueOutboxPayload(
        QUEUE_NAMES.NOTIFICATIONS_EMAIL,
        'send-invite-email',
        {
          type: 'invite',
          email: input.email,
          token: input.token,
          data: {
            researchTitle: input.projectTitle,
            inviteId: input.inviteId,
            inviteLink: input.inviteLink,
            role: input.role,
            expiresAt: input.expiresAt.toISOString(),
          },
        },
        {
          jobId: `invite-email-${input.inviteId}`,
        }
      ),
    });
  }

  private async createMemberJoinedOutbox(
    prisma: Prisma.TransactionClient,
    input: {
      researchProjectId: string;
      user: {
        id: string;
        email: string;
        firstName?: string | null;
        lastName?: string | null;
      };
      role: string;
    }
  ): Promise<void> {
    const message = {
      type: 'member:joined',
      research_id: input.researchProjectId,
      data: {
        user_id: input.user.id,
        email: input.user.email,
        name:
          `${input.user.firstName || ''} ${input.user.lastName || ''}`.trim() ||
          null,
        role: input.role,
        joined_at: new Date().toISOString(),
      },
      timestamp: new Date().toISOString(),
    };

    await createCollaborationOutboxEvent(prisma, {
      idempotencyKey: `member-${input.researchProjectId}-${input.user.id}-joined-redis`,
      aggregateType: 'team_member',
      aggregateId: input.user.id,
      payload: {
        kind: 'redis.publish',
        channel: `collaboration:${input.researchProjectId}`,
        message,
      },
    });
  }
}
