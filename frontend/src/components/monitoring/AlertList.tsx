import type { MonitoringAlertDto } from '../../types';

export interface AlertListProps {
  alerts: MonitoringAlertDto[];
  onMarkRead?: (alertId: string) => void;
}

export function AlertList({ alerts, onMarkRead }: AlertListProps) {
  return (
    <ul className="entity-list">
      {alerts.map((alert) => (
        <li key={alert.id} className="entity-row">
          <div>
            <p className="entity-title">{alert.message}</p>
            <p className="entity-subtitle">{alert.url ?? 'No source URL'}</p>
          </div>
          <div className="entity-actions">
            <span className={`badge ${alert.severity === 'critical' || alert.severity === 'high' ? 'badge-failed' : alert.severity === 'warning' || alert.severity === 'medium' ? 'badge-warning' : 'badge-generating'}`}>
              {alert.severity}
            </span>
            {!alert.isRead && onMarkRead ? (
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => onMarkRead(alert.id)}>
                Mark read
              </button>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
