export interface RefineModalSection {
  id: string;
  label: string;
}

export interface RefineModalProps {
  open: boolean;
  sections: RefineModalSection[];
  instructions: string;
  selectedSectionIds: string[];
  onInstructionsChange: (value: string) => void;
  onSectionToggle: (sectionId: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}

export function RefineModal({
  open,
  sections,
  instructions,
  selectedSectionIds,
  onInstructionsChange,
  onSectionToggle,
  onSubmit,
  onClose,
}: RefineModalProps) {
  if (!open) {
    return null;
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="refine-title">
      <section className="card card-accented modal-panel refine-panel">
        <div className="card-header">
          <div>
            <h2 id="refine-title" className="card-title">
              Refine report
            </h2>
            <p className="card-subtitle">Select sections and describe the changes you need.</p>
          </div>
        </div>
        <div className="checkbox-grid">
          {sections.map((section) => (
            <label key={section.id} className="checkbox-card">
              <input
                type="checkbox"
                checked={selectedSectionIds.includes(section.id)}
                onChange={() => onSectionToggle(section.id)}
              />
              <span>{section.label}</span>
            </label>
          ))}
        </div>
        <label className="field">
          <span className="field-label">Instructions</span>
          <textarea
            className="textarea"
            value={instructions}
            onChange={(event) => onInstructionsChange(event.target.value)}
          />
          <span className="field-hint">Estimated time: 3-5 minutes.</span>
        </label>
        <div className="refine-actions">
          <button type="button" className="btn btn-md btn-primary" onClick={onSubmit}>
            Submit
          </button>
          <button type="button" className="btn btn-md btn-secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </section>
    </div>
  );
}
