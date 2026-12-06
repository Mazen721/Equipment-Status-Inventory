export type ProgressBarTone = 'navy' | 'gold' | 'success' | 'danger';

const FILL_COLORS: Record<ProgressBarTone, string> = {
  navy: '#04143b',
  gold: '#d4af37',
  success: '#15803d',
  danger: '#dc2626',
};

interface ProgressBarProps {
  percentage: number;
  tone?: ProgressBarTone;
  size?: 6 | 8;
  labelAr?: string;
}

// DESIGN.md §10.3: colour alone never carries the meaning — the numeric %
// label is always rendered next to the bar.
export default function ProgressBar({
  percentage,
  tone = 'navy',
  size = 8,
  labelAr,
}: ProgressBarProps) {
  const clamped = Math.min(100, Math.max(0, Math.round(percentage)));
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <div
        role="progressbar"
        aria-valuenow={clamped}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={labelAr}
        style={{
          flex: 1,
          height: `${size}px`,
          borderRadius: '9999px',
          background: '#e2e8f0',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${clamped}%`,
            height: '100%',
            borderRadius: '9999px',
            background: FILL_COLORS[tone],
          }}
        />
      </div>
      <span
        className="tnum"
        style={{ fontSize: '13px', fontWeight: 700, color: 'var(--color-text-primary)' }}
      >
        {clamped}٪
      </span>
    </div>
  );
}
