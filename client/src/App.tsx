import { AlertTriangle, ClipboardCheck, Home, LayoutGrid, MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import AppShell from './components/shell/AppShell.js';
import type { ShellNavItem } from './components/shell/DesktopHeader.js';
import type { DockItem } from './components/shell/MobileDock.js';

// DESIGN.md §7.1 suggested navigation.
const NAV_ITEMS: readonly ShellNavItem[] = [
  { key: 'home', labelAr: 'الرئيسية' },
  { key: 'buildings', labelAr: 'المباني' },
  { key: 'systems', labelAr: 'الأنظمة' },
  { key: 'handover', labelAr: 'الاستلام والفحص' },
  { key: 'obstacles', labelAr: 'المعوقات' },
  { key: 'equipment', labelAr: 'الأجهزة والمعدات' },
  { key: 'readiness', labelAr: 'جاهزية التحول الرقمي' },
  { key: 'maps', labelAr: 'الخرائط والمستندات' },
  { key: 'reports', labelAr: 'التقارير' },
];

// DESIGN.md §7.2 suggested dock (max 5 destinations).
const DOCK_ITEMS: readonly DockItem[] = [
  { key: 'home', labelAr: 'الرئيسية', icon: Home },
  { key: 'systems', labelAr: 'الأنظمة', icon: LayoutGrid },
  { key: 'my-inspections', labelAr: 'فحصي', icon: ClipboardCheck },
  { key: 'obstacles', labelAr: 'المعوقات', icon: AlertTriangle },
  { key: 'more', labelAr: 'المزيد', icon: MoreHorizontal },
];

// Phase 1 shell bootstrap: navigation state is local until the router and
// authenticated session arrive in Phase 2/3.
export default function App() {
  const [activeNavKey, setActiveNavKey] = useState('home');
  const [activeDockKey, setActiveDockKey] = useState('home');
  const activeItem = NAV_ITEMS.find((item) => item.key === activeNavKey);

  return (
    <AppShell
      navItems={NAV_ITEMS}
      activeNavKey={activeNavKey}
      onNavigate={setActiveNavKey}
      dockItems={DOCK_ITEMS}
      activeDockKey={activeDockKey}
      onDockNavigate={setActiveDockKey}
      screenTitleAr={activeItem?.labelAr ?? 'الرئيسية'}
      userName="المستخدم"
      userInitials="م"
      unreadCount={0}
    >
      <div className="card" style={{ marginTop: '20px' }}>
        <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', marginBottom: '8px' }}>
          منصة أنظمة التيار الخفيف والتحول الرقمي
        </h1>
        <p style={{ color: 'var(--color-text-secondary)', margin: 0 }}>
          هيكل المنصة الأساسي جاهز — تُبنى الشاشات والبيانات في المراحل التالية.
        </p>
      </div>
    </AppShell>
  );
}
