import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import {
  EQUIPMENT_STATUS_BADGES,
  INSPECTION_STATUS_BADGES,
  SPACE_TYPE_LABELS_AR,
  type BuildingListItem,
  type CreateCustomMarkerRequest,
  type EngineeringDocumentView,
  type Floor,
  type FloorPlanDetail,
  type FloorPlanView,
  type PlanMarker,
  type PlanMarkerUpdate,
} from 'shared';
import FloorPlanViewer from '../components/maps/FloorPlanViewer.js';
import BidiLtr from '../components/ui/BidiLtr.js';
import FileUploadZone from '../components/ui/FileUploadZone.js';
import { TableSkeleton, UpdatingIndicator } from '../components/ui/LoadingSkeleton.js';
import ModalOrSheet from '../components/ui/ModalOrSheet.js';
import StatusBadge from '../components/ui/StatusBadge.js';
import {
  ApiError,
  apiDelete,
  apiDownload,
  apiGet,
  apiPatch,
  apiPost,
  apiPostForm,
  saveDownloadedFile,
} from '../lib/api-client.js';
import { useAuth } from '../lib/auth-context.js';
import { canMutateRecords } from '../lib/permissions.js';
import { getBuildings, getFloors } from '../lib/reference-data.js';
import { useLoadState } from '../lib/use-load-state.js';

// T050 — Maps & Documents hub: plan switcher + revision upload + nudge mode
// around FloorPlanViewer, and the versioned Engineering Documents Hub with
// category/building/system filters and authenticated downloads only.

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

const DOC_TYPE_LABELS_AR: Record<EngineeringDocumentView['docType'], string> = {
  as_built: 'مخططات As-Built',
  cad_dwg: 'رسومات CAD',
  manual_cert: 'كتيبات وشهادات',
  cable_test_otdr_fluke: 'تقارير فحص الكابلات OTDR/Fluke',
  license: 'تراخيص',
  handover_protocol: 'محاضر استلام موقعة',
};

const BADGE_TINTS: Record<EngineeringDocumentView['fileBadge'], { background: string; color: string; border: string }> = {
  PDF: { background: 'var(--color-danger-bg)', color: 'var(--color-danger-fg)', border: 'var(--color-danger-border)' },
  DWG: { background: 'var(--color-info-bg)', color: 'var(--color-info-fg)', border: 'var(--color-info-border)' },
  DXF: { background: 'var(--color-info-bg)', color: 'var(--color-info-fg)', border: 'var(--color-info-border)' },
  XLSX: { background: 'var(--color-success-bg)', color: 'var(--color-success-fg)', border: 'var(--color-success-border)' },
  OTHER: { background: 'var(--color-neutral-bg)', color: 'var(--color-neutral-fg)', border: 'var(--color-neutral-border)' },
};

