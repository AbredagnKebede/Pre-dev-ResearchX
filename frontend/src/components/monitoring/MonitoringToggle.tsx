export interface MonitoringToggleProps {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}

export function MonitoringToggle({ enabled, onChange }: MonitoringToggleProps) {
  return (
    <label className="checkbox-card">
      <input type="checkbox" checked={enabled} onChange={(event) => onChange(event.target.checked)} />
      <span>{enabled ? 'Monitoring enabled' : 'Monitoring disabled'}</span>
    </label>
  );
}
