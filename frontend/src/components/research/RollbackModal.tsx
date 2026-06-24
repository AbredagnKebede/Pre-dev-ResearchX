import type { VersionTimelineItem } from './VersionTimeline';

export interface RollbackModalProps {
  open: boolean;
  versions: VersionTimelineItem[];
  selectedVersionId: string;
  onVersionChange: (versionId: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}

export function RollbackModal({
  open,
  versions,
  selectedVersionId,
  onVersionChange,
  onConfirm,
  onClose,
}: RollbackModalProps) {
  if (!open) {
    return null;
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="rollback-title">
      <section className="card card-accented modal-panel form-stack">
        <div className="card-header">
          <div>
            <h2 id="rollback-title" className="card-title">
              Rollback version
            </h2>
            <p className="card-subtitle">Restore a prior generated version as the current report.</p>
          </div>
        </div>
        <label className="field">
          <span className="field-label">Version</span>
          <select className="select" value={selectedVersionId} onChange={(event) => onVersionChange(event.target.value)}>
            {versions.map((version) => (
              <option key={version.id} value={version.id}>
                Version {version.version} - {version.createdAt}
              </option>
            ))}
          </select>
        </label>
        <div className="form-actions">
          <button type="button" className="btn btn-md btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-md btn-primary" onClick={onConfirm}>
            Rollback
          </button>
        </div>
      </section>
    </div>
  );
}
