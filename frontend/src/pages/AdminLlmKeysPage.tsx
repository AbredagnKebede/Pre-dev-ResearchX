import { useMemo, useState } from 'react';
import { EmptyState } from '../components/common/EmptyState';
import { LoadingSpinner } from '../components/common/LoadingSpinner';
import { useLlmKeyPoolProvider, useLlmKeyPools, useRestoreLlmKey } from '../hooks/useAdmin';
import type { LlmKeyPoolKeyDto, LlmKeyPoolProviderDto } from '../types';

const statusClass = (status?: string): string => {
  const normalized = status?.toLowerCase();

  if (normalized === 'available' || normalized === 'healthy' || normalized === 'active') {
    return 'badge-ready';
  }

  if (normalized === 'disabled' || normalized === 'exhausted' || normalized === 'failed' || normalized === 'error') {
    return 'badge-failed';
  }

  return 'badge-warning';
};

const providerSummary = (provider: LlmKeyPoolProviderDto): string => {
  const available = provider.availableKeys;
  const total = provider.totalKeys ?? provider.keys.length;

  if (typeof available === 'number' && typeof total === 'number') {
    return `${available}/${total} keys available`;
  }

  return `${provider.keys.length} keys tracked`;
};

const RawJson = ({ value }: { value: Record<string, unknown> }) => (
  <details className="raw-json">
    <summary>Raw response</summary>
    <pre>{JSON.stringify(value, null, 2)}</pre>
  </details>
);

const KeyRow = ({
  provider,
  item,
  onRestore,
  restorePending,
}: {
  provider: string;
  item: LlmKeyPoolKeyDto;
  onRestore: (provider: string, keyId: string) => void;
  restorePending: boolean;
}) => (
  <tr>
    <td>{item.keyId}</td>
    <td>
      <span className={`badge ${statusClass(item.status)}`}>{item.status || 'unknown'}</span>
    </td>
    <td>{item.model || 'Default'}</td>
    <td>{typeof item.rpmLimit === 'number' ? item.rpmLimit : '-'}</td>
    <td>{typeof item.remaining === 'number' ? item.remaining : '-'}</td>
    <td>{item.lastError || '-'}</td>
    <td>
      <button
        type="button"
        className="btn btn-sm btn-secondary"
        disabled={restorePending || item.keyId === 'unknown'}
        onClick={() => onRestore(provider, item.keyId)}
      >
        Restore
      </button>
    </td>
  </tr>
);

const ProviderPanel = ({
  provider,
  selected,
  onSelect,
  onRestore,
  restorePending,
}: {
  provider: LlmKeyPoolProviderDto;
  selected: boolean;
  onSelect: (provider: string) => void;
  onRestore: (provider: string, keyId: string) => void;
  restorePending: boolean;
}) => (
  <section className="card">
    <div className="card-header">
      <div>
        <h2 className="card-title">{provider.provider}</h2>
        <p className="card-subtitle">{providerSummary(provider)}</p>
      </div>
      <div className="entity-actions">
        <span className={`badge ${statusClass(provider.status)}`}>{provider.status || 'pool'}</span>
        <button type="button" className="btn btn-sm btn-secondary" onClick={() => onSelect(provider.provider)}>
          {selected ? 'Refreshing' : 'Inspect'}
        </button>
      </div>
    </div>

    {provider.keys.length > 0 ? (
      <div className="table-shell table-shell-flat">
        <table className="data-table">
          <thead>
            <tr>
              <th>Key</th>
              <th>Status</th>
              <th>Model</th>
              <th>RPM</th>
              <th>Remaining</th>
              <th>Last error</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {provider.keys.map((key) => (
              <KeyRow
                key={`${provider.provider}-${key.keyId}`}
                provider={provider.provider}
                item={key}
                onRestore={onRestore}
                restorePending={restorePending}
              />
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <EmptyState title="No key details" description="This provider response did not include per-key records." />
    )}

    <RawJson value={provider.raw} />
  </section>
);

export default function AdminLlmKeysPage() {
  const [selectedProvider, setSelectedProvider] = useState('');
  const poolsQuery = useLlmKeyPools();
  const providerQuery = useLlmKeyPoolProvider(selectedProvider);
  const restoreKey = useRestoreLlmKey();
  const displayedProviders = useMemo(() => {
    const providers = poolsQuery.data ?? [];

    if (!providerQuery.data) {
      return providers;
    }

    return [providerQuery.data, ...providers.filter((provider) => provider.provider !== providerQuery.data?.provider)];
  }, [poolsQuery.data, providerQuery.data]);

  return (
    <div className="page-stack">
      <header className="page-header">
        <div>
          <p className="page-kicker">Admin</p>
          <h1>LLM key pool</h1>
          <p className="page-subtitle">Inspect provider key state and restore keys after upstream issues are resolved.</p>
        </div>
      </header>

      {poolsQuery.isLoading ? (
        <section className="card">
          <LoadingSpinner label="Loading key pools" />
        </section>
      ) : null}
      {poolsQuery.isError ? <div className="status-message status-message-error">{poolsQuery.error.message}</div> : null}
      {providerQuery.isError ? <div className="status-message status-message-error">{providerQuery.error.message}</div> : null}
      {restoreKey.isError ? <div className="status-message status-message-error">{restoreKey.error.message}</div> : null}
      {restoreKey.isSuccess ? <div className="status-message status-message-success">Key restored.</div> : null}

      {displayedProviders.length > 0
        ? displayedProviders.map((provider) => (
            <ProviderPanel
              key={provider.provider}
              provider={provider}
              selected={provider.provider === selectedProvider && providerQuery.isFetching}
              restorePending={restoreKey.isPending}
              onSelect={setSelectedProvider}
              onRestore={(providerName, keyId) => {
                if (window.confirm(`Restore key ${keyId} for ${providerName}? This clears counters and forces it back to available.`)) {
                  restoreKey.mutate({ provider: providerName, keyId });
                }
              }}
            />
          ))
        : null}

      {poolsQuery.data?.length === 0 ? (
        <EmptyState title="No key pools reported" description="Provider key state appears here once the backend reports pool snapshots." />
      ) : null}
    </div>
  );
}
