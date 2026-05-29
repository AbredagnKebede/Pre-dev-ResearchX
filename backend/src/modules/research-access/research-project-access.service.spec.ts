import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ResearchProjectAccessService } from './research-project-access.service';
import { PrismaService } from '../../common/prisma/prisma.service';

type PrismaMock = {
  researchProject: {
    findUnique: jest.Mock;
  };
};

type TeamMemberRecord = { userId: string; role: string; status: string };
type ProjectRecord = {
  id: string;
  ownerId: string;
  status: string;
  teamMembers: TeamMemberRecord[];
};

function makePrisma(): PrismaMock {
  return {
    researchProject: {
      findUnique: jest.fn(),
    },
  };
}

function makeProject(overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  return {
    id: 'project-1',
    ownerId: 'owner-1',
    status: 'completed',
    teamMembers: [],
    ...overrides,
  };
}

describe('ResearchProjectAccessService', () => {
  let prisma: PrismaMock;
  let service: ResearchProjectAccessService;

  beforeEach(() => {
    prisma = makePrisma();
    service = new ResearchProjectAccessService(
      prisma as unknown as PrismaService
    );
  });

  it('grants owner all owner-level capabilities', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(makeProject());

    const context = await service.assertCanManageMembers(
      'project-1',
      'owner-1'
    );

    expect(context.role).toBe('owner');
    expect(context.capabilities.has('research:delete')).toBe(true);
    expect(context.capabilities.has('comment:moderate')).toBe(true);
  });

  it('allows commenters to read and create comments', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({
        teamMembers: [
          { userId: 'commenter-1', role: 'commenter', status: 'active' },
        ],
      })
    );

    await expect(
      service.assertCanReadProject('project-1', 'commenter-1')
    ).resolves.toMatchObject({
      role: 'commenter',
    });
    await expect(
      service.assertCanCreateComment('project-1', 'commenter-1')
    ).resolves.toMatchObject({
      role: 'commenter',
    });
  });

  it('returns access context and user role for active members', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({
        teamMembers: [{ userId: 'editor-1', role: 'editor', status: 'active' }],
      })
    );

    await expect(
      service.getAccessContext('project-1', 'editor-1')
    ).resolves.toMatchObject({
      role: 'editor',
      isOwner: false,
    });
    await expect(service.getUserRole('project-1', 'editor-1')).resolves.toBe(
      'editor'
    );
  });

  it('denies getAccessContext for deletion-pending projects and unrelated users', async () => {
    prisma.researchProject.findUnique.mockResolvedValueOnce(
      makeProject({ status: 'deletion_pending' })
    );
    await expect(
      service.getAccessContext('project-1', 'owner-1')
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.researchProject.findUnique.mockResolvedValueOnce(makeProject());
    await expect(
      service.getAccessContext('project-1', 'stranger-1')
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('returns null role for missing projects', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(null);

    await expect(service.getUserRole('missing', 'user-1')).resolves.toBeNull();
  });

  it('prevents commenters from downloading reports', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({
        teamMembers: [
          { userId: 'commenter-1', role: 'commenter', status: 'active' },
        ],
      })
    );

    await expect(
      service.assertCanDownloadReport('project-1', 'commenter-1')
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('enforces strict attachment capabilities by role', async () => {
    prisma.researchProject.findUnique
      .mockResolvedValueOnce(makeProject())
      .mockResolvedValueOnce(
        makeProject({
          teamMembers: [
            { userId: 'editor-1', role: 'editor', status: 'active' },
          ],
        })
      )
      .mockResolvedValueOnce(
        makeProject({
          teamMembers: [
            { userId: 'viewer-1', role: 'viewer', status: 'active' },
          ],
        })
      )
      .mockResolvedValueOnce(
        makeProject({
          teamMembers: [
            { userId: 'viewer-1', role: 'viewer', status: 'active' },
          ],
        })
      )
      .mockResolvedValueOnce(
        makeProject({
          teamMembers: [
            { userId: 'viewer-1', role: 'viewer', status: 'active' },
          ],
        })
      )
      .mockResolvedValueOnce(
        makeProject({
          teamMembers: [
            { userId: 'commenter-1', role: 'commenter', status: 'active' },
          ],
        })
      );

    await expect(
      service.assertCanUploadAttachment('project-1', 'owner-1')
    ).resolves.toMatchObject({
      role: 'owner',
    });
    await expect(
      service.assertCanUploadAttachment('project-1', 'editor-1')
    ).resolves.toMatchObject({
      role: 'editor',
    });
    await expect(
      service.assertCanReadAttachment('project-1', 'viewer-1')
    ).resolves.toMatchObject({
      role: 'viewer',
    });
    await expect(
      service.assertCanDownloadAttachment('project-1', 'viewer-1')
    ).resolves.toMatchObject({
      role: 'viewer',
    });
    await expect(
      service.assertCanUploadAttachment('project-1', 'viewer-1')
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.assertCanReadAttachment('project-1', 'commenter-1')
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows editors to invite viewers but not editors', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({
        teamMembers: [{ userId: 'editor-1', role: 'editor', status: 'active' }],
      })
    );

    await expect(
      service.assertCanGrantInviteRole('project-1', 'editor-1', 'viewer')
    ).resolves.toMatchObject({
      role: 'editor',
    });
    await expect(
      service.assertCanGrantInviteRole('project-1', 'editor-1', 'editor')
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('maps invite grant capabilities for owners across assignable roles', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(makeProject());

    await expect(
      service.assertCanGrantInviteRole('project-1', 'owner-1', 'editor')
    ).resolves.toMatchObject({
      role: 'owner',
    });
    await expect(
      service.assertCanGrantInviteRole('project-1', 'owner-1', 'viewer')
    ).resolves.toMatchObject({
      role: 'owner',
    });
    await expect(
      service.assertCanGrantInviteRole('project-1', 'owner-1', 'commenter')
    ).resolves.toMatchObject({
      role: 'owner',
    });
  });

  it('checks refinement, rollback, comment mutation, and delete capabilities', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({
        teamMembers: [{ userId: 'editor-1', role: 'editor', status: 'active' }],
      })
    );

    await expect(
      service.assertCanRequestRefinement('project-1', 'editor-1')
    ).resolves.toMatchObject({
      role: 'editor',
    });
    await expect(
      service.assertCanRollbackVersion('project-1', 'editor-1')
    ).rejects.toBeInstanceOf(ForbiddenException);
    const context = await service.assertCanCreateComment(
      'project-1',
      'editor-1'
    );
    expect(service.canUpdateComment(context, 'editor-1')).toBe(true);
    expect(service.canDeleteComment(context, 'someone-else')).toBe(false);
  });

  it('allows owners to roll back versions and moderate comments', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(makeProject());

    const context = await service.assertCanRollbackVersion(
      'project-1',
      'owner-1'
    );

    expect(context.role).toBe('owner');
    expect(service.canDeleteComment(context, 'someone-else')).toBe(true);
  });

  it('denies unrelated users and missing projects distinctly', async () => {
    prisma.researchProject.findUnique.mockResolvedValueOnce(makeProject());
    await expect(
      service.assertCanReadProject('project-1', 'stranger-1')
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.researchProject.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.assertCanReadProject('missing-project', 'stranger-1')
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('suppresses deletion-pending projects for normal read access', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({ status: 'deletion_pending' })
    );

    await expect(
      service.assertCanReadProject('project-1', 'owner-1')
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('still lets owners request delete on an already deletion-pending project', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({ status: 'deletion_pending' })
    );

    await expect(
      service.assertCanDeleteProject('project-1', 'owner-1')
    ).resolves.toMatchObject({
      role: 'owner',
    });
  });

  describe('comment mutation capability branches', () => {
    async function contextForRole(role: string, userId: string) {
      const project =
        role === 'owner'
          ? makeProject({ ownerId: userId })
          : makeProject({ teamMembers: [{ userId, role, status: 'active' }] });
      prisma.researchProject.findUnique.mockResolvedValueOnce(project);
      return service.getAccessContext('project-1', userId);
    }

    it('should_allow_update_when_author_matches_and_role_has_update_own', async () => {
      const context = await contextForRole('editor', 'editor-1');
      expect(service.canUpdateComment(context, 'editor-1')).toBe(true);
    });

    it('should_deny_update_when_author_matches_but_role_lacks_update_own', async () => {
      const context = await contextForRole('viewer', 'viewer-1');
      expect(service.canUpdateComment(context, 'viewer-1')).toBe(false);
    });

    it('should_allow_update_for_moderator_on_another_users_comment', async () => {
      const context = await contextForRole('owner', 'owner-1');
      expect(service.canUpdateComment(context, 'someone-else')).toBe(true);
    });

    it('should_deny_update_for_non_author_without_moderation', async () => {
      const context = await contextForRole('editor', 'editor-1');
      expect(service.canUpdateComment(context, 'someone-else')).toBe(false);
    });

    it('should_deny_delete_when_author_matches_but_role_lacks_delete_own', async () => {
      const context = await contextForRole('viewer', 'viewer-1');
      expect(service.canDeleteComment(context, 'viewer-1')).toBe(false);
    });

    it('should_deny_delete_for_non_author_without_moderation', async () => {
      const context = await contextForRole('editor', 'editor-1');
      expect(service.canDeleteComment(context, 'someone-else')).toBe(false);
    });
  });

  it('should_return_role_for_a_deletion_pending_project_via_getUserRole', async () => {
    // Documents that getUserRole is a low-level helper that does NOT suppress
    // deletion_pending (unlike getAccessContext); callers that need that
    // suppression must use the access-context path.
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({ status: 'deletion_pending' })
    );

    await expect(service.getUserRole('project-1', 'owner-1')).resolves.toBe(
      'owner'
    );
  });
});
