import { Link } from 'react-router-dom';
import heroAsset from '../assets/hero.png';

const workflowItems = [
  { title: 'Structured brief intake', body: 'Capture market, intent, budget, timeline, locations, and constraints before generation.' },
  { title: 'Versioned research reports', body: 'Track status, sections, failed tasks, refinements, rollback, and exports from one workspace.' },
  { title: 'Collaboration and monitoring', body: 'Invite reviewers, discuss sections, ask report-grounded questions, and monitor new signals.' },
];

const metrics = [
  ['6', 'workspace modules'],
  ['4', 'export formats'],
  ['20MB', 'file uploads'],
];

export default function LandingPage() {
  return (
    <main className="landing-page">
      <nav className="landing-nav" aria-label="Primary">
        <Link to="/" className="app-brand landing-brand">
          <span className="app-brand-mark">RX</span>
          <span>ResearchX</span>
        </Link>
        <div className="landing-nav-actions">
          <a href="#workflow" className="landing-nav-link">
            Workflow
          </a>
          <a href="#platform" className="landing-nav-link">
            Platform
          </a>
          <Link to="/login" className="btn btn-md btn-secondary">
            Sign in
          </Link>
          <Link to="/register" className="btn btn-md btn-primary">
            Create account
          </Link>
        </div>
      </nav>

      <section className="landing-hero">
        <div className="landing-hero-copy">
          <p className="page-kicker">AI-powered research workspace</p>
          <h1>Research reports that move from brief to decision.</h1>
          <p>
            ResearchX helps teams generate, refine, review, monitor, and export professional research reports with
            collaboration and version control built into the workflow.
          </p>
          <div className="action-row">
            <Link to="/register" className="btn btn-lg btn-primary">
              Start research
            </Link>
            <Link to="/login" className="btn btn-lg btn-secondary">
              Open dashboard
            </Link>
          </div>
        </div>

        <div className="landing-product" aria-label="ResearchX product preview">
          <img src={heroAsset} alt="" className="landing-product-orbit" />
          <section className="landing-preview">
            <div className="landing-preview-top">
              <div>
                <p className="page-kicker">Report workspace</p>
                <h2>AI Regulation in Global Markets</h2>
                <p>Comparative policy report across US, EU, and APAC.</p>
              </div>
              <span className="badge badge-ready">Ready</span>
            </div>
            <div className="landing-preview-progress">
              <span />
            </div>
            <div className="landing-preview-grid">
              {metrics.map(([value, label]) => (
                <div key={label} className="stat-card">
                  <p className="stat-value">{value}</p>
                  <p className="stat-label">{label}</p>
                </div>
              ))}
            </div>
            <div className="landing-preview-table">
              <div>
                <span>Executive summary</span>
                <strong>Ready</strong>
              </div>
              <div>
                <span>Policy analysis</span>
                <strong>Refining</strong>
              </div>
              <div>
                <span>Monitoring alerts</span>
                <strong>2 unread</strong>
              </div>
            </div>
          </section>
        </div>
      </section>

      <section id="workflow" className="landing-section">
        <div className="landing-section-heading">
          <p className="page-kicker">Workflow</p>
          <h2>Everything after the prompt matters.</h2>
          <p>ResearchX is built for the full operational loop around AI-generated reports, not just the first draft.</p>
        </div>
        <div className="landing-feature-grid">
          {workflowItems.map((item) => (
            <article key={item.title} className="landing-feature">
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="platform" className="landing-band">
        <div>
          <h2>Connected to the ResearchX API contract</h2>
          <p>
            Authentication, research generation, team access, comments, activity, chat, monitoring, files, billing,
            and admin recovery flows are represented in the frontend.
          </p>
        </div>
      </section>
    </main>
  );
}
