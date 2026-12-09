import { Home } from 'lucide-react';
import { useNavigate } from 'react-router';

// Real Arabic 404 surface for any unknown in-shell route (replaces the old
// "built in later phases" placeholder).
export default function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <div
      className="card"
      style={{ marginTop: '20px', textAlign: 'center', padding: '40px 20px' }}
    >
      <p
        style={{
          margin: '0 0 6px',
          fontSize: '44px',
          fontWeight: 800,
          lineHeight: 1,
          color: 'var(--color-gold-strong, #b08d1f)',
        }}
      >
        404
      </p>
      <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', marginBottom: '8px' }}>
        الصفحة غير موجودة
      </h1>
      <p style={{ color: 'var(--color-text-secondary)', margin: '0 0 20px' }}>
        تعذر العثور على الصفحة المطلوبة. ربما تم نقل الرابط أو تغييره.
      </p>
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => navigate('/')}
        style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
      >
        <Home size={18} aria-hidden="true" />
        العودة إلى الرئيسية
      </button>
    </div>
  );
}