function formatBytes(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} بايت`;
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} ك.ب`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} م.ب`;
}

function errorMessage(err: unknown): string {
  return err instanceof ApiError ? err.message : 'حدث خطأ غير متوقع، حاول مرة أخرى';
}

export default function MapsAndDocumentsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canEdit = user != null && canMutateRecords(user.role);

  const [plans, setPlans] = useState<FloorPlanView[]>([]);
  const [buildings, setBuildings] = useState<BuildingListItem[]>([]);
  const [planBuildingFilter, setPlanBuildingFilter] = useState('');
  const [planFloorFilter, setPlanFloorFilter] = useState('');
  const [filterFloors, setFilterFloors] = useState<Floor[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [planDetail, setPlanDetail] = useState<FloorPlanDetail | null>(null);
  const [nudgeMode, setNudgeMode] = useState(false);
  const [customLabel, setCustomLabel] = useState('');
  const [armedLabel, setArmedLabel] = useState<string | null>(null);
  const [selectedMarker, setSelectedMarker] = useState<PlanMarker | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showPlanUpload, setShowPlanUpload] = useState(false);
  const [planVersionTarget, setPlanVersionTarget] = useState<FloorPlanView | null>(null);

  const [documents, setDocuments] = useState<EngineeringDocumentView[]>([]);
  const [docSearch, setDocSearch] = useState('');
  const [docTypeFilter, setDocTypeFilter] = useState('');
  const [docBuildingFilter, setDocBuildingFilter] = useState('');
  const [docSystemFilter, setDocSystemFilter] = useState('');
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [showDocUpload, setShowDocUpload] = useState(false);
  const [docVersionTarget, setDocVersionTarget] = useState<EngineeringDocumentView | null>(null);

  // Separate load states per section: plans, documents and the plan-detail
  // sub-load settle independently, and one settling early must not let the
  // other's empty state flash before its first fetch resolves.
  const {
    initialLoading: plansInitialLoading,
    refreshing: plansRefreshing,
    run: runPlansLoad,
  } = useLoadState();
  const {
    initialLoading: documentsInitialLoading,
    refreshing: documentsRefreshing,
    run: runDocumentsLoad,
  } = useLoadState();
  const {
    initialLoading: planDetailInitialLoading,
    refreshing: planDetailRefreshing,
    run: runPlanDetailLoad,
  } = useLoadState();

  const loadPlans = useCallback(async () => {
    const loaded = await apiGet<FloorPlanView[]>('/floor-plans');
    setPlans(loaded);
    setSelectedPlanId((current) => current ?? loaded[0]?.id ?? null);
  }, []);

  const [debouncedDocSearch, setDebouncedDocSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedDocSearch(docSearch), 300);
    return () => clearTimeout(timer);
  }, [docSearch]);

  const loadDocuments = useCallback(async () => {
    const params = new URLSearchParams();
    if (debouncedDocSearch.trim() !== '') params.set('search', debouncedDocSearch.trim());
    if (docTypeFilter !== '') params.set('docType', docTypeFilter);
    if (docBuildingFilter !== '') params.set('buildingId', docBuildingFilter);
    if (docSystemFilter !== '') params.set('systemId', docSystemFilter);
    const query = params.toString();
    setDocuments(await apiGet<EngineeringDocumentView[]>(`/documents${query === '' ? '' : `?${query}`}`));
  }, [debouncedDocSearch, docTypeFilter, docBuildingFilter, docSystemFilter]);

  useEffect(() => {
    // Plans and buildings are independent — fetch in parallel (buildings via
    // the session reference cache) instead of one after the other.
    void (async () => {
      try {
        const [, loadedBuildings] = await Promise.all([runPlansLoad(loadPlans), getBuildings()]);
        setBuildings(loadedBuildings);
      } catch (err) {
        setPageError(errorMessage(err));
      }
    })();
  }, [loadPlans, runPlansLoad]);

  useEffect(() => {
    void runDocumentsLoad(loadDocuments).catch((err: unknown) => setPageError(errorMessage(err)));
  }, [loadDocuments, runDocumentsLoad]);

  useEffect(() => {
    if (planBuildingFilter === '') {
      setFilterFloors([]);
      setPlanFloorFilter('');
      return;
    }
    void getFloors(planBuildingFilter)
      .then(setFilterFloors)
      .catch(() => setFilterFloors([]));
  }, [planBuildingFilter]);

  const loadPlanDetail = useCallback(async (planId: string) => {
    setPlanDetail(await apiGet<FloorPlanDetail>(`/floor-plans/${planId}`));
  }, []);

  useEffect(() => {
    if (selectedPlanId == null) {
      setPlanDetail(null);
      return;
    }
    void runPlanDetailLoad(() => loadPlanDetail(selectedPlanId)).catch((err: unknown) =>
      setPageError(errorMessage(err)),
    );
  }, [selectedPlanId, loadPlanDetail, runPlanDetailLoad]);

  const visiblePlans = plans.filter(
    (plan) =>
      (planBuildingFilter === '' || plan.buildingId === planBuildingFilter) &&
      (planFloorFilter === '' || plan.floorId === planFloorFilter),
  );

  const selectedPlan = plans.find((plan) => plan.id === selectedPlanId) ?? null;

  const docSystemOptions = useMemo(() => {
    const options = new Map<string, string>();
    for (const document of documents) {
      if (document.systemId != null && document.systemShortToken != null) {
        options.set(document.systemId, document.systemShortToken);
      }
    }
    return [...options.entries()];
  }, [documents]);

  async function handleNudgeMarkers(updates: PlanMarkerUpdate[]) {
    if (selectedPlanId == null) return;
    try {
      setPlanDetail(await apiPatch<FloorPlanDetail>(`/floor-plans/${selectedPlanId}/markers`, { updates }));
      setNotice('تم حفظ مواقع العلامات');
    } catch (err) {
      setPageError(errorMessage(err));
    }
  }

  async function handlePlaceCustomMarker(input: CreateCustomMarkerRequest) {
    if (selectedPlanId == null) return;
    try {
      await apiPost(`/floor-plans/${selectedPlanId}/markers`, input);
      setArmedLabel(null);
      await runPlanDetailLoad(() => loadPlanDetail(selectedPlanId));
      setNotice('تمت إضافة العلامة المخصصة');
    } catch (err) {
      setPageError(errorMessage(err));
    }
  }

  async function handleDeleteCustomMarker(marker: PlanMarker & { kind: 'custom' }) {
    if (selectedPlanId == null) return;
    try {
      setPlanDetail(
        await apiDelete<FloorPlanDetail>(`/floor-plans/${selectedPlanId}/markers/${marker.markerId}`),
      );
      setSelectedMarker(null);
      setNotice('تم حذف العلامة المخصصة');
    } catch (err) {
      setPageError(errorMessage(err));
    }
  }

  async function handleDownload(fileId: string, fileName: string) {
    try {
      const blob = await apiDownload(`/files/${fileId}`);
      saveDownloadedFile(blob, fileName);
    } catch (err) {
      setPageError(errorMessage(err));
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', marginTop: '20px' }}>
      <div>
        <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', margin: '0 0 6px' }}>
          الخرائط والمستندات
        </h1>
        <p style={{ color: 'var(--color-text-secondary)', margin: 0, fontSize: '14px' }}>
          مخططات الحرم والمباني بعلامات مرتبطة بالفراغات والمعدات ونقاط الاستلام، ومستندات هندسية
          محفوظة النسخ لا تُستبدل أبداً.
        </p>
      </div>

      {pageError != null && (
        <div className="card" role="alert" style={{ borderColor: 'var(--color-danger-border)', color: 'var(--color-danger-fg)' }}>
          {pageError}
          <button type="button" className="btn btn-secondary" style={{ marginInlineStart: '12px' }} onClick={() => setPageError(null)}>
            إغلاق
          </button>
        </div>
      )}
      {notice != null && (
        <div className="card" role="status" style={{ borderColor: 'var(--color-success-border)', color: 'var(--color-success-fg)' }}>
          {notice}
          <button type="button" className="btn btn-secondary" style={{ marginInlineStart: '12px' }} onClick={() => setNotice(null)}>
            إغلاق
          </button>
        </div>
      )}

      <section className="card" aria-label="عارض المخططات">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-end', marginBottom: '14px' }}>
          <div style={{ minWidth: '180px', flex: '1 1 180px' }}>
            <label style={labelStyle} htmlFor="plan-select">المخطط</label>
            <select
              id="plan-select"
              style={inputStyle}
              value={selectedPlanId ?? ''}
              onChange={(event) => setSelectedPlanId(event.target.value || null)}
            >
              {!plansInitialLoading && visiblePlans.length === 0 && (
                <option value="">لا توجد مخططات مطابقة</option>
              )}
              {visiblePlans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.titleAr} — نسخة {plan.currentVersion}
                </option>
              ))}
            </select>
          </div>
          <div style={{ minWidth: '150px', flex: '1 1 150px' }}>
            <label style={labelStyle} htmlFor="plan-building-filter">المبنى</label>
            <select
              id="plan-building-filter"
              style={inputStyle}
              value={planBuildingFilter}
              onChange={(event) => setPlanBuildingFilter(event.target.value)}
            >
              <option value="">كل المباني</option>
              {buildings.map((building) => (
                <option key={building.id} value={building.id}>
                  {building.nameAr}
                </option>
              ))}
            </select>
          </div>
          <div style={{ minWidth: '150px', flex: '1 1 150px' }}>
            <label style={labelStyle} htmlFor="plan-floor-filter">الدور</label>
            <select
              id="plan-floor-filter"
              style={inputStyle}
              value={planFloorFilter}
              onChange={(event) => setPlanFloorFilter(event.target.value)}
              disabled={filterFloors.length === 0}
            >
              <option value="">كل الأدوار</option>
              {filterFloors.map((floor) => (
                <option key={floor.id} value={floor.id}>
                  {floor.labelAr}
                </option>
              ))}
            </select>
          </div>
          {canEdit && (
            <>
              <button type="button" className="btn btn-primary" onClick={() => setShowPlanUpload(true)}>
                رفع مخطط جديد
              </button>
              {selectedPlan != null && (
                <button type="button" className="btn btn-secondary" onClick={() => setPlanVersionTarget(selectedPlan)}>
                  رفع نسخة محدثة
                </button>
              )}
            </>
          )}
        </div>

        {canEdit && planDetail != null && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-end', marginBottom: '14px' }}>
            <button
              type="button"
              className={nudgeMode ? 'btn btn-primary' : 'btn btn-secondary'}
              aria-pressed={nudgeMode}
              onClick={() => {
                setNudgeMode((current) => !current);
                setArmedLabel(null);
              }}
            >
              وضع ضبط المواقع
            </button>
            {nudgeMode && (
              <>
                <div style={{ minWidth: '200px', flex: '1 1 200px', maxWidth: '320px' }}>
                  <label style={labelStyle} htmlFor="custom-marker-label">اسم علامة مخصصة جديدة</label>
                  <input
                    id="custom-marker-label"
                    style={inputStyle}
                    value={customLabel}
                    onChange={(event) => setCustomLabel(event.target.value)}
                    placeholder="مثال: لوحة التوزيع الرئيسية"
                  />
                </div>
                <button
                  type="button"
                  className={armedLabel != null ? 'btn btn-primary' : 'btn btn-secondary'}
                  disabled={customLabel.trim() === ''}
                  onClick={() => setArmedLabel(armedLabel == null ? customLabel.trim() : null)}
                >
                  {armedLabel == null ? 'تثبيت العلامة على المخطط' : 'اختر موضع العلامة على المخطط…'}
                </button>
              </>
            )}
            {nudgeMode && (
              <span style={{ fontSize: '13px', color: 'var(--color-text-muted)' }}>
                اسحب أي علامة لضبط موضعها — تُحفظ فور إفلاتها.
              </span>
            )}
          </div>
        )}

        <UpdatingIndicator visible={plansRefreshing || planDetailRefreshing} />
        {planDetail != null ? (
          <FloorPlanViewer
            plan={planDetail}
            nudgeMode={nudgeMode && canEdit}
            armedCustomLabel={nudgeMode && canEdit ? armedLabel : null}
            onSelectMarker={setSelectedMarker}
            onNudgeMarkers={handleNudgeMarkers}
            onPlaceCustomMarker={handlePlaceCustomMarker}
          />
        ) : plansInitialLoading || (selectedPlanId != null && planDetailInitialLoading) ? (
          <TableSkeleton rows={3} />
        ) : (
          <p style={{ color: 'var(--color-text-muted)', margin: 0 }}>
            {plans.length === 0 ? 'لا توجد مخططات مرفوعة بعد.' : 'اختر مخططاً لعرضه.'}
          </p>
        )}

        {planDetail != null && planDetail.versions.length > 0 && (
          <div style={{ marginTop: '14px' }}>
            <h3 className="type-h3" style={{ color: 'var(--color-text-primary)', margin: '0 0 8px' }}>
              نسخ المخطط
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {[...planDetail.versions].reverse().map((version) => (
                <div
                  key={version.version}
                  style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', fontSize: '13px' }}
                >
                  <span
                    style={{
                      border: '1px solid var(--color-border-strong)',
                      borderRadius: '9999px',
                      padding: '2px 10px',
                      fontWeight: 700,
                    }}
                  >
                    v{version.version}
                    {version.version === planDetail.currentVersion ? ' — الحالية' : ''}
                  </span>
                  <BidiLtr>{version.originalName}</BidiLtr>
                  <span style={{ color: 'var(--color-text-muted)' }}>{formatBytes(version.sizeBytes)}</span>
                  {version.notes != null && version.notes !== '' && <span>{version.notes}</span>}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => void handleDownload(version.fileId, version.originalName)}
                  >
                    تنزيل
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="card" aria-label="المستندات الهندسية">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', marginBottom: '14px' }}>
          <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: 0, flex: '1 1 auto' }}>
            المستندات الهندسية و As-Built
          </h2>
          {canEdit && (
            <button type="button" className="btn btn-primary" onClick={() => setShowDocUpload(true)}>
              رفع مستند جديد
            </button>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
          <div style={{ flex: '1 1 200px', minWidth: '180px' }}>
            <label style={labelStyle} htmlFor="doc-search">بحث بالاسم أو الكود</label>
            <input
              id="doc-search"
              style={inputStyle}
              value={docSearch}
              onChange={(event) => setDocSearch(event.target.value)}
              placeholder="ابحث في المستندات…"
            />
          </div>
          <div style={{ flex: '1 1 150px', minWidth: '140px' }}>
            <label style={labelStyle} htmlFor="doc-type-filter">النوع</label>
            <select id="doc-type-filter" style={inputStyle} value={docTypeFilter} onChange={(event) => setDocTypeFilter(event.target.value)}>
              <option value="">كل الأنواع</option>
              {Object.entries(DOC_TYPE_LABELS_AR).map(([value, labelAr]) => (
                <option key={value} value={value}>
                  {labelAr}
                </option>
              ))}
            </select>
          </div>
          <div style={{ flex: '1 1 150px', minWidth: '140px' }}>
            <label style={labelStyle} htmlFor="doc-building-filter">المبنى</label>
            <select id="doc-building-filter" style={inputStyle} value={docBuildingFilter} onChange={(event) => setDocBuildingFilter(event.target.value)}>
              <option value="">كل المباني</option>
              {buildings.map((building) => (
                <option key={building.id} value={building.id}>
                  {building.nameAr}
                </option>
              ))}
            </select>
          </div>
          <div style={{ flex: '1 1 130px', minWidth: '120px' }}>
            <label style={labelStyle} htmlFor="doc-system-filter">النظام</label>
            <select id="doc-system-filter" style={inputStyle} value={docSystemFilter} onChange={(event) => setDocSystemFilter(event.target.value)}>
              <option value="">كل الأنظمة</option>
              {docSystemOptions.map(([systemId, token]) => (
                <option key={systemId} value={systemId}>
                  {token}
                </option>
              ))}
            </select>
          </div>
        </div>

        <UpdatingIndicator visible={documentsRefreshing} />
        {documentsInitialLoading ? (
          <TableSkeleton />
        ) : documents.length === 0 ? (
          <p style={{ color: 'var(--color-text-muted)', margin: 0 }}>لا توجد مستندات مطابقة لعوامل التصفية.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {documents.map((document) => {
              const tint = BADGE_TINTS[document.fileBadge];
              const isExpanded = expandedDocId === document.id;
              return (
                <div
                  key={document.id}
                  style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '12px 14px' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <span
                      style={{
                        background: tint.background,
                        color: tint.color,
                        border: `1px solid ${tint.border}`,
                        borderRadius: 'var(--radius-sm)',
                        fontSize: '11px',
                        fontWeight: 800,
                        padding: '3px 8px',
                      }}
                    >
                      <span className="bidi-ltr">{document.fileBadge}</span>
                    </span>
                    <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                      <div style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>{document.titleAr}</div>
                      <div
                        style={{
                          fontSize: '12px',
                          color: 'var(--color-text-muted)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        <BidiLtr>{document.code}</BidiLtr>
                        {' · '}
                        {DOC_TYPE_LABELS_AR[document.docType]}
                        {document.buildingNameAr != null && <> · {document.buildingNameAr}</>}
                        {document.systemShortToken != null && (
                          <>
                            {' · '}
                            <BidiLtr>{document.systemShortToken}</BidiLtr>
                          </>
                        )}
                      </div>
                    </div>
                    <span
                      style={{
                        border: '1px solid var(--color-border-strong)',
                        borderRadius: '9999px',
                        padding: '2px 10px',
                        fontSize: '12px',
                        fontWeight: 700,
                      }}
                    >
                      v{document.currentVersion}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedDocId(isExpanded ? null : (document.id ?? null))}
                    >
                      سجل النسخ ({document.versions.length})
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() =>
                        void handleDownload(
                          document.currentFileId,
                          document.versions.find((version) => version.version === document.currentVersion)
                            ?.originalName ?? document.code,
                        )
                      }
                    >
                      تنزيل الحالية
                    </button>
                    {canEdit && (
                      <button type="button" className="btn btn-secondary" onClick={() => setDocVersionTarget(document)}>
                        رفع نسخة محدثة
                      </button>
                    )}
                  </div>
                  {isExpanded && (
                    <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {[...document.versions].reverse().map((version) => (
                        <div
                          key={version.version}
                          style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', fontSize: '13px' }}
                        >
                          <span style={{ fontWeight: 700 }}>v{version.version}</span>
                          <span
                            style={{
                              maxWidth: '260px',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            <BidiLtr>{version.originalName}</BidiLtr>
                          </span>
                          <span style={{ color: 'var(--color-text-muted)' }}>{formatBytes(version.sizeBytes)}</span>
                          <span style={{ color: 'var(--color-text-muted)' }}>
                            {new Date(version.uploadedAt).toLocaleDateString('ar-EG')}
                          </span>
                          {version.changeNote != null && version.changeNote !== '' && <span>{version.changeNote}</span>}
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => void handleDownload(version.fileId, version.originalName)}
                          >
                            تنزيل
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <MarkerSheet
        marker={selectedMarker}
        canEdit={canEdit}
        onClose={() => setSelectedMarker(null)}
        onOpenSpace={(id) => navigate(`/buildings/spaces/${id}`)}
        onOpenEquipment={() => navigate('/equipment')}
        onOpenHandoverPoint={() => navigate('/handover')}
        onDeleteCustom={(marker) => void handleDeleteCustomMarker(marker)}
      />

      {showPlanUpload && (
        <PlanUploadModal
          buildings={buildings}
          onClose={() => setShowPlanUpload(false)}
          onUploaded={async (plan) => {
            setShowPlanUpload(false);
            await runPlansLoad(loadPlans);
            if (plan.id != null) setSelectedPlanId(plan.id);
            setNotice('تم رفع المخطط الجديد');
          }}
          onError={setPageError}
        />
      )}

      {planVersionTarget != null && (
        <VersionUploadModal
          titleAr={`نسخة محدثة — ${planVersionTarget.titleAr}`}
          noteLabelAr="ملاحظات النسخة"
          accept=".png,.jpg,.jpeg,.webp,.svg,.pdf"
          constraintsAr="PNG أو JPG أو WebP أو SVG أو PDF — حتى 25 ميجابايت"
          onClose={() => setPlanVersionTarget(null)}
          onSubmit={async (file, note) => {
            const formData = new FormData();
            formData.append('file', file);
            if (note !== '') formData.append('notes', note);
            const updated = await apiPostForm<FloorPlanDetail>(
              `/floor-plans/${planVersionTarget.id}/versions`,
              formData,
            );
            setPlanVersionTarget(null);
            await runPlansLoad(loadPlans);
            setPlanDetail(updated);
            setNotice(`تم رفع النسخة ${updated.currentVersion} من المخطط — العلامات محفوظة كما هي`);
          }}
          onError={setPageError}
        />
      )}

      {showDocUpload && (
        <DocumentUploadModal
          buildings={buildings}
          onClose={() => setShowDocUpload(false)}
          onUploaded={async () => {
            setShowDocUpload(false);
            await runDocumentsLoad(loadDocuments);
            setNotice('تم رفع المستند الجديد');
          }}
          onError={setPageError}
        />
      )}

      {docVersionTarget != null && (
        <VersionUploadModal
          titleAr={`نسخة محدثة — ${docVersionTarget.titleAr}`}
          noteLabelAr="ملاحظة التغيير"
          accept=".pdf,.dwg,.dxf,.xlsx"
          constraintsAr="PDF أو DWG أو DXF أو XLSX — حتى 25 ميجابايت"
          onClose={() => setDocVersionTarget(null)}
          onSubmit={async (file, note) => {
            const formData = new FormData();
            formData.append('file', file);
            if (note !== '') formData.append('changeNote', note);
            await apiPostForm(`/documents/${docVersionTarget.id}/versions`, formData);
            setDocVersionTarget(null);
            await runDocumentsLoad(loadDocuments);
            setNotice('تم رفع النسخة المحدثة من المستند — النسخ السابقة محفوظة');
          }}
          onError={setPageError}
        />
      )}
    </div>
  );
}

function MarkerSheet({
  marker,
  canEdit,
  onClose,
  onOpenSpace,
  onOpenEquipment,
  onOpenHandoverPoint,
  onDeleteCustom,
}: {
  marker: PlanMarker | null;
  canEdit: boolean;
  onClose: () => void;
  onOpenSpace: (id: string) => void;
  onOpenEquipment: () => void;
  onOpenHandoverPoint: () => void;
  onDeleteCustom: (marker: PlanMarker & { kind: 'custom' }) => void;
}) {
  if (marker == null) return null;
  return (
    <ModalOrSheet open onClose={onClose} titleAr="تفاصيل العلامة">
      {marker.kind === 'space' && (
        <div>
          <p style={{ margin: '0 0 6px', fontWeight: 700 }}>
            <BidiLtr>{marker.code}</BidiLtr> — {marker.nameAr}
          </p>
          <p style={{ margin: '0 0 14px', color: 'var(--color-text-secondary)', fontSize: '14px' }}>
            نوع الفراغ: {SPACE_TYPE_LABELS_AR[marker.spaceType]}
          </p>
          <button type="button" className="btn btn-primary" onClick={() => onOpenSpace(marker.id)}>
            فتح ملف الفراغ
          </button>
        </div>
      )}
      {marker.kind === 'equipment' && (
        <div>
          <p style={{ margin: '0 0 6px', fontWeight: 700 }}>
            <BidiLtr>{marker.itemCode}</BidiLtr> — {marker.description}
          </p>
          <div style={{ marginBottom: '14px' }}>
            <StatusBadge spec={EQUIPMENT_STATUS_BADGES[marker.status]} />
          </div>
          <button type="button" className="btn btn-primary" onClick={onOpenEquipment}>
            فتح سجل المعدات
          </button>
        </div>
      )}
      {marker.kind === 'handover_point' && (
        <div>
          <p style={{ margin: '0 0 6px', fontWeight: 700 }}>
            <BidiLtr>{marker.code}</BidiLtr> — {marker.titleAr}
          </p>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '14px' }}>
            <StatusBadge spec={INSPECTION_STATUS_BADGES[marker.status]} />
            {marker.activeObstacleCount > 0 && (
              <span style={{ fontSize: '13px', color: 'var(--color-danger-fg)', fontWeight: 700 }}>
                {marker.activeObstacleCount} معوق نشط
              </span>
            )}
          </div>
          <button type="button" className="btn btn-primary" onClick={onOpenHandoverPoint}>
            فتح نقطة الاستلام
          </button>
        </div>
      )}
      {marker.kind === 'custom' && (
        <div>
          <p style={{ margin: '0 0 14px', fontWeight: 700 }}>{marker.labelAr}</p>
          {canEdit && (
            <button type="button" className="btn btn-secondary" onClick={() => onDeleteCustom(marker)}>
              حذف العلامة
            </button>
          )}
        </div>
      )}
    </ModalOrSheet>
  );
}

function PlanUploadModal({
  buildings,
  onClose,
  onUploaded,
  onError,
}: {
  buildings: BuildingListItem[];
  onClose: () => void;
  onUploaded: (plan: FloorPlanView) => Promise<void>;
  onError: (message: string) => void;
}) {
  const [titleAr, setTitleAr] = useState('');
  const [scope, setScope] = useState<'campus' | 'floor'>('floor');
  const [buildingId, setBuildingId] = useState('');
  const [floorId, setFloorId] = useState('');
  const [floors, setFloors] = useState<Floor[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (buildingId === '') {
      setFloors([]);
      setFloorId('');
      return;
    }
    void getFloors(buildingId).then(setFloors).catch(() => setFloors([]));
  }, [buildingId]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (file == null) {
      onError('اختر ملف المخطط أولاً');
      return;
    }
    setIsSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('scope', scope);
      formData.append('titleAr', titleAr);
      if (buildingId !== '') formData.append('buildingId', buildingId);
      if (floorId !== '') formData.append('floorId', floorId);
      await onUploaded(await apiPostForm<FloorPlanView>('/floor-plans', formData));
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <ModalOrSheet open onClose={onClose} titleAr="رفع مخطط جديد">
      <form onSubmit={(event) => void handleSubmit(event)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div>
          <label style={labelStyle} htmlFor="plan-title">عنوان المخطط</label>
          <input id="plan-title" style={inputStyle} required value={titleAr} onChange={(event) => setTitleAr(event.target.value)} />
        </div>
        <div>
          <label style={labelStyle} htmlFor="plan-scope">النطاق</label>
          <select id="plan-scope" style={inputStyle} value={scope} onChange={(event) => setScope(event.target.value as 'campus' | 'floor')}>
            <option value="floor">مخطط دور / مبنى</option>
            <option value="campus">مخطط الحرم الجامعي</option>
          </select>
        </div>
        <div>
          <label style={labelStyle} htmlFor="plan-building">المبنى</label>
          <select id="plan-building" style={inputStyle} value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
            <option value="">بدون مبنى محدد</option>
            {buildings.map((building) => (
              <option key={building.id} value={building.id}>
                {building.nameAr}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label style={labelStyle} htmlFor="plan-floor">الدور</label>
          <select id="plan-floor" style={inputStyle} value={floorId} onChange={(event) => setFloorId(event.target.value)} disabled={floors.length === 0}>
            <option value="">بدون دور محدد</option>
            {floors.map((floor) => (
              <option key={floor.id} value={floor.id}>
                {floor.labelAr}
              </option>
            ))}
          </select>
        </div>
        <FileUploadZone
          accept=".png,.jpg,.jpeg,.webp,.svg,.pdf"
          maxSizeMb={25}
          constraintsAr="PNG أو JPG أو WebP أو SVG أو PDF — حتى 25 ميجابايت"
          onFiles={(files) => setFile(files[0] ?? null)}
        />
        {file != null && (
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--color-text-secondary)' }}>
            الملف المختار: <BidiLtr>{file.name}</BidiLtr>
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
          {isSubmitting ? 'جارٍ الرفع…' : 'رفع المخطط'}
        </button>
      </form>
    </ModalOrSheet>
  );
}

function DocumentUploadModal({
  buildings,
  onClose,
  onUploaded,
  onError,
}: {
  buildings: BuildingListItem[];
  onClose: () => void;
  onUploaded: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [code, setCode] = useState('');
  const [titleAr, setTitleAr] = useState('');
  const [docType, setDocType] = useState<EngineeringDocumentView['docType']>('as_built');
  const [buildingId, setBuildingId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (file == null) {
      onError('اختر ملف المستند أولاً');
      return;
    }
    setIsSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('titleAr', titleAr);
      formData.append('docType', docType);
      if (code.trim() !== '') formData.append('code', code.trim());
      if (buildingId !== '') formData.append('buildingId', buildingId);
      await apiPostForm('/documents', formData);
      await onUploaded();
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <ModalOrSheet open onClose={onClose} titleAr="رفع مستند هندسي جديد">
      <form onSubmit={(event) => void handleSubmit(event)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div>
          <label style={labelStyle} htmlFor="doc-title">عنوان المستند</label>
          <input id="doc-title" style={inputStyle} required value={titleAr} onChange={(event) => setTitleAr(event.target.value)} />
        </div>
        <div>
          <label style={labelStyle} htmlFor="doc-code">الكود (اختياري — يُولّد تلقائياً عند تركه فارغاً)</label>
          <input id="doc-code" style={inputStyle} value={code} onChange={(event) => setCode(event.target.value)} />
        </div>
        <div>
          <label style={labelStyle} htmlFor="doc-type">النوع</label>
          <select id="doc-type" style={inputStyle} value={docType} onChange={(event) => setDocType(event.target.value as EngineeringDocumentView['docType'])}>
            {Object.entries(DOC_TYPE_LABELS_AR).map(([value, labelAr]) => (
              <option key={value} value={value}>
                {labelAr}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label style={labelStyle} htmlFor="doc-building">المبنى</label>
          <select id="doc-building" style={inputStyle} value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
            <option value="">بدون مبنى محدد</option>
            {buildings.map((building) => (
              <option key={building.id} value={building.id}>
                {building.nameAr}
              </option>
            ))}
          </select>
        </div>
        <FileUploadZone
          accept=".pdf,.dwg,.dxf,.xlsx"
          maxSizeMb={25}
          constraintsAr="PDF أو DWG أو DXF أو XLSX — حتى 25 ميجابايت"
          onFiles={(files) => setFile(files[0] ?? null)}
        />
        {file != null && (
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--color-text-secondary)' }}>
            الملف المختار: <BidiLtr>{file.name}</BidiLtr>
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
          {isSubmitting ? 'جارٍ الرفع…' : 'رفع المستند'}
        </button>
      </form>
    </ModalOrSheet>
  );
}

function VersionUploadModal({
  titleAr,
  noteLabelAr,
  accept,
  constraintsAr,
  onClose,
  onSubmit,
  onError,
}: {
  titleAr: string;
  noteLabelAr: string;
  accept: string;
  constraintsAr: string;
  onClose: () => void;
  onSubmit: (file: File, note: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (file == null) {
      onError('اختر الملف أولاً');
      return;
    }
    setIsSubmitting(true);
    try {
      await onSubmit(file, note.trim());
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <ModalOrSheet open onClose={onClose} titleAr={titleAr}>
      <form onSubmit={(event) => void handleSubmit(event)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <FileUploadZone accept={accept} maxSizeMb={25} constraintsAr={constraintsAr} onFiles={(files) => setFile(files[0] ?? null)} />
        {file != null && (
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--color-text-secondary)' }}>
            الملف المختار: <BidiLtr>{file.name}</BidiLtr>
          </p>
        )}
        <div>
          <label style={labelStyle} htmlFor="version-note">{noteLabelAr}</label>
          <input id="version-note" style={inputStyle} value={note} onChange={(event) => setNote(event.target.value)} />
        </div>
        <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
          {isSubmitting ? 'جارٍ الرفع…' : 'رفع النسخة'}
        </button>
      </form>
    </ModalOrSheet>
  );
}
