import { useEffect, useState } from 'react';
import {
  subscribeOfflineToasts,
  useOfflineSync,
  type OfflineToast,
} from '../../offline/use-offline-sync.js';

// DESIGN.md §10.5 + SC-003: a persistent neutral banner whenever inspections
// are waiting on the device, with the EXACT pending count and the honest iOS
// note «افتح التطبيق لإتمام المزامنة» — background completion is never
// promised. Sync outcomes surface as Arabic toasts above the dock.
export default function OfflineSyncBanner() {
  const { isOnline, pendingCount, isSyncing } = useOfflineSync();
  const [toasts, setToasts] = useState<OfflineToast[]>([]);

  useEffect(() => {
    return subscribeOfflineToasts((toast) => {
      setToasts((current) => [...current, toast]);
      window.setTimeout(() => {
        setToasts((current) => current.filter((item) => item.id !== toast.id));
      }, 6000);
    });
  }, []);

  const showBanner = !isOnline || pendingCount > 0;
  return (
    <>
      {showBanner && (
        <div
          role="status"
          style={{
            margin: '12px 0 0',
            padding: '10px 14px',
            borderRadius: '12px',
            background: '#f1f5f9',
            border: '1px solid #cbd5e1',
            color: '#334155',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap',
            fontSize: '13px',
            fontWeight: 600,
          }}
        >
          <span>
            {isOnline
              ? isSyncing
                ? 'جارٍ مزامنة الفحوصات المحفوظة…'
                : 'توجد فحوصات بانتظار المزامنة'
              : 'وضع عدم الاتصال — تُحفظ النتائج على الجهاز وتُزامَن تلقائياً'}
          </span>
          {pendingCount > 0 && (
            <span
              style={{
                background: '#04143b',
                color: '#ffffff',
                borderRadius: '9999px',
                padding: '1px 10px',
                fontSize: '12px',
                fontWeight: 700,
              }}
            >
              {pendingCount} بانتظار المزامنة
            </span>
          )}
          <span style={{ color: '#64748b', fontWeight: 500 }}>
            افتح التطبيق لإتمام المزامنة
          </span>
        </div>
      )}
      <div
        aria-live="polite"
        style={{
          position: 'fixed',
          insetInlineStart: '16px',
          bottom: 'calc(76px + env(safe-area-inset-bottom))',
          zIndex: 70,
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          maxWidth: 'min(92vw, 420px)',
        }}
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            style={{
              background: toast.tone === 'danger' ? '#7f1d1d' : toast.tone === 'success' ? '#14532d' : '#04143b',
              color: '#ffffff',
              borderRadius: '12px',
              padding: '10px 14px',
              fontSize: '13px',
              fontWeight: 600,
              boxShadow: 'var(--shadow-modal)',
            }}
          >
            {toast.messageAr}
          </div>
        ))}
      </div>
    </>
  );
}
