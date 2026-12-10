import { useState } from 'react';

interface BrandLockupProps {
  variant: 'desktop' | 'mobile';
  showTitle?: boolean;
}

// DESIGN.md §2.1–2.2 + constitution: the official emblem sits inside its
// #f4f7fa light backing zone, beside the Cairo platform title. If the asset
// fails to load, an empty slot of identical dimensions renders instead —
// zero layout shift, and never an invented substitute logo.
export default function BrandLockup({ variant, showTitle = true }: BrandLockupProps) {
  const [hasError, setHasError] = useState(false);
  const isDesktop = variant === 'desktop';
  const emblemSize = isDesktop ? 64 : 44;

  return (
    <div
      style={{
        background: '#f4f7fa',
        height: isDesktop ? '80px' : '60px',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        paddingInline: isDesktop ? '16px' : '10px',
        flexShrink: 0,
      }}
    >
      {hasError ? (
        <span
          aria-hidden="true"
          style={{ width: `${emblemSize}px`, height: `${emblemSize}px`, flexShrink: 0 }}
        />
      ) : (
        <img
          src="/mnu-emblem-128.png"
          alt="شعار جامعة المنصورة الأهلية"
          width={emblemSize}
          height={emblemSize}
          style={{ width: `${emblemSize}px`, height: `${emblemSize}px`, objectFit: 'contain' }}
          onError={() => setHasError(true)}
        />
      )}
      {showTitle && (
        <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.35, minWidth: 0 }}>
          <span
            style={{
              fontWeight: 700,
              fontSize: isDesktop ? '15px' : '13px',
              color: '#04143b',
              whiteSpace: 'nowrap',
            }}
          >
            منصة أنظمة التيار الخفيف والتحول الرقمي
          </span>
          <span
            style={{
              fontWeight: 600,
              fontSize: isDesktop ? '12px' : '11px',
              color: 'var(--color-text-secondary)',
              whiteSpace: 'nowrap',
            }}
          >
            جامعة المنصورة الأهلية
          </span>
        </span>
      )}
    </div>
  );
}
