import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import {
  INSPECTION_STATUS_BADGES,
  OBSTACLE_SEVERITY_BADGES,
  POINT_HANDOVER_STATUS_BADGES,
  POINT_OPERATION_STATUS_BADGES,
  POINT_READINESS_STATUS_BADGES,
  type ActiveObstacleSummary,
  type BuildingListItem,
  type HandoverPlanListItem,
  type HandoverPointListItem,
  type InspectionStatus,
  type Obstacle,
  type ObstacleSeverity,
  type PointHandoverStatus,
  type PointOperationStatus,
  type PointReadinessStatus,
  type SystemCategory,
  type UserDirectoryItemDTO,
  type UserRole,
  type VendorListItem,
} from 'shared';
import BidiLtr from '../components/ui/BidiLtr.js';
import DataTableOrCards, { type DataColumn } from '../components/ui/DataTableOrCards.js';
import { TableSkeleton, UpdatingIndicator } from '../components/ui/LoadingSkeleton.js';
import ModalOrSheet from '../components/ui/ModalOrSheet.js';
import ProgressBar from '../components/ui/ProgressBar.js';
import StatusBadge from '../components/ui/StatusBadge.js';
import { ApiError, apiGet, apiPatch, apiPost, apiPostForm } from '../lib/api-client.js';
import { useAuth } from '../lib/auth-context.js';
import {
  hasScopeFilters,
  resolveInitialHandoverTab,
  scopeFiltersFromSearchParams,
  type HandoverTabKey,
} from '../lib/handover-query.js';
import {
  getBuildings,
  getSystems,
  getUserDirectory,
  getVendors,
} from '../lib/reference-data.js';
import { useLoadState } from '../lib/use-load-state.js';
import { offlineDb, type AssignedPointCacheRow } from '../offline/db.js';
import {
  enqueueOfflineOperation,
  pushOfflineToast,
  useOfflineSync,
  OFFLINE_QUEUE_CHANGED_EVENT,
} from '../offline/use-offline-sync.js';

// DESIGN.md §10.5 — Handover Plans management, Handover Points table/import,
// and the one-thumb «فحصي» field-inspection view. Inspections are ALWAYS
// captured into the Dexie outbox first (uniform online/offline behaviour),
// then the foreground sync hook drains them to the server.

