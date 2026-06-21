import { useState } from 'react';

export type ExportFormat = 'docx' | 'md' | 'html';

export interface ExportMenuProps {
  disabled?: boolean;
  onExport: (format: ExportFormat) => void;
}

const exportFormats: Array<{ label: string; value: ExportFormat }> = [
  { label: 'DOCX', value: 'docx' },
  { label: 'Markdown', value: 'md' },
  { label: 'HTML', value: 'html' },
];

export function ExportMenu({ disabled = false, onExport }: ExportMenuProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className="export-menu">
      <button
        type="button"
        className="btn btn-md btn-secondary"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        Export
      </button>
      {open ? (
        <div className="card card-sm export-menu-list">
          {exportFormats.map((format) => (
            <button
              key={format.value}
              type="button"
              className="btn btn-sm btn-ghost export-menu-item"
              onClick={() => {
                onExport(format.value);
                setOpen(false);
              }}
            >
              {format.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
