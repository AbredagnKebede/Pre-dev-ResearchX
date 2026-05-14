import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ResearchProjectAccessService } from './research-project-access.service';

type PrismaMock = {
  researchProject: {
    findUnique: jest.Mock;
  };
};

function makePrisma(): PrismaMock {
  return {
    researchProject: {
      findUnique: jest.fn(),
    },
  };
}

function makeProject(overrides: Partial<any> = {}) {
  return {
    id: 'project-1',
    ownerId: 'owner-1',
    teamMembers: [],
    ...overrides,
  };
}

describe('ResearchProjectAccessService', () => {
  let prisma: PrismaMock;
  let service: ResearchProjectAccessService;

  beforeEach(() => {
    prisma = makePrisma();
    service = new ResearchProjectAccessService(prisma as any);
  });

  it('grants owner all owner-level capabilities', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(makeProject());

    const context = await service.assertCanManageMembers('project-1', 'owner-1');

    expect(context.role).toBe('owner');
    expect(context.capabilities.has('research:delete')).toBe(true);
    expect(context.capabilities.has('comment:moderate')).toBe(true);
  });

  it('allows commenters to read and create comments', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({
        teamMembers: [{ userId: 'commenter-1', role: 'commenter', status: 'active' }],
      }),
    );

    await expect(service.assertCanReadProject('project-1', 'commenter-1')).resolves.toMatchObject({
      role: 'commenter',
    });
    await expect(service.assertCanCreateComment('project-1', 'commenter-1')).resolves.toMatchObject({
      role: 'commenter',
    });
  });

  it('prevents commenters from downloading reports', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({
        teamMembers: [{ userId: 'commenter-1', role: 'commenter', status: 'active' }],
      }),
    );

    await expect(service.assertCanDownloadReport('project-1', 'commenter-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('allows editors to invite viewers but not editors', async () => {
    prisma.researchProject.findUnique.mockResolvedValue(
      makeProject({
        teamMembers: [{ userId: 'editor-1', role: 'editor', status: 'active' }],
      }),
    );

    await expect(service.assertCanGrantInviteRole('project-1', 'editor-1', 'viewer')).resolves.toMatchObject({
      role: 'editor',
    });
    await expect(service.assertCanGrantInviteRole('project-1', 'editor-1', 'editor')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('denies unrelated users and missing projects distinctly', async () => {
    prisma.researchProject.findUnique.mockResolvedValueOnce(makeProject());
    await expect(service.assertCanReadProject('project-1', 'stranger-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    prisma.researchProject.findUnique.mockResolvedValueOnce(null);
    await expect(service.assertCanReadProject('missing-project', 'stranger-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
