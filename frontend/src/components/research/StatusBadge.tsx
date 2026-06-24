import type { ResearchStatus } from '../../types';

export type ResearchUiStatus = ResearchStatus | 'ready';

export interface StatusBadgeProps {
  status: ResearchUiStatus;
}

const toBadgeStatus = (status: ResearchUiStatus): 'generating' | 'ready' | 'failed' | 'warning' => {
  if (status === 'completed' || status === 'ready') {
    return 'ready';
  }

  if (status === 'failed') {
    return 'failed';
  }

  if (status === 'queued' || status === 'processing') {
    return 'warning';
  }

  return 'generating';
};

const toLabel = (status: ResearchUiStatus): string => {
  if (status === 'completed') {
    return 'ready';
  }

  if (status === 'processing') {
    return 'generating';
  }

  return status;
};

export function StatusBadge({ status }: StatusBadgeProps) {
  const badgeStatus = toBadgeStatus(status);

  return (
    <span className={`badge badge-dot badge-${badgeStatus}`}>
      <span>{toLabel(status)}</span>
    </span>
  );
}
