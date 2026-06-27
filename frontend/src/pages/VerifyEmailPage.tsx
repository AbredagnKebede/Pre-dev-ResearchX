import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useResendVerification, useVerifyEmail } from '../hooks/useAuth';

export default function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const email = searchParams.get('email') ?? '';
  const verifyEmail = useVerifyEmail();
  const resendVerification = useResendVerification();
  const { isIdle, mutate } = verifyEmail;

  useEffect(() => {
    if (token && isIdle) {
      mutate({ token });
    }
  }, [isIdle, mutate, token]);

  return (
    <div className="auth-page">
      <header className="auth-header">
        <p className="page-kicker">Email verification</p>
        <h1 className="auth-title">Verify your email</h1>
        <p className="auth-copy">We use verified email addresses to protect team invites and report access.</p>
      </header>

      {!token ? <div className="status-message status-message-error">Missing verification token.</div> : null}
      {verifyEmail.isPending ? <div className="status-message">Verifying your email...</div> : null}
      {verifyEmail.isSuccess ? <div className="status-message status-message-success">{verifyEmail.data.message}</div> : null}
      {verifyEmail.isError ? <div className="status-message status-message-error">{verifyEmail.error.message}</div> : null}

      <div className="form-actions form-actions-stretch">
        {token && verifyEmail.isError ? (
          <button type="button" className="btn btn-md btn-secondary" onClick={() => verifyEmail.mutate({ token })}>
            Try again
          </button>
        ) : null}
        {email ? (
          <button
            type="button"
            className="btn btn-md btn-secondary"
            disabled={resendVerification.isPending}
            onClick={() => resendVerification.mutate(email)}
          >
            {resendVerification.isPending ? 'Sending...' : 'Resend verification'}
          </button>
        ) : null}
        <Link to="/login" className="btn btn-md btn-primary">
          Continue to sign in
        </Link>
      </div>
      {resendVerification.isSuccess ? <div className="status-message status-message-success">{resendVerification.data.message}</div> : null}
      {resendVerification.isError ? <div className="status-message status-message-error">{resendVerification.error.message}</div> : null}
    </div>
  );
}
