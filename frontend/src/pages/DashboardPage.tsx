import { Link, useNavigate } from 'react-router-dom';
import { EmptyState } from '../components/common/EmptyState';
import { LoadingSpinner } from '../components/common/LoadingSpinner';
import { ResearchCard, type ResearchCardProject } from '../components/research/ResearchCard';
import { useResearchList } from '../hooks/useResearch';
import type { ResearchDto } from '../types';

const mapResearchToProject = (research: ResearchDto): ResearchCardProject => ({
  id: research.id,
  title: research.title,
  topic: research.description ?? research.topic ?? 'No brief provided yet.',
  status: research.status === 'completed' ? 'ready' : research.status,
  createdAt: research.createdAt,
  progress: research.progress,
});

export default function DashboardPage() {
  const navigate = useNavigate();
  const researchQuery = useResearchList({ page: 1, pageSize: 12 });
  const projects = (researchQuery.data?.items ?? []).map(mapResearchToProject);
  const projectCount = researchQuery.data?.total ?? projects.length;

  return (
    <div className="page-stack">
      <header className="page-header">
        <div>
          <p className="page-kicker">Dashboard</p>
          <h1>Your Research</h1>
          <p className="page-subtitle">
            {projectCount} active research {projectCount === 1 ? 'project' : 'projects'}
          </p>
        </div>
      </header>

      {researchQuery.isLoading ? (
        <section className="card">
          <LoadingSpinner label="Loading research projects" />
        </section>
      ) : null}

      {researchQuery.isError ? (
        <div className="status-message status-message-error">{researchQuery.error.message}</div>
      ) : null}

      {projects.length > 0 ? (
        <section className="project-grid" aria-label="Research projects">
          {projects.map((project) => (
            <ResearchCard key={project.id} project={project} onClick={(projectId) => navigate(`/research/${projectId}`)} />
          ))}
        </section>
      ) : (
        <EmptyState
          title="No research yet"
          description="Create your first AI-powered research report."
          action={
            <Link to="/research/new" className="btn btn-md btn-primary">
              Start your first research project
            </Link>
          }
        />
      )}

      <Link to="/research/new" className="btn btn-lg btn-primary floating-action">
        + New Research
      </Link>
    </div>
  );
}
