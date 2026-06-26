import { EmptyState } from '../components/common/EmptyState';
import { LoadingSpinner } from '../components/common/LoadingSpinner';
import { useState } from 'react';
import { useDeadLetter, useDeadLetters, useReplayDeadLetter } from '../hooks/useAdmin';
import type { DeadLetterDto } from '../types';

const statusClass = (status: DeadLetterDto['status']): string => {
  if (status === 'replayed') {
    return 'badge-ready';
  }

  return status === 'failed' ? 'badge-failed' : 'badge-warning';
};

export default function AdminDeadLetterPage() {
  const [selectedId, setSelectedId] = useState('');
  const deadLettersQuery = useDeadLetters({ offset: 0, limit: 20 });
  const deadLetterQuery = useDeadLetter(selectedId);
  const replayDeadLetter = useReplayDeadLetter();
  const items = deadLettersQuery.data?.items ?? [];
  const highestAttempts = items.length > 0 ? Math.max(...items.map((item) => item.attempts)) : 0;

  return (
    <div className="page-stack">
      <header className="page-header">
        <div>
          <p className="page-kicker">Admin</p>
          <h1>Dead letter queue</h1>
          <p className="page-subtitle">Inspect failed background jobs and replay recoverable events.</p>
        </div>
      </header>

      {deadLettersQuery.isLoading ? (
        <section className="card">
          <LoadingSpinner label="Loading dead-letter queue" />
        </section>
      ) : null}
      {deadLettersQuery.isError ? <div className="status-message status-message-error">{deadLettersQuery.error.message}</div> : null}
      {deadLetterQuery.isError ? <div className="status-message status-message-error">{deadLetterQuery.error.message}</div> : null}
      {replayDeadLetter.isError ? <div className="status-message status-message-error">{replayDeadLetter.error.message}</div> : null}

      <section className="stat-grid">
        <div className="stat-card">
          <p className="stat-value">{items.filter((item) => item.status !== 'replayed').length}</p>
          <p className="stat-label">Open events</p>
        </div>
        <div className="stat-card">
          <p className="stat-value">{highestAttempts}</p>
          <p className="stat-label">Highest attempts</p>
        </div>
        <div className="stat-card">
          <p className="stat-value">{items.filter((item) => item.status === 'replayed').length}</p>
          <p className="stat-label">Replayed</p>
        </div>
      </section>

      {items.length > 0 ? (
        <section className="card table-shell">
          <table className="data-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Queue</th>
                <th>Status</th>
                <th>Error</th>
                <th>Attempts</th>
                <th>Created</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>{item.id}</td>
                  <td>{item.queue}</td>
                  <td>
                    <span className={`badge ${statusClass(item.status)}`}>{item.status}</span>
                  </td>
                  <td>{item.error}</td>
                  <td>{item.attempts}</td>
                  <td>{new Date(item.createdAt).toLocaleString()}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      disabled={deadLetterQuery.isFetching && selectedId === item.id}
                      onClick={() => setSelectedId(item.id)}
                    >
                      Inspect
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      disabled={item.status === 'replayed' || replayDeadLetter.isPending}
                      onClick={() => replayDeadLetter.mutate(item.id)}
                    >
                      Replay
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {deadLettersQuery.data?.items.length === 0 ? (
        <EmptyState title="No dead-letter events" description="Failed background jobs will appear here when they need admin attention." />
      ) : null}

      {deadLetterQuery.data ? (
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Event detail</h2>
              <p className="card-subtitle">{deadLetterQuery.data.id}</p>
            </div>
            <span className={`badge ${statusClass(deadLetterQuery.data.status)}`}>{deadLetterQuery.data.status}</span>
          </div>
          <div className="summary-list">
            <div className="summary-row">
              <strong>Queue</strong>
              <span>{deadLetterQuery.data.queue}</span>
            </div>
            <div className="summary-row">
              <strong>Attempts</strong>
              <span>{deadLetterQuery.data.attempts}</span>
            </div>
            <div className="summary-row">
              <strong>Error</strong>
              <span>{deadLetterQuery.data.error}</span>
            </div>
          </div>
          <details className="raw-json" open>
            <summary>Payload</summary>
            <pre>{JSON.stringify(deadLetterQuery.data.payload, null, 2)}</pre>
          </details>
        </section>
      ) : null}
    </div>
  );
}
