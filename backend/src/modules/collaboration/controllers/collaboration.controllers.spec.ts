import { ActivityController } from './activity.controller';
import { CommentsController } from './comments.controller';
import { TeamManagementController } from './team-management.controller';
import type { TeamInviteService } from '../services/team-invite.service';
import type { TeamMemberService } from '../services/team-member.service';
import type { CommentService } from '../services/comment.service';
import type { PrismaService } from '../../../common/prisma/prisma.service';
import type { RbacService } from '../services/rbac.service';

describe('collaboration controllers', () => {
  it('TeamManagementController passes requester to member listing and invite role to service', async () => {
    const inviteService = {
      createInvite: jest.fn().mockResolvedValue({ invite_id: 'invite-1' }),
      listInvites: jest.fn().mockResolvedValue({
        data: [],
        pagination: { page: 1, limit: 20, total: 0, total_pages: 0 },
      }),
      acceptInvite: jest.fn().mockResolvedValue({ success: true }),
      revokeInvite: jest.fn().mockResolvedValue({ success: true }),
      resendInvite: jest.fn().mockResolvedValue({ success: true }),
    };
    const memberService = {
      getMembers: jest.fn().mockResolvedValue({
        data: [],
        pagination: { page: 1, limit: 20, total: 0 },
      }),
      updateMemberRole: jest.fn().mockResolvedValue({ success: true }),
      removeMember: jest.fn().mockResolvedValue({ success: true }),
    };
    const controller = new TeamManagementController(
      inviteService as unknown as TeamInviteService,
      memberService as unknown as TeamMemberService
    );

    await controller.createInvite(
      'project-1',
      { email: 'a@example.com', role: 'viewer' },
      'owner-1'
    );
    await controller.listInvites(
      'project-1',
      { page: 1, limit: 20 },
      'owner-1'
    );
    await controller.getMembers(
      'project-1',
      { page: 2, limit: 10 },
      'viewer-1'
    );

    expect(inviteService.createInvite).toHaveBeenCalledWith(
      'project-1',
      'a@example.com',
      'viewer',
      'owner-1'
    );
    expect(inviteService.listInvites).toHaveBeenCalledWith(
      'project-1',
      'owner-1',
      1,
      20,
      undefined
    );
    expect(memberService.getMembers).toHaveBeenCalledWith(
      'project-1',
      'viewer-1',
      2,
      10
    );
  });

  it('CommentsController forwards bounded query DTO values to the service', async () => {
    const commentService = {
      createComment: jest.fn().mockResolvedValue({ comment_id: 'comment-1' }),
      getComments: jest.fn().mockResolvedValue({
        data: [],
        pagination: { page: 1, limit: 20, total: 0 },
      }),
      updateComment: jest.fn().mockResolvedValue({ comment_id: 'comment-1' }),
      deleteComment: jest.fn().mockResolvedValue({ success: true }),
    };
    const controller = new CommentsController(
      commentService as unknown as CommentService
    );

    await controller.getComments(
      'project-1',
      { page: 3, limit: 25, section_name: 'Market' },
      'user-1'
    );
    await controller.createComment(
      'project-1',
      {
        content: 'Hello',
        section_name: 'Market',
        parent_comment_id: undefined,
      },
      'user-1'
    );

    expect(commentService.getComments).toHaveBeenCalledWith(
      'project-1',
      'user-1',
      'Market',
      3,
      25
    );
    expect(commentService.createComment).toHaveBeenCalledWith(
      'project-1',
      'user-1',
      'Hello',
      'Market',
      null
    );
  });

  it('ActivityController checks access before querying activity', async () => {
    const prisma = {
      activityLog: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const rbac = {
      checkMinimumRole: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new ActivityController(
      prisma as unknown as PrismaService,
      rbac as unknown as RbacService
    );

    const result = await controller.getActivity(
      'project-1',
      { page: 1, limit: 10, action: 'commented' },
      'user-1'
    );

    expect(rbac.checkMinimumRole).toHaveBeenCalledWith(
      'project-1',
      'user-1',
      'viewer'
    );
    expect(prisma.activityLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { researchProjectId: 'project-1', action: 'commented' },
        skip: 0,
        take: 10,
      })
    );
    expect(result.pagination.total).toBe(0);
  });
});
