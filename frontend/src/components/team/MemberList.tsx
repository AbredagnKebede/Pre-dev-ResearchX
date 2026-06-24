import type { TeamMemberDto } from '../../types';
import { RoleBadge } from './RoleBadge';

export interface MemberListProps {
  members: TeamMemberDto[];
  onRoleChange?: (member: TeamMemberDto, role: 'editor' | 'viewer' | 'commenter') => void;
  onRemove?: (member: TeamMemberDto) => void;
}

export function MemberList({ members, onRoleChange, onRemove }: MemberListProps) {
  return (
    <ul className="entity-list">
      {members.map((member) => (
        <li key={member.userId} className="entity-row">
          <div>
            <p className="entity-title">
              {member.user.name ?? ([member.user.firstName, member.user.lastName].filter(Boolean).join(' ') || member.user.email)}
            </p>
            <p className="entity-subtitle">{member.user.email}</p>
          </div>
          <div className="entity-actions">
            {member.role === 'owner' || !onRoleChange ? (
              <RoleBadge role={member.role} />
            ) : (
              <select className="select select-inline" value={member.role} onChange={(event) => onRoleChange(member, event.target.value as 'editor' | 'viewer' | 'commenter')}>
                <option value="viewer">Viewer</option>
                <option value="commenter">Commenter</option>
                <option value="editor">Editor</option>
              </select>
            )}
            {member.role !== 'owner' && onRemove ? (
              <button type="button" className="btn btn-sm btn-danger" onClick={() => onRemove(member)}>
                Remove
              </button>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
