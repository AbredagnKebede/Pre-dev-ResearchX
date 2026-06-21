import { Link, isRouteErrorResponse, useRouteError } from 'react-router-dom';

export function RouteErrorPage() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : 'Something went wrong.';

  return (
    <main className="auth-shell">
      <section className="card card-accented auth-card form-stack">
        <div>
          <p className="page-kicker">Application error</p>
          <h1 className="auth-title">We could not render this page</h1>
          <p className="auth-copy">{message}</p>
        </div>
        <Link to="/dashboard" className="btn btn-md btn-primary">
          Back to dashboard
        </Link>
      </section>
    </main>
  );
}
