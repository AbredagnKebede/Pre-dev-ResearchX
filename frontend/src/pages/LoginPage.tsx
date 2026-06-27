import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getOAuthUrl } from '../api/auth';
import { useLogin, useLoginForm } from '../hooks/useAuth';

interface RedirectState {
  from?: {
    pathname?: string;
    search?: string;
    hash?: string;
  };
}

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const form = useLoginForm();
  const login = useLogin();
  const from = (location.state as RedirectState | null)?.from;
  const redirectTo = from?.pathname ? `${from.pathname}${from.search ?? ''}${from.hash ?? ''}` : '/dashboard';

  return (
    <div className="auth-page">
      <header className="auth-header">
        <p className="page-kicker">Welcome back</p>
        <h1 className="auth-title">Sign in to ResearchX</h1>
        <p className="auth-copy">Continue building research reports with AI-assisted synthesis and export-ready outputs.</p>
      </header>

      <form
        className="form-stack"
        onSubmit={form.handleSubmit((values) => {
          login.mutate(values, {
            onSuccess: () => navigate(redirectTo, { replace: true }),
          });
        })}
      >
        <label className="field">
          <span className="field-label">Email</span>
          <input className="input" type="email" autoComplete="email" {...form.register('email')} />
          {form.formState.errors.email ? <span className="field-error-msg">{form.formState.errors.email.message}</span> : null}
        </label>

        <label className="field">
          <span className="field-label">Password</span>
          <input className="input" type="password" autoComplete="current-password" {...form.register('password')} />
          {form.formState.errors.password ? <span className="field-error-msg">{form.formState.errors.password.message}</span> : null}
        </label>

        {login.isError ? <div className="status-message status-message-error">{login.error.message}</div> : null}

        <div className="oauth-grid" aria-label="OAuth sign in">
          <a className="btn btn-md btn-secondary" href={getOAuthUrl('google')}>
            Google
          </a>
          <a className="btn btn-md btn-secondary" href={getOAuthUrl('github')}>
            GitHub
          </a>
        </div>

        <div className="form-actions">
          <Link to="/forgot-password" className="form-link">
            Forgot password?
          </Link>
          <button type="submit" className="btn btn-md btn-primary" disabled={login.isPending}>
            {login.isPending ? 'Signing in...' : 'Sign in'}
          </button>
        </div>
      </form>

      <p className="form-footer">
        New to ResearchX?{' '}
        <Link to="/register" className="form-link">
          Create an account
        </Link>
      </p>
    </div>
  );
}
