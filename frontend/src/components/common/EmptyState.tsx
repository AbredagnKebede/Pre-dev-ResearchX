import type { ReactNode } from 'react';

export interface EmptyStateProps {
  title: string;
  description?: string;
  action?: ReactNode;
}

export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <section className="card empty-state">
      <div className="empty-illustration" aria-hidden="true">
        RX
      </div>
      <div>
        <h2 className="empty-title">{title}</h2>
        {description ? <p className="empty-description">{description}</p> : null}
      </div>
      {action}
    </section>
  );
}
