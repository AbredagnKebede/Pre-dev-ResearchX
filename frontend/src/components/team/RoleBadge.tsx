import type { TeamRole } from '../../types';

export interface RoleBadgeProps {
  role: TeamRole;
}

const roleClass: Record<TeamRole, string> = {
  owner: 'badge-premium',
  editor: 'badge-basic',
  commenter: 'badge-warning',
  viewer: 'badge-free',
};

export function RoleBadge({ role }: RoleBadgeProps) {
  return <span className={`badge ${roleClass[role]}`}>{role}</span>;
}
