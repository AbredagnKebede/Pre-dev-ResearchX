import { Link, useNavigate } from 'react-router-dom';
import { getOAuthUrl } from '../api/auth';
import { useRegister, useRegisterForm } from '../hooks/useAuth';

export default function RegisterPage() {
  const navigate = useNavigate();
  const form = useRegisterForm();
  const register = useRegister();

  return (
    <div className="auth-page">
      <header className="auth-header">
        <p className="page-kicker">Create workspace</p>
        <h1 className="auth-title">Start with ResearchX</h1>
        <p className="auth-copy">Create an account to generate, refine, collaborate on, and export research reports.</p>
      </header>

      <form
        className="form-stack"
        onSubmit={form.handleSubmit((values) => {
          register.mutate(values, {
            onSuccess: () => navigate('/dashboard', { replace: true }),
          });
        })}
      >
        <div className="field-grid">
          <label className="field">
            <span className="field-label">First name</span>
            <input className="input" type="text" autoComplete="given-name" {...form.register('firstName')} />
            {form.formState.errors.firstName ? <span className="field-error-msg">{form.formState.errors.firstName.message}</span> : null}
          </label>

          <label className="field">
            <span className="field-label">Last name</span>
            <input className="input" type="text" autoComplete="family-name" {...form.register('lastName')} />
            {form.formState.errors.lastName ? <span className="field-error-msg">{form.formState.errors.lastName.message}</span> : null}
          </label>
        </div>

        <label className="field">
          <span className="field-label">Email</span>
          <input className="input" type="email" autoComplete="email" {...form.register('email')} />
          {form.formState.errors.email ? <span className="field-error-msg">{form.formState.errors.email.message}</span> : null}
        </label>

        <label className="field">
          <span className="field-label">Password</span>
          <input className="input" type="password" autoComplete="new-password" {...form.register('password')} />
          {form.formState.errors.password ? <span className="field-error-msg">{form.formState.errors.password.message}</span> : null}
        </label>

        {register.isError ? <div className="status-message status-message-error">{register.error.message}</div> : null}

        <div className="oauth-grid" aria-label="OAuth registration">
          <a className="btn btn-md btn-secondary" href={getOAuthUrl('google')}>
            Google
          </a>
          <a className="btn btn-md btn-secondary" href={getOAuthUrl('github')}>
            GitHub
          </a>
        </div>

        <button type="submit" className="btn btn-md btn-primary" disabled={register.isPending}>
          {register.isPending ? 'Creating account...' : 'Create account'}
        </button>
      </form>

      <p className="form-footer">
        Already have an account?{' '}
        <Link to="/login" className="form-link">
          Sign in
        </Link>
      </p>
    </div>
  );
}
