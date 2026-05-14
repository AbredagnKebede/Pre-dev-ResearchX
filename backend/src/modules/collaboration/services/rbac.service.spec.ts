import { RbacService } from './rbac.service';

describe('RbacService compatibility wrapper', () => {
  let accessService: any;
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
    service = new RbacService(accessService);
  });

  it('delegates project access to project read capability', async () => {
    await service.checkProjectAccess('project-1', 'user-1');

    expect(accessService.assertCanReadProject).toHaveBeenCalledWith('project-1', 'user-1');
  });

  it('delegates minimum role checks to explicit capabilities', async () => {
    await service.checkMinimumRole('project-1', 'user-1', 'owner');
    await service.checkMinimumRole('project-1', 'user-1', 'editor');
    await service.checkMinimumRole('project-1', 'user-1', 'commenter');
    await service.checkMinimumRole('project-1', 'user-1', 'viewer');

    expect(accessService.assertCanManageMembers).toHaveBeenCalledWith('project-1', 'user-1');
    expect(accessService.assertCanRequestRefinement).toHaveBeenCalledWith('project-1', 'user-1');
    expect(accessService.assertCanCreateComment).toHaveBeenCalledWith('project-1', 'user-1');
    expect(accessService.assertCanReadProject).toHaveBeenCalledWith('project-1', 'user-1');
  });

  it('enforces role-specific invite grants', async () => {
    await service.ensureCanInviteRole('project-1', 'editor-1', 'commenter');

    expect(accessService.assertCanGrantInviteRole).toHaveBeenCalledWith(
      'project-1',
      'editor-1',
      'commenter',
    );
  });

  it('returns false from canInvite when capability assertion fails', async () => {
    accessService.assertCanGrantInviteRole.mockRejectedValueOnce(new Error('forbidden'));

    await expect(service.canInvite('project-1', 'viewer-1')).resolves.toBe(false);
  });
});
