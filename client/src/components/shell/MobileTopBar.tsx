import { Bell } from 'lucide-react';
import BrandLockup from './BrandLockup.js';

interface MobileTopBarProps {
  titleAr: string;
  userInitials: string;
  unreadCount: number;
  onBellClick?: () => void;
  onAvatarClick?: () => void;
}

// DESIGN.md §7.2: 60px sticky navy bar — 44px lockup on its light zone,
// current screen title, bell/avatar as 44×44 targets.
export default function MobileTopBar({
  titleAr,
  userInitials,
  unreadCount,
  onBellClick,
  onAvatarClick,
}: MobileTopBarProps) {
  return (
    <header
      className="glass-nav"
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 50,
        height: '60px',
        display: 'flex',
        alignItems: 'stretch',
        boxShadow: 'var(--shadow-topbar)',
      }}
    >
      <BrandLockup variant="mobile" showTitle={false} />
      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          paddingInline: '12px',
          minWidth: 0,
        }}
      >
        <span
          style={{
            color: '#ffffff',
            fontSize: '16px',
            fontWeight: 700,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {titleAr}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', paddingInlineEnd: '8px' }}>
        <button
          type="button"
          onClick={onBellClick}
          aria-label="الإشعارات"
          style={{
            position: 'relative',
            width: '44px',
            height: '44px',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'transparent',
            border: 'none',
            borderRadius: '10px',
            cursor: 'pointer',
            color: '#ffffff',
          }}
        >
          <Bell size={20} />
          {unreadCount > 0 && (
            <span
              style={{
                position: 'absolute',
                top: '4px',
                insetInlineEnd: '4px',
                minWidth: '18px',
                height: '18px',
                paddingInline: '5px',
                borderRadius: '9999px',
                background: '#e11d48',
                color: '#ffffff',
                fontSize: '11px',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {unreadCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={onAvatarClick}
          aria-label="الملف الشخصي"
          style={{
            width: '44px',
            height: '44px',
            borderRadius: '9999px',
            background: '#d1defc',
            color: '#04143b',
            fontWeight: 700,
            fontSize: '14px',
            border: 'none',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {userInitials}
        </button>
      </div>
    </header>
  );
}
