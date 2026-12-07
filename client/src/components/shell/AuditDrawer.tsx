import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AuditEntry } from 'shared';
import { apiGet } from '../../lib/api-client.js';
import AuditTimeline from '../ui/AuditTimeline.js';

interface AuditDrawerProps {
  open: boolean;
  onClose: () => void;
}

// Audit Timeline slide-over (T039, FR-004): a read-only view over
// GET /api/audit — the server is append-only, so there is deliberately no
// edit affordance here.
export default function AuditDrawer({ open, onClose }: AuditDrawerProps) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function load() {
      try {
        const response = await apiGet<{ entries: AuditEntry[] }>('/audit?page=1&pageSize=30');
        if (!cancelled) {
          // The timeline's newest entry wears the navy/gold "latest" node.
          setEntries(
            response.entries.map((entry, index) =>
              index === 0 ? { ...entry, tone: 'latest' as const } : entry,
            ),
          );
          setLoadFailed(false);
        }
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [open ]);

  if (!open) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        background: 'rgba(4, 20, 59, 0.55)',
        backdropFilter: 'blur(2px)',
      }}
      onClick={onClose}
      role="presentation"
    >
      <aside
        aria-label="سجل النشاط"
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          insetInlineEnd: 0,
          width: 'min(430px, 100vw)',
          background: '#ffffff',
          boxShadow: 'var(--shadow-modal)',
          display: 'flex',
          flexDirection: 'column',
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 20px',
            borderBottom: '1px solid var(--color-border)',
          }}
        >
          <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: 0 }}>
            سجل النشاط
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="btn-ghost"
            style={{
              width: '44px',
              height: '44px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: '10px',
              border: 'none',
              cursor: 'pointer',
              background: 'transparent',
              color: 'var(--color-text-primary)',
            }}
          >
            <X size={20} />
          </button>
        </header>
        <div style={{ overflowY: 'auto', padding: '20px', flex: 1 }}>
          {loadFailed ? (
            <p style={{ color: 'var(--color-danger-fg)' }}>تعذر تحميل سجل النشاط، حاول مرة أخرى</p>
          ) : (
            <AuditTimeline entries={entries} />
          )}
        </div>
      </aside>
    </div>
  );
}
