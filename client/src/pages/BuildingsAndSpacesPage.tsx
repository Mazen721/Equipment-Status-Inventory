import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import {
  ROOM_ATTRIBUTES,
  ROOM_ATTRIBUTE_STATE_BADGES,
  ROOM_ATTRIBUTE_STATES,
  SPACE_TYPE_LABELS_AR,
  type BuildingListItem,
  type Floor,
  type RoomAttributeKey,
  type RoomAttributeState,
  type SpaceImportResult,
  type SpaceListItem,
  type SpaceRollupTotals,
  type SpacesRollupsResponse,
} from 'shared';
import BidiLtr from '../components/ui/BidiLtr.js';
import DataTableOrCards, { type DataColumn } from '../components/ui/DataTableOrCards.js';
import { CardsSkeleton, TableSkeleton, UpdatingIndicator } from '../components/ui/LoadingSkeleton.js';
import ModalOrSheet from '../components/ui/ModalOrSheet.js';
import StatusBadge from '../components/ui/StatusBadge.js';
import { ApiError, apiDownload, apiGet, apiPatch, apiPostForm, saveDownloadedFile } from '../lib/api-client.js';
import { useAuth } from '../lib/auth-context.js';
import { canManageGovernance } from '../lib/permissions.js';
import { getBuildings, getFloors, invalidateReferenceData } from '../lib/reference-data.js';
import { useLoadState } from '../lib/use-load-state.js';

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

const PAGE_SIZE = 50;

