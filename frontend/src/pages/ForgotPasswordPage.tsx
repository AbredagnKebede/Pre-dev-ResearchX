import { Link } from 'react-router-dom';
import { useForgotPassword, useForgotPasswordForm } from '../hooks/useAuth';

export default function ForgotPasswordPage() {
  const form = useForgotPasswordForm();
  const forgotPassword = useForgotPassword();

  return (
    <div className="auth-page">
      <header className="auth-header">
        <p className="page-kicker">Account recovery</p>
        <h1 className="auth-title">Reset your password</h1>
        <p className="auth-copy">Enter your email and we will send a secure reset link if an account exists.</p>
      </header>

      <form className="form-stack" onSubmit={form.handleSubmit((values) => forgotPassword.mutate(values))}>
        <label className="field">
          <span className="field-label">Email</span>
          <input className="input" type="email" autoComplete="email" {...form.register('email')} />
          {form.formState.errors.email ? <span className="field-error-msg">{form.formState.errors.email.message}</span> : null}
        </label>

        {forgotPassword.isSuccess ? (
          <div className="status-message status-message-success">{forgotPassword.data.message}</div>
        ) : null}
        {forgotPassword.isError ? <div className="status-message status-message-error">{forgotPassword.error.message}</div> : null}

        <button type="submit" className="btn btn-md btn-primary" disabled={forgotPassword.isPending}>
          {forgotPassword.isPending ? 'Sending...' : 'Send reset link'}
        </button>
      </form>

      <p className="form-footer">
        Remembered it?{' '}
        <Link to="/login" className="form-link">
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
