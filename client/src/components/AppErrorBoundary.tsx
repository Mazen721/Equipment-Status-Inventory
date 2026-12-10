import { Component, type ErrorInfo, type ReactNode } from 'react';
import { clearStoredToken } from '../lib/api-client.js';
const wipeOfflineDatabase = async (): Promise<void> => {
  const { wipeOfflineDatabase: wipe } = await import('../offline/db.js');
  await wipe();
};

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
}

// Last-resort UI guard: a render/runtime crash anywhere below must never leave
// a blank white screen. The Arabic recovery card offers both a safe reload and
// a full local logout (token + offline queue wiped) back to the login page.
export default class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Unhandled UI error:', error, info.componentStack);
  }

  private readonly handleReload = (): void => {
    window.location.reload();
  };

  private readonly handleLogout = (): void => {
    clearStoredToken();
    void wipeOfflineDatabase()
      .catch(() => undefined)
      .finally(() => window.location.assign('/login'));
  };

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <div
        dir="rtl"
        style={{
          minHeight: '100dvh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          background: 'var(--color-bg, #f4f7fa)',
        }}
      >
        <div
          className="card"
          role="alert"
          style={{ maxWidth: '520px', width: '100%', textAlign: 'center' }}
        >
          <p
            style={{
              margin: '0 0 8px',
              fontSize: '15px',
              fontWeight: 700,
              color: 'var(--color-danger-fg)',
            }}
          >
            حدث خطأ غير متوقع
          </p>
          <h1
            className="type-h1"
            style={{ color: 'var(--color-text-primary)', marginBottom: '10px' }}
          >
            تعذر عرض هذه الشاشة
          </h1>
          <p style={{ color: 'var(--color-text-secondary)', margin: '0 0 20px' }}>
            واجه التطبيق خللاً أثناء العرض. يمكنك إعادة تحميل الصفحة، أو تسجيل الخروج
            والعودة لاحقاً. بياناتك المحفوظة على الخادم لم تتأثر.
          </p>
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={this.handleReload}>
              إعادة تحميل الصفحة
            </button>
            <button type="button" className="btn btn-secondary" onClick={this.handleLogout}>
              تسجيل الخروج والعودة
            </button>
          </div>
        </div>
      </div>
    );
  }
}
