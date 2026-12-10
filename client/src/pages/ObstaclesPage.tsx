import { useCallback, useEffect, useState } from 'react';
import {
  OBSTACLE_OVERDUE_BADGE,
  OBSTACLE_SEVERITY_BADGES,
  OBSTACLE_STATUS_BADGES,
  type BuildingListItem,
  type HandoverPointDetail,
  type Obstacle,
  type ObstacleSeverity,
  type ObstacleStatus,
  type SystemCategory,
  type VendorListItem,
} from 'shared';
import BidiLtr from '../components/ui/BidiLtr.js';
import { CardsSkeleton, UpdatingIndicator } from '../components/ui/LoadingSkeleton.js';
import ModalOrSheet from '../components/ui/ModalOrSheet.js';
import StatusBadge from '../components/ui/StatusBadge.js';
import { ApiError, apiGet, apiPatch, apiPost } from '../lib/api-client.js';
import { useAuth } from '../lib/auth-context.js';
import { getBuildings, getSystems, getVendors } from '../lib/reference-data.js';
import { useLoadState } from '../lib/use-load-state.js';
import { enqueueOfflineOperation, pushOfflineToast } from '../offline/use-offline-sync.js';

// DESIGN.md §9.2 + §10.5 — Obstacles & Snag Lifecycle: filterable lifecycle
// board with conflict-review resolution and assigned-inspector/admin
// re-tests (online via the API, offline via the Dexie outbox).

