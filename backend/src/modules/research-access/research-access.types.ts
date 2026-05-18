export type ProjectRole = 'owner' | 'editor' | 'viewer' | 'commenter';

export type InviteAssignableProjectRole = Exclude<ProjectRole, 'owner'>;

export type ProjectCapability =
  | 'project:read'
  | 'attachment:upload'
  | 'attachment:read'
  | 'attachment:download'
  | 'report:download'
  | 'comment:create'
  | 'comment:update_own'
  | 'comment:delete_own'
  | 'comment:moderate'
  | 'invite:create'
  | 'invite:grant_editor'
  | 'invite:grant_viewer'
  | 'invite:grant_commenter'
  | 'member:manage'
  | 'research:refine'
  | 'research:delete'
  | 'version:rollback';

export interface ProjectAccessContext {
  researchProjectId: string;
  ownerId: string;
  userId: string;
  role: ProjectRole;
  isOwner: boolean;
  capabilities: ReadonlySet<ProjectCapability>;
}

const ROLE_CAPABILITIES: Record<ProjectRole, readonly ProjectCapability[]> = {
  owner: [
    'project:read',
    'attachment:upload',
    'attachment:read',
    'attachment:download',
    'report:download',
    'comment:create',
    'comment:update_own',
    'comment:delete_own',
    'comment:moderate',
    'invite:create',
    'invite:grant_editor',
    'invite:grant_viewer',
    'invite:grant_commenter',
    'member:manage',
    'research:refine',
    'research:delete',
    'version:rollback',
  ],
  editor: [
    'project:read',
    'attachment:upload',
    'attachment:read',
    'attachment:download',
    'report:download',
    'comment:create',
    'comment:update_own',
    'comment:delete_own',
    'invite:create',
    'invite:grant_viewer',
    'invite:grant_commenter',
    'research:refine',
  ],
  viewer: [
    'project:read',
    'attachment:read',
    'attachment:download',
    'report:download',
  ],
  commenter: [
    'project:read',
    'comment:create',
    'comment:update_own',
    'comment:delete_own',
  ],
};

export function capabilitiesForRole(
  role: ProjectRole
): ReadonlySet<ProjectCapability> {
  return new Set(ROLE_CAPABILITIES[role]);
}

export function isProjectRole(value: string): value is ProjectRole {
  return (
    value === 'owner' ||
    value === 'editor' ||
    value === 'viewer' ||
    value === 'commenter'
  );
}

export function grantCapabilityForRole(
  role: InviteAssignableProjectRole
): ProjectCapability {
  switch (role) {
    case 'editor':
      return 'invite:grant_editor';
    case 'viewer':
      return 'invite:grant_viewer';
    case 'commenter':
      return 'invite:grant_commenter';
  }
}
