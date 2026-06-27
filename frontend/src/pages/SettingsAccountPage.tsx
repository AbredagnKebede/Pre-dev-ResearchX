import { useNavigate } from 'react-router-dom';
import {
  useChangePassword,
  useChangePasswordForm,
  useDeleteAccount,
  useLogout,
  useMe,
  useResendVerification,
} from '../hooks/useAuth';

const getDisplayName = (user?: { name?: string; firstName?: string; lastName?: string; email?: string }) =>
  user?.name ?? ([user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email || 'ResearchX User');

const emailStatus = (emailVerified?: boolean): { label: string; className: string } => {
  if (emailVerified === true) {
    return { label: 'Verified', className: 'badge-ready' };
  }

  if (emailVerified === false) {
    return { label: 'Unverified', className: 'badge-warning' };
  }

  return { label: 'Unavailable', className: 'badge-basic' };
};

export default function SettingsAccountPage() {
  const navigate = useNavigate();
  const me = useMe();
  const changePasswordForm = useChangePasswordForm();
  const changePassword = useChangePassword();
  const logout = useLogout();
  const resendVerification = useResendVerification();
  const deleteAccount = useDeleteAccount();
  const emailVerificationStatus = emailStatus(me.data?.emailVerified);

  return (
    <div className="page-stack">
      <header className="page-header">
        <div>
          <p className="page-kicker">Settings</p>
          <h1>Account</h1>
          <p className="page-subtitle">Manage your profile, password, and active ResearchX session.</p>
        </div>
      </header>

      <div className="settings-grid">
        <section className="card card-accented">
          <div className="card-header">
            <div>
              <h2 className="card-title">Profile</h2>
              <p className="card-subtitle">Identity used across reports, comments, and team invites.</p>
            </div>
          </div>
          {me.isError ? <div className="status-message status-message-error">{me.error.message}</div> : null}
          <ul className="summary-list">
            <li className="summary-row">
              <strong>Name</strong>
              <span>{getDisplayName(me.data)}</span>
            </li>
            <li className="summary-row">
              <strong>Email</strong>
              <span>{me.data?.email ?? 'Not loaded'}</span>
            </li>
            <li className="summary-row">
              <strong>Tier</strong>
              <span className={`badge badge-${me.data?.tier ?? 'free'}`}>{me.data?.tier ?? 'free'}</span>
            </li>
            <li className="summary-row">
              <strong>Email status</strong>
              <span className={`badge ${emailVerificationStatus.className}`}>{emailVerificationStatus.label}</span>
            </li>
          </ul>
          {me.data?.emailVerified === false && me.data?.email ? (
            <button
              type="button"
              className="btn btn-md btn-secondary card-footer-action"
              disabled={resendVerification.isPending}
              onClick={() => resendVerification.mutate(me.data.email)}
            >
              {resendVerification.isPending ? 'Sending...' : 'Resend verification'}
            </button>
          ) : null}
          {resendVerification.isSuccess ? <div className="status-message status-message-success">{resendVerification.data.message}</div> : null}
          {resendVerification.isError ? <div className="status-message status-message-error">{resendVerification.error.message}</div> : null}
        </section>

        <form
          className="card form-stack"
          onSubmit={changePasswordForm.handleSubmit((values) => {
            changePassword.mutate(values, {
              onSuccess: () => changePasswordForm.reset(),
            });
          })}
        >
          <div className="card-header">
            <div>
              <h2 className="card-title">Password</h2>
              <p className="card-subtitle">Update credentials for this account.</p>
            </div>
          </div>
          <label className="field">
            <span className="field-label">Current password</span>
            <input className="input" type="password" autoComplete="current-password" {...changePasswordForm.register('currentPassword')} />
          </label>
          <label className="field">
            <span className="field-label">New password</span>
            <input className="input" type="password" autoComplete="new-password" {...changePasswordForm.register('newPassword')} />
            {changePasswordForm.formState.errors.newPassword ? (
              <span className="field-error-msg">{changePasswordForm.formState.errors.newPassword.message}</span>
            ) : null}
          </label>
          {changePassword.isSuccess ? <div className="status-message status-message-success">{changePassword.data.message}</div> : null}
          {changePassword.isError ? <div className="status-message status-message-error">{changePassword.error.message}</div> : null}
          <button type="submit" className="btn btn-md btn-primary" disabled={changePassword.isPending}>
            {changePassword.isPending ? 'Updating...' : 'Update password'}
          </button>
        </form>
      </div>

      <section className="settings-grid">
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Session</h2>
              <p className="card-subtitle">Sign out from this browser.</p>
            </div>
            <button
              type="button"
              className="btn btn-md btn-secondary"
              onClick={() => {
                logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) });
              }}
              disabled={logout.isPending}
            >
              Sign out
            </button>
          </div>
        </div>

        <div className="card danger-zone">
          <div className="card-header">
            <div>
              <h2 className="card-title">Delete account</h2>
              <p className="card-subtitle">Permanently remove your user account and revoke access.</p>
            </div>
            <button
              type="button"
              className="btn btn-md btn-danger"
              disabled={deleteAccount.isPending}
              onClick={() => {
                if (window.confirm('Delete your ResearchX account? This cannot be undone.')) {
                  deleteAccount.mutate(undefined, { onSuccess: () => navigate('/login', { replace: true }) });
                }
              }}
            >
              {deleteAccount.isPending ? 'Deleting...' : 'Delete account'}
            </button>
          </div>
          {deleteAccount.isError ? <div className="status-message status-message-error">{deleteAccount.error.message}</div> : null}
        </div>
      </section>
    </div>
  );
}
