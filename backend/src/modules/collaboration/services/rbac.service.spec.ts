import { RbacService } from './rbac.service';
import type { ResearchProjectAccessService } from '../../research-access/research-project-access.service';

describe('RbacService compatibility wrapper', () => {
  let accessService: {
    getUserRole: jest.Mock;
    assertCanReadProject: jest.Mock;
    assertCanManageMembers: jest.Mock;
    assertCanRequestRefinement: jest.Mock;
    assertCanCreateComment: jest.Mock;
    assertCanGrantInviteRole: jest.Mock;
  };
  let service: RbacService;

  beforeEach(() => {
    accessService = {
      getUserRole: jest.fn(),
      assertCanReadProject: jest.fn().mockResolvedValue({}),
      assertCanManageMembers: jest.fn().mockResolvedValue({}),
      assertCanRequestRefinement: jest.fn().mockResolvedValue({}),
      assertCanCreateComment: jest.fn().mockResolvedValue({}),
      assertCanGrantInviteRole: jest.fn().mockResolvedValue({}),
    };
    service = new RbacService(
      accessService as unknown as ResearchProjectAccessService
    );
  });

  it('delegates project access to project read capability', async () => {
    await service.checkProjectAccess('project-1', 'user-1');

    expect(accessService.assertCanReadProject).toHaveBeenCalledWith(
      'project-1',
      'user-1'
    );
  });

  it('delegates minimum role checks to explicit capabilities', async () => {
    await service.checkMinimumRole('project-1', 'user-1', 'owner');
    await service.checkMinimumRole('project-1', 'user-1', 'editor');
    await service.checkMinimumRole('project-1', 'user-1', 'commenter');
    await service.checkMinimumRole('project-1', 'user-1', 'viewer');

    expect(accessService.assertCanManageMembers).toHaveBeenCalledWith(
      'project-1',
      'user-1'
    );
    expect(accessService.assertCanRequestRefinement).toHaveBeenCalledWith(
      'project-1',
      'user-1'
    );
    expect(accessService.assertCanCreateComment).toHaveBeenCalledWith(
      'project-1',
      'user-1'
    );
    expect(accessService.assertCanReadProject).toHaveBeenCalledWith(
      'project-1',
      'user-1'
    );
  });

  it('enforces role-specific invite grants', async () => {
    await service.ensureCanInviteRole('project-1', 'editor-1', 'commenter');

    expect(accessService.assertCanGrantInviteRole).toHaveBeenCalledWith(
      'project-1',
      'editor-1',
      'commenter'
    );
  });

  it('returns false from canInvite when capability assertion fails', async () => {
    accessService.assertCanGrantInviteRole.mockRejectedValueOnce(
      new Error('forbidden')
    );

    await expect(service.canInvite('project-1', 'viewer-1')).resolves.toBe(
      false
    );
  });

  it('returns true from canInvite when the grant capability is allowed', async () => {
    await expect(service.canInvite('project-1', 'editor-1')).resolves.toBe(
      true
    );
    expect(accessService.assertCanGrantInviteRole).toHaveBeenCalledWith(
      'project-1',
      'editor-1',
      'commenter'
    );
  });

  it('delegates getUserRole to the access service', async () => {
    accessService.getUserRole.mockResolvedValue('editor');

    await expect(service.getUserRole('project-1', 'user-1')).resolves.toBe(
      'editor'
    );
  });

  it('reports ownership from the resolved role', async () => {
    accessService.getUserRole.mockResolvedValueOnce('owner');
    await expect(service.isOwner('project-1', 'owner-1')).resolves.toBe(true);

    accessService.getUserRole.mockResolvedValueOnce('viewer');
    await expect(service.isOwner('project-1', 'viewer-1')).resolves.toBe(false);
  });

  it('canManageMembers reflects ownership', async () => {
    accessService.getUserRole.mockResolvedValueOnce('owner');
    await expect(
      service.canManageMembers('project-1', 'owner-1')
    ).resolves.toBe(true);
  });

  it('ensureOwner delegates to the manage-members capability', async () => {
    await service.ensureOwner('project-1', 'owner-1');
    expect(accessService.assertCanManageMembers).toHaveBeenCalledWith(
      'project-1',
      'owner-1'
    );
  });

  it('ensureCanInvite delegates to the commenter grant capability', async () => {
    await service.ensureCanInvite('project-1', 'editor-1');
    expect(accessService.assertCanGrantInviteRole).toHaveBeenCalledWith(
      'project-1',
      'editor-1',
      'commenter'
    );
  });
});
