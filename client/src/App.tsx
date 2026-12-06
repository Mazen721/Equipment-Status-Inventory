import { AlertTriangle, ClipboardCheck, Home, LayoutGrid, MoreHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import AppShell from './components/shell/AppShell.js';
import type { ShellNavItem } from './components/shell/DesktopHeader.js';
import type { DockItem } from './components/shell/MobileDock.js';
import { AuthProvider, useAuth } from './lib/auth-context.js';
import LoginPage from './pages/LoginPage.js';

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

function userInitials(fullNameAr: string): string {
  const parts = fullNameAr.trim().split(/\s+/).filter((part) => part.length > 0);
  if (parts.length === 0) return 'م';
  const first = parts[0]?.charAt(0) ?? 'م';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? '') : '';
  return `${first}${last}`;
}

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

function ShellLayout() {
  const { user, unreadCount, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const activeItem = NAV_ITEMS.find((item) => item.key === location.pathname);
  if (user == null) return null;
  return (
    <AppShell
      navItems={NAV_ITEMS}
      activeNavKey={location.pathname}
      onNavigate={(key) => navigate(key)}
      dockItems={DOCK_ITEMS}
      activeDockKey={location.pathname}
      onDockNavigate={(key) => navigate(key)}
      screenTitleAr={activeItem?.labelAr ?? 'الرئيسية'}
      userName={user.fullNameAr}
      userInitials={userInitials(user.fullNameAr)}
      unreadCount={unreadCount}
    >
      <div className="card" style={{ marginTop: '20px' }}>
        <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', marginBottom: '8px' }}>
          {activeItem?.labelAr ?? 'الرئيسية'}
        </h1>
        <p style={{ color: 'var(--color-text-secondary)', margin: '0 0 16px' }}>
          تُبنى شاشات هذه الوحدة في المراحل التالية من خطة التنفيذ.
        </p>
        <button type="button" className="btn btn-secondary" onClick={() => void logout().then(() => navigate('/login'))}>
          تسجيل الخروج
        </button>
      </div>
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
