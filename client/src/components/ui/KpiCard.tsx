import type { LucideIcon } from 'lucide-react';

interface KpiCardProps {
  labelAr: string;
  value: string | number;
  subLineAr?: string;
  icon: LucideIcon;
  iconWell?: 'navy' | 'gold';
  accent?: 'navy' | 'gold';
}

// DESIGN.md §10.1: white card, 44×44 icon well, one sub-line. No coloured
// top strips — the only permitted accent is a 4px border-inline-start.
export default function KpiCard({
  labelAr,
  value,
  subLineAr,
  icon: Icon,
  iconWell = 'navy',
  accent,
}: KpiCardProps) {
  return (
    <div
      className="card"
      style={
        accent == null
          ? undefined
          : { borderInlineStart: `4px solid ${accent === 'gold' ? '#d4af37' : '#04143b'}` }
      }
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
        <span
          aria-hidden="true"
          style={{
            width: '44px',
            height: '44px',
            borderRadius: '12px',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            background: iconWell === 'gold' ? '#fbf6e0' : '#d1defc',
            color: '#04143b',
          }}
        >
          <Icon size={22} />
        </span>
        <div style={{ minWidth: 0 }}>
          <div
            style={{ fontSize: '14px', fontWeight: 600, color: 'var(--color-text-secondary)' }}
          >
            {labelAr}
          </div>
          <div className="type-display-kpi" style={{ color: 'var(--color-text-primary)' }}>
            {value}
          </div>
          {subLineAr != null && (
            <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-text-muted)' }}>
              {subLineAr}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
