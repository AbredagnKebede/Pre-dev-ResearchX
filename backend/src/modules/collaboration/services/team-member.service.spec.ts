import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TeamMemberService } from './team-member.service';
import type { PrismaService } from '../../../common/prisma/prisma.service';
import type { RbacService } from './rbac.service';
import type { ActivityLoggerService } from './activity-logger.service';
import type { NotificationsService } from './notifications.service';

function makeUser(id: string) {
  return {
    id,
    email: `${id}@example.com`,
    firstName: 'Test',
    lastName: 'User',
  };
}

describe('TeamMemberService', () => {
  let prisma: {
    researchProject: { findUnique: jest.Mock };
    teamMember: {
      findMany: jest.Mock;
      count: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    user: { findUnique: jest.Mock };
    outboxEvent: { upsert: jest.Mock };
  };
  let rbacService: { checkProjectAccess: jest.Mock; ensureOwner: jest.Mock };
  let activityLogger: { logActivity: jest.Mock };
  let notifications: {
    notifyMemberRoleChanged: jest.Mock;
    notifyMemberRemoved: jest.Mock;
  };
  let service: TeamMemberService;

  beforeEach(() => {
    prisma = {
      researchProject: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'project-1',
          title: 'Project',
          ownerId: 'owner-1',
        }),
      },
      teamMember: {
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue(makeUser('member-1')),
      },
      outboxEvent: {
        upsert: jest.fn().mockResolvedValue({}),
      },
    };
    rbacService = {
      checkProjectAccess: jest.fn().mockResolvedValue(undefined),
      ensureOwner: jest.fn().mockResolvedValue(undefined),
    };
    activityLogger = {
      logActivity: jest.fn().mockResolvedValue({}),
    };
    notifications = {
      notifyMemberRoleChanged: jest.fn().mockResolvedValue(undefined),
      notifyMemberRemoved: jest.fn().mockResolvedValue(undefined),
    };

    service = new TeamMemberService(
      prisma as unknown as PrismaService,
      rbacService as unknown as RbacService,
      activityLogger as unknown as ActivityLoggerService,
      notifications as unknown as NotificationsService
    );
  });

  it('requires project access before returning members', async () => {
    prisma.teamMember.findMany.mockResolvedValue([
      {
        userId: 'member-1',
        role: 'viewer',
        joinedAt: new Date('2026-01-01T00:00:00.000Z'),
        invitedBy: 'owner-1',
        user: makeUser('member-1'),
      },
    ]);
    prisma.teamMember.count.mockResolvedValue(1);

    const result = await service.getMembers('project-1', 'viewer-1', 1, 20);

    expect(rbacService.checkProjectAccess).toHaveBeenCalledWith(
      'project-1',
      'viewer-1'
    );
    expect(result.data[0]).toMatchObject({
      user_id: 'member-1',
      role: 'viewer',
    });
  });

  it('updates member role and writes realtime outbox event', async () => {
    prisma.teamMember.findUnique.mockResolvedValue({
      userId: 'member-1',
      role: 'viewer',
    });
    prisma.teamMember.update.mockResolvedValue({});

    await service.updateMemberRole(
      'project-1',
      'member-1',
      'commenter',
      'owner-1'
    );

    expect(rbacService.ensureOwner).toHaveBeenCalledWith(
      'project-1',
      'owner-1'
    );
    expect(prisma.teamMember.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { role: 'commenter' },
      })
    );
    expect(prisma.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          eventType: 'collaboration.side_effect',
        }),
      })
    );
  });

  it('rejects attempts to change owner role', async () => {
    prisma.teamMember.findUnique.mockResolvedValue({
      userId: 'owner-1',
      role: 'owner',
    });

    await expect(
      service.updateMemberRole('project-1', 'owner-1', 'viewer', 'owner-1')
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('removes active members and writes realtime/notification side effects', async () => {
    prisma.teamMember.findUnique.mockResolvedValue({
      userId: 'member-1',
      role: 'viewer',
    });
    prisma.teamMember.update.mockResolvedValue({});

    await expect(
      service.removeMember('project-1', 'member-1', 'owner-1')
    ).resolves.toEqual({
      success: true,
    });

    expect(prisma.teamMember.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'removed' },
      })
    );
    expect(activityLogger.logActivity).toHaveBeenCalledWith(
      'project-1',
      'owner-1',
      'member_removed',
      { user_id: 'member-1' }
    );
    expect(prisma.outboxEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: 'member-project-1-member-1-left-redis' },
      })
    );
    expect(notifications.notifyMemberRemoved).toHaveBeenCalledWith(
      expect.objectContaining({ recipientUserId: 'member-1' })
    );
  });

  it('rejects owners removing themselves', async () => {
    await expect(
      service.removeMember('project-1', 'owner-1', 'owner-1')
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects removing the direct project owner', async () => {
    await expect(
      service.removeMember('project-1', 'owner-1', 'admin-1')
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects missing team members on role update', async () => {
    prisma.teamMember.findUnique.mockResolvedValue(null);

    await expect(
      service.updateMemberRole('project-1', 'missing-user', 'viewer', 'owner-1')
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
