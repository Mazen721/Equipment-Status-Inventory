import { useState, type ReactNode } from 'react';
import AuditDrawer from './AuditDrawer.js';
import DesktopHeader, { type ShellNavItem } from './DesktopHeader.js';
import MobileDock, { type DockItem } from './MobileDock.js';
import MobileTopBar from './MobileTopBar.js';
import NotificationBell from './NotificationBell.js';
import OfflineSyncBanner from './OfflineSyncBanner.js';

interface AppShellProps {
  navItems: readonly ShellNavItem[];
  activeNavKey: string;
  onNavigate: (key: string) => void;
  dockItems: readonly DockItem[];
  activeDockKey: string;
  onDockNavigate: (key: string) => void;
  screenTitleAr: string;
  userName: string;
  userInitials: string;
  unreadCount: number;
  onNotificationsChanged: () => void;
  onLogout: () => void;
  children: ReactNode;
}

// DESIGN.md §7: desktop shell ≥1024px (80px header), mobile shell below
// (60px top bar + bottom dock, content padded clear of the dock). The bell
// opens the notifications popover (T039) in both shells; the Audit Timeline
// lives in a slide-over drawer reachable from the popover.
export default function AppShell({
  navItems,
  activeNavKey,
  onNavigate,
  dockItems,
  activeDockKey,
  onDockNavigate,
  screenTitleAr,
  userName,
  userInitials,
  unreadCount,
  onNotificationsChanged,
  onLogout,
  children,
}: AppShellProps) {
  const [bellOpen, setBellOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const openBell = () => setBellOpen(true);

  return (
    <div>
      <div className="shell-desktop-only">
        <DesktopHeader
          navItems={navItems}
          activeKey={activeNavKey}
          onNavigate={onNavigate}
          userName={userName}
          userInitials={userInitials}
          unreadCount={unreadCount}
          onBellClick={openBell}
          onLogoutClick={onLogout}
        />
      </div>
      <div className="shell-mobile-only">
        <MobileTopBar
          titleAr={screenTitleAr}
          userInitials={userInitials}
          unreadCount={unreadCount}
          onBellClick={openBell}
        />
      </div>
      <main className="app-container app-main">
        <OfflineSyncBanner />
        {children}
      </main>
      <div className="shell-mobile-only">
        <MobileDock items={dockItems} activeKey={activeDockKey} onNavigate={onDockNavigate} />
      </div>
      <NotificationBell
        open={bellOpen}
        onClose={() => setBellOpen(false)}
        onOpenAudit={() => {
          setBellOpen(false);
          setAuditOpen(true);
        }}
        onNavigate={onNavigate}
        onChanged={onNotificationsChanged}
      />
      <AuditDrawer open={auditOpen} onClose={() => setAuditOpen(false)} />
    </div>
  );
}
