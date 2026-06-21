export interface VersionTimelineItem {
  id: string;
  version: number;
  status: 'ready' | 'generating' | 'failed';
  createdAt: string;
  pageCount: number;
  fileSize: string;
  isCurrent?: boolean;
}

export interface VersionTimelineProps {
  versions: VersionTimelineItem[];
}

const formatDate = (value: string): string =>
  new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(
    new Date(value),
  );

export function VersionTimeline({ versions }: VersionTimelineProps) {
  return (
    <ol className="version-list">
      {versions.map((version) => (
        <li key={version.id} className={`version-item${version.isCurrent ? ' is-current' : ''}`}>
          <div>
            <p className="version-title">Version {version.version}</p>
            <div className="version-meta">
              <span>{formatDate(version.createdAt)}</span>
              <span>{version.pageCount} pages</span>
              <span>{version.fileSize}</span>
            </div>
          </div>
          <span className={`badge badge-${version.status}`}>{version.isCurrent ? 'Current' : version.status}</span>
        </li>
      ))}
    </ol>
  );
}
