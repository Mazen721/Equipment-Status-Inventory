import { Check, Dot, History, X } from 'lucide-react';
import { USER_ROLE_LABELS_AR, type AuditEntry } from 'shared';

const dateFormatter = new Intl.DateTimeFormat('ar-EG', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function TimelineNode({ tone }: { tone: AuditEntry['tone'] }) {
  const baseStyle = {
    width: '32px',
    height: '32px',
    borderRadius: '9999px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    position: 'relative' as const,
    zIndex: 1,
  };
  switch (tone) {
    case 'latest':
      return (
        <span
          style={{
            ...baseStyle,
            background: '#04143b',
            color: '#ffffff',
            boxShadow: '0 0 0 2px #d4af37',
          }}
        >
          <History size={16} />
        </span>
      );
    case 'success':
      return (
        <span style={{ ...baseStyle, background: '#dcfce7', color: '#14532d' }}>
          <Check size={16} />
        </span>
      );
    case 'danger':
      return (
        <span style={{ ...baseStyle, background: '#fee2e2', color: '#7f1d1d' }}>
          <X size={16} />
        </span>
      );
    default:
      return (
        <span
          style={{
            ...baseStyle,
            background: '#ffffff',
            color: '#04143b',
            border: '1px solid #04143b',
          }}
        >
          <Dot size={16} />
        </span>
      );
  }
}

// DESIGN.md §10.8: vertical RTL timeline — 2px rail on inline-start, 32px
// tone nodes, action title + tabular timestamp + actor, gold-ruled notes.
export default function AuditTimeline({ entries }: { entries: readonly AuditEntry[] }) {
  if (entries.length === 0) {
    return (
      <div className="card" style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>
        لا توجد أحداث مسجلة بعد
      </div>
    );
  }

  return (
    <ol style={{ listStyle: 'none', margin: 0, padding: 0, position: 'relative' }}>
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          insetInlineStart: '15px',
          top: '8px',
          bottom: '8px',
          width: '2px',
          background: '#cbd5e1',
        }}
      />
      {entries.map((entry) => (
        <li
          key={entry.id ?? `${entry.entityId}-${entry.actionAr}`}
          style={{ display: 'flex', gap: '12px', paddingBottom: '20px', position: 'relative' }}
        >
          <TimelineNode tone={entry.tone} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>
              {entry.actionAr}
            </div>
            <div
              className="tnum"
              style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-text-muted)' }}
            >
              {entry.createdAt != null ? dateFormatter.format(new Date(entry.createdAt)) : ''}
              {' — '}
              {entry.actorNameAr} ({USER_ROLE_LABELS_AR[entry.actorRole]})
            </div>
            {entry.notes != null && entry.notes !== '' && (
              <div
                style={{
                  marginTop: '8px',
                  background: 'var(--color-surface-muted)',
                  borderInlineStart: `3px solid ${entry.tone === 'danger' ? '#dc2626' : '#d4af37'}`,
                  padding: '8px 12px',
                  borderRadius: '6px',
                  fontSize: '14px',
                }}
              >
                {entry.notes}
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
