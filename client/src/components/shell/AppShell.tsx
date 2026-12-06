import type { ReactNode } from 'react';
import DesktopHeader, { type ShellNavItem } from './DesktopHeader.js';
import MobileDock, { type DockItem } from './MobileDock.js';
import MobileTopBar from './MobileTopBar.js';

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
  children: ReactNode;
}

// DESIGN.md §7: desktop shell ≥1024px (80px header), mobile shell below
// (60px top bar + bottom dock, content padded clear of the dock).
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
  children,
}: AppShellProps) {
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
        />
      </div>
      <div className="shell-mobile-only">
        <MobileTopBar titleAr={screenTitleAr} userInitials={userInitials} unreadCount={unreadCount} />
      </div>
      <main className="app-container app-main">{children}</main>
      <div className="shell-mobile-only">
        <MobileDock items={dockItems} activeKey={activeDockKey} onNavigate={onDockNavigate} />
      </div>
    </div>
  );
}
