import { AlertTriangle, ClipboardCheck, Home, LayoutGrid, MoreHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import AppShell from './components/shell/AppShell.js';
import type { ShellNavItem } from './components/shell/DesktopHeader.js';
import type { DockItem } from './components/shell/MobileDock.js';
import { AuthProvider, useAuth } from './lib/auth-context.js';
import { userInitials } from './lib/user-initials.js';
import BuildingsAndSpacesPage from './pages/BuildingsAndSpacesPage.js';
import DashboardPage from './pages/DashboardPage.js';
import DigitalReadinessPage from './pages/DigitalReadinessPage.js';
import HandoverAndInspectionsPage from './pages/HandoverAndInspectionsPage.js';
import MapsAndDocumentsPage from './pages/MapsAndDocumentsPage.js';
import ObstaclesPage from './pages/ObstaclesPage.js';
import ReportsCenterPage from './pages/ReportsCenterPage.js';
import SpaceDetailPage from './pages/SpaceDetailPage.js';
import SystemsAndEquipmentPage from './pages/SystemsAndEquipmentPage.js';
import LoginPage from './pages/LoginPage.js';
import VendorsAndUsersPage from './pages/VendorsAndUsersPage.js';

// DESIGN.md §7.1 suggested navigation.
const NAV_ITEMS: readonly ShellNavItem[] = [
  { key: '/', labelAr: 'الرئيسية' },
  { key: '/buildings', labelAr: 'المباني' },
  { key: '/systems', labelAr: 'الأنظمة' },
  { key: '/handover', labelAr: 'الاستلام والفحص' },
  { key: '/obstacles', labelAr: 'المعوقات' },
  { key: '/equipment', labelAr: 'الأجهزة والمعدات' },
  { key: '/readiness', labelAr: 'جاهزية التحول الرقمي' },
  { key: '/maps', labelAr: 'الخرائط والمستندات' },
  { key: '/reports', labelAr: 'التقارير' },
];

// DESIGN.md §7.2 suggested dock (max 5 destinations).
const DOCK_ITEMS: readonly DockItem[] = [
  { key: '/', labelAr: 'الرئيسية', icon: Home },
  { key: '/systems', labelAr: 'الأنظمة', icon: LayoutGrid },
  { key: '/handover', labelAr: 'فحصي', icon: ClipboardCheck },
  { key: '/obstacles', labelAr: 'المعوقات', icon: AlertTriangle },
  { key: '/more', labelAr: 'المزيد', icon: MoreHorizontal },
];

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, isRestoring } = useAuth();
  const location = useLocation();
  if (isRestoring) {
    return (
      <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <p style={{ color: 'var(--color-text-secondary)' }}>جارٍ التحقق من الجلسة…</p>
      </div>
    );
  }
  if (user == null) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  if (user.mustChangePassword && location.pathname !== '/login') {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

const EXTRA_TITLES: Record<string, string> = {
  '/vendors': 'المقاولون وفريق العمل',
  '/more': 'المزيد',
};

function MoreMenu({ onNavigate, onLogout }: { onNavigate: (key: string) => void; onLogout: () => void }) {
  const entries = [
    ...NAV_ITEMS,
    { key: '/vendors', labelAr: 'المقاولون وفريق العمل' },
  ];
  return (
    <div className="card" style={{ marginTop: '20px' }}>
      <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', marginBottom: '12px' }}>
        المزيد
      </h1>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {entries.map((entry) => (
          <button
            key={entry.key}
            type="button"
            onClick={() => onNavigate(entry.key)}
            style={{
              textAlign: 'start',
              padding: '13px 4px',
              background: 'transparent',
              border: 'none',
              borderBottom: '1px solid var(--color-border)',
              fontFamily: 'inherit',
              fontSize: '15px',
              fontWeight: 600,
              color: 'var(--color-text-primary)',
              cursor: 'pointer',
              minHeight: '44px',
            }}
          >
            {entry.labelAr}
          </button>
        ))}
        <button
          type="button"
          onClick={onLogout}
          style={{
            textAlign: 'start',
            padding: '13px 4px',
            background: 'transparent',
            border: 'none',
            fontFamily: 'inherit',
            fontSize: '15px',
            fontWeight: 600,
            color: 'var(--color-danger-fg)',
            cursor: 'pointer',
            minHeight: '44px',
          }}
        >
          تسجيل الخروج
        </button>
      </div>
    </div>
  );
}

function ShellLayout() {
  const { user, unreadCount, logout, refreshUnreadCount } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const activeItem = NAV_ITEMS.find((item) => item.key === location.pathname);
  const spaceDetailId = location.pathname.startsWith('/buildings/spaces/')
    ? decodeURIComponent(location.pathname.split('/')[3] ?? '')
    : null;
  if (user == null) return null;
  const handleLogout = () => void logout().then(() => navigate('/login'));
  return (
    <AppShell
      navItems={NAV_ITEMS}
      activeNavKey={spaceDetailId != null ? '/buildings' : location.pathname}
      onNavigate={(key) => navigate(key)}
      dockItems={DOCK_ITEMS}
      activeDockKey={location.pathname}
      onDockNavigate={(key) => navigate(key)}
      screenTitleAr={
        spaceDetailId != null
          ? 'ملف الفراغ'
          : (activeItem?.labelAr ?? EXTRA_TITLES[location.pathname] ?? 'الرئيسية')
      }
      userName={user.fullNameAr}
      userInitials={userInitials(user.fullNameAr)}
      unreadCount={unreadCount}
      onNotificationsChanged={() => void refreshUnreadCount()}
      onLogout={handleLogout}
    >
      {location.pathname === '/' ? (
        <DashboardPage />
      ) : spaceDetailId != null ? (
        <SpaceDetailPage spaceId={spaceDetailId} />
      ) : location.pathname === '/buildings' ? (
        <BuildingsAndSpacesPage />
      ) : location.pathname === '/readiness' ? (
        <DigitalReadinessPage />
      ) : location.pathname === '/handover' ? (
        <HandoverAndInspectionsPage />
      ) : location.pathname === '/obstacles' ? (
        <ObstaclesPage />
      ) : location.pathname === '/reports' ? (
        <ReportsCenterPage />
      ) : location.pathname === '/maps' ? (
        <MapsAndDocumentsPage />
      ) : location.pathname === '/systems' ? (
        <SystemsAndEquipmentPage initialTab="systems" />
      ) : location.pathname === '/equipment' ? (
        <SystemsAndEquipmentPage initialTab="equipment" />
      ) : location.pathname === '/vendors' ? (
        <VendorsAndUsersPage />
      ) : location.pathname === '/more' ? (
        <MoreMenu onNavigate={(key) => navigate(key)} onLogout={handleLogout} />
      ) : (
        <div className="card" style={{ marginTop: '20px' }}>
          <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', marginBottom: '8px' }}>
            {activeItem?.labelAr ?? 'الرئيسية'}
          </h1>
          <p style={{ color: 'var(--color-text-secondary)', margin: '0 0 16px' }}>
            تُبنى شاشات هذه الوحدة في المراحل التالية من خطة التنفيذ.
          </p>
          <button type="button" className="btn btn-secondary" onClick={handleLogout}>
            تسجيل الخروج
          </button>
        </div>
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="*"
            element={
              <ProtectedRoute>
                <ShellLayout />
              </ProtectedRoute>
            }
          />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