const inputStyle = {
  width: '100%',
  padding: '11px 14px',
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

type StatusFilter = ObstacleStatus | 'overdue' | '';

const STATUS_FILTERS: { key: StatusFilter; labelAr: string }[] = [
  { key: '', labelAr: 'الكل' },
  { key: 'open', labelAr: 'مفتوح' },
  { key: 'conflict_review', labelAr: 'قيد مراجعة التعارض' },
  { key: 'in_progress', labelAr: 'قيد الإصلاح' },
  { key: 'awaiting_retest', labelAr: 'بانتظار إعادة الفحص' },
  { key: 'overdue', labelAr: 'متجاوز للموعد' },
  { key: 'closed', labelAr: 'مغلق' },
];

function formatDate(value: string | Date | undefined): string {
  if (value == null) return '—';
  return new Date(value).toLocaleDateString('ar-EG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export default function ObstaclesPage() {
  const { user } = useAuth();
  const [obstacles, setObstacles] = useState<Obstacle[]>([]);
  const [buildings, setBuildings] = useState<BuildingListItem[]>([]);
  const [systems, setSystems] = useState<SystemCategory[]>([]);
  const [vendors, setVendors] = useState<VendorListItem[]>([]);
  const [filters, setFilters] = useState<{ status: StatusFilter; severity: string; buildingId: string; systemId: string; vendorId: string }>({
    status: '',
    severity: '',
    buildingId: '',
    systemId: '',
    vendorId: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [conflictTarget, setConflictTarget] = useState<Obstacle | null>(null);
  const [conflictDecision, setConflictDecision] = useState<'confirm' | 'discard'>('confirm');
  const [conflictNotes, setConflictNotes] = useState('');
  const [retestTarget, setRetestTarget] = useState<Obstacle | null>(null);
  const [retestPoint, setRetestPoint] = useState<HandoverPointDetail | null>(null);
  const [retestResult, setRetestResult] = useState<'passed' | 'blocked' | null>(null);
  const [retestNotes, setRetestNotes] = useState('');
  const [retestPhotos, setRetestPhotos] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const { initialLoading, refreshing, run } = useLoadState();

  const load = useCallback(() => run(async () => {
    try {
      const params = new URLSearchParams();
      if (filters.status === 'overdue') params.set('overdueOnly', 'true');
      else if (filters.status !== '') params.set('status', filters.status);
      if (filters.severity !== '') params.set('severity', filters.severity);
      if (filters.buildingId !== '') params.set('buildingId', filters.buildingId);
      if (filters.systemId !== '') params.set('systemId', filters.systemId);
      if (filters.vendorId !== '') params.set('vendorId', filters.vendorId);
      const response = await apiGet<{ obstacles: Obstacle[] }>(`/obstacles?${params.toString()}`);
      setObstacles(response.obstacles);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر تحميل المعوقات');
    }
  }), [filters, run]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    async function loadRefs() {
      try {
        // Point code/assignee now arrive embedded in each obstacle DTO;
        // this page used to download the entire points list for them.
        const [buildingsList, systemsList, vendorsList] = await Promise.all([
          getBuildings(),
          getSystems(),
          getVendors(),
        ]);
        if (cancelled) return;
        setBuildings(buildingsList);
        setSystems(systemsList);
        setVendors(vendorsList);
      } catch {
        // Reference labels are best-effort; the obstacle list itself is the
        // primary content and reports its own errors above.
      }
    }
    void loadRefs();
    return () => {
      cancelled = true;
    };
  }, []);

  const canRetestObstacle = (obstacle: Obstacle): boolean => {
    if (user?.role === 'admin') return true;
    return user != null && obstacle.pointAssignedInspectorId === user.id;
  };

  const transitionStatus = async (obstacle: Obstacle, status: 'in_progress' | 'awaiting_retest') => {
    try {
      await apiPatch(`/obstacles/${obstacle.id}/status`, { status });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر تحديث حالة المعوق');
    }
  };

  const submitConflictResolution = async () => {
    if (conflictTarget?.id == null) return;
    setSaving(true);
    try {
      await apiPost(`/obstacles/${conflictTarget.id}/resolve-conflict`, {
        decision: conflictDecision,
        notes: conflictNotes.trim(),
      });
      setConflictTarget(null);
      setConflictNotes('');
      pushOfflineToast(
        conflictDecision === 'confirm'
          ? 'قُبلت المراجعة — أصبح المعوق مفتوحاً والنقطة «معوق»'
          : 'رُفضت المراجعة — أُغلق المعوق وبقيت النقطة «ناجح»',
        'success',
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر حسم مراجعة التعارض');
    } finally {
      setSaving(false);
    }
  };

  const openRetest = async (obstacle: Obstacle) => {
    setRetestTarget(obstacle);
    setRetestResult(null);
    setRetestNotes('');
    setRetestPhotos([]);
    try {
      const response = await apiGet<{ point: HandoverPointDetail }>(
        `/handover-points/${obstacle.handoverPointId}`,
      );
      setRetestPoint(response.point);
    } catch {
      setRetestPoint(null);
    }
  };

  const submitRetest = async () => {
    if (retestTarget?.id == null || retestResult == null) return;
    if (retestNotes.trim() === '') {
      setError('ملاحظات إعادة الفحص إلزامية');
      return;
    }
    setSaving(true);
    try {
      if (navigator.onLine && retestPoint != null) {
        await apiPost(`/obstacles/${retestTarget.id}/retest`, {
          clientOperationId: crypto.randomUUID(),
          baseRevision: retestPoint.revision,
          result: retestResult,
          resolutionNotes: retestNotes.trim(),
          clientPhotoIds: [],
        });
        pushOfflineToast('سُجّلت إعادة الفحص', 'success');
      } else {
        await enqueueOfflineOperation({
          operationType: 'obstacle_retest',
          handoverPointId: retestTarget.handoverPointId,
          targetObstacleId: retestTarget.id,
          baseRevision: retestPoint?.revision ?? 1,
          result: retestResult,
          resolutionNotes: retestNotes.trim(),
          photos: retestPhotos.map((file) => ({ clientPhotoId: crypto.randomUUID(), file })),
        });
        pushOfflineToast('حُفظت إعادة الفحص على الجهاز وستُزامَن تلقائياً', 'standard');
      }
      setRetestTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر تسجيل إعادة الفحص');
    } finally {
      setSaving(false);
    }
  };

  const buildingName = (id: string) => buildings.find((b) => b.id === id)?.nameAr ?? '—';
  const systemName = (id: string) => systems.find((s) => s.id === id)?.nameAr ?? '—';
  const vendorName = (id: string) => vendors.find((v) => v.id === id)?.name ?? '—';

  return (
    <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div>
        <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', margin: '0 0 6px' }}>المعوقات</h1>
        <p style={{ color: 'var(--color-text-secondary)', margin: 0 }}>
          دورة حياة المعوق كاملة: مفتوح ← قيد الإصلاح ← بانتظار إعادة الفحص ← مغلق، مع حسم
          مراجعات التعارض وإعادة الفحص للمهندس المعيّن أو مدير النظام فقط.
        </p>
      </div>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }} role="group" aria-label="تصفية بحالة المعوق">
        {STATUS_FILTERS.map((filter) => (
          <button
            key={filter.key === '' ? 'all' : filter.key}
            type="button"
            className={filters.status === filter.key ? 'btn btn-primary' : 'btn btn-secondary'}
            onClick={() => setFilters({ ...filters, status: filter.key })}
          >
            {filter.labelAr}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <select aria-label="تصفية بالشدة" style={{ ...inputStyle, width: 'auto', maxWidth: '100%' }} value={filters.severity} onChange={(e) => setFilters({ ...filters, severity: e.target.value })}>
          <option value="">كل درجات الشدة</option>
          {(Object.keys(OBSTACLE_SEVERITY_BADGES) as ObstacleSeverity[]).map((severity) => (
            <option key={severity} value={severity}>{OBSTACLE_SEVERITY_BADGES[severity].labelAr}</option>
          ))}
        </select>
        <select aria-label="تصفية بالمبنى" style={{ ...inputStyle, width: 'auto', maxWidth: '100%' }} value={filters.buildingId} onChange={(e) => setFilters({ ...filters, buildingId: e.target.value })}>
          <option value="">كل المباني</option>
          {buildings.map((b) => (
            <option key={b.id} value={b.id}>{b.nameAr}</option>
          ))}
        </select>
        <select aria-label="تصفية بالنظام" style={{ ...inputStyle, width: 'auto', maxWidth: '100%' }} value={filters.systemId} onChange={(e) => setFilters({ ...filters, systemId: e.target.value })}>
          <option value="">كل الأنظمة</option>
          {systems.map((s) => (
            <option key={s.id} value={s.id}>{s.nameAr}</option>
          ))}
        </select>
        <select aria-label="تصفية بالمقاول" style={{ ...inputStyle, width: 'auto', maxWidth: '100%' }} value={filters.vendorId} onChange={(e) => setFilters({ ...filters, vendorId: e.target.value })}>
          <option value="">كل المقاولين</option>
          {vendors.map((v) => (
            <option key={v.id} value={v.id}>{v.name}</option>
          ))}
        </select>
      </div>

      {error != null && <div className="card" style={{ color: 'var(--color-danger-fg)' }}>{error}</div>}
      <UpdatingIndicator visible={refreshing} />
      {initialLoading ? (
        <CardsSkeleton />
      ) : (
        <>
          {obstacles.length === 0 && error == null && <div className="card">لا توجد معوقات مطابقة للتصفية الحالية.</div>}

          {obstacles.map((obstacle) => {
        const isActive = obstacle.status === 'open' || obstacle.status === 'in_progress' || obstacle.status === 'awaiting_retest';
        return (
          <article key={obstacle.id ?? obstacle.code} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ display: 'inline-flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                <BidiLtr>
                  <strong style={{ color: 'var(--color-text-primary)' }}>{obstacle.code}</strong>
                </BidiLtr>
                <StatusBadge spec={OBSTACLE_STATUS_BADGES[obstacle.status]} />
                {obstacle.isOverdue === true && <StatusBadge spec={OBSTACLE_OVERDUE_BADGE} />}
                <StatusBadge spec={OBSTACLE_SEVERITY_BADGES[obstacle.severity]} />
              </span>
              <span style={{ color: 'var(--color-text-secondary)', fontSize: '13px' }}>
                أُبلغ {formatDate(obstacle.reportedAt)} — الموعد المستهدف {formatDate(obstacle.targetDeadline)}
                {obstacle.status === 'closed' && obstacle.closureDurationDays != null
                  ? ` — أُغلق خلال ${obstacle.closureDurationDays} يوم`
                  : ''}
              </span>
            </div>
            <div style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>{obstacle.categoryAr}</div>
            <p style={{ margin: 0, color: 'var(--color-text-secondary)' }}>{obstacle.descriptionAr}</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px', fontSize: '13px', color: 'var(--color-text-secondary)' }}>
              <span>نقطة الاستلام: <BidiLtr>{obstacle.pointCode ?? '—'}</BidiLtr></span>
              <span>المبنى: {buildingName(obstacle.buildingId)}</span>
              <span>النظام: {systemName(obstacle.systemId)}</span>
              <span>المقاول: {vendorName(obstacle.responsibleVendorId)}</span>
            </div>
            {obstacle.resolutionNotes != null && obstacle.resolutionNotes !== '' && (
              <p style={{ margin: 0, fontSize: '13px', color: 'var(--color-text-secondary)' }}>
                ملاحظات الإصلاح: {obstacle.resolutionNotes}
              </p>
            )}
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {obstacle.status === 'open' && (
                <button type="button" className="btn btn-secondary" onClick={() => void transitionStatus(obstacle, 'in_progress')}>
                  بدء الإصلاح
                </button>
              )}
              {obstacle.status === 'in_progress' && (
                <button type="button" className="btn btn-secondary" onClick={() => void transitionStatus(obstacle, 'awaiting_retest')}>
                  جاهز لإعادة الفحص
                </button>
              )}
              {obstacle.status === 'conflict_review' && canRetestObstacle(obstacle) && (
                <button type="button" className="btn btn-gold" style={{ color: '#04143b' }} onClick={() => { setConflictTarget(obstacle); setConflictDecision('confirm'); }}>
                  حسم مراجعة التعارض
                </button>
              )}
              {isActive && canRetestObstacle(obstacle) && (
                <button type="button" className="btn btn-primary" onClick={() => void openRetest(obstacle)}>
                  إعادة فحص
                </button>
              )}
            </div>
          </article>
            );
          })}
        </>
      )}

      <ModalOrSheet
        open={conflictTarget != null}
        onClose={() => setConflictTarget(null)}
        titleAr="حسم مراجعة التعارض"
        footer={
          <div style={{ display: 'flex', gap: '8px', padding: '14px 20px' }}>
            <button type="button" className="btn btn-primary" style={{ flex: 1 }} disabled={saving} onClick={() => void submitConflictResolution()}>
              حفظ القرار
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setConflictTarget(null)}>إلغاء</button>
          </div>
        }
      >
        <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <p style={{ margin: 0, color: 'var(--color-text-secondary)' }}>
            سُجّل هذا المعوق بينما كانت النقطة «ناجح». التأكيد يفتح المعوق ويحوّل النقطة إلى
            «معوق»؛ الإلغاء يغلق المعوق ويُبقي النقطة «ناجح».
          </p>
          <div role="radiogroup" aria-label="قرار المراجعة" style={{ display: 'flex', gap: '8px' }}>
            {(
              [
                { key: 'confirm', labelAr: 'تأكيد — المعوق حقيقي' },
                { key: 'discard', labelAr: 'إلغاء — بلاغ غير صحيح' },
              ] as { key: 'confirm' | 'discard'; labelAr: string }[]
            ).map((option) => (
              <button
                key={option.key}
                type="button"
                role="radio"
                aria-checked={conflictDecision === option.key}
                className={conflictDecision === option.key ? 'btn btn-primary' : 'btn btn-secondary'}
                style={{ flex: 1, minHeight: '52px' }}
                onClick={() => setConflictDecision(option.key)}
              >
                {option.labelAr}
              </button>
            ))}
          </div>
          <div>
            <label style={labelStyle} htmlFor="conflict-notes">ملاحظات القرار</label>
            <textarea id="conflict-notes" rows={3} style={inputStyle} value={conflictNotes} onChange={(e) => setConflictNotes(e.target.value)} />
          </div>
        </div>
      </ModalOrSheet>

      <ModalOrSheet
        open={retestTarget != null}
        onClose={() => setRetestTarget(null)}
        titleAr="إعادة فحص المعوق"
        footer={
          <div style={{ display: 'flex', gap: '8px', padding: '14px 20px' }}>
            <button type="button" className="btn btn-primary" style={{ flex: 1 }} disabled={saving || retestResult == null} onClick={() => void submitRetest()}>
              حفظ إعادة الفحص
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setRetestTarget(null)}>إلغاء</button>
          </div>
        }
      >
        <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div role="radiogroup" aria-label="نتيجة إعادة الفحص" style={{ display: 'flex', gap: '8px' }}>
            {(
              [
                { key: 'passed', labelAr: 'ناجح — أُصلح' },
                { key: 'blocked', labelAr: 'ما زال معوقاً' },
              ] as { key: 'passed' | 'blocked'; labelAr: string }[]
            ).map((option) => (
              <button
                key={option.key}
                type="button"
                role="radio"
                aria-checked={retestResult === option.key}
                className={retestResult === option.key ? 'btn btn-primary' : 'btn btn-secondary'}
                style={{ flex: 1, minHeight: '52px' }}
                onClick={() => setRetestResult(option.key)}
              >
                {option.labelAr}
              </button>
            ))}
          </div>
          <div>
            <label style={labelStyle} htmlFor="retest-notes">ملاحظات إعادة الفحص *</label>
            <textarea id="retest-notes" rows={3} style={inputStyle} value={retestNotes} onChange={(e) => setRetestNotes(e.target.value)} />
          </div>
          <div>
            <span style={labelStyle}>صور إثبات الإصلاح (اختياري — تُستخدم عند الحفظ دون اتصال)</span>
            <input
              type="file"
              accept="image/*"
              multiple
              aria-label="صور إثبات الإصلاح"
              onChange={(e) => setRetestPhotos(Array.from(e.target.files ?? []))}
              style={{ ...inputStyle, padding: '9px 14px' }}
            />
          </div>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--color-text-secondary)' }}>
            إغلاق هذا المعوق يحوّل النقطة إلى «ناجح» فقط إذا لم يتبقَّ عليها أي معوق نشط آخر.
          </p>
        </div>
      </ModalOrSheet>
    </div>
  );
}
