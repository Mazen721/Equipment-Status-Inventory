import { useEffect, useState } from 'react';
import { apiGet, apiPatch } from '../../lib/api-client.js';

interface NotificationItem {
  id: string;
  kind: string;
  titleAr: string;
  bodyAr: string;
  linkPath: string;
  isRead: boolean;
  createdAt: string;
}

interface NotificationBellProps {
  open: boolean;
  onClose: () => void;
  onOpenAudit: () => void;
  onNavigate: (path: string) => void;
  onChanged: () => void;
}

const dateFormatter = new Intl.DateTimeFormat('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });

// Header bell popover (T039): lists the signed-in user's notifications from
// GET /api/notifications; opening an item marks it read server-side and
// follows its deep link. The footer hands off to the Audit Timeline drawer.
export default function NotificationBell({
  open,
  onClose,
  onOpenAudit,
  onNavigate,
  onChanged,
}: NotificationBellProps) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function load() {
      try {
        const response = await apiGet<{ notifications: NotificationItem[] }>('/notifications');
        if (!cancelled) {
          setNotifications(response.notifications);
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

  async function handleItemClick(item: NotificationItem) {
    if (!item.isRead) {
      try {
        await apiPatch(`/notifications/${item.id}/read`);
        setNotifications((current) =>
          current.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)),
        );
        onChanged();
      } catch {
        // A failed mark-read must not trap the user in the popover.
      }
    }
    if (item.linkPath) {
      onNavigate(item.linkPath);
      onClose();
    }
  }

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 70 }}
      onClick={onClose}
      role="presentation"
    >
      <section
        aria-label="الإشعارات"
        className="card"
        style={{
          position: 'absolute',
          top: '72px',
          insetInlineEnd: '12px',
          width: 'min(380px, calc(100vw - 24px))',
          maxHeight: 'min(70vh, 560px)',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden',
          boxShadow: 'var(--shadow-modal)',
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <header
          style={{
            padding: '14px 16px',
            borderBottom: '1px solid var(--color-border)',
            fontWeight: 700,
            color: 'var(--color-text-primary)',
          }}
        >
          الإشعارات
        </header>
        <div style={{ overflowY: 'auto', flex: 1 }}>
          {loadFailed && (
            <p style={{ padding: '16px', color: 'var(--color-danger-fg)', margin: 0 }}>
              تعذر تحميل الإشعارات، حاول مرة أخرى
            </p>
          )}
          {!loadFailed && notifications.length === 0 && (
            <p style={{ padding: '16px', color: 'var(--color-text-muted)', margin: 0 }}>
              لا توجد إشعارات بعد
            </p>
          )}
          {notifications.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => void handleItemClick(item)}
              style={{
                display: 'block',
                width: '100%',
                textAlign: 'start',
                padding: '12px 16px',
                background: item.isRead ? '#ffffff' : 'var(--color-surface-muted)',
                border: 'none',
                borderBottom: '1px solid var(--color-border)',
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              <span
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontWeight: 700,
                  fontSize: '14px',
                  color: 'var(--color-text-primary)',
                }}
              >
                {!item.isRead && (
                  <span
                    aria-hidden="true"
                    style={{ width: '8px', height: '8px', borderRadius: '9999px', background: '#e11d48', flexShrink: 0 }}
                  />
                )}
                {item.titleAr}
              </span>
              <span style={{ display: 'block', fontSize: '13px', color: 'var(--color-text-secondary)', marginTop: '4px' }}>
                {item.bodyAr}
              </span>
              <span className="tnum" style={{ display: 'block', fontSize: '12px', color: 'var(--color-text-muted)', marginTop: '4px' }}>
                {dateFormatter.format(new Date(item.createdAt))}
              </span>
            </button>
          ))}
        </div>
        <footer style={{ borderTop: '1px solid var(--color-border)', padding: '10px 16px' }}>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ width: '100%' }}
            onClick={onOpenAudit}
          >
            سجل النشاط
          </button>
        </footer>
      </section>
    </div>
  );
}
