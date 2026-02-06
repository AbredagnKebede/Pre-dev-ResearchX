import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';

export type ProjectRole = 'owner' | 'editor' | 'viewer' | 'commenter';

@Injectable()
export class RbacService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Get user's role on a research project
   * Returns 'owner' if user is direct owner, otherwise returns team member role or null
   */
  async getUserRole(
    researchProjectId: string,
    userId: string,
  ): Promise<ProjectRole | null> {
    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
      include: {
        teamMembers: {
          where: {
            userId,
            status: 'active',
          },
        },
      },
    });

    if (!project) {
      return null;
    }

    if (project.ownerId === userId) {
      return 'owner';
    }

    if (project.teamMembers.length > 0 && project.teamMembers[0]) {
      return project.teamMembers[0].role as ProjectRole;
    }

    return null;
  }

  /**
   * Check if user has access to a research project
   * Throws NotFoundException if project doesn't exist
   * Throws ForbiddenException if user doesn't have access
   */
  async checkProjectAccess(
    researchProjectId: string,
    userId: string,
  ): Promise<void> {
    const role = await this.getUserRole(researchProjectId, userId);
    if (!role) {
      const project = await this.prisma.researchProject.findUnique({
        where: { id: researchProjectId },
      });
      if (!project) {
        throw new NotFoundException('Research project not found');
      }
      throw new ForbiddenException('You do not have access to this research project');
    }
  }

  /**
   * Check if user has minimum required role
   * Role hierarchy: owner > editor > viewer > commenter
   */
  async checkMinimumRole(
    researchProjectId: string,
    userId: string,
    minRole: ProjectRole,
  ): Promise<void> {
    await this.checkProjectAccess(researchProjectId, userId);

    const role = await this.getUserRole(researchProjectId, userId);
    if (!role) {
      throw new ForbiddenException('You do not have access to this research project');
    }

    const roleHierarchy: Record<ProjectRole, number> = {
      owner: 4,
      editor: 3,
      viewer: 2,
      commenter: 1,
    };

    if (roleHierarchy[role] < roleHierarchy[minRole]) {
      throw new ForbiddenException(
        `You must have at least ${minRole} role to perform this action`,
      );
    }
  }

  /**
   * Check if user is project owner
   */
  async isOwner(researchProjectId: string, userId: string): Promise<boolean> {
    const role = await this.getUserRole(researchProjectId, userId);
    return role === 'owner';
  }

  /**
   * Check if user can invite others (owner or editor)
   */
  async canInvite(researchProjectId: string, userId: string): Promise<boolean> {
    const role = await this.getUserRole(researchProjectId, userId);
    return role === 'owner' || role === 'editor';
  }

  /**
   * Check if user can manage team members (only owner)
   */
  async canManageMembers(
    researchProjectId: string,
    userId: string,
  ): Promise<boolean> {
    return this.isOwner(researchProjectId, userId);
  }

  /**
   * Ensure user is project owner, throws ForbiddenException if not
   */
  async ensureOwner(researchProjectId: string, userId: string): Promise<void> {
    const isOwner = await this.isOwner(researchProjectId, userId);
    if (!isOwner) {
      throw new ForbiddenException('Only project owners can perform this action');
    }
  }

  /**
   * Ensure user can invite, throws ForbiddenException if not
   */
  async ensureCanInvite(
    researchProjectId: string,
    userId: string,
  ): Promise<void> {
    const canInvite = await this.canInvite(researchProjectId, userId);
    if (!canInvite) {
      throw new ForbiddenException(
        'Only project owners and editors can invite team members',
      );
    }
  }
}
