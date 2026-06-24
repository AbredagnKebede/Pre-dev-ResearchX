import type { ResearchSectionDto } from '../../types';

export interface SectionSelectorProps {
  sections: ResearchSectionDto[];
  value?: string;
  onChange: (sectionId: string) => void;
}

export function SectionSelector({ sections, value, onChange }: SectionSelectorProps) {
  return (
    <label className="field">
      <span className="field-label">Section</span>
      <select className="select" value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
        <option value="">All sections</option>
        {sections.map((section) => (
          <option key={section.id} value={section.id}>
            {section.title}
          </option>
        ))}
      </select>
    </label>
  );
}
