import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  InviteAssignableProjectRole,
  ProjectAccessContext,
  ProjectCapability,
  ProjectRole,
  capabilitiesForRole,
  grantCapabilityForRole,
  isProjectRole,
} from './research-access.types';

type AccessProjectRecord = {
  id: string;
  ownerId: string;
  status: string;
  teamMembers: Array<{
    userId: string;
    role: string;
    status: string;
  }>;
};

@Injectable()
export class ResearchProjectAccessService {
  /* istanbul ignore next -- Nest DI constructor parameter metadata has no runtime branch behavior. */
  constructor(private readonly prisma: PrismaService) {}

  async getAccessContext(
    researchProjectId: string,
    userId: string
  ): Promise<ProjectAccessContext> {
    const project = await this.loadProjectMembership(researchProjectId, userId);
    if (project.status === 'deletion_pending') {
      throw new NotFoundException('Research project not found');
    }
    const role = this.resolveRole(project, userId);

    if (!role) {
      throw new ForbiddenException(
        'You do not have access to this research project'
      );
    }

    return {
      researchProjectId: project.id,
      ownerId: project.ownerId,
      userId,
      role,
      isOwner: role === 'owner',
      capabilities: capabilitiesForRole(role),
    };
  }

  async getUserRole(
    researchProjectId: string,
    userId: string
  ): Promise<ProjectRole | null> {
    const project = await this.findProjectMembership(researchProjectId, userId);
    if (!project) return null;
    return this.resolveRole(project, userId);
  }

  async assertCanReadProject(
    researchProjectId: string,
    userId: string
  ): Promise<ProjectAccessContext> {
    return this.assertCapability(researchProjectId, userId, 'project:read');
  }

  async assertCanUploadAttachment(
    researchProjectId: string,
    userId: string
  ): Promise<ProjectAccessContext> {
    return this.assertCapability(
      researchProjectId,
      userId,
      'attachment:upload'
    );
  }

  async assertCanReadAttachment(
    researchProjectId: string,
    userId: string
  ): Promise<ProjectAccessContext> {
    return this.assertCapability(researchProjectId, userId, 'attachment:read');
  }

  async assertCanDownloadAttachment(
    researchProjectId: string,
    userId: string
  ): Promise<ProjectAccessContext> {
    return this.assertCapability(
      researchProjectId,
      userId,
      'attachment:download'
    );
  }

  async assertCanDownloadReport(
    researchProjectId: string,
    userId: string
  ): Promise<ProjectAccessContext> {
    return this.assertCapability(researchProjectId, userId, 'report:download');
  }

  async assertCanCreateComment(
    researchProjectId: string,
    userId: string
  ): Promise<ProjectAccessContext> {
    return this.assertCapability(researchProjectId, userId, 'comment:create');
  }

  async assertCanRequestRefinement(
    researchProjectId: string,
    userId: string
  ): Promise<ProjectAccessContext> {
    return this.assertCapability(researchProjectId, userId, 'research:refine');
  }

  async assertCanManageMembers(
    researchProjectId: string,
    userId: string
  ): Promise<ProjectAccessContext> {
    return this.assertCapability(researchProjectId, userId, 'member:manage');
  }

  async assertCanDeleteProject(
    researchProjectId: string,
    userId: string
  ): Promise<ProjectAccessContext> {
    return this.assertCapability(researchProjectId, userId, 'research:delete');
  }

  async assertCanRollbackVersion(
    researchProjectId: string,
    userId: string
  ): Promise<ProjectAccessContext> {
    return this.assertCapability(researchProjectId, userId, 'version:rollback');
  }

  async assertCanGrantInviteRole(
    researchProjectId: string,
    userId: string,
    inviteRole: InviteAssignableProjectRole
  ): Promise<ProjectAccessContext> {
    const context = await this.assertCapability(
      researchProjectId,
      userId,
      'invite:create'
    );
    const grantCapability = grantCapabilityForRole(inviteRole);

    if (!context.capabilities.has(grantCapability)) {
      throw new ForbiddenException(
        `You do not have permission to invite ${inviteRole} members`
      );
    }

    return context;
  }

  canUpdateComment(
    context: ProjectAccessContext,
    commentAuthorId: string
  ): boolean {
    return (
      (context.userId === commentAuthorId &&
        context.capabilities.has('comment:update_own')) ||
      context.capabilities.has('comment:moderate')
    );
  }

  canDeleteComment(
    context: ProjectAccessContext,
    commentAuthorId: string
  ): boolean {
    return (
      (context.userId === commentAuthorId &&
        context.capabilities.has('comment:delete_own')) ||
      context.capabilities.has('comment:moderate')
    );
  }

  private async assertCapability(
    researchProjectId: string,
    userId: string,
    capability: ProjectCapability
  ): Promise<ProjectAccessContext> {
    const project = await this.loadProjectMembership(researchProjectId, userId);
    if (
      project.status === 'deletion_pending' &&
      capability !== 'research:delete'
    ) {
      throw new NotFoundException('Research project not found');
    }

    const role = this.resolveRole(project, userId);
    if (!role) {
      throw new ForbiddenException(
        'You do not have access to this research project'
      );
    }

    const context: ProjectAccessContext = {
      researchProjectId: project.id,
      ownerId: project.ownerId,
      userId,
      role,
      isOwner: role === 'owner',
      capabilities: capabilitiesForRole(role),
    };
    if (!context.capabilities.has(capability)) {
      throw new ForbiddenException(
        'You do not have permission to perform this action'
      );
    }
    return context;
  }

  private async loadProjectMembership(
    researchProjectId: string,
    userId: string
  ): Promise<AccessProjectRecord> {
    const project = await this.findProjectMembership(researchProjectId, userId);

    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    return project;
  }

  /**
   * Single source of truth for the access projection: the project plus the
   * caller's *active* membership (if any). Returns null when the project does
   * not exist so callers can choose between throwing (access checks) and
   * returning null (`getUserRole`). Keeping this in one place prevents the
   * security-sensitive `select` from drifting between call sites.
   */
  private async findProjectMembership(
    researchProjectId: string,
    userId: string
  ): Promise<AccessProjectRecord | null> {
    return this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
      select: {
        id: true,
        ownerId: true,
        status: true,
        teamMembers: {
          where: {
            userId,
            status: 'active',
          },
          select: {
            userId: true,
            role: true,
            status: true,
          },
          take: 1,
        },
      },
    });
  }

  private resolveRole(
    project: AccessProjectRecord,
    userId: string
  ): ProjectRole | null {
    if (project.ownerId === userId) {
      return 'owner';
    }

    const membership = project.teamMembers[0];
    if (
      !membership ||
      membership.status !== 'active' ||
      !isProjectRole(membership.role)
    ) {
      return null;
    }

    return membership.role;
  }
}
