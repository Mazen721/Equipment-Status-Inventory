import { AlertTriangle, ClipboardCheck, Home, LayoutGrid, MoreHorizontal } from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import AppShell from './components/shell/AppShell.js';
import type { ShellNavItem } from './components/shell/DesktopHeader.js';
import type { DockItem } from './components/shell/MobileDock.js';
import { AuthProvider, useAuth } from './lib/auth-context.js';
import { userInitials } from './lib/user-initials.js';
import LoginPage from './pages/LoginPage.js';
import NotFoundPage from './pages/NotFoundPage.js';

// Route-level code splitting (BUG-022): heavy screens (charts, pdf.js,
// matrix tables) load on demand, so the first paint only ships the shell,
// login and shared runtime. Each lazy import maps to its own chunk.
const BuildingsAndSpacesPage = lazy(() => import('./pages/BuildingsAndSpacesPage.js'));
const DashboardPage = lazy(() => import('./pages/DashboardPage.js'));
const DigitalReadinessPage = lazy(() => import('./pages/DigitalReadinessPage.js'));
const HandoverAndInspectionsPage = lazy(() => import('./pages/HandoverAndInspectionsPage.js'));
const MapsAndDocumentsPage = lazy(() => import('./pages/MapsAndDocumentsPage.js'));
const ObstaclesPage = lazy(() => import('./pages/ObstaclesPage.js'));
const ReportsCenterPage = lazy(() => import('./pages/ReportsCenterPage.js'));
const SpaceDetailPage = lazy(() => import('./pages/SpaceDetailPage.js'));
const SystemsAndEquipmentPage = lazy(() => import('./pages/SystemsAndEquipmentPage.js'));
const VendorsAndUsersPage = lazy(() => import('./pages/VendorsAndUsersPage.js'));

// DESIGN.md §7.1 suggested navigation. Labels stay short so nine links fit on
// one row at 1280px without clipping (R2-001); the screen title map below
// keeps the full Arabic page names for the mobile top bar.
const NAV_ITEMS: readonly ShellNavItem[] = [
  { key: '/', labelAr: 'الرئيسية' },
  { key: '/buildings', labelAr: 'المباني' },
  { key: '/systems', labelAr: 'الأنظمة' },
  { key: '/handover', labelAr: 'الاستلام' },
  { key: '/obstacles', labelAr: 'المعوقات' },
  { key: '/equipment', labelAr: 'المعدات' },
  { key: '/readiness', labelAr: 'الجاهزية' },
  { key: '/maps', labelAr: 'الخرائط' },
  { key: '/reports', labelAr: 'التقارير' },
];

// Full screen titles for the mobile top bar (the nav labels are shortened).
const SCREEN_TITLES: Record<string, string> = {
  '/': 'الرئيسية',
  '/buildings': 'المباني والفراغات',
  '/systems': 'الأنظمة',
  '/handover': 'الاستلام والفحص',
  '/obstacles': 'المعوقات',
  '/equipment': 'الأجهزة والمعدات',
  '/readiness': 'جاهزية التحول الرقمي',
  '/maps': 'الخرائط والمستندات',
  '/reports': 'التقارير',
  '/vendors': 'المقاولون وفريق العمل',
  '/more': 'المزيد',
};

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

// Arabic skeleton shown while a lazy route chunk downloads (DESIGN.md §10.9:
// skeletons mirror the real layout; a bare text spinner is never acceptable).
// The shell (header/dock) stays mounted, so navigation feels instant.
function PageLoading() {
  return (
    <div role="status" aria-live="polite" style={{ marginTop: '20px' }}>
      <div className="skeleton-block" style={{ height: '22px', width: '42%', marginBottom: '16px' }} />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))',
          gap: '12px',
          marginBottom: '16px',
        }}
      >
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="skeleton-block" style={{ height: '92px' }} />
        ))}
      </div>
      {[0, 1, 2, 3, 4].map((index) => (
        <div
          key={`row-${index}`}
          className="skeleton-block"
          style={{ height: '14px', width: `${100 - index * 8}%`, marginBottom: '10px' }}
        />
      ))}
      <p style={{ margin: '14px 0 0', fontSize: '13px', color: 'var(--color-text-secondary)' }}>
        جارٍ تحميل الشاشة…
      </p>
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
          : (SCREEN_TITLES[location.pathname] ?? activeItem?.labelAr ?? 'الرئيسية')
      }
      userName={user.fullNameAr}
      userInitials={userInitials(user.fullNameAr)}
      unreadCount={unreadCount}
      onNotificationsChanged={() => void refreshUnreadCount()}
      onLogout={handleLogout}
    >
      <Suspense fallback={<PageLoading />}>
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
          <NotFoundPage />
        )}
      </Suspense>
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
