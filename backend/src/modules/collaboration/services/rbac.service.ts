import { Injectable } from '@nestjs/common';
import {
  InviteAssignableProjectRole,
  ProjectRole,
} from '../../research-access/research-access.types';
import { ResearchProjectAccessService } from '../../research-access/research-project-access.service';

@Injectable()
export class RbacService {
  constructor(private readonly accessService: ResearchProjectAccessService) {}

  /**
   * Get user's role on a research project
   * Returns 'owner' if user is direct owner, otherwise returns team member role or null
   */
  async getUserRole(
    researchProjectId: string,
    userId: string
  ): Promise<ProjectRole | null> {
    return this.accessService.getUserRole(researchProjectId, userId);
  }

  /**
   * Check if user has access to a research project
   * Throws NotFoundException if project doesn't exist
   * Throws ForbiddenException if user doesn't have access
   */
  async checkProjectAccess(
    researchProjectId: string,
    userId: string
  ): Promise<void> {
    await this.accessService.assertCanReadProject(researchProjectId, userId);
  }

  /**
   * Check if user has minimum required role
   * Role hierarchy: owner > editor > viewer > commenter
   */
  async checkMinimumRole(
    researchProjectId: string,
    userId: string,
    minRole: ProjectRole
  ): Promise<void> {
    if (minRole === 'owner') {
      await this.accessService.assertCanManageMembers(
        researchProjectId,
        userId
      );
      return;
    }

    if (minRole === 'editor') {
      await this.accessService.assertCanRequestRefinement(
        researchProjectId,
        userId
      );
      return;
    }

    if (minRole === 'commenter') {
      await this.accessService.assertCanCreateComment(
        researchProjectId,
        userId
      );
      return;
    }

    await this.accessService.assertCanReadProject(researchProjectId, userId);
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
    try {
      await this.accessService.assertCanGrantInviteRole(
        researchProjectId,
        userId,
        'commenter'
      );
      return true;
    } catch {
      return false;
    }
  }

  async ensureCanInviteRole(
    researchProjectId: string,
    userId: string,
    role: InviteAssignableProjectRole
  ): Promise<void> {
    await this.accessService.assertCanGrantInviteRole(
      researchProjectId,
      userId,
      role
    );
  }

  /**
   * Check if user can manage team members (only owner)
   */
  async canManageMembers(
    researchProjectId: string,
    userId: string
  ): Promise<boolean> {
    return this.isOwner(researchProjectId, userId);
  }

  /**
   * Ensure user is project owner, throws ForbiddenException if not
   */
  async ensureOwner(researchProjectId: string, userId: string): Promise<void> {
    await this.accessService.assertCanManageMembers(researchProjectId, userId);
  }

  /**
   * Ensure user can invite, throws ForbiddenException if not
   */
  async ensureCanInvite(
    researchProjectId: string,
    userId: string
  ): Promise<void> {
    await this.accessService.assertCanGrantInviteRole(
      researchProjectId,
      userId,
      'commenter'
    );
  }
}
