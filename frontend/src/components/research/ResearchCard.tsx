import { ProgressBar } from './ProgressBar';
import { StatusBadge, type ResearchUiStatus } from './StatusBadge';

export interface ResearchCardProject {
  id: string;
  title: string;
  topic: string;
  status: ResearchUiStatus;
  createdAt: string;
  progress?: number;
}

export interface ResearchCardProps {
  project: ResearchCardProject;
  onClick: (projectId: string) => void;
}

const formatDate = (value: string): string =>
  new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value));

export function ResearchCard({ project, onClick }: ResearchCardProps) {
  const isGenerating = project.status === 'generating' || project.status === 'processing';

  return (
    <button
      type="button"
      className="card card-interactive research-card"
      onClick={() => onClick(project.id)}
      aria-label={`Open ${project.title}`}
    >
      <span className="research-card-main">
        <span className="research-card-title-row">
          <span>
            <span className="research-card-title">{project.title}</span>
            <span className="research-card-topic">{project.topic}</span>
          </span>
          <StatusBadge status={project.status} />
        </span>
        {isGenerating ? <ProgressBar value={project.progress ?? 0} label="Generating" animated /> : null}
        <span className="research-card-meta">
          <span>Created {formatDate(project.createdAt)}</span>
          <span>{project.id}</span>
        </span>
      </span>
    </button>
  );
}