function RollupStrip({ totals, titleAr }: { totals: SpaceRollupTotals; titleAr: string }) {
  const items: Array<{ labelAr: string; value: number }> = [
    { labelAr: 'إجمالي الفراغات', value: totals.totalSpaces },
    { labelAr: 'قاعات ذكية (شاشة تفاعلية تعمل)', value: totals.smartClassroomsCount },
    { labelAr: 'شاشات تفاعلية', value: totals.interactiveScreensTotal },
    { labelAr: 'أجهزة معامل', value: totals.labPcTotal },
    { labelAr: 'أجهزة مكاتب وقاعات', value: totals.officePcTotal },
    { labelAr: 'عملاء خفيفون (Zero/Thin)', value: totals.zeroThinClientTotal },
    { labelAr: 'وحدات راك فرعية', value: totals.subRackCount },
    { labelAr: 'أبواب إلكترونية مركبة غير مفعّلة', value: totals.inactiveElectronicDoorsCount },
    { labelAr: 'فراغات بلا واي فاي', value: totals.wifiMissingCount },
  ];
  return (
    <section aria-label={titleAr} className="card">
      <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '0 0 4px' }}>
        {titleAr}
      </h2>
      <p style={{ color: 'var(--color-text-muted)', fontSize: '13px', margin: '0 0 14px' }}>
        الخلايا غير المعروفة في المسح لا تُحسب ضمن فجوات الجاهزية — «بلا واي فاي» يعدّ فقط الفراغات
        المسجلة صراحةً بدون واي فاي ({totals.wifiUnknownCount} فراغاً حالته غير معروفة).
      </p>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: '12px',
        }}
      >
        {items.map((item) => (
          <div
            key={item.labelAr}
            style={{
              background: 'var(--color-surface-muted)',
              borderRadius: 'var(--radius-md)',
              padding: '10px 12px',
            }}
          >
            <div className="tnum" style={{ fontSize: '22px', fontWeight: 700, color: '#04143b' }}>
              {item.value}
            </div>
            <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>{item.labelAr}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

// Campus spatial tree + building rollups + the smart-gap filter over the
// 22-attribute room profile, with Excel import/export (FR-006..FR-009).
export default function BuildingsAndSpacesPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user != null && canManageGovernance(user.role);
  const [buildings, setBuildings] = useState<BuildingListItem[]>([]);
  const [rollups, setRollups] = useState<SpacesRollupsResponse | null>(null);
  const [selectedBuildingId, setSelectedBuildingId] = useState<string | null>(null);
  const [floors, setFloors] = useState<Floor[]>([]);
  const [spaces, setSpaces] = useState<SpaceListItem[]>([]);
  const [spacesTotal, setSpacesTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [attributeKey, setAttributeKey] = useState<RoomAttributeKey | ''>('');
  const [attributeState, setAttributeState] = useState<RoomAttributeState | ''>('');
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importBuildingId, setImportBuildingId] = useState('');
  const [importResult, setImportResult] = useState<SpaceImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  // Two load states: the buildings/rollups section and the spaces list
  // settle independently, so neither skeleton may end on the other's fetch.
  const {
    initialLoading: buildingsInitialLoading,
    refreshing: buildingsRefreshing,
    run: runBuildingsLoad,
  } = useLoadState();
  const {
    initialLoading: spacesInitialLoading,
    refreshing: spacesRefreshing,
    run: runSpacesLoad,
  } = useLoadState();

  const loadBuildings = useCallback(async () => {
    // Default variant comes from the shared reference cache; the admin
    // includeArchived variant is not cached and stays a direct fetch.
    if (includeArchived && isAdmin) {
      const response = await apiGet<{ buildings: BuildingListItem[] }>(
        '/buildings?includeArchived=true',
      );
      setBuildings(response.buildings);
    } else {
      setBuildings(await getBuildings());
    }
  }, [includeArchived, isAdmin]);

  const loadRollups = useCallback(async () => {
    setRollups(await apiGet<SpacesRollupsResponse>('/spaces/rollups'));
  }, []);

  const loadBuildingsAndRollups = useCallback(
    () =>
      runBuildingsLoad(async () => {
        await Promise.all([loadBuildings(), loadRollups()]);
      }),
    [loadBuildings, loadRollups, runBuildingsLoad],
  );

  const loadSpaces = useCallback(() => runSpacesLoad(async () => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (selectedBuildingId != null) params.set('buildingId', selectedBuildingId);
    if (attributeKey !== '' && attributeState !== '') {
      params.set('attributeKey', attributeKey);
      params.set('attributeState', attributeState);
    }
    if (appliedSearch !== '') params.set('search', appliedSearch);
    if (includeArchived && isAdmin) params.set('includeArchived', 'true');
    const response = await apiGet<{ spaces: SpaceListItem[]; total: number }>(
      `/spaces?${params.toString()}`,
    );
    setSpaces(response.spaces);
    setSpacesTotal(response.total);
  }), [page, selectedBuildingId, attributeKey, attributeState, appliedSearch, includeArchived, isAdmin, runSpacesLoad]);

  useEffect(() => {
    void (async () => {
      try {
        await loadBuildingsAndRollups();
        setLoadFailed(false);
      } catch {
        setLoadFailed(true);
      }
    })();
  }, [loadBuildingsAndRollups]);

  useEffect(() => {
    void loadSpaces().catch(() => setLoadFailed(true));
  }, [loadSpaces]);

  useEffect(() => {
    if (selectedBuildingId == null) {
      setFloors([]);
      return;
    }
    void getFloors(selectedBuildingId)
      .then(setFloors)
      .catch(() => setFloors([]));
  }, [selectedBuildingId]);

  const selectedBuilding = buildings.find((b) => b.id === selectedBuildingId) ?? null;
  const selectedRollup =
    selectedBuildingId == null
      ? rollups?.campus
      : rollups?.buildings.find((rollup) => rollup.buildingId === selectedBuildingId);
  const badgeKey: RoomAttributeKey = attributeKey === '' ? 'electronicDoors' : attributeKey;
  const badgeLabel =
    ROOM_ATTRIBUTES.find((attribute) => attribute.key === badgeKey)?.labelAr ?? '';

  async function toggleBuildingArchive(building: BuildingListItem) {
    try {
      await apiPatch(`/buildings/${building.id}/archive`, { isArchived: !building.isArchived });
      invalidateReferenceData('buildings');
      await loadBuildingsAndRollups();
    } catch {
      setLoadFailed(true);
    }
  }

  async function exportSurvey() {
    setIsExporting(true);
    try {
      const blob = await apiDownload(
        `/spaces/export-excel${selectedBuildingId != null ? `?buildingId=${selectedBuildingId}` : ''}`,
      );
      saveDownloadedFile(blob, 'spaces-survey.xlsx');
    } catch {
      setLoadFailed(true);
    } finally {
      setIsExporting(false);
    }
  }

  async function submitImport(event: FormEvent) {
    event.preventDefault();
    if (importFile == null) return;
    setIsImporting(true);
    setImportError(null);
    setImportResult(null);
    const formData = new FormData();
    formData.append('file', importFile);
    if (importBuildingId !== '') formData.append('buildingId', importBuildingId);
    try {
      const result = await apiPostForm<SpaceImportResult>('/spaces/import-excel', formData);
      setImportResult(result);
      // Imported spaces change the per-building readiness counts, so the
      // cached buildings list must refetch too.
      invalidateReferenceData('buildings');
      await Promise.all([loadBuildingsAndRollups(), loadSpaces()]);
    } catch (err) {
      setImportError(err instanceof ApiError ? err.message : 'تعذر استيراد الملف');
    } finally {
      setIsImporting(false);
    }
  }

  const spaceColumns: DataColumn<SpaceListItem>[] = [
    {
      key: 'code',
      headerAr: 'الكود',
      render: (space) => (
        <strong>
          <BidiLtr>{space.code}</BidiLtr>
        </strong>
      ),
    },
    { key: 'name', headerAr: 'الاسم', render: (space) => space.nameAr },
    {
      key: 'building',
      headerAr: 'المبنى',
      render: (space) => <BidiLtr>{space.buildingCode}</BidiLtr>,
    },
    { key: 'floor', headerAr: 'الدور', render: (space) => space.floorLabelAr || '—' },
    {
      key: 'type',
      headerAr: 'النوع',
      render: (space) => SPACE_TYPE_LABELS_AR[space.spaceType],
    },
    {
      key: 'capacity',
      headerAr: 'السعة',
      numeric: true,
      render: (space) => (space.studentCapacity == null ? '—' : String(space.studentCapacity)),
    },
    {
      key: 'badge',
      headerAr: badgeLabel,
      render: (space) => (
        <StatusBadge spec={ROOM_ATTRIBUTE_STATE_BADGES[space.attributes[badgeKey]?.state ?? 'unknown']} />
      ),
    },
    {
      key: 'actions',
      headerAr: 'إجراءات',
      render: (space) => (
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => space.id != null && navigate(`/buildings/spaces/${space.id}`)}
        >
          فتح الملف
        </button>
      ),
    },
  ];

  const pageCount = Math.max(1, Math.ceil(spacesTotal / PAGE_SIZE));

  return (
    <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
        <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', margin: 0 }}>
          المباني والفراغات
        </h1>
        <span style={{ display: 'inline-flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary" onClick={() => void exportSurvey()} disabled={isExporting}>
            {isExporting ? 'جارٍ التصدير…' : 'تصدير Excel'}
          </button>
          {isAdmin && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setImportResult(null);
                setImportError(null);
                setImportFile(null);
                setImportOpen(true);
              }}
            >
              استيراد مسح Excel
            </button>
          )}
        </span>
      </div>

      {loadFailed && (
        <div className="card" style={{ color: 'var(--color-danger-fg)' }}>
          تعذر تحميل البيانات —{' '}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void Promise.all([loadBuildingsAndRollups(), loadSpaces()])}
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      <section aria-label="الهيكل المكاني للحرم الجامعي">
        <UpdatingIndicator visible={buildingsRefreshing} />
        {buildingsInitialLoading ? (
          <CardsSkeleton />
        ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
            gap: '12px',
          }}
        >
          {buildings.map((building) => {
            const isSelected = building.id === selectedBuildingId;
            return (
              <div
                key={building.id ?? building.code}
                className="card"
                style={{
                  padding: '14px 16px',
                  border: isSelected ? '2px solid #04143b' : undefined,
                  opacity: building.isArchived ? 0.65 : 1,
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBuildingId(isSelected ? null : (building.id ?? null));
                    setPage(1);
                  }}
                  style={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'start',
                    background: 'transparent',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                    <span
                      style={{
                        background: '#d1defc',
                        color: '#04143b',
                        fontWeight: 700,
                        borderRadius: '8px',
                        padding: '2px 8px',
                        fontSize: '13px',
                      }}
                    >
                      <BidiLtr>{building.code}</BidiLtr>
                    </span>
                    <strong style={{ color: 'var(--color-text-primary)', fontSize: '15px' }}>
                      {building.nameAr}
                    </strong>
                    {building.isArchived && (
                      <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>مؤرشف</span>
                    )}
                  </span>
                  <span style={{ display: 'block', fontSize: '13px', color: 'var(--color-text-secondary)', marginBottom: '8px' }}>
                    {building.facultyAr || '—'}
                  </span>
                  <span className="tnum" style={{ display: 'block', fontSize: '13px', color: 'var(--color-text-secondary)' }}>
                    {building.floorCount} دور · {building.readiness.totalSpaces} فراغ · غرف توزيع MDF:{' '}
                    {building.mdfCount}
                  </span>
                  <span className="tnum" style={{ display: 'block', fontSize: '13px', color: 'var(--color-text-secondary)' }}>
                    قاعات ذكية {building.readiness.smartClassroomsCount} · أبواب غير مفعّلة{' '}
                    {building.readiness.roomsWithInactiveElectronicDoors} · بلا واي فاي{' '}
                    {building.readiness.roomsLackingWifi}
                  </span>
                  <span className="tnum" style={{ display: 'block', fontSize: '13px', color: 'var(--color-text-secondary)' }}>
                    تقدم الاستلام: {building.handoverProgress.passedPoints}/{building.handoverProgress.totalPoints}
                    {building.handoverProgress.completionPercentage != null
                      ? ` (${building.handoverProgress.completionPercentage}%)`
                      : ''}
                  </span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ marginTop: '10px' }}
                    onClick={() => void toggleBuildingArchive(building)}
                  >
                    {building.isArchived ? 'إلغاء الأرشفة' : 'أرشفة المبنى'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
        )}
        {isAdmin && (
          <label className="checkbox-row" style={{ marginTop: '12px' }}>
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(event) => setIncludeArchived(event.target.checked)}
            />
            إظهار المباني والفراغات المؤرشفة
          </label>
        )}
        {selectedBuilding != null && floors.length > 0 && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' }} aria-label="أدوار المبنى المحدد">
            {floors.map((floor) => (
              <span
                key={floor.id ?? floor.level}
                style={{
                  background: 'var(--color-surface-muted)',
                  border: '1px solid var(--color-border)',
                  borderRadius: '9999px',
                  padding: '4px 12px',
                  fontSize: '13px',
                  fontWeight: 600,
                }}
              >
                {floor.labelAr}
                {floor.hasIdf ? ' · IDF' : ''}
              </span>
            ))}
          </div>
        )}
      </section>

      {selectedRollup != null && (
        <RollupStrip
          totals={selectedRollup}
          titleAr={
            selectedBuilding == null
              ? 'ملخص جاهزية الحرم الجامعي'
              : `ملخص جاهزية ${selectedBuilding.nameAr}`
          }
        />
      )}

      <section aria-label="تصفية فجوات الجاهزية" className="card">
        <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '0 0 12px' }}>
          الفراغات وتصفية الفجوات
        </h2>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: '12px',
            marginBottom: '14px',
          }}
        >
          <div>
            <label style={labelStyle} htmlFor="gap-attribute">الخاصية الفنية</label>
            <select
              id="gap-attribute"
              style={inputStyle}
              value={attributeKey}
              onChange={(event) => {
                setAttributeKey(event.target.value as RoomAttributeKey | '');
                setPage(1);
              }}
            >
              <option value="">كل الخصائص</option>
              {ROOM_ATTRIBUTES.map((attribute) => (
                <option key={attribute.key} value={attribute.key}>
                  {attribute.labelAr}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={labelStyle} htmlFor="gap-state">الحالة</label>
            <select
              id="gap-state"
              style={inputStyle}
              value={attributeState}
              disabled={attributeKey === ''}
              onChange={(event) => {
                setAttributeState(event.target.value as RoomAttributeState | '');
                setPage(1);
              }}
            >
              <option value="">كل الحالات</option>
              {ROOM_ATTRIBUTE_STATES.map((state) => (
                <option key={state} value={state}>
                  {ROOM_ATTRIBUTE_STATE_BADGES[state].labelAr}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={labelStyle} htmlFor="gap-search">بحث بالكود أو الاسم</label>
            <span style={{ display: 'flex', gap: '8px' }}>
              <input
                id="gap-search"
                style={inputStyle}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    setAppliedSearch(search.trim());
                    setPage(1);
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setAppliedSearch(search.trim());
                  setPage(1);
                }}
              >
                بحث
              </button>
            </span>
          </div>
        </div>
        <UpdatingIndicator visible={spacesRefreshing} />
        {spacesInitialLoading ? (
          <TableSkeleton />
        ) : (
          <>
            <p className="tnum" style={{ color: 'var(--color-text-secondary)', fontSize: '14px', margin: '0 0 12px' }}>
              {spacesTotal} فراغاً مطابقاً
              {selectedBuilding != null ? ` في ${selectedBuilding.nameAr}` : ' في كل الحرم الجامعي'}
            </p>
            <DataTableOrCards
              rows={spaces}
          columns={spaceColumns}
          getRowKey={(space) => space.id ?? space.code}
          cardTitle={(space) => `${space.code} — ${space.nameAr}`}
          cardBadge={(space) => (
            <StatusBadge spec={ROOM_ATTRIBUTE_STATE_BADGES[space.attributes[badgeKey]?.state ?? 'unknown']} />
          )}
          emptyMessageAr="لا توجد فراغات مطابقة لعوامل التصفية الحالية"
        />
        {pageCount > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '14px' }}>
            <button type="button" className="btn btn-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              السابق
            </button>
            <span className="tnum" style={{ fontSize: '14px' }}>
              صفحة {page} من {pageCount}
            </span>
            <button type="button" className="btn btn-secondary" disabled={page >= pageCount} onClick={() => setPage(page + 1)}>
              التالي
            </button>
          </div>
            )}
          </>
        )}
      </section>

      <ModalOrSheet open={importOpen} onClose={() => setImportOpen(false)} titleAr="استيراد مسح الفراغات من Excel">
        <form onSubmit={submitImport} style={{ padding: '4px 20px 20px' }}>
          <p style={{ color: 'var(--color-text-secondary)', fontSize: '14px', margin: '0 0 14px' }}>
            يُقبل ملف مسح بصيغة المباني المعتمدة (.xlsx). الصفوف ذات الأعمدة المزاحة أو غير المكتملة
            تُتخطى وتُعرض أخطاؤها برقم الصف — ولا تُعدَّل أي بيانات صامتاً. الفراغات التي عدّلها
            مستخدم من قبل لا تُستبدل أبداً.
          </p>
          <div style={{ marginBottom: '14px' }}>
            <label style={labelStyle} htmlFor="import-file">ملف Excel</label>
            <input
              id="import-file"
              type="file"
              accept=".xlsx"
              style={inputStyle}
              onChange={(event) => setImportFile(event.target.files?.[0] ?? null)}
              required
            />
          </div>
          <div style={{ marginBottom: '14px' }}>
            <label style={labelStyle} htmlFor="import-building">المبنى (اختياري — يُستنتج من أكواد الفراغات عند تركه فارغاً)</label>
            <select
              id="import-building"
              style={inputStyle}
              value={importBuildingId}
              onChange={(event) => setImportBuildingId(event.target.value)}
            >
              <option value="">استنتاج تلقائي من الكود</option>
              {buildings.map((building) => (
                <option key={building.id ?? building.code} value={building.id ?? ''}>
                  {building.nameAr}
                </option>
              ))}
            </select>
          </div>
          {importError != null && (
            <div
              role="alert"
              style={{
                background: 'var(--color-danger-bg)',
                color: 'var(--color-danger-fg)',
                border: '1px solid var(--color-danger-border)',
                borderRadius: 'var(--radius-md)',
                padding: '10px 14px',
                marginBottom: '14px',
                fontSize: '14px',
              }}
            >
              {importError}
            </div>
          )}
          {importResult != null && (
            <div style={{ marginBottom: '14px', fontSize: '14px' }}>
              <p className="tnum" style={{ margin: '0 0 8px', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                تمت إضافة/تحديث {importResult.upsertedCount} فراغاً · تُرك {importResult.skippedUserModifiedCount}{' '}
                فراغاً عدّله مستخدم من قبل دون مساس
              </p>
              {importResult.warnings.map((warning) => (
                <p key={warning} style={{ margin: '0 0 6px', color: 'var(--color-text-secondary)' }}>
                  {warning}
                </p>
              ))}
              {importResult.rowErrors.length > 0 && (
                <ul style={{ margin: '8px 0 0', paddingInlineStart: '18px', color: 'var(--color-danger-fg)' }}>
                  {importResult.rowErrors.map((rowError) => (
                    <li key={`${rowError.rowNumber}-${rowError.code ?? ''}`}>{rowError.messageAr}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={isImporting || importFile == null}>
            {isImporting ? 'جارٍ الاستيراد…' : 'بدء الاستيراد'}
          </button>
        </form>
      </ModalOrSheet>
    </div>
  );
}
