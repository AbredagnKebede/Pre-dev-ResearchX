import { Link, useSearchParams } from 'react-router-dom';
import { useAcceptInvite } from '../hooks/useTeam';

export default function AcceptInvitePage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const inviteId = searchParams.get('invite_id') ?? searchParams.get('inviteId') ?? undefined;
  const acceptInvite = useAcceptInvite();

  return (
    <div className="auth-page">
      <header className="auth-header">
        <p className="page-kicker">Team invite</p>
        <h1 className="auth-title">Join a research workspace</h1>
        <p className="auth-copy">Accept the invite to collaborate on shared reports, comments, and version history.</p>
      </header>

      {!token ? <div className="status-message status-message-error">Missing invite token.</div> : null}
      {acceptInvite.isSuccess ? <div className="status-message status-message-success">Invite accepted. You can now open the workspace.</div> : null}
      {acceptInvite.isError ? <div className="status-message status-message-error">{acceptInvite.error.message}</div> : null}

      <div className="form-actions form-actions-stretch">
        <button
          type="button"
          className="btn btn-md btn-primary"
          disabled={!token || acceptInvite.isPending || acceptInvite.isSuccess}
          onClick={() => acceptInvite.mutate({ token, inviteId })}
        >
          {acceptInvite.isPending ? 'Accepting...' : 'Accept invite'}
        </button>
        <Link to="/login" className="btn btn-md btn-secondary">
          Sign in instead
        </Link>
      </div>
    </div>
  );
}
