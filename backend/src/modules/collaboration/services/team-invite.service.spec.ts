import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { TeamInviteService } from './team-invite.service';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';

jest.mock('bcrypt', () => ({
  hash: jest.fn().mockResolvedValue('hashed-token'),
  compare: jest.fn().mockResolvedValue(true),
}));

describe('TeamInviteService domain rules', () => {
  let prisma: any;
  let rbacService: { ensureCanInviteRole: jest.Mock; ensureOwner: jest.Mock };
  let activityLogger: { logActivity: jest.Mock; logActivityWithClient: jest.Mock };
  let notifications: any;
  let billingService: { getUserTier: jest.Mock };
  let service: TeamInviteService;

  beforeEach(() => {
    prisma = {
      researchProject: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'project-1',
          title: 'Research Project',
          ownerId: 'owner-1',
        }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      teamMember: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      projectInvite: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({
          id: 'invite-1',
          email: 'invitee@example.com',
          role: 'viewer',
          expiresAt: new Date('2026-01-08T00:00:00.000Z'),
        }),
      },
      outboxEvent: {
        upsert: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn((callback) => callback(prisma)),
    };
    rbacService = {
      ensureCanInviteRole: jest.fn().mockResolvedValue(undefined),
      ensureOwner: jest.fn().mockResolvedValue(undefined),
    };
    activityLogger = {
      logActivity: jest.fn().mockResolvedValue({}),
      logActivityWithClient: jest.fn().mockResolvedValue({}),
    } as any;
    notifications = {
      notifyInviteReceived: jest.fn().mockResolvedValue(undefined),
      notifyInviteAccepted: jest.fn().mockResolvedValue(undefined),
    };
    billingService = {
      getUserTier: jest.fn().mockResolvedValue({
        tier: 'premium',
        limits: { collaboration: true },
      }),
    };

    service = new TeamInviteService(
      prisma,
      rbacService as any,
      activityLogger as any,
      notifications,
      billingService as any,
    );
  });

  it('normalizes invite email and writes email delivery through the outbox', async () => {
    await service.createInvite('project-1', '  Invitee@Example.COM ', 'viewer', 'owner-1');

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: 'invitee@example.com' },
    });
    expect(prisma.projectInvite.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ email: 'invitee@example.com' }),
      }),
    );
    expect(prisma.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: 'invite-email-invite-1' },
        create: expect.objectContaining({
          eventType: 'bullmq.queue.publish',
        }),
      }),
    );
  });

  it('rejects invite creation when the project owner tier lacks collaboration', async () => {
    billingService.getUserTier.mockResolvedValue({
      tier: 'basic',
      limits: { collaboration: false },
    });

    await expect(
      service.createInvite('project-1', 'invitee@example.com', 'viewer', 'owner-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('requires invite_id for acceptance to avoid token table scans', async () => {
    await expect(service.acceptInvite('token', undefined, 'user-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.projectInvite.findUnique).not.toHaveBeenCalled();
    expect(prisma.projectInvite.findMany).not.toHaveBeenCalled();
  });

  it('maps duplicate pending invite races to conflict responses', async () => {
    prisma.projectInvite.create.mockRejectedValue(
      new PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    await expect(
      service.createInvite('project-1', 'invitee@example.com', 'viewer', 'owner-1'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('accepts an invite transactionally and writes member joined side effects through outbox', async () => {
    const invite = {
      id: 'invite-1',
      email: 'invitee@example.com',
      role: 'viewer',
      researchProjectId: 'project-1',
      invitedBy: 'owner-1',
      tokenHash: 'hashed-token',
      status: 'pending',
      expiresAt: new Date(Date.now() + 60_000),
    };
    const user = {
      id: 'invitee-1',
      email: 'invitee@example.com',
      firstName: 'Invited',
      lastName: 'User',
    };
    prisma.projectInvite.findUnique.mockResolvedValue(invite);
    prisma.user.findUnique.mockResolvedValue(user);
    prisma.teamMember.findUnique.mockResolvedValue(null);
    prisma.projectInvite.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.acceptInvite('token', 'invite-1', 'invitee-1');

    expect(result).toMatchObject({ success: true, research_project_id: 'project-1', role: 'viewer' });
    expect(prisma.teamMember.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          researchProjectId: 'project-1',
          userId: 'invitee-1',
          status: 'active',
        }),
      }),
    );
    expect(activityLogger.logActivityWithClient).toHaveBeenCalledWith(
      prisma,
      'project-1',
      'invitee-1',
      'invite_accepted',
      expect.objectContaining({ invite_id: 'invite-1' }),
    );
    expect(prisma.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: 'member-project-1-invitee-1-joined-redis' },
      }),
    );
  });

  it('rejects invite acceptance when another account is signed in', async () => {
    prisma.projectInvite.findUnique.mockResolvedValue({
      id: 'invite-1',
      email: 'invitee@example.com',
      role: 'viewer',
      researchProjectId: 'project-1',
      invitedBy: 'owner-1',
      tokenHash: 'hashed-token',
      status: 'pending',
      expiresAt: new Date(Date.now() + 60_000),
    });
    prisma.user.findUnique.mockResolvedValue({ id: 'invitee-1', email: 'invitee@example.com' });

    await expect(service.acceptInvite('token', 'invite-1', 'other-user')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('lists invites for project owners with optional status filtering', async () => {
    prisma.projectInvite.findMany.mockResolvedValue([
      {
        id: 'invite-1',
        email: 'invitee@example.com',
        role: 'viewer',
        status: 'pending',
        expiresAt: new Date('2026-01-08T00:00:00.000Z'),
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        inviter: {
          id: 'owner-1',
          email: 'owner@example.com',
          firstName: 'Owner',
          lastName: 'User',
        },
      },
    ]);
    prisma.projectInvite.count.mockResolvedValue(1);

    const result = await service.listInvites('project-1', 'owner-1', 1, 20, 'pending');

    expect(rbacService.ensureOwner).toHaveBeenCalledWith('project-1', 'owner-1');
    expect(prisma.projectInvite.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { researchProjectId: 'project-1', status: 'pending' },
        skip: 0,
        take: 20,
      }),
    );
    expect(result.data[0]).toMatchObject({
      invite_id: 'invite-1',
      status: 'pending',
      invited_by: {
        id: 'owner-1',
        email: 'owner@example.com',
        first_name: 'Owner',
        last_name: 'User',
      },
    });
    expect(result.pagination.total_pages).toBe(1);
  });

  it('revokes pending invites and notifies existing invitees', async () => {
    prisma.projectInvite.findUnique.mockResolvedValue({
      id: 'invite-1',
      email: 'invitee@example.com',
      status: 'pending',
      researchProjectId: 'project-1',
    });
    prisma.user.findUnique.mockResolvedValue({ id: 'invitee-1' });
    notifications.createAndPublish = jest.fn().mockResolvedValue(undefined);

    await expect(service.revokeInvite('invite-1', 'project-1', 'owner-1')).resolves.toEqual({
      success: true,
    });

    expect(prisma.projectInvite.update).toHaveBeenCalledWith({
      where: { id: 'invite-1' },
      data: { status: 'revoked' },
    });
    expect(activityLogger.logActivity).toHaveBeenCalledWith(
      'project-1',
      'owner-1',
      'invite_revoked',
      expect.objectContaining({ invite_id: 'invite-1' }),
    );
    expect(notifications.createAndPublish).toHaveBeenCalled();
  });

  it('resends pending invites through a new email outbox event', async () => {
    prisma.projectInvite.findUnique.mockResolvedValue({
      id: 'invite-1',
      email: 'invitee@example.com',
      status: 'pending',
      role: 'viewer',
      researchProjectId: 'project-1',
      expiresAt: new Date(Date.now() + 60_000),
      researchProject: {
        id: 'project-1',
        title: 'Research Project',
        ownerId: 'owner-1',
      },
    });
    prisma.projectInvite.update = jest.fn().mockResolvedValue({});

    const result = await service.resendInvite('invite-1', 'project-1', 'owner-1');

    expect(result.success).toBe(true);
    expect(prisma.projectInvite.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'invite-1' },
        data: expect.objectContaining({ tokenHash: 'hashed-token' }),
      }),
    );
    expect(prisma.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ eventType: 'bullmq.queue.publish' }),
      }),
    );
  });
});
