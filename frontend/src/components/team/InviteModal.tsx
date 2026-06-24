import type { TeamRole } from '../../types';

type InvitableRole = Exclude<TeamRole, 'owner'>;

export interface InviteModalProps {
  open: boolean;
  email: string;
  role: InvitableRole;
  onEmailChange: (value: string) => void;
  onRoleChange: (value: InvitableRole) => void;
  onSubmit: () => void;
  onClose: () => void;
}

export function InviteModal({ open, email, role, onEmailChange, onRoleChange, onSubmit, onClose }: InviteModalProps) {
  if (!open) {
    return null;
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="invite-title">
      <section className="card card-accented modal-panel form-stack">
        <div className="card-header">
          <div>
            <h2 id="invite-title" className="card-title">
              Invite member
            </h2>
            <p className="card-subtitle">Send a collaborator an invite to this research report.</p>
          </div>
        </div>
        <label className="field">
          <span className="field-label">Email</span>
          <input className="input" type="email" value={email} onChange={(event) => onEmailChange(event.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Role</span>
          <select className="select" value={role} onChange={(event) => onRoleChange(event.target.value as InvitableRole)}>
            <option value="viewer">Viewer</option>
            <option value="commenter">Commenter</option>
            <option value="editor">Editor</option>
          </select>
        </label>
        <div className="form-actions">
          <button type="button" className="btn btn-md btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-md btn-primary" onClick={onSubmit}>
            Send invite
          </button>
        </div>
      </section>
    </div>
  );
}
