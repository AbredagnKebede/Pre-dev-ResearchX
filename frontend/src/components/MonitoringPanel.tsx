import { FormEvent, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  disableMonitoring,
  enableMonitoring,
  getMonitoringAlerts,
  markMonitoringAlertRead,
  updateMonitoringPreferences,
} from '../utils/chatMonitoringApi';
import {
  MonitoringConfigInput,
  MonitoringFrequency,
  MonitoringSeverity,
} from '../utils/types';
import { ErrorMessage } from './ErrorMessage';

type Props = {
  projectId: string;
};

const severities: Array<MonitoringSeverity | ''> = ['', 'low', 'medium', 'high', 'critical'];

export function MonitoringPanel({ projectId }: Props) {
  const queryClient = useQueryClient();
  const [competitors, setCompetitors] = useState('');
  const [keywords, setKeywords] = useState('');
  const [jurisdictions, setJurisdictions] = useState('');
  const [frequency, setFrequency] = useState<MonitoringFrequency>('daily');
  const [thresholds, setThresholds] = useState({
    low: false,
    medium: true,
    high: true,
    critical: true,
  });
  const [severity, setSeverity] = useState<MonitoringSeverity | ''>('');
  const [isRead, setIsRead] = useState<boolean | ''>('');

  const alertQuery = useQuery({
    queryKey: ['monitoring-alerts', projectId, severity, isRead],
    queryFn: () => getMonitoringAlerts(projectId, { severity, isRead, page: 1, limit: 20 }),
  });

  const config = useMemo<MonitoringConfigInput>(
    () => ({
      competitors: lines(competitors),
      keywords: lines(keywords),
      regulatory_jurisdictions: lines(jurisdictions),
      alert_thresholds: thresholds,
      frequency,
    }),
    [competitors, frequency, jurisdictions, keywords, thresholds],
  );

  const enableMutation = useMutation({
    mutationFn: () => enableMonitoring(projectId, config),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['monitoring-alerts', projectId] }),
  });

  const updateMutation = useMutation({
    mutationFn: () => updateMonitoringPreferences(projectId, config),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['monitoring-alerts', projectId] }),
  });

  const disableMutation = useMutation({
    mutationFn: () => disableMonitoring(projectId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['monitoring-alerts', projectId] }),
  });

  const markReadMutation = useMutation({
    mutationFn: (alertId: string) => markMonitoringAlertRead(projectId, alertId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['monitoring-alerts', projectId] }),
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    enableMutation.mutate();
  };

  const mutationError =
    enableMutation.error || updateMutation.error || disableMutation.error || markReadMutation.error;

  return (
    <section className="mt-6 bg-white shadow sm:rounded-lg">
      <div className="px-4 py-5 sm:px-6">
        <h3 className="text-lg font-medium text-gray-900">Monitoring</h3>
        <p className="mt-1 text-sm text-gray-500">
          Track competitor URLs, news keywords, and regulatory jurisdictions.
        </p>
      </div>

      <div className="border-t border-gray-200 px-4 py-5 sm:px-6">
        {mutationError && (
          <ErrorMessage
            message={(mutationError as any)?.response?.data?.message || 'Monitoring update failed'}
          />
        )}

        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <TextArea
            label="Competitor URLs"
            value={competitors}
            onChange={setCompetitors}
            placeholder="https://competitor.example"
          />
          <TextArea
            label="News keywords"
            value={keywords}
            onChange={setKeywords}
            placeholder="AI compliance"
          />
          <TextArea
            label="Regulatory jurisdictions"
            value={jurisdictions}
            onChange={setJurisdictions}
            placeholder="European Union"
          />

          <div>
            <label className="block text-sm font-medium text-gray-700">Frequency</label>
            <select
              value={frequency}
              onChange={(event) => setFrequency(event.target.value as MonitoringFrequency)}
              className="mt-1 block w-full rounded-md border-gray-300 shadow-sm"
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </div>

          <fieldset className="lg:col-span-2">
            <legend className="text-sm font-medium text-gray-700">Email thresholds</legend>
            <div className="mt-2 flex flex-wrap gap-4">
              {(['low', 'medium', 'high', 'critical'] as const).map((level) => (
                <label key={level} className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={thresholds[level]}
                    onChange={(event) =>
                      setThresholds((current) => ({
                        ...current,
                        [level]: event.target.checked,
                      }))
                    }
                  />
                  {level}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex gap-3 lg:col-span-3">
            <button
              type="submit"
              disabled={enableMutation.isPending}
              className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {enableMutation.isPending ? 'Enabling...' : 'Enable monitoring'}
            </button>
            <button
              type="button"
              onClick={() => updateMutation.mutate()}
              disabled={updateMutation.isPending}
              className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-50"
            >
              {updateMutation.isPending ? 'Saving...' : 'Save preferences'}
            </button>
            <button
              type="button"
              onClick={() => disableMutation.mutate()}
              disabled={disableMutation.isPending}
              className="rounded-md border border-red-300 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
            >
              Disable
            </button>
          </div>
        </form>

        <div className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h4 className="text-sm font-medium text-gray-900">Alerts</h4>
            <div className="flex gap-2">
              <select
                value={severity}
                onChange={(event) => setSeverity(event.target.value as MonitoringSeverity | '')}
                className="rounded-md border-gray-300 text-sm"
              >
                {severities.map((item) => (
                  <option key={item || 'all'} value={item}>
                    {item || 'All severities'}
                  </option>
                ))}
              </select>
              <select
                value={isRead === '' ? '' : String(isRead)}
                onChange={(event) =>
                  setIsRead(event.target.value === '' ? '' : event.target.value === 'true')
                }
                className="rounded-md border-gray-300 text-sm"
              >
                <option value="">All read states</option>
                <option value="false">Unread</option>
                <option value="true">Read</option>
              </select>
            </div>
          </div>

          {alertQuery.isError && (
            <div className="mt-3">
              <ErrorMessage
                message={(alertQuery.error as any)?.response?.data?.message || 'Failed to load alerts'}
              />
            </div>
          )}

          <div className="mt-3 divide-y divide-gray-200 rounded-md border border-gray-200">
            {(alertQuery.data?.data || []).map((alert) => (
              <div key={alert.id} className="p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-gray-900">{alert.title}</p>
                    <p className="mt-1 text-xs uppercase tracking-wide text-gray-500">
                      {alert.severity} · {alert.alertType}
                    </p>
                    {alert.description && (
                      <p className="mt-1 text-sm text-gray-600">{alert.description}</p>
                    )}
                    {alert.sourceUrl && (
                      <a
                        href={alert.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 inline-block text-sm text-indigo-600 hover:text-indigo-700"
                      >
                        View source
                      </a>
                    )}
                  </div>
                  {!alert.isRead && (
                    <button
                      type="button"
                      onClick={() => markReadMutation.mutate(alert.id)}
                      className="text-sm text-indigo-600 hover:text-indigo-700"
                    >
                      Mark read
                    </button>
                  )}
                </div>
              </div>
            ))}
            {alertQuery.data?.data.length === 0 && (
              <p className="p-3 text-sm text-gray-500">No alerts match these filters.</p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function TextArea({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label className="block text-sm font-medium text-gray-700">
      {label}
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={4}
        className="mt-1 block w-full rounded-md border-gray-300 shadow-sm"
        placeholder={placeholder}
      />
      <span className="mt-1 block text-xs text-gray-500">One per line.</span>
    </label>
  );
}

function lines(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}