const inputStyle = {
  width: '100%',
  // R2-009: keep native controls shrinkable inside the modal grid. Without
  // `min-width: 0` a <select> falls back to the width of its longest option
  // and overflows the phone; `border-box` keeps padding inside the track.
  minWidth: 0,
  maxWidth: '100%',
  boxSizing: 'border-box',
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

const OBSTACLE_CATEGORY_SUGGESTIONS = [
  'انقطاع تغذية',
  'أبواب إلكترونية غير مفعلة',
  'نقص كابلات',
  'عدم اكتمال برمجة',
  'تلف جهاز',
  'أخرى',
] as const;

type TabKey = HandoverTabKey;

interface ReferenceData {
  buildings: BuildingListItem[];
  systems: SystemCategory[];
  vendors: VendorListItem[];
  directory: UserDirectoryItemDTO[];
}

const EMPTY_REFS: ReferenceData = { buildings: [], systems: [], vendors: [], directory: [] };

function formatDate(value: string | Date | undefined): string {
  if (value == null) return '—';
  return new Date(value).toLocaleDateString('ar-EG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export default function HandoverAndInspectionsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [searchParams] = useSearchParams();
  const scopeFilters = scopeFiltersFromSearchParams(searchParams);
  const scoped = hasScopeFilters(scopeFilters);
  const [tab, setTab] = useState<TabKey>(() =>
    resolveInitialHandoverTab(user?.role, scopeFilters),
  );
  const [refs, setRefs] = useState<ReferenceData>(EMPTY_REFS);
  const [loadError, setLoadError] = useState<string | null>(null);

  // A matrix-cell navigation can land here while the page is already mounted:
  // always surface the filtered point list when scope parameters arrive.
  useEffect(() => {
    if (scoped) setTab('points');
  }, [scoped, scopeFilters.buildingId, scopeFilters.systemId]);

  useEffect(() => {
    let cancelled = false;
    async function loadRefs() {
      try {
        const [buildings, systems, vendors, directory] = await Promise.all([
          getBuildings(),
          getSystems(),
          getVendors(),
          getUserDirectory(),
        ]);
        if (!cancelled) {
          setRefs({ buildings, systems, vendors, directory });
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof ApiError ? err.message : 'تعذر تحميل البيانات المرجعية');
        }
      }
    }
    void loadRefs();
    return () => {
      cancelled = true;
    };
  }, []);

  const buildingName = useCallback(
    (id: string) => refs.buildings.find((b) => b.id === id)?.nameAr ?? '—',
    [refs.buildings],
  );
  const systemName = useCallback(
    (id: string) => refs.systems.find((s) => s.id === id)?.nameAr ?? '—',
    [refs.systems],
  );

  return (
    <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div>
        <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', margin: '0 0 6px' }}>
          الاستلام والفحص
        </h1>
        <p style={{ color: 'var(--color-text-secondary)', margin: 0 }}>
          خطط الاستلام النهائي، نقاط الفحص، والفحص الميداني «فحصي» — يعمل بالكامل دون اتصال
          ويُزامَن تلقائياً عند عودة الشبكة.
        </p>
      </div>
      {loadError != null && (
        <div className="card" style={{ color: 'var(--color-danger-fg)' }}>{loadError}</div>
      )}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }} role="tablist" aria-label="أقسام الاستلام والفحص">
        {(
          [
            { key: 'plans', labelAr: 'خطط الاستلام' },
            { key: 'points', labelAr: 'نقاط الاستلام' },
            { key: 'inspect', labelAr: 'فحصي' },
          ] as { key: TabKey; labelAr: string }[]
        ).map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            className={tab === item.key ? 'btn btn-primary' : 'btn btn-secondary'}
            onClick={() => setTab(item.key)}
          >
            {item.labelAr}
          </button>
        ))}
      </div>
      {tab === 'plans' && (
        <PlansTab refs={refs} isAdmin={isAdmin} buildingName={buildingName} systemName={systemName} />
      )}
      {tab === 'points' && (
        <PointsTab
          refs={refs}
          isAdmin={isAdmin}
          currentUserId={user?.id}
          userRole={user?.role}
          buildingName={buildingName}
          systemName={systemName}
          initialBuildingId={scopeFilters.buildingId}
          initialSystemId={scopeFilters.systemId}
        />
      )}
      {tab === 'inspect' && <InspectTab refs={refs} buildingName={buildingName} systemName={systemName} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Plans tab
// ---------------------------------------------------------------------------

function PlansTab({
  refs,
  isAdmin,
  buildingName,
  systemName,
}: {
  refs: ReferenceData;
  isAdmin: boolean;
  buildingName: (id: string) => string;
  systemName: (id: string) => string;
}) {
  const [plans, setPlans] = useState<HandoverPlanListItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [approveTarget, setApproveTarget] = useState<HandoverPlanListItem | null>(null);
  const [notesTarget, setNotesTarget] = useState<HandoverPlanListItem | null>(null);
  const [form, setForm] = useState({
    buildingId: '',
    systemId: '',
    targetStartDate: '',
    targetEndDate: '',
    plannedPointCount: '0',
    leadInspectorId: '',
  });
  const { initialLoading, refreshing, run } = useLoadState();
  const [approveNotes, setApproveNotes] = useState('');
  const [exceptionText, setExceptionText] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await apiGet<{ plans: HandoverPlanListItem[] }>('/handover-plans');
      setPlans(response.plans);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر تحميل خطط الاستلام');
    }
  }, []);

  useEffect(() => {
    void run(load);
  }, [load, run]);

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await apiPost('/handover-plans', {
        buildingId: form.buildingId,
        systemId: form.systemId,
        targetStartDate: form.targetStartDate,
        targetEndDate: form.targetEndDate,
        plannedPointCount: Number(form.plannedPointCount),
        leadInspectorId: form.leadInspectorId === '' ? null : form.leadInspectorId,
      });
      setCreateOpen(false);
      await run(load);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر إنشاء الخطة');
    } finally {
      setSaving(false);
    }
  };

  const submitApprove = async () => {
    if (approveTarget == null) return;
    setSaving(true);
    try {
      await apiPost(`/handover-plans/${approveTarget.id}/approve`, {
        exceptionNotes: approveNotes.trim() === '' ? undefined : approveNotes.trim(),
      });
      setApproveTarget(null);
      setApproveNotes('');
      pushOfflineToast('تم اعتماد الاستلام النهائي وقفل النقاط', 'success');
      await run(load);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر اعتماد الخطة');
    } finally {
      setSaving(false);
    }
  };

  const submitExceptionNotes = async () => {
    if (notesTarget == null) return;
    setSaving(true);
    try {
      await apiPatch(`/handover-plans/${notesTarget.id}/exception-notes`, {
        exceptionNotes: exceptionText.trim(),
      });
      setNotesTarget(null);
      setExceptionText('');
      await run(load);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر حفظ ملاحظات الاستثناء');
    } finally {
      setSaving(false);
    }
  };

  const inspectors = refs.directory.filter((entry) => entry.role === 'inspector');

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
        <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: 0 }}>
          خطط الاستلام (مبنى × نظام)
        </h2>
        {isAdmin && (
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
            خطة استلام جديدة
          </button>
        )}
      </div>
      {error != null && <div className="card" style={{ color: 'var(--color-danger-fg)' }}>{error}</div>}
      <UpdatingIndicator visible={refreshing} />
      {initialLoading ? (
        <TableSkeleton />
      ) : (
        plans.length === 0 &&
        error == null && <div className="card">لا توجد خطط استلام بعد.</div>
      )}
      {plans.map((plan) => (
        <article key={plan.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
            <strong style={{ color: 'var(--color-text-primary)', fontSize: '16px' }}>
              {buildingName(plan.buildingId)} — {systemName(plan.systemId)}
            </strong>
            {plan.approvalStatus === 'approved' ? (
              <span style={{ fontWeight: 700, color: '#14532d' }}>معتمدة نهائياً — النقاط مقفلة</span>
            ) : plan.isDelayed ? (
              <span style={{ fontWeight: 700, color: '#7f1d1d' }}>متأخرة عن الموعد المستهدف</span>
            ) : (
              <span style={{ color: 'var(--color-text-secondary)', fontWeight: 600 }}>قيد التنفيذ</span>
            )}
          </div>
          <div style={{ display: 'flex', gap: '18px', flexWrap: 'wrap', color: 'var(--color-text-secondary)', fontSize: '13px' }}>
            <span>النقاط المخططة: <strong className="tnum">{plan.plannedPointCount}</strong></span>
            <span>النقاط الفعلية: <strong className="tnum">{plan.totalPoints}</strong></span>
            <span>الناجحة: <strong className="tnum">{plan.passedPoints}</strong></span>
            <span>من {formatDate(plan.targetStartDate)} إلى {formatDate(plan.targetEndDate)}</span>
          </div>
          <ProgressBar percentage={plan.completionPct} tone={plan.completionPct === 100 ? 'success' : 'navy'} labelAr={`اكتمال ${plan.completionPct}%`} />
          {plan.exceptionNotes != null && plan.exceptionNotes !== '' && (
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--color-text-secondary)', whiteSpace: 'pre-line' }}>
              ملاحظات الاستثناء: {plan.exceptionNotes}
            </p>
          )}
          {isAdmin && (
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {plan.approvalStatus !== 'approved' && (
                <button
                  type="button"
                  className="btn btn-gold"
                  style={{ color: '#04143b' }}
                  onClick={() => setApproveTarget(plan)}
                >
                  اعتماد الاستلام النهائي
                </button>
              )}
              <button type="button" className="btn btn-secondary" onClick={() => setNotesTarget(plan)}>
                ملاحظات استثناء
              </button>
            </div>
          )}
        </article>
      ))}

      <ModalOrSheet open={createOpen} onClose={() => setCreateOpen(false)} titleAr="خطة استلام جديدة">
        <form onSubmit={(event) => void submitCreate(event)} style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div>
            <label style={labelStyle} htmlFor="plan-building">المبنى *</label>
            <select id="plan-building" required style={inputStyle} value={form.buildingId} onChange={(e) => setForm({ ...form, buildingId: e.target.value })}>
              <option value="">اختر المبنى</option>
              {refs.buildings.map((b) => (
                <option key={b.id} value={b.id}>{b.nameAr}</option>
              ))}
            </select>
          </div>
          <div>
            <label style={labelStyle} htmlFor="plan-system">النظام *</label>
            <select id="plan-system" required style={inputStyle} value={form.systemId} onChange={(e) => setForm({ ...form, systemId: e.target.value })}>
              <option value="">اختر النظام</option>
              {refs.systems.map((s) => (
                <option key={s.id} value={s.id}>{s.nameAr}</option>
              ))}
            </select>
          </div>
          <div className="modal-grid">
            <div>
              <label style={labelStyle} htmlFor="plan-start">تاريخ البدء *</label>
              <input id="plan-start" required type="date" style={inputStyle} value={form.targetStartDate} onChange={(e) => setForm({ ...form, targetStartDate: e.target.value })} />
            </div>
            <div>
              <label style={labelStyle} htmlFor="plan-end">تاريخ الانتهاء المستهدف *</label>
              <input id="plan-end" required type="date" style={inputStyle} value={form.targetEndDate} onChange={(e) => setForm({ ...form, targetEndDate: e.target.value })} />
            </div>
          </div>
          <div className="modal-grid">
            <div>
              <label style={labelStyle} htmlFor="plan-count">عدد النقاط المخطط *</label>
              <input id="plan-count" required type="number" min={0} style={inputStyle} value={form.plannedPointCount} onChange={(e) => setForm({ ...form, plannedPointCount: e.target.value })} />
            </div>
            <div>
              <label style={labelStyle} htmlFor="plan-lead">المهندس المسؤول</label>
              <select id="plan-lead" style={inputStyle} value={form.leadInspectorId} onChange={(e) => setForm({ ...form, leadInspectorId: e.target.value })}>
                <option value="">بدون تعيين</option>
                {inspectors.map((entry) => (
                  <option key={entry.id} value={entry.id}>{entry.fullNameAr}</option>
                ))}
              </select>
            </div>
          </div>
          <button type="submit" className="btn btn-primary" disabled={saving}>إنشاء الخطة</button>
        </form>
      </ModalOrSheet>

      <ModalOrSheet
        open={approveTarget != null}
        onClose={() => setApproveTarget(null)}
        titleAr="اعتماد الاستلام النهائي"
        footer={
          <div style={{ display: 'flex', gap: '8px', padding: '14px 20px' }}>
            <button type="button" className="btn btn-gold" style={{ color: '#04143b', flex: 1 }} disabled={saving} onClick={() => void submitApprove()}>
              تأكيد الاعتماد النهائي
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setApproveTarget(null)}>إلغاء</button>
          </div>
        }
      >
        <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <p style={{ margin: 0, color: 'var(--color-text-secondary)' }}>
            الاعتماد النهائي يُجمّد لقطة رسمية من كل النقاط والمعوقات ويقفل النقاط ضد أي تعديل أو
            فحص لاحق. لا يُسمح بالاعتماد قبل نجاح كل النقاط وإغلاق كل المعوقات إلا بتوثيق
            ملاحظات استثناء إدارية.
          </p>
          {approveTarget != null && (
            <p style={{ margin: 0 }}>
              الاكتمال الحالي: <strong className="tnum">{approveTarget.completionPct}%</strong> (
              {approveTarget.passedPoints} من {approveTarget.totalPoints} نقطة ناجحة)
            </p>
          )}
          <div>
            <label style={labelStyle} htmlFor="approve-notes">ملاحظات الاستثناء (إلزامية عند الاعتماد قبل اكتمال 100%)</label>
            <textarea id="approve-notes" rows={3} style={inputStyle} value={approveNotes} onChange={(e) => setApproveNotes(e.target.value)} />
          </div>
        </div>
      </ModalOrSheet>

      <ModalOrSheet
        open={notesTarget != null}
        onClose={() => setNotesTarget(null)}
        titleAr="إضافة ملاحظة استثناء إدارية"
        footer={
          <div style={{ display: 'flex', gap: '8px', padding: '14px 20px' }}>
            <button type="button" className="btn btn-primary" style={{ flex: 1 }} disabled={saving || exceptionText.trim() === ''} onClick={() => void submitExceptionNotes()}>
              حفظ الملاحظة
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setNotesTarget(null)}>إلغاء</button>
          </div>
        }
      >
        <div style={{ padding: '20px' }}>
          <label style={labelStyle} htmlFor="exception-notes">نص الملاحظة *</label>
          <textarea id="exception-notes" rows={4} style={inputStyle} value={exceptionText} onChange={(e) => setExceptionText(e.target.value)} />
          <p style={{ color: 'var(--color-text-secondary)', fontSize: '13px' }}>
            تُلحق الملاحظة بالخطة وبلقطة الاعتماد المجمدة — وهي التعديل الوحيد المسموح بعد الاعتماد النهائي.
          </p>
        </div>
      </ModalOrSheet>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Points tab
