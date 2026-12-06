import type { LucideIcon } from 'lucide-react';

export interface DockItem {
  key: string;
  labelAr: string;
  icon: LucideIcon;
}

interface MobileDockProps {
  items: readonly DockItem[];
  activeKey: string;
  onNavigate: (key: string) => void;
}

// DESIGN.md §7.2: fixed navy dock, 4–5 destinations, inactive = white 72%
// icon + label, active = gold pill with navy icon + label (Cairo 700).
export default function MobileDock({ items, activeKey, onNavigate }: MobileDockProps) {
  return (
    <nav
      aria-label="التنقل السفلي"
      style={{
        position: 'fixed',
        bottom: 0,
        insetInline: 0,
        zIndex: 50,
        background: '#04143b',
        boxShadow: 'var(--shadow-dock)',
        paddingBottom: 'env(safe-area-inset-bottom)',
        display: 'flex',
      }}
    >
      {items.map((item) => {
        const isActive = item.key === activeKey;
        const Icon = item.icon;
        return (
          <button
            key={item.key}
            type="button"
            onClick={() => onNavigate(item.key)}
            aria-current={isActive ? 'page' : undefined}
            style={{
              flex: 1,
              minHeight: '56px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              padding: '6px 2px',
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '2px',
                padding: isActive ? '6px 14px' : '4px 8px',
                borderRadius: '9999px',
                background: isActive ? '#d4af37' : 'transparent',
                color: isActive ? '#04143b' : 'rgba(255, 255, 255, 0.72)',
              }}
            >
              <Icon size={20} />
              <span
                style={{
                  fontSize: isActive ? '12px' : '11px',
                  fontWeight: isActive ? 700 : 600,
                  lineHeight: 1.35,
                  whiteSpace: 'nowrap',
                }}
              >
                {item.labelAr}
              </span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}
