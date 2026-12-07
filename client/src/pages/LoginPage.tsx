import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import type { UserRole } from 'shared';
import BrandLockup from '../components/shell/BrandLockup.js';
import { ApiError, apiGet } from '../lib/api-client.js';
import { useAuth } from '../lib/auth-context.js';

const DEMO_ROLE_BUTTONS: readonly { role: UserRole; labelAr: string }[] = [
  { role: 'admin', labelAr: 'دخول تجريبي — مدير النظام' },
  { role: 'inspector', labelAr: 'دخول تجريبي — مهندس الفحص' },
  { role: 'executive', labelAr: 'دخول تجريبي — الإدارة التنفيذية' },
];

const inputStyle = {
  width: '100%',
  padding: '12px 14px',
  borderRadius: 'var(--radius-md)',
  border: '1px solid var(--color-border-strong)',
  background: 'var(--color-surface)',
  color: 'var(--color-text-primary)',
  fontSize: '15px',
  fontFamily: 'inherit',
} as const;

const labelStyle = {
  display: 'block',
  marginBottom: '6px',
  fontSize: '13px',
  fontWeight: 600,
  color: 'var(--color-text-secondary)',
} as const;

// Login + forced first-login password change (FR-001): while
// mustChangePassword is set, the server answers 403 PASSWORD_CHANGE_REQUIRED
// for every other endpoint, so this page is the only way forward.
export default function LoginPage() {
  const { user, login, demoLogin, changePassword } = useAuth();
  const navigate = useNavigate();
  const [demoLoginEnabled, setDemoLoginEnabled] = useState(false);
  const [demoRolePending, setDemoRolePending] = useState<UserRole | null>(null);

  // The demo buttons exist only when the server advertises the showcase
  // flag on its public health surface (ENABLE_DEMO_LOGIN=true server-side).
  useEffect(() => {
    let cancelled = false;
    async function loadPublicConfig() {
      try {
        const health = await apiGet<{ demoLoginEnabled?: boolean }>('/health');
        if (!cancelled) setDemoLoginEnabled(health.demoLoginEnabled === true);
      } catch {
        if (!cancelled) setDemoLoginEnabled(false);
      }
    }
    void loadPublicConfig();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleDemoLogin(role: UserRole) {
    setErrorMessage(null);
    setDemoRolePending(role);
    try {
      await demoLogin(role);
      navigate('/', { replace: true });
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : 'تعذر الاتصال بالخادم');
    } finally {
      setDemoRolePending(null);
    }
  }
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const sessionUser = await login(identifier.trim(), password);
      if (!sessionUser.mustChangePassword) navigate('/', { replace: true });
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : 'تعذر الاتصال بالخادم');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleChangePassword(event: FormEvent) {
    event.preventDefault();
    setErrorMessage(null);
    if (newPassword !== confirmPassword) {
      setErrorMessage('كلمة المرور الجديدة وتأكيدها غير متطابقين');
      return;
    }
    setIsSubmitting(true);
    try {
      await changePassword(currentPassword, newPassword);
      navigate('/', { replace: true });
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : 'تعذر الاتصال بالخادم');
    } finally {
      setIsSubmitting(false);
    }
  }

  const showChangePassword = user != null && user.mustChangePassword;

  return (
    <div
      style={{
        minHeight: '100dvh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 16px',
        background: 'linear-gradient(180deg, var(--color-bg-app) 0%, var(--color-bg-app-end) 100%)',
      }}
    >
      <div className="card" style={{ width: '100%', maxWidth: '420px', padding: '28px 24px' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '16px' }}>
          <div className="shell-desktop-only">
            <BrandLockup variant="desktop" />
          </div>
          <div className="shell-mobile-only">
            <BrandLockup variant="mobile" />
          </div>
        </div>
        <h1 className="type-h1" style={{ textAlign: 'center', color: 'var(--color-text-primary)', margin: '0 0 6px' }}>
          منصة أنظمة التيار الخفيف
        </h1>
        <p style={{ textAlign: 'center', color: 'var(--color-text-secondary)', margin: '0 0 24px', fontSize: '14px' }}>
          جامعة المنصورة الأهلية — توثيق ومتابعة استلام الأنظمة والتحول الرقمي
        </p>

        {errorMessage != null && (
          <div
            role="alert"
            style={{
              background: 'var(--color-danger-bg)',
              color: 'var(--color-danger-fg)',
              border: '1px solid var(--color-danger-border)',
              borderRadius: 'var(--radius-md)',
              padding: '10px 14px',
              marginBottom: '16px',
              fontSize: '14px',
            }}
          >
            {errorMessage}
          </div>
        )}

        {showChangePassword ? (
          <form onSubmit={handleChangePassword}>
            <p style={{ color: 'var(--color-text-secondary)', fontSize: '14px', marginTop: 0 }}>
              يجب تعيين كلمة مرور جديدة قبل استخدام المنصة لأول مرة.
            </p>
            <div style={{ marginBottom: '14px' }}>
              <label style={labelStyle} htmlFor="current-password">كلمة المرور الحالية</label>
              <input
                id="current-password"
                type="password"
                style={inputStyle}
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                required
                autoComplete="current-password"
              />
            </div>
            <div style={{ marginBottom: '14px' }}>
              <label style={labelStyle} htmlFor="new-password">كلمة المرور الجديدة (8 أحرف على الأقل)</label>
              <input
                id="new-password"
                type="password"
                style={inputStyle}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
              />
            </div>
            <div style={{ marginBottom: '20px' }}>
              <label style={labelStyle} htmlFor="confirm-password">تأكيد كلمة المرور الجديدة</label>
              <input
                id="confirm-password"
                type="password"
                style={inputStyle}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={isSubmitting}>
              {isSubmitting ? 'جارٍ الحفظ…' : 'حفظ كلمة المرور والدخول'}
            </button>
          </form>
        ) : (
          <>
          <form onSubmit={handleLogin}>
            <div style={{ marginBottom: '14px' }}>
              <label style={labelStyle} htmlFor="identifier">اسم المستخدم أو البريد الجامعي</label>
              <input
                id="identifier"
                type="text"
                style={inputStyle}
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                required
                autoComplete="username"
              />
            </div>
            <div style={{ marginBottom: '20px' }}>
              <label style={labelStyle} htmlFor="password">كلمة المرور</label>
              <input
                id="password"
                type="password"
                style={inputStyle}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                autoComplete="current-password"
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={isSubmitting}>
              {isSubmitting ? 'جارٍ تسجيل الدخول…' : 'تسجيل الدخول'}
            </button>
          </form>

          {demoLoginEnabled && (
            <div style={{ marginTop: '22px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  marginBottom: '12px',
                  color: 'var(--color-text-secondary)',
                  fontSize: '13px',
                }}
              >
                <span style={{ flex: 1, height: '1px', background: 'var(--color-border-strong)' }} />
                أو جرّب المنصة مباشرة
                <span style={{ flex: 1, height: '1px', background: 'var(--color-border-strong)' }} />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {DEMO_ROLE_BUTTONS.map(({ role, labelAr }) => (
                  <button
                    key={role}
                    type="button"
                    className="btn btn-secondary"
                    style={{ width: '100%' }}
                    disabled={demoRolePending != null}
                    onClick={() => void handleDemoLogin(role)}
                  >
                    {demoRolePending === role ? 'جارٍ الدخول…' : labelAr}
                  </button>
                ))}
              </div>
            </div>
          )}
          </>
        )}
      </div>
    </div>
  );
}