// ---------------------------------------------------------------------------

function PointsTab({
  refs,
  isAdmin,
  currentUserId,
  userRole,
  buildingName,
  systemName,
  initialBuildingId,
  initialSystemId,
}: {
  refs: ReferenceData;
  isAdmin: boolean;
  currentUserId: string | undefined;
  userRole: UserRole | undefined;
  buildingName: (id: string) => string;
  systemName: (id: string) => string;
  initialBuildingId: string;
  initialSystemId: string;
}) {
  const [points, setPoints] = useState<HandoverPointListItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState({
    buildingId: initialBuildingId,
    systemId: initialSystemId,
    status: '',
    handoverStatus: '',
    readinessStatus: '',
    operationStatus: '',
  });

  // Keep the selects in sync when the URL scope changes without unmounting.
  useEffect(() => {
    setFilters((current) => ({
      ...current,
      buildingId: initialBuildingId,
      systemId: initialSystemId,
    }));
  }, [initialBuildingId, initialSystemId]);
  const { initialLoading, refreshing, run } = useLoadState();
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<HandoverPointListItem | null>(null);
  const [importSummary, setImportSummary] = useState<string | null>(null);
  const [form, setForm] = useState({
    code: '',
    titleAr: '',
    descriptionAr: '',
    buildingId: '',
    systemId: '',
    assignedInspectorId: '',
    responsibleVendorId: '',
    status: 'pending' as InspectionStatus,
    handoverStatus: '',
    readinessStatus: '',
    operationStatus: '',
  });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (filters.buildingId !== '') params.set('buildingId', filters.buildingId);
      if (filters.systemId !== '') params.set('systemId', filters.systemId);
      if (filters.status !== '') params.set('status', filters.status);
      if (filters.handoverStatus !== '') params.set('handoverStatus', filters.handoverStatus);
      if (filters.readinessStatus !== '') params.set('readinessStatus', filters.readinessStatus);
      if (filters.operationStatus !== '') params.set('operationStatus', filters.operationStatus);
      const response = await apiGet<{ points: HandoverPointListItem[] }>(
        `/handover-points?${params.toString()}`,
      );
      setPoints(response.points);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر تحميل نقاط الاستلام');
    }
  }, [filters]);

  useEffect(() => {
    void run(load);
  }, [load, run]);

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await apiPost('/handover-points', {
        code: form.code.trim(),
        titleAr: form.titleAr.trim(),
        descriptionAr: form.descriptionAr.trim(),
        buildingId: form.buildingId,
        systemId: form.systemId,
        assignedInspectorId: form.assignedInspectorId === '' ? null : form.assignedInspectorId,
        responsibleVendorId: form.responsibleVendorId === '' ? null : form.responsibleVendorId,
        handoverStatus: form.handoverStatus === '' ? null : form.handoverStatus,
        readinessStatus: form.readinessStatus === '' ? null : form.readinessStatus,
        operationStatus: form.operationStatus === '' ? null : form.operationStatus,
      });
      setCreateOpen(false);
      await run(load);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر إنشاء النقطة');
    } finally {
      setSaving(false);
    }
  };

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (editTarget == null) return;
    setSaving(true);
    try {
      // Admin edits everything; the assigned inspector's modal only carries
      // the manual status change (the API enforces the same split).
      await apiPatch(
        `/handover-points/${editTarget.id}`,
        isAdmin
          ? {
              titleAr: form.titleAr.trim(),
              descriptionAr: form.descriptionAr.trim(),
              assignedInspectorId:
                form.assignedInspectorId === '' ? null : form.assignedInspectorId,
              responsibleVendorId:
                form.responsibleVendorId === '' ? null : form.responsibleVendorId,
              status: form.status,
              handoverStatus: form.handoverStatus === '' ? null : form.handoverStatus,
              readinessStatus: form.readinessStatus === '' ? null : form.readinessStatus,
              operationStatus: form.operationStatus === '' ? null : form.operationStatus,
            }
          : { status: form.status },
      );
      setEditTarget(null);
      await run(load);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر تحديث النقطة');
    } finally {
      setSaving(false);
    }
  };

  const toggleArchive = async (point: HandoverPointListItem) => {
    try {
      await apiPatch(`/handover-points/${point.id}/archive`, { isArchived: !point.isArchived });
      await run(load);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر تحديث الأرشفة');
    }
  };

  const handleImport = async (file: File | null) => {
    if (file == null) return;
    try {
      const formData = new FormData();
      formData.append('file', file);
      const response = await apiPostForm<{
        result: { createdCount: number; rowErrors: { rowNumber: number; messageAr: string }[] };
      }>('/handover-points/import-excel', formData);
      const { createdCount, rowErrors } = response.result;
      setImportSummary(
        `استُوردت ${createdCount} نقطة` +
          (rowErrors.length > 0
            ? ` — ${rowErrors.length} صف مرفوض: ` +
              rowErrors.map((rowError) => `صف ${rowError.rowNumber}: ${rowError.messageAr}`).join('؛ ')
            : ''),
      );
      await run(load);
    } catch (err) {
      setImportSummary(err instanceof ApiError ? err.message : 'تعذر استيراد الملف');
    }
  };

  const columns: DataColumn<HandoverPointListItem>[] = [
    { key: 'code', headerAr: 'الكود', render: (point) => <BidiLtr>{point.code}</BidiLtr> },
    { key: 'title', headerAr: 'النقطة', render: (point) => point.titleAr },
    { key: 'building', headerAr: 'المبنى', render: (point) => buildingName(point.buildingId) },
    { key: 'system', headerAr: 'النظام', render: (point) => systemName(point.systemId) },
    {
      key: 'status',
      headerAr: 'الحالة',
      render: (point) => (
        <span style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
          <StatusBadge spec={INSPECTION_STATUS_BADGES[point.status]} />
          {point.isLocked && <span style={{ fontSize: '12px', fontWeight: 700 }}>مقفلة</span>}
        </span>
      ),
    },
    {
      key: 'handoverStatus',
      headerAr: 'حالة الاستلام',
      render: (point) =>
        point.handoverStatus != null ? (
          <StatusBadge spec={POINT_HANDOVER_STATUS_BADGES[point.handoverStatus]} />
        ) : (
          '—'
        ),
    },
    {
      key: 'readinessStatus',
      headerAr: 'الجاهزية',
      render: (point) =>
        point.readinessStatus != null ? (
          <StatusBadge spec={POINT_READINESS_STATUS_BADGES[point.readinessStatus]} />
        ) : (
          '—'
        ),
    },
    {
      key: 'operationStatus',
      headerAr: 'حالة التشغيل',
      render: (point) =>
        point.operationStatus != null ? (
          <StatusBadge spec={POINT_OPERATION_STATUS_BADGES[point.operationStatus]} />
        ) : (
          '—'
        ),
    },
    { key: 'revision', headerAr: 'الإصدار', numeric: true, render: (point) => point.revision },
    {
      key: 'obstacles',
      headerAr: 'معوقات نشطة',
      numeric: true,
      render: (point) => point.activeObstacles.length,
    },
  ];
  if (isAdmin || userRole === 'inspector') {
    columns.push({
      key: 'actions',
      headerAr: 'إجراءات',
      render: (point) => {
        // The assigned inspector may open the modal to change the status
        // manually; everything else in it stays admin-only (disabled).
        const canEdit =
          isAdmin ||
          (currentUserId != null && point.assignedInspectorId === currentUserId);
        return (
          <span style={{ display: 'inline-flex', gap: '6px' }}>
            {canEdit && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={point.isLocked}
                onClick={() => {
                  setForm({
                    code: point.code,
                    titleAr: point.titleAr,
                    descriptionAr: point.descriptionAr ?? '',
                    buildingId: point.buildingId,
                    systemId: point.systemId,
                    assignedInspectorId: point.assignedInspectorId ?? '',
                    responsibleVendorId: point.responsibleVendorId ?? '',
                    status: point.status,
                    handoverStatus: point.handoverStatus ?? '',
                    readinessStatus: point.readinessStatus ?? '',
                    operationStatus: point.operationStatus ?? '',
                  });
                  setEditTarget(point);
                }}
              >
                تعديل
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={point.isLocked}
                onClick={() => void toggleArchive(point)}
              >
                {point.isArchived ? 'إلغاء الأرشفة' : 'أرشفة'}
              </button>
            )}
          </span>
        );
      },
    });
  }

  const inspectors = refs.directory.filter((entry) => entry.role === 'inspector');

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
        <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: 0 }}>نقاط الاستلام</h2>
        {isAdmin && (
          <span style={{ display: 'inline-flex', gap: '8px', flexWrap: 'wrap' }}>
            <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>
              استيراد من Excel
              <input
                type="file"
                accept=".xlsx"
                hidden
                onChange={(e) => void handleImport(e.target.files?.[0] ?? null)}
              />
            </label>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setForm({
                  code: '',
                  titleAr: '',
                  descriptionAr: '',
                  buildingId: '',
                  systemId: '',
                  assignedInspectorId: '',
                  responsibleVendorId: '',
                  status: 'pending',
                  handoverStatus: '',
                  readinessStatus: '',
                  operationStatus: '',
                });
                setCreateOpen(true);
              }}
            >
              نقطة استلام جديدة
            </button>
          </span>
        )}
      </div>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <select aria-label="تصفية بالمبنى" style={{ ...inputStyle, width: 'auto' }} value={filters.buildingId} onChange={(e) => setFilters({ ...filters, buildingId: e.target.value })}>
          <option value="">كل المباني</option>
          {refs.buildings.map((b) => (
            <option key={b.id} value={b.id}>{b.nameAr}</option>
          ))}
        </select>
        <select aria-label="تصفية بالنظام" style={{ ...inputStyle, width: 'auto' }} value={filters.systemId} onChange={(e) => setFilters({ ...filters, systemId: e.target.value })}>
          <option value="">كل الأنظمة</option>
          {refs.systems.map((s) => (
            <option key={s.id} value={s.id}>{s.nameAr}</option>
          ))}
        </select>
        <select aria-label="تصفية بالحالة" style={{ ...inputStyle, width: 'auto' }} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
          <option value="">كل الحالات</option>
          {(Object.keys(INSPECTION_STATUS_BADGES) as InspectionStatus[]).map((status) => (
            <option key={status} value={status}>{INSPECTION_STATUS_BADGES[status].labelAr}</option>
          ))}
        </select>
        <select aria-label="تصفية بحالة الاستلام" style={{ ...inputStyle, width: 'auto' }} value={filters.handoverStatus} onChange={(e) => setFilters({ ...filters, handoverStatus: e.target.value })}>
          <option value="">كل حالات الاستلام</option>
          {(Object.keys(POINT_HANDOVER_STATUS_BADGES) as PointHandoverStatus[]).map((status) => (
            <option key={status} value={status}>{POINT_HANDOVER_STATUS_BADGES[status].labelAr}</option>
          ))}
        </select>
        <select aria-label="تصفية بالجاهزية" style={{ ...inputStyle, width: 'auto' }} value={filters.readinessStatus} onChange={(e) => setFilters({ ...filters, readinessStatus: e.target.value })}>
          <option value="">كل الجاهزية</option>
          {(Object.keys(POINT_READINESS_STATUS_BADGES) as PointReadinessStatus[]).map((status) => (
            <option key={status} value={status}>{POINT_READINESS_STATUS_BADGES[status].labelAr}</option>
          ))}
        </select>
        <select aria-label="تصفية بحالة التشغيل" style={{ ...inputStyle, width: 'auto' }} value={filters.operationStatus} onChange={(e) => setFilters({ ...filters, operationStatus: e.target.value })}>
          <option value="">كل حالات التشغيل</option>
          {(Object.keys(POINT_OPERATION_STATUS_BADGES) as PointOperationStatus[]).map((status) => (
            <option key={status} value={status}>{POINT_OPERATION_STATUS_BADGES[status].labelAr}</option>
          ))}
        </select>
      </div>
      {importSummary != null && <div className="card">{importSummary}</div>}
      {error != null && <div className="card" style={{ color: 'var(--color-danger-fg)' }}>{error}</div>}
      <UpdatingIndicator visible={refreshing} />
      {initialLoading ? (
        <TableSkeleton />
      ) : (
        <DataTableOrCards
          rows={points}
          columns={columns}
          getRowKey={(point) => point.id ?? point.code}
          cardTitle={(point) => point.titleAr}
        />
      )}

      <ModalOrSheet open={createOpen || editTarget != null} onClose={() => { setCreateOpen(false); setEditTarget(null); }} titleAr={editTarget != null ? 'تعديل نقطة الاستلام' : 'نقطة استلام جديدة'}>
        <form
          onSubmit={(event) => void (editTarget != null ? submitEdit(event) : submitCreate(event))}
          style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          {editTarget == null && (
            <div>
              <label style={labelStyle} htmlFor="point-code">كود النقطة *</label>
              <input id="point-code" required style={inputStyle} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="HP-G-ACS-001" />
            </div>
          )}
          <div>
            <label style={labelStyle} htmlFor="point-title">العنوان *</label>
            <input id="point-title" required disabled={!isAdmin} style={inputStyle} value={form.titleAr} onChange={(e) => setForm({ ...form, titleAr: e.target.value })} />
          </div>
          <div>
            <label style={labelStyle} htmlFor="point-desc">الوصف</label>
            <textarea id="point-desc" rows={2} disabled={!isAdmin} style={inputStyle} value={form.descriptionAr} onChange={(e) => setForm({ ...form, descriptionAr: e.target.value })} />
          </div>
          {editTarget != null && (
            <div>
              <label style={labelStyle} htmlFor="point-status">حالة النقطة</label>
              <select
                id="point-status"
                style={inputStyle}
                disabled={editTarget.isLocked}
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as InspectionStatus })}
              >
                {(Object.keys(INSPECTION_STATUS_BADGES) as InspectionStatus[]).map((status) => (
                  <option key={status} value={status}>{INSPECTION_STATUS_BADGES[status].labelAr}</option>
                ))}
              </select>
              {editTarget.isLocked && (
                <p style={{ margin: '6px 0 0', fontSize: '13px', color: 'var(--color-text-secondary)' }}>
                  هذه النقطة مقفلة باعتماد نهائي — لا يمكن تغيير حالتها.
                </p>
              )}
            </div>
          )}
          <div className="modal-grid">
            <div>
              <label style={labelStyle} htmlFor="point-handover-status">حالة الاستلام</label>
              <select id="point-handover-status" disabled={!isAdmin} style={inputStyle} value={form.handoverStatus} onChange={(e) => setForm({ ...form, handoverStatus: e.target.value })}>
                <option value="">غير محددة</option>
                {(Object.keys(POINT_HANDOVER_STATUS_BADGES) as PointHandoverStatus[]).map((status) => (
                  <option key={status} value={status}>{POINT_HANDOVER_STATUS_BADGES[status].labelAr}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle} htmlFor="point-readiness-status">الجاهزية</label>
              <select id="point-readiness-status" disabled={!isAdmin} style={inputStyle} value={form.readinessStatus} onChange={(e) => setForm({ ...form, readinessStatus: e.target.value })}>
                <option value="">غير محددة</option>
                {(Object.keys(POINT_READINESS_STATUS_BADGES) as PointReadinessStatus[]).map((status) => (
                  <option key={status} value={status}>{POINT_READINESS_STATUS_BADGES[status].labelAr}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle} htmlFor="point-operation-status">حالة التشغيل</label>
              <select id="point-operation-status" disabled={!isAdmin} style={inputStyle} value={form.operationStatus} onChange={(e) => setForm({ ...form, operationStatus: e.target.value })}>
                <option value="">غير محددة</option>
                {(Object.keys(POINT_OPERATION_STATUS_BADGES) as PointOperationStatus[]).map((status) => (
                  <option key={status} value={status}>{POINT_OPERATION_STATUS_BADGES[status].labelAr}</option>
                ))}
              </select>
            </div>
          </div>
          {editTarget == null && (
            <div className="modal-grid">
              <div>
                <label style={labelStyle} htmlFor="point-building">المبنى *</label>
                <select id="point-building" required style={inputStyle} value={form.buildingId} onChange={(e) => setForm({ ...form, buildingId: e.target.value })}>
                  <option value="">اختر المبنى</option>
                  {refs.buildings.map((b) => (
                    <option key={b.id} value={b.id}>{b.nameAr}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={labelStyle} htmlFor="point-system">النظام *</label>
                <select id="point-system" required style={inputStyle} value={form.systemId} onChange={(e) => setForm({ ...form, systemId: e.target.value })}>
                  <option value="">اختر النظام</option>
                  {refs.systems.map((s) => (
                    <option key={s.id} value={s.id}>{s.nameAr}</option>
                  ))}
                </select>
              </div>
            </div>
          )}
          <div className="modal-grid">
            <div>
              <label style={labelStyle} htmlFor="point-inspector">المهندس المعيّن</label>
              <select id="point-inspector" disabled={!isAdmin} style={inputStyle} value={form.assignedInspectorId} onChange={(e) => setForm({ ...form, assignedInspectorId: e.target.value })}>
                <option value="">بدون تعيين</option>
                {inspectors.map((entry) => (
                  <option key={entry.id} value={entry.id}>{entry.fullNameAr}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle} htmlFor="point-vendor">المقاول المسؤول</label>
              <select id="point-vendor" disabled={!isAdmin} style={inputStyle} value={form.responsibleVendorId} onChange={(e) => setForm({ ...form, responsibleVendorId: e.target.value })}>
                <option value="">بدون تحديد</option>
                {refs.vendors.map((vendor) => (
                  <option key={vendor.id} value={vendor.id}>{vendor.name}</option>
                ))}
              </select>
            </div>
          </div>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {editTarget != null ? 'حفظ التعديلات' : 'إنشاء النقطة'}
          </button>
        </form>
      </ModalOrSheet>
    </section>
  );
}

// ---------------------------------------------------------------------------
// «فحصي» tab — one-thumb offline-first field inspection (DESIGN.md §10.5)
// ---------------------------------------------------------------------------

const RESULT_OPTIONS: { result: InspectionStatus; labelAr: string; colors: { background: string; text: string; border: string } }[] = [
  { result: 'passed', labelAr: 'ناجح', colors: { background: '#dcfce7', text: '#14532d', border: '#86efac' } },
  { result: 'blocked', labelAr: 'معوق', colors: { background: '#fee2e2', text: '#7f1d1d', border: '#fca5a5' } },
  { result: 'not_testable', labelAr: 'غير قابل للفحص', colors: { background: '#fef3c7', text: '#78350f', border: '#fcd34d' } },
];

function SegmentedResultButtons({
  value,
  onChange,
  options,
  ariaLabel,
}: {
  value: string | null;
  onChange: (result: string) => void;
  options: { result: string; labelAr: string; colors: { background: string; text: string; border: string } }[];
  ariaLabel: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} style={{ display: 'flex', gap: '8px' }}>
      {options.map((option) => {
        const selected = value === option.result;
        return (
          <button
            key={option.result}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option.result)}
            style={{
              flex: 1,
              minHeight: '52px',
              borderRadius: '12px',
              border: `2px solid ${option.colors.border}`,
              background: selected ? option.colors.background : '#ffffff',
              color: option.colors.text,
              fontFamily: 'inherit',
              fontSize: '15px',
              fontWeight: 700,
              cursor: 'pointer',
              boxShadow: selected ? `inset 0 0 0 1px ${option.colors.border}` : 'none',
            }}
          >
            {option.labelAr}
          </button>
        );
      })}
    </div>
  );
}

function PhotoPicker({
  files,
  onChange,
  required,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  required?: boolean;
}) {
  return (
    <div>
      <span style={labelStyle}>
        صور الإثبات {required === true ? '*' : '(اختياري)'}
      </span>
      <input
        type="file"
        accept="image/*"
        multiple
        aria-label="صور الإثبات"
        onChange={(e) => onChange(Array.from(e.target.files ?? []))}
        style={{ ...inputStyle, padding: '9px 14px' }}
      />
      {files.length > 0 && (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
          {files.map((file) => (
            <span key={`${file.name}-${file.size}`} style={{ fontSize: '12px', background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: '9999px', padding: '2px 10px' }}>
              {file.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

interface InspectTabProps {
  refs: ReferenceData;
  buildingName: (id: string) => string;
  systemName: (id: string) => string;
}

function InspectTab({ refs, buildingName, systemName }: InspectTabProps) {
  const { user } = useAuth();
  const { syncNow } = useOfflineSync();
  const [points, setPoints] = useState<HandoverPointListItem[]>([]);
  const [queuedPointIds, setQueuedPointIds] = useState<ReadonlySet<string>>(new Set());
  const [queuedObstacleIds, setQueuedObstacleIds] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const { initialLoading, refreshing, run } = useLoadState();
  const [fromCache, setFromCache] = useState(false);
  const hasLivePointsRef = useRef(false);

  // Latest refs via a ref so `load` stays stable: depending on
  // buildingName/refs.systems refired the points fetch when reference
  // data arrived after mount (duplicate request, second-pass audit).
  const refsRef = useRef(refs);
  refsRef.current = refs;
  const buildingNameRef = useRef(buildingName);
  buildingNameRef.current = buildingName;

  const refreshQueueState = useCallback(async () => {
    const rows = await offlineDb.offlineInspectionQueue.toArray();
    setQueuedPointIds(new Set(rows.filter((r) => r.operationType === 'inspection').map((r) => r.handoverPointId)));
    setQueuedObstacleIds(
      new Set(rows.map((r) => r.targetObstacleId).filter((id): id is string => id != null)),
    );
  }, []);

  const load = useCallback(async () => {
    // Queue state is independent of the points fetch — read it in parallel
    // instead of after the network/cache path settles.
    const queueRefresh = refreshQueueState();
    try {
      const response = await apiGet<{ points: HandoverPointListItem[] }>('/handover-points?mine=true');
      setPoints(response.points);
      hasLivePointsRef.current = true;
      setFromCache(false);
      setError(null);
      // Refresh the offline cache so the next offline session sees the same
      // list (data-model.md §3 assignedPointsCache).
      const cacheRows: AssignedPointCacheRow[] = response.points.map((point) => ({
        id: point.id ?? '',
        code: point.code,
        buildingId: point.buildingId,
        floorId: point.floorId ?? '',
        spaceId: point.spaceId ?? '',
        systemId: point.systemId,
        buildingNameAr: buildingNameRef.current(point.buildingId),
        floorLabelAr: '',
        spaceCode: '',
        systemShortToken: refsRef.current.systems.find((s) => s.id === point.systemId)?.shortToken ?? '',
        titleAr: point.titleAr,
        status: point.status,
        revision: point.revision,
        linkedObstacles: point.activeObstacles,
        cachedAt: new Date().toISOString(),
      }));
      await offlineDb.assignedPointsCache.clear();
      if (cacheRows.length > 0) await offlineDb.assignedPointsCache.bulkAdd(cacheRows);
    } catch {
      // A reload aborted by navigation (or a transient failure) must not
      // replace live data already on screen with the device cache.
      if (hasLivePointsRef.current) return;
      const cached = await offlineDb.assignedPointsCache.toArray();
      if (cached.length > 0) {
        setPoints(
          cached.map((row) => ({
            id: row.id,
            code: row.code ?? row.id,
            buildingId: row.buildingId,
            floorId: row.floorId === '' ? undefined : row.floorId,
            spaceId: row.spaceId === '' ? undefined : row.spaceId,
            systemId: row.systemId,
            titleAr: row.titleAr,
            descriptionAr: '',
            status: row.status as InspectionStatus,
            revision: row.revision,
            isLocked: false,
            activeObstacles: (row.linkedObstacles as ActiveObstacleSummary[] | undefined) ?? [],
          })),
        );
        setFromCache(true);
        setError(null);
      } else {
        setError('تعذر تحميل نقاط الفحص — لا توجد نسخة محفوظة على الجهاز');
      }
    }
    await queueRefresh;
  }, [refreshQueueState]);

  useEffect(() => {
    void run(load);
    const handleQueueChanged = () => {
      void refreshQueueState();
      if (navigator.onLine) void run(load);
    };
    window.addEventListener(OFFLINE_QUEUE_CHANGED_EVENT, handleQueueChanged);
    return () => window.removeEventListener(OFFLINE_QUEUE_CHANGED_EVENT, handleQueueChanged);
  }, [load, refreshQueueState, run]);

  const grouped = useMemo(() => {
    const groups = new Map<string, HandoverPointListItem[]>();
    for (const point of points) {
      const list = groups.get(point.buildingId) ?? [];
      list.push(point);
      groups.set(point.buildingId, list);
    }
    return [...groups.entries()];
  }, [points]);

  const canRetest = useCallback(
    (point: HandoverPointListItem) =>
      user?.role === 'admin' || (user != null && point.assignedInspectorId === user.id),
    [user],
  );

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div>
        <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '0 0 4px' }}>فحصي — نقاطي المعيّنة</h2>
        <p style={{ color: 'var(--color-text-secondary)', margin: 0, fontSize: '13px' }}>
          سجّل النتيجة بإبهام واحد؛ تُحفظ على الجهاز فوراً وتُزامَن عند عودة الاتصال.
          {fromCache && ' — تعرض الآن النسخة المحفوظة على الجهاز (دون اتصال).'}
        </p>
      </div>
      {error != null && <div className="card" style={{ color: 'var(--color-danger-fg)' }}>{error}</div>}
      <UpdatingIndicator visible={refreshing} />
      {initialLoading && points.length === 0 ? (
        <TableSkeleton />
      ) : (
        points.length === 0 &&
        error == null && <div className="card">لا توجد نقاط معيّنة لك حالياً.</div>
      )}
      {grouped.map(([buildingId, buildingPoints]) => (
        <div key={buildingId} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <h3 className="type-h3" style={{ color: 'var(--color-text-primary)', margin: '6px 0 0' }}>
            {buildingName(buildingId)}
          </h3>
          {buildingPoints.map((point) => (
            <InspectPointCard
              key={point.id ?? point.code}
              point={point}
              refs={refs}
              systemName={systemName}
              isQueued={queuedPointIds.has(point.id ?? '')}
              queuedObstacleIds={queuedObstacleIds}
              canRetest={canRetest(point)}
              onSaved={() => {
                void refreshQueueState();
                syncNow();
              }}
            />
          ))}
        </div>
      ))}
    </section>
  );
}

function InspectPointCard({
  point,
  refs,
  systemName,
  isQueued,
  queuedObstacleIds,
  canRetest,
  onSaved,
}: {
  point: HandoverPointListItem;
  refs: ReferenceData;
  systemName: (id: string) => string;
  isQueued: boolean;
  queuedObstacleIds: ReadonlySet<string>;
  canRetest: boolean;
  onSaved: () => void;
}) {
  const [result, setResult] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const [obstacleForm, setObstacleForm] = useState({
    categoryAr: '',
    descriptionAr: '',
    severity: 'high' as ObstacleSeverity,
    responsibleVendorId: '',
    targetDeadline: '',
  });
  const [retestTarget, setRetestTarget] = useState<ActiveObstacleSummary | null>(null);
  const [retestResult, setRetestResult] = useState<string | null>(null);
  const [retestNotes, setRetestNotes] = useState('');
  const [retestPhotos, setRetestPhotos] = useState<File[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const pointId = point.id ?? '';
  const captureDisabled = isQueued || point.isLocked;

  const saveInspection = async () => {
    if (result == null) return;
    if (result === 'blocked') {
      if (obstacleForm.categoryAr.trim() === '' || obstacleForm.descriptionAr.trim() === '') {
        setFormError('نوع المعوق ووصفه إلزاميان عند اختيار «معوق»');
        return;
      }
      if (photos.length === 0) {
        setFormError('صورة إثبات واحدة على الأقل إلزامية عند اختيار «معوق» — لا يُحفظ الفحص بدونها');
        return;
      }
    }
    setSaving(true);
    try {
      await enqueueOfflineOperation({
        operationType: 'inspection',
        handoverPointId: pointId,
        baseRevision: point.revision,
        result,
        notes: notes.trim() === '' ? undefined : notes.trim(),
        obstaclePayload:
          result === 'blocked'
            ? {
                categoryAr: obstacleForm.categoryAr.trim(),
                descriptionAr: obstacleForm.descriptionAr.trim(),
                severity: obstacleForm.severity,
                responsibleVendorId:
                  obstacleForm.responsibleVendorId === ''
                    ? point.responsibleVendorId
                    : obstacleForm.responsibleVendorId,
                targetDeadline:
                  obstacleForm.targetDeadline === '' ? undefined : obstacleForm.targetDeadline,
              }
            : undefined,
        photos: photos.map((file) => ({ clientPhotoId: crypto.randomUUID(), file })),
      });
      pushOfflineToast('حُفظ الفحص على الجهاز وسيُزامَن تلقائياً', 'standard');
      setResult(null);
      setNotes('');
      setPhotos([]);
      setFormError(null);
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  const saveRetest = async () => {
    if (retestTarget == null || retestResult == null) return;
    if (retestNotes.trim() === '') {
      setFormError('ملاحظات إعادة الفحص إلزامية');
      return;
    }
    setSaving(true);
    try {
      await enqueueOfflineOperation({
        operationType: 'obstacle_retest',
        handoverPointId: pointId,
        targetObstacleId: retestTarget.id,
        baseRevision: point.revision,
        result: retestResult,
        resolutionNotes: retestNotes.trim(),
        photos: retestPhotos.map((file) => ({ clientPhotoId: crypto.randomUUID(), file })),
      });
      pushOfflineToast('حُفظت إعادة الفحص على الجهاز وستُزامَن تلقائياً', 'standard');
      setRetestTarget(null);
      setRetestResult(null);
      setRetestNotes('');
      setRetestPhotos([]);
      setFormError(null);
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <article className="card" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <BidiLtr>
              <span style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>{point.code}</span>
            </BidiLtr>
            <StatusBadge spec={INSPECTION_STATUS_BADGES[point.status]} />
            {isQueued && (
              <span style={{ fontSize: '12px', fontWeight: 700, background: '#fef3c7', color: '#78350f', border: '1px solid #fcd34d', borderRadius: '9999px', padding: '2px 10px' }}>
                بانتظار المزامنة
              </span>
            )}
            {point.isLocked && (
              <span style={{ fontSize: '12px', fontWeight: 700 }}>مقفلة باعتماد نهائي</span>
            )}
          </div>
          <div style={{ fontWeight: 600, color: 'var(--color-text-primary)', marginTop: '4px' }}>{point.titleAr}</div>
          <div style={{ color: 'var(--color-text-secondary)', fontSize: '13px' }}>
            {systemName(point.systemId)}
            {point.descriptionAr != null && point.descriptionAr !== '' ? ` — ${point.descriptionAr}` : ''}
          </div>
        </div>
      </div>

      {point.activeObstacles.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {point.activeObstacles.map((obstacle) => (
            <div
              key={obstacle.id ?? obstacle.code}
              style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center', flexWrap: 'wrap', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: '10px', padding: '8px 12px' }}
            >
              <span style={{ fontSize: '13px' }}>
                <BidiLtr>{obstacle.code}</BidiLtr> — {obstacle.categoryAr}
              </span>
              {canRetest && !point.isLocked && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={queuedObstacleIds.has(obstacle.id ?? '')}
                  onClick={() => setRetestTarget(retestTarget?.id === obstacle.id ? null : obstacle)}
                >
                  {queuedObstacleIds.has(obstacle.id ?? '') ? 'إعادة الفحص بانتظار المزامنة' : 'إعادة فحص'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {retestTarget != null && (
        <div style={{ border: '1px solid var(--color-border)', borderRadius: '12px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <strong>إعادة فحص المعوق <BidiLtr>{retestTarget.code}</BidiLtr></strong>
          <SegmentedResultButtons
            ariaLabel="نتيجة إعادة الفحص"
            value={retestResult}
            onChange={setRetestResult}
            options={[
              { result: 'passed', labelAr: 'ناجح — أُصلح', colors: { background: '#dcfce7', text: '#14532d', border: '#86efac' } },
              { result: 'blocked', labelAr: 'ما زال معوقاً', colors: { background: '#fee2e2', text: '#7f1d1d', border: '#fca5a5' } },
            ]}
          />
          <div>
            <label style={labelStyle}>ملاحظات إعادة الفحص *</label>
            <textarea rows={2} style={inputStyle} value={retestNotes} onChange={(e) => setRetestNotes(e.target.value)} />
          </div>
          <PhotoPicker files={retestPhotos} onChange={setRetestPhotos} />
          <button type="button" className="btn btn-primary" disabled={saving || retestResult == null} onClick={() => void saveRetest()}>
            حفظ إعادة الفحص
          </button>
        </div>
      )}

      {!captureDisabled && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <SegmentedResultButtons
            ariaLabel={`نتيجة فحص ${point.code}`}
            value={result}
            onChange={setResult}
            options={RESULT_OPTIONS}
          />
          {result === 'blocked' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', border: '1px solid #fca5a5', background: '#fef2f2', borderRadius: '12px', padding: '12px' }}>
              <div>
                <label style={labelStyle}>نوع المعوق *</label>
                <input
                  style={inputStyle}
                  list="obstacle-category-suggestions"
                  value={obstacleForm.categoryAr}
                  onChange={(e) => setObstacleForm({ ...obstacleForm, categoryAr: e.target.value })}
                  placeholder="مثال: أبواب إلكترونية غير مفعلة"
                />
                <datalist id="obstacle-category-suggestions">
                  {OBSTACLE_CATEGORY_SUGGESTIONS.map((category) => (
                    <option key={category} value={category} />
                  ))}
                </datalist>
              </div>
              <div>
                <label style={labelStyle}>وصف المعوق *</label>
                <textarea rows={2} style={inputStyle} value={obstacleForm.descriptionAr} onChange={(e) => setObstacleForm({ ...obstacleForm, descriptionAr: e.target.value })} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={labelStyle}>الشدة</label>
                  <select style={inputStyle} value={obstacleForm.severity} onChange={(e) => setObstacleForm({ ...obstacleForm, severity: e.target.value as ObstacleSeverity })}>
                    {(Object.keys(OBSTACLE_SEVERITY_BADGES) as ObstacleSeverity[]).map((severity) => (
                      <option key={severity} value={severity}>{OBSTACLE_SEVERITY_BADGES[severity].labelAr}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={labelStyle}>الموعد المستهدف للإصلاح</label>
                  <input type="date" style={inputStyle} value={obstacleForm.targetDeadline} onChange={(e) => setObstacleForm({ ...obstacleForm, targetDeadline: e.target.value })} />
                </div>
              </div>
              <div>
                <label style={labelStyle}>المقاول المسؤول</label>
                <select style={inputStyle} value={obstacleForm.responsibleVendorId} onChange={(e) => setObstacleForm({ ...obstacleForm, responsibleVendorId: e.target.value })}>
                  <option value="">مقاول النقطة الافتراضي</option>
                  {refs.vendors.map((vendor) => (
                    <option key={vendor.id} value={vendor.id}>{vendor.name}</option>
                  ))}
                </select>
              </div>
            </div>
          )}
          {result != null && (
            <>
              <div>
                <label style={labelStyle}>ملاحظات الفحص</label>
                <textarea rows={2} style={inputStyle} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>
              <PhotoPicker files={photos} onChange={setPhotos} required={result === 'blocked'} />
              {formError != null && (
                <p style={{ margin: 0, color: 'var(--color-danger-fg)', fontWeight: 600 }}>{formError}</p>
              )}
              <button type="button" className="btn btn-primary" style={{ minHeight: '52px' }} disabled={saving} onClick={() => void saveInspection()}>
                حفظ الفحص
              </button>
            </>
          )}
        </div>
      )}
      {point.status === 'blocked' && !captureDisabled && result == null && (
        <p style={{ margin: 0, fontSize: '13px', color: 'var(--color-text-secondary)' }}>
          النقطة «معوق» حالياً — تسجيل «ناجح» جديد لن يستبدل المعوقات النشطة؛ أعد فحص كل معوق من زره بالأعلى.
        </p>
      )}
    </article>
  );
}
