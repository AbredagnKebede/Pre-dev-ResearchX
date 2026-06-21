type ProgressStep = 0 | 5 | 10 | 15 | 20 | 25 | 30 | 35 | 40 | 45 | 50 | 55 | 60 | 65 | 70 | 75 | 80 | 85 | 90 | 95 | 100;

export interface ProgressBarProps {
  value: number;
  label?: string;
  animated?: boolean;
  showLabel?: boolean;
}

const toProgressStep = (value: number): ProgressStep => {
  const clamped = Math.min(100, Math.max(0, value));
  return (Math.round(clamped / 5) * 5) as ProgressStep;
};

export function ProgressBar({ value, label = 'Progress', animated = false, showLabel = true }: ProgressBarProps) {
  const normalized = Math.min(100, Math.max(0, value));
  const step = toProgressStep(normalized);

  return (
    <div className="progress" aria-label={`${label} ${normalized}%`}>
      <div className="progress-track">
        <div className={`progress-fill progress-fill-p${step}${animated ? ' is-animated' : ''}`} />
      </div>
      {showLabel ? (
        <div className="progress-label">
          <span>{label}</span>
          <span>{normalized}%</span>
        </div>
      ) : null}
    </div>
  );
}
