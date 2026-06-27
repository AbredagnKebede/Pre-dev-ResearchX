import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useResetPassword, useResetPasswordForm } from '../hooks/useAuth';

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') ?? '';
  const form = useResetPasswordForm(token);
  const resetPassword = useResetPassword();

  return (
    <div className="auth-page">
      <header className="auth-header">
        <p className="page-kicker">Secure reset</p>
        <h1 className="auth-title">Choose a new password</h1>
        <p className="auth-copy">Use a strong password to protect your research workspace and shared reports.</p>
      </header>

      <form
        className="form-stack"
        onSubmit={form.handleSubmit((values) => {
          resetPassword.mutate(values, {
            onSuccess: () => navigate('/login', { replace: true }),
          });
        })}
      >
        <input type="hidden" {...form.register('token')} />
        {!token ? <div className="status-message status-message-error">Missing reset token.</div> : null}

        <label className="field">
          <span className="field-label">New password</span>
          <input className="input" type="password" autoComplete="new-password" {...form.register('newPassword')} />
          {form.formState.errors.newPassword ? <span className="field-error-msg">{form.formState.errors.newPassword.message}</span> : null}
        </label>

        {resetPassword.isError ? <div className="status-message status-message-error">{resetPassword.error.message}</div> : null}

        <button type="submit" className="btn btn-md btn-primary" disabled={resetPassword.isPending || !token}>
          {resetPassword.isPending ? 'Updating...' : 'Update password'}
        </button>
      </form>

      <p className="form-footer">
        <Link to="/login" className="form-link">
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
