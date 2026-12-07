import { Bell, LogOut } from 'lucide-react';
import BrandLockup from './BrandLockup.js';

export interface ShellNavItem {
  key: string;
  labelAr: string;
}

interface DesktopHeaderProps {
  navItems: readonly ShellNavItem[];
  activeKey: string;
  onNavigate: (key: string) => void;
  userName: string;
  userInitials: string;
  unreadCount: number;
  onBellClick?: () => void;
  onLogoutClick?: () => void;
}

// DESIGN.md §7.1 (Dorak Direction A): 80px glass-navy bar, light logo zone,
// text-only nav with a 3px gold underline on the active link (one row at
// 1280px), ghost bell with a rose unread pill, initials + name user block.
export default function DesktopHeader({
  navItems,
  activeKey,
  onNavigate,
  userName,
  userInitials,
  unreadCount,
  onBellClick,
  onLogoutClick,
}: DesktopHeaderProps) {
  return (
    <header
      className="glass-nav"
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 50,
        height: '80px',
        display: 'flex',
        alignItems: 'stretch',
        boxShadow: 'var(--shadow-topbar)',
      }}
    >
      <BrandLockup variant="desktop" />
      <nav
        aria-label="التنقل الرئيسي"
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '2px',
          minWidth: 0,
          overflow: 'hidden',
        }}
      >
        {navItems.map((item) => {
          const isActive = item.key === activeKey;
          return (
            <a
              key={item.key}
              href={`#${item.key}`}
              onClick={(event) => {
                event.preventDefault();
                onNavigate(item.key);
              }}
              aria-current={isActive ? 'page' : undefined}
              style={{
                position: 'relative',
                padding: '8px 14px',
                fontSize: '15px',
                fontWeight: 600,
                whiteSpace: 'nowrap',
                textDecoration: 'none',
                color: isActive ? '#ffffff' : 'rgba(255, 255, 255, 0.82)',
              }}
            >
              {item.labelAr}
              {isActive && (
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    insetInline: '14px',
                    bottom: '-14px',
                    height: '3px',
                    background: '#d4af37',
                    borderRadius: '9999px',
                  }}
                />
              )}
            </a>
          );
        })}
      </nav>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          paddingInline: '16px',
          flexShrink: 0,
        }}
      >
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
          <Bell size={21} />
          {unreadCount > 0 && (
            <span
              style={{
                position: 'absolute',
                top: '2px',
                insetInlineEnd: '2px',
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
        {onLogoutClick != null && (
          <button
            type="button"
            onClick={onLogoutClick}
            aria-label="تسجيل الخروج"
            title="تسجيل الخروج"
            style={{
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
            <LogOut size={20} />
          </button>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span
            aria-hidden="true"
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '9999px',
              background: '#d1defc',
              color: '#04143b',
              fontWeight: 700,
              fontSize: '14px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {userInitials}
          </span>
          <span
            style={{
              color: '#ffffff',
              fontSize: '14px',
              fontWeight: 600,
              maxWidth: '140px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {userName}
          </span>
        </div>
      </div>
    </header>
  );
}
