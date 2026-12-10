// DESIGN.md §10.9 loading skeletons: shimmering blocks shaped like the
// real content (navy/gold/Cairo identity, calm — no spinners, no slop).
// Pages render these while their first fetch is in flight instead of
// flashing an empty state that is not true yet.

/** Skeleton shaped like a data table / card list (header + rows). */
export function TableSkeleton({ rows = 6, labelAr = 'جارٍ تحميل البيانات' }: { rows?: number; labelAr?: string }) {
  return (
    <div role="status" aria-label={labelAr} aria-busy="true">
      <div className="skeleton-block" style={{ height: '44px', marginBottom: '12px' }} />
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className="skeleton-block"
          style={{ height: '52px', marginBottom: '10px', opacity: 1 - index * 0.09 }}
        />
      ))}
    </div>
  );
}

/** Skeleton shaped like a grid of summary cards. */
export function CardsSkeleton({ cards = 4, labelAr = 'جارٍ تحميل البيانات' }: { cards?: number; labelAr?: string }) {
  return (
    <div role="status" aria-label={labelAr} aria-busy="true">
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '16px',
        }}
      >
        {Array.from({ length: cards }, (_, index) => (
          <div key={index} className="skeleton-block" style={{ height: '132px' }} />
        ))}
      </div>
      <div className="skeleton-block" style={{ height: '260px', marginTop: '16px' }} />
    </div>
  );
}

/**
 * Subtle «جارٍ التحديث…» strip shown while a refetch runs over data that
 * is already on screen (filter changes, post-mutation reloads).
 */
export function UpdatingIndicator({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        color: 'var(--color-text-muted)',
        fontSize: '13px',
        fontWeight: 600,
        margin: '0 0 12px',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: '26px',
          height: '3px',
          borderRadius: '9999px',
          background: '#d4af37',
          animation: 'skeleton-pulse 1s ease-in-out infinite',
        }}
      />
      جارٍ التحديث…
    </div>
  );
}
