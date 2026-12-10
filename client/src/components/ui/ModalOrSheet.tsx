import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';

interface ModalOrSheetProps {
  open: boolean;
  onClose: () => void;
  titleAr: string;
  children: ReactNode;
  footer?: ReactNode;
}

// DESIGN.md §10.9: desktop = centred card (max 560px, radius 18px); mobile =
// bottom sheet (radius 18px 18px 0 0, sticky footer, safe-area padding).
// Backdrop rgba(4,20,59,0.55) + 2px blur; Escape closes.
export default function ModalOrSheet({
  open,
  onClose,
  titleAr,
  children,
  footer,
}: ModalOrSheetProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        background: 'rgba(4, 20, 59, 0.55)',
        backdropFilter: 'blur(2px)',
      }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={titleAr}
        className="modal-panel"
        style={{
          background: '#ffffff',
          width: '100%',
          minWidth: 0,
          maxHeight: '90vh',
          boxSizing: 'border-box',
          overflowY: 'auto',
          borderRadius: '18px 18px 0 0',
          boxShadow: 'var(--shadow-modal)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            padding: '16px 20px',
            borderBottom: '1px solid var(--color-border)',
            position: 'sticky',
            top: 0,
            background: '#ffffff',
            zIndex: 1,
          }}
        >
          <h2 className="type-h2" style={{ color: 'var(--color-text-primary)' }}>
            {titleAr}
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
              color: '#04143b',
            }}
          >
            <X size={20} />
          </button>
        </div>
        <div style={{ padding: '20px' }}>{children}</div>
        {footer != null && (
          <div
            style={{
              padding: '16px 20px',
              borderTop: '1px solid var(--color-border)',
              position: 'sticky',
              bottom: 0,
              background: '#ffffff',
              display: 'flex',
              gap: '10px',
              justifyContent: 'flex-start',
              flexWrap: 'wrap',
            }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
