import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import {
  EQUIPMENT_STATUSES,
  EQUIPMENT_STATUS_BADGES,
  LICENSE_EXPIRED_BADGE,
  MOHESR_EQUIPMENT_CATEGORIES,
  MOHESR_EQUIPMENT_CATEGORY_LABELS_AR,
  MOHESR_EQUIPMENT_CATEGORY_LABELS_EN,
  SYSTEM_DOMAIN_GROUPS,
  SYSTEM_DOMAIN_GROUP_LABELS_AR,
  type BuildingListItem,
  type DcReadinessItem,
  type EquipmentImportResult,
  type EquipmentItem,
  type EquipmentStatus,
  type EquipmentSummary,
  type EquipmentSummaryMode,
  type MohesrEquipmentCategory,
  type SystemCategory,
  type SystemDomainGroup,
  type VendorListItem,
} from 'shared';
import BidiLtr from '../components/ui/BidiLtr.js';
import DataTableOrCards, { type DataColumn } from '../components/ui/DataTableOrCards.js';
import {
  CardsSkeleton,
  TableSkeleton,
  UpdatingIndicator,
} from '../components/ui/LoadingSkeleton.js';
import ModalOrSheet from '../components/ui/ModalOrSheet.js';
import StatusBadge from '../components/ui/StatusBadge.js';
import {
  ApiError,
  apiDownload,
  apiGet,
  apiPatch,
  apiPost,
  apiPostForm,
  saveDownloadedFile,
} from '../lib/api-client.js';
import { useAuth } from '../lib/auth-context.js';
import { canManageGovernance, canMutateRecords } from '../lib/permissions.js';
import {
  getBuildings,
  getSystems,
  getVendors,
  invalidateReferenceData,
} from '../lib/reference-data.js';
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

type PageTab = 'systems' | 'dc' | 'equipment';

function dateText(value: Date | string | null | undefined): string {
  if (value == null) return '—';
  return String(value).slice(0, 10);
}

function dateInputValue(value: Date | string | null | undefined): string {
  if (value == null) return '';
  return String(value).slice(0, 10);
}

interface SystemFormState {
  code: string;
  nameAr: string;
  shortToken: string;
  domainGroup: SystemDomainGroup;
  showInProgressMatrix: boolean;
  isActive: boolean;
}

const EMPTY_SYSTEM_FORM: SystemFormState = {
  code: '',
  nameAr: '',
  shortToken: '',
  domainGroup: 'low_current',
  showInProgressMatrix: false,
  isActive: true,
};

interface DcFormState {
  status: EquipmentStatus;
  notesFlagBlocker: boolean;
  responsibleVendorId: string;
  expectedDate: string;
  notes: string;
}

interface EquipmentFormState {
  itemCode: string;
  description: string;
  mohesrCategory: MohesrEquipmentCategory;
  buildingId: string;
  systemId: string;
  quantity: string;
  status: EquipmentStatus;
  responsibleVendorId: string;
  proposedDeliveryDate: string;
  currentExpectedDate: string;
  warrantyOrLicenseExpiry: string;
  rackTotalU: string;
  rackFreeU: string;
  notes: string;
}

const EMPTY_EQUIPMENT_FORM: EquipmentFormState = {
  itemCode: '',
  description: '',
  mohesrCategory: 'active_equipment',
  buildingId: '',
  systemId: '',
  quantity: '1',
  status: 'not_delivered',
  responsibleVendorId: '',
  proposedDeliveryDate: '',
  currentExpectedDate: '',
  warrantyOrLicenseExpiry: '',
  rackTotalU: '',
  rackFreeU: '',
  notes: '',
};

function SummaryMatrixCard({
  summary,
  mode,
  onModeChange,
}: {
  summary: EquipmentSummary;
  mode: EquipmentSummaryMode;
  onModeChange: (mode: EquipmentSummaryMode) => void;
}) {
  return (
    <section aria-label="مصفوفة ملخص الفئات والحالات" className="card">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '12px',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: '12px',
        }}
      >
        <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: 0 }}>
          مصفوفة الملخص — الفئة × الحالة
        </h2>
        <div role="group" aria-label="وضع العد" style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            className={mode === 'items' ? 'btn btn-primary' : 'btn btn-secondary'}
            onClick={() => onModeChange('items')}
          >
            بعدد البنود
          </button>
          <button
            type="button"
            className={mode === 'units' ? 'btn btn-primary' : 'btn btn-secondary'}
            onClick={() => onModeChange('units')}
          >
            بعدد الوحدات
          </button>
        </div>
      </div>
      {summary.universityProfile?.universityName != null &&
        summary.universityProfile.universityName !== '' && (
          <p style={{ color: 'var(--color-text-secondary)', margin: '0 0 10px', fontSize: '13px' }}>
            {summary.universityProfile.universityName}
            {summary.universityProfile.assessmentDate != null &&
              summary.universityProfile.assessmentDate !== '' &&
              ` — تاريخ التقييم: ${summary.universityProfile.assessmentDate}`}
          </p>
        )}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '640px' }}>
          <thead>
            <tr style={{ background: 'var(--color-surface-muted)' }}>
              <th style={{ textAlign: 'start', padding: '10px 12px', fontSize: '13px', color: '#04143b' }}>
                الفئة
              </th>
              {EQUIPMENT_STATUSES.map((status) => (
                <th
                  key={status}
                  style={{ textAlign: 'center', padding: '10px 8px', fontSize: '13px', color: '#04143b' }}
                >
                  {EQUIPMENT_STATUS_BADGES[status].labelAr}
                </th>
              ))}
              <th style={{ textAlign: 'center', padding: '10px 8px', fontSize: '13px', color: '#04143b' }}>
                الإجمالي
              </th>
            </tr>
          </thead>
          <tbody>
            {MOHESR_EQUIPMENT_CATEGORIES.map((category) => (
              <tr key={category}>
                <td style={{ padding: '10px 12px', fontSize: '14px', borderBottom: '1px solid var(--color-border)' }}>
                  {MOHESR_EQUIPMENT_CATEGORY_LABELS_AR[category]}
                  <div style={{ fontSize: '11px', color: 'var(--color-text-muted)' }}>
                    <BidiLtr>{MOHESR_EQUIPMENT_CATEGORY_LABELS_EN[category]}</BidiLtr>
                  </div>
                </td>
                {EQUIPMENT_STATUSES.map((status) => (
                  <td
                    key={status}
                    className="tnum"
                    style={{
                      textAlign: 'center',
                      padding: '10px 8px',
                      fontSize: '15px',
                      borderBottom: '1px solid var(--color-border)',
                    }}
                  >
                    {summary.matrix[category][status]}
                  </td>
                ))}
                <td
                  className="tnum"
                  style={{
                    textAlign: 'center',
                    padding: '10px 8px',
                    fontSize: '15px',
                    fontWeight: 700,
                    borderBottom: '1px solid var(--color-border)',
                  }}
                >
                  {summary.categoryTotals[category]}
                </td>
              </tr>
            ))}
            <tr>
              <td style={{ padding: '10px 12px', fontSize: '14px', fontWeight: 700 }}>الإجمالي</td>
              {EQUIPMENT_STATUSES.map((status) => (
                <td
                  key={status}
                  className="tnum"
                  style={{ textAlign: 'center', padding: '10px 8px', fontSize: '15px', fontWeight: 700 }}
                >
                  {summary.statusTotals[status]}
                </td>
              ))}
              <td
                className="tnum"
                style={{ textAlign: 'center', padding: '10px 8px', fontSize: '15px', fontWeight: 700 }}
              >
                {summary.grandTotal}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p style={{ color: 'var(--color-text-secondary)', fontSize: '13px', margin: '12px 0 0' }}>
        تراخيص منتهية (مؤشر إضافي لا يدخل في أعمدة الحالات):{' '}
        <strong className="tnum">{summary.expiredLicensesOverlay}</strong> — أنظمة القسم أ ذات
        مشكلات: <strong className="tnum">{summary.sectionA.issuesCount}</strong> من{' '}
        <strong className="tnum">{summary.sectionA.totalSystems}</strong>
      </p>
    </section>
  );
}

// Systems Registry (3 domains), MOHESR Section A DC readiness, and Section B
// equipment inventory with the dynamic Category × Status matrix (FR-012..14).
export default function SystemsAndEquipmentPage({
  initialTab,
}: {
  initialTab: PageTab;
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user != null && canManageGovernance(user.role);
  const canMutate = user != null && canMutateRecords(user.role);
  const [tab, setTab] = useState<PageTab>(initialTab);
  const [systems, setSystems] = useState<SystemCategory[]>([]);
  const [dcItems, setDcItems] = useState<DcReadinessItem[]>([]);
  const [dcIssuesCount, setDcIssuesCount] = useState(0);
  const [equipment, setEquipment] = useState<EquipmentItem[]>([]);
  const [summary, setSummary] = useState<EquipmentSummary | null>(null);
  const [summaryMode, setSummaryMode] = useState<EquipmentSummaryMode>('items');
  const [buildings, setBuildings] = useState<BuildingListItem[]>([]);
  const [vendors, setVendors] = useState<VendorListItem[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);

  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [buildingFilter, setBuildingFilter] = useState('');
  const [systemFilter, setSystemFilter] = useState('');
  const [vendorFilter, setVendorFilter] = useState('');
  const [expiredOnly, setExpiredOnly] = useState(false);
  const [expiringSoon, setExpiringSoon] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);

  const [systemModalOpen, setSystemModalOpen] = useState(false);
  const [editingSystemId, setEditingSystemId] = useState<string | null>(null);
  const [systemForm, setSystemForm] = useState<SystemFormState>(EMPTY_SYSTEM_FORM);
  const [dcModalOpen, setDcModalOpen] = useState(false);
  const [editingDcKey, setEditingDcKey] = useState<string | null>(null);
  const [dcForm, setDcForm] = useState<DcFormState>({
    status: 'not_delivered',
    notesFlagBlocker: false,
    responsibleVendorId: '',
    expectedDate: '',
    notes: '',
  });
  const [equipmentModalOpen, setEquipmentModalOpen] = useState(false);
  const [editingEquipmentId, setEditingEquipmentId] = useState<string | null>(null);
  const [equipmentForm, setEquipmentForm] = useState<EquipmentFormState>(EMPTY_EQUIPMENT_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [importFile, setImportFile] = useState<File | null>(null);
  const [importResult, setImportResult] = useState<EquipmentImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const { initialLoading, refreshing, run } = useLoadState();

  const loadReferenceData = useCallback(async () => {
    // Systems/buildings/vendors come from the session reference cache;
    // DC readiness is page data and stays a direct fetch. All parallel.
    const [loadedSystems, dcResponse, loadedBuildings, loadedVendors] = await Promise.all([
      getSystems(),
      apiGet<{ items: DcReadinessItem[]; issuesCount: number }>('/dc-readiness'),
      getBuildings(),
      getVendors(),
    ]);
    setSystems(loadedSystems);
    setDcItems(dcResponse.items);
    setDcIssuesCount(dcResponse.issuesCount);
    setBuildings(loadedBuildings);
    setVendors(loadedVendors);
  }, []);

  const loadEquipment = useCallback(async () => {
    const params = new URLSearchParams();
    if (categoryFilter !== '') params.set('mohesrCategory', categoryFilter);
    if (statusFilter !== '') params.set('status', statusFilter);
    if (buildingFilter !== '') params.set('buildingId', buildingFilter);
    if (systemFilter !== '') params.set('systemId', systemFilter);
    if (vendorFilter !== '') params.set('vendorId', vendorFilter);
    if (expiredOnly) params.set('licenseExpiredOnly', 'true');
    if (expiringSoon) params.set('expiringSoon', 'true');
    if (includeArchived && isAdmin) params.set('includeArchived', 'true');
    const query = params.toString();
    const response = await apiGet<{ items: EquipmentItem[] }>(
      `/equipment${query === '' ? '' : `?${query}`}`,
    );
    setEquipment(response.items);
  }, [
    categoryFilter,
    statusFilter,
    buildingFilter,
    systemFilter,
    vendorFilter,
    expiredOnly,
    expiringSoon,
    includeArchived,
    isAdmin,
  ]);

  const loadSummary = useCallback(async () => {
    const response = await apiGet<{ summary: EquipmentSummary }>(
      `/equipment/summary?mode=${summaryMode}`,
    );
    setSummary(response.summary);
  }, [summaryMode]);

  const reloadAll = useCallback(async () => {
    // Wrapped so the first settle ends the skeleton (success or failure)
    // and later reloads (filters, post-mutation) only show the updating
    // indicator over the data already on screen — arrays are never
    // cleared before the refetch resolves.
    await run(async () => {
      try {
        await Promise.all([loadReferenceData(), loadEquipment(), loadSummary()]);
        setLoadFailed(false);
      } catch {
        setLoadFailed(true);
      }
    });
  }, [loadReferenceData, loadEquipment, loadSummary, run]);

  // Mount loads everything once; afterwards an equipment-filter change
  // refetches ONLY equipment and a summary-mode change ONLY the summary —
  // reloadAll on every filter change was 3 requests where 1 suffices
  // (second-pass audit). Post-mutation handlers still call reloadAll.
  const mountedRef = useRef(false);
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      void reloadAll();
      return;
    }
    void run(async () => {
      try {
        await loadEquipment();
        setLoadFailed(false);
      } catch {
        setLoadFailed(true);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadEquipment]);
  const summaryModeRef = useRef(summaryMode);
  useEffect(() => {
    if (summaryModeRef.current === summaryMode) return;
    summaryModeRef.current = summaryMode;
    void run(async () => {
      try {
        await loadSummary();
      } catch {
        setLoadFailed(true);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaryMode]);

  const buildingNameById = new Map(buildings.map((b) => [b.id ?? '', b.nameAr]));
  const buildingCodeById = new Map(buildings.map((b) => [b.id ?? '', b.code]));
  const systemNameById = new Map(systems.map((s) => [s.id ?? '', s.nameAr]));
  const vendorNameById = new Map(vendors.map((v) => [v.id ?? '', v.name]));

  const rackItems = equipment.filter((item) => item.rackTotalU != null);
  const rackTotalU = rackItems.reduce((sum, item) => sum + (item.rackTotalU ?? 0), 0);
  const rackFreeU = rackItems.reduce((sum, item) => sum + (item.rackFreeU ?? 0), 0);

  function openSystemModal(system?: SystemCategory) {
    setFormError(null);
    if (system == null) {
      setEditingSystemId(null);
      setSystemForm(EMPTY_SYSTEM_FORM);
    } else {
      setEditingSystemId(system.id ?? null);
      setSystemForm({
        code: system.code,
        nameAr: system.nameAr,
        shortToken: system.shortToken,
        domainGroup: system.domainGroup,
        showInProgressMatrix: system.showInProgressMatrix,
        isActive: system.isActive,
      });
    }
    setSystemModalOpen(true);
  }

  async function submitSystemForm(event: FormEvent) {
    event.preventDefault();
    setIsSaving(true);
    setFormError(null);
    try {
      if (editingSystemId == null) {
        await apiPost('/systems', systemForm);
      } else {
        const { code: _code, ...patch } = systemForm;
        await apiPatch(`/systems/${editingSystemId}`, patch);
      }
      // The systems list changed — drop the cached copy so the reload
      // (and every other page) refetches it fresh.
      invalidateReferenceData('systems');
      setSystemModalOpen(false);
      await reloadAll();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'تعذر حفظ النظام');
    } finally {
      setIsSaving(false);
    }
  }

  function openDcModal(item: DcReadinessItem) {
    setFormError(null);
    setEditingDcKey(item.systemKey);
    setDcForm({
      status: item.status,
      notesFlagBlocker: item.notesFlagBlocker,
      responsibleVendorId: item.responsibleVendorId ?? '',
      expectedDate: dateInputValue(item.expectedDate),
      notes: item.notes,
    });
    setDcModalOpen(true);
  }

  async function submitDcForm(event: FormEvent) {
    event.preventDefault();
    if (editingDcKey == null) return;
    setIsSaving(true);
    setFormError(null);
    try {
      await apiPatch(`/dc-readiness/${editingDcKey}`, {
        status: dcForm.status,
        notesFlagBlocker: dcForm.notesFlagBlocker,
        responsibleVendorId: dcForm.responsibleVendorId === '' ? null : dcForm.responsibleVendorId,
        expectedDate: dcForm.expectedDate === '' ? null : dcForm.expectedDate,
        notes: dcForm.notes,
      });
      setDcModalOpen(false);
      await reloadAll();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'تعذر حفظ بند الجاهزية');
    } finally {
      setIsSaving(false);
    }
  }

  function openEquipmentModal(item?: EquipmentItem) {
    setFormError(null);
    if (item == null) {
      setEditingEquipmentId(null);
      setEquipmentForm({
        ...EMPTY_EQUIPMENT_FORM,
        buildingId: buildings[0]?.id ?? '',
        systemId: systems[0]?.id ?? '',
      });
    } else {
      setEditingEquipmentId(item.id ?? null);
      setEquipmentForm({
        itemCode: item.itemCode,
        description: item.description,
        mohesrCategory: item.mohesrCategory,
        buildingId: item.buildingId,
        systemId: item.systemId,
        quantity: String(item.quantity),
        status: item.status,
        responsibleVendorId: item.responsibleVendorId ?? '',
        proposedDeliveryDate: dateInputValue(item.proposedDeliveryDate),
        currentExpectedDate: dateInputValue(item.currentExpectedDate),
        warrantyOrLicenseExpiry: dateInputValue(item.warrantyOrLicenseExpiry),
        rackTotalU: item.rackTotalU == null ? '' : String(item.rackTotalU),
        rackFreeU: item.rackFreeU == null ? '' : String(item.rackFreeU),
        notes: item.notes ?? '',
      });
    }
    setEquipmentModalOpen(true);
  }

  async function submitEquipmentForm(event: FormEvent) {
    event.preventDefault();
    setIsSaving(true);
    setFormError(null);
    const payload = {
      ...(editingEquipmentId == null && equipmentForm.itemCode !== ''
        ? { itemCode: equipmentForm.itemCode }
        : {}),
      description: equipmentForm.description,
      mohesrCategory: equipmentForm.mohesrCategory,
      buildingId: equipmentForm.buildingId,
      systemId: equipmentForm.systemId,
      quantity: Number(equipmentForm.quantity),
      status: equipmentForm.status,
      responsibleVendorId:
        equipmentForm.responsibleVendorId === '' ? null : equipmentForm.responsibleVendorId,
      proposedDeliveryDate:
        equipmentForm.proposedDeliveryDate === '' ? null : equipmentForm.proposedDeliveryDate,
      currentExpectedDate:
        equipmentForm.currentExpectedDate === '' ? null : equipmentForm.currentExpectedDate,
      warrantyOrLicenseExpiry:
        equipmentForm.warrantyOrLicenseExpiry === '' ? null : equipmentForm.warrantyOrLicenseExpiry,
      rackTotalU: equipmentForm.rackTotalU === '' ? undefined : Number(equipmentForm.rackTotalU),
      rackFreeU: equipmentForm.rackFreeU === '' ? undefined : Number(equipmentForm.rackFreeU),
      notes: equipmentForm.notes,
    };
    try {
      if (editingEquipmentId == null) {
        await apiPost('/equipment', payload);
      } else {
        await apiPatch(`/equipment/${editingEquipmentId}`, payload);
      }
      setEquipmentModalOpen(false);
      await reloadAll();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'تعذر حفظ بند الأجهزة');
    } finally {
      setIsSaving(false);
    }
  }

  async function toggleArchive(item: EquipmentItem) {
    if (item.id == null) return;
    await apiPatch(`/equipment/${item.id}/archive`, { isArchived: !item.isArchived });
    await reloadAll();
  }

  async function runImport() {
    if (importFile == null) return;
    setIsImporting(true);
    setImportError(null);
    setImportResult(null);
    try {
      const formData = new FormData();
      formData.append('file', importFile);
      const result = await apiPostForm<EquipmentImportResult>('/equipment/import-excel', formData);
      setImportResult(result);
      await reloadAll();
    } catch (err) {
      setImportError(err instanceof ApiError ? err.message : 'تعذر استيراد الملف');
    } finally {
      setIsImporting(false);
    }
  }

  async function runExport() {
    setIsExporting(true);
    try {
      const blob = await apiDownload('/equipment/export-excel');
      saveDownloadedFile(blob, 'mohesr-equipment.xlsx');
    } finally {
      setIsExporting(false);
    }
  }

  const systemColumns: Array<DataColumn<SystemCategory>> = [
    {
      key: 'code',
      headerAr: 'الرمز',
      render: (system) => (
        <span style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
          <BidiLtr>{system.shortToken}</BidiLtr>
          <span style={{ color: 'var(--color-text-muted)', fontSize: '12px' }}>
            <BidiLtr>{system.code}</BidiLtr>
          </span>
        </span>
      ),
    },
    { key: 'nameAr', headerAr: 'اسم النظام', render: (system) => system.nameAr },
    {
      key: 'matrix',
      headerAr: 'في مصفوفة التقدم',
      render: (system) => (system.showInProgressMatrix ? 'نعم' : 'لا'),
    },
    {
      key: 'active',
      headerAr: 'الحالة',
      render: (system) => (system.isActive ? 'نشط' : 'موقوف'),
    },
    ...(isAdmin
      ? [
          {
            key: 'actions',
            headerAr: 'إجراءات',
            render: (system: SystemCategory) => (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => openSystemModal(system)}
              >
                تعديل
              </button>
            ),
          } satisfies DataColumn<SystemCategory>,
        ]
      : []),
  ];

  const dcColumns: Array<DataColumn<DcReadinessItem>> = [
    {
      key: 'name',
      headerAr: 'النظام',
      render: (item) => (
        <span>
          {item.nameAr}
          <div style={{ fontSize: '11px', color: 'var(--color-text-muted)' }}>
            <BidiLtr>{item.nameEn}</BidiLtr>
          </div>
        </span>
      ),
    },
    {
      key: 'status',
      headerAr: 'الحالة',
      render: (item) => <StatusBadge spec={EQUIPMENT_STATUS_BADGES[item.status]} />,
    },
    {
      key: 'issue',
      headerAr: 'مشكلات',
      render: (item) =>
        item.hasIssue ? (
          <span style={{ color: 'var(--color-danger-fg)', fontWeight: 700 }}>توجد مشكلة</span>
        ) : (
          <span style={{ color: 'var(--color-text-secondary)' }}>لا مشكلات</span>
        ),
    },
    {
      key: 'vendor',
      headerAr: 'الجهة المسؤولة',
      render: (item) =>
        item.responsibleVendorId != null
          ? (vendorNameById.get(item.responsibleVendorId) ?? '—')
          : '—',
    },
    {
      key: 'expected',
      headerAr: 'التاريخ المتوقع',
      render: (item) => <span className="tnum">{dateText(item.expectedDate)}</span>,
    },
    {
      key: 'notes',
      headerAr: 'ملاحظات',
      render: (item) => item.notes || '—',
    },
    ...(canMutate
      ? [
          {
            key: 'actions',
            headerAr: 'إجراءات',
            render: (item: DcReadinessItem) => (
              <button type="button" className="btn btn-secondary" onClick={() => openDcModal(item)}>
                تحديث
              </button>
            ),
          } satisfies DataColumn<DcReadinessItem>,
        ]
      : []),
  ];

  const equipmentColumns: Array<DataColumn<EquipmentItem>> = [
    {
      key: 'code',
      headerAr: 'الكود',
      render: (item) => <BidiLtr>{item.itemCode}</BidiLtr>,
    },
    { key: 'description', headerAr: 'الوصف / الموديل', render: (item) => item.description },
    {
      key: 'category',
      headerAr: 'فئة الوزارة',
      render: (item) => MOHESR_EQUIPMENT_CATEGORY_LABELS_AR[item.mohesrCategory],
    },
    {
      key: 'building',
      headerAr: 'المبنى',
      render: (item) => buildingNameById.get(item.buildingId) ?? buildingCodeById.get(item.buildingId) ?? '—',
    },
    {
      key: 'system',
      headerAr: 'النظام',
      render: (item) => systemNameById.get(item.systemId) ?? '—',
    },
    {
      key: 'quantity',
      headerAr: 'الكمية',
      numeric: true,
      render: (item) => item.quantity,
    },
    {
      key: 'status',
      headerAr: 'الحالة',
      render: (item) => (
        <span style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap' }}>
          <StatusBadge spec={EQUIPMENT_STATUS_BADGES[item.status]} />
          {item.isLicenseExpired === true && <StatusBadge spec={LICENSE_EXPIRED_BADGE} />}
        </span>
      ),
    },
    {
      key: 'expiry',
      headerAr: 'انتهاء الضمان / الترخيص',
      render: (item) => <span className="tnum">{dateText(item.warrantyOrLicenseExpiry)}</span>,
    },
    {
      key: 'vendor',
      headerAr: 'المقاول',
      render: (item) =>
        item.responsibleVendorId != null ? (vendorNameById.get(item.responsibleVendorId) ?? '—') : '—',
    },
    {
      key: 'actions',
      headerAr: 'إجراءات',
      render: (item) => (
        <span style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap' }}>
          {item.mapPosition?.floorPlanId != null && (
            <button type="button" className="btn btn-secondary" onClick={() => navigate('/maps')}>
              عرض على الخطة
            </button>
          )}
          {canMutate && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => openEquipmentModal(item)}
            >
              تعديل
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void toggleArchive(item)}
            >
              {item.isArchived ? 'استعادة' : 'أرشفة'}
            </button>
          )}
        </span>
      ),
    },
  ];

  const tabs: Array<{ key: PageTab; labelAr: string }> = [
    { key: 'systems', labelAr: 'سجل الأنظمة' },
    { key: 'dc', labelAr: 'جاهزية مركز البيانات' },
    { key: 'equipment', labelAr: 'الأجهزة والمعدات' },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginTop: '20px' }}>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }} role="tablist" aria-label="أقسام الأنظمة والأجهزة">
        {tabs.map((entry) => (
          <button
            key={entry.key}
            type="button"
            role="tab"
            aria-selected={tab === entry.key}
            className={tab === entry.key ? 'btn btn-primary' : 'btn btn-secondary'}
            onClick={() => setTab(entry.key)}
          >
            {entry.labelAr}
          </button>
        ))}
      </div>

      {loadFailed && (
        <div className="card" style={{ color: 'var(--color-danger-fg)' }}>
          تعذر تحميل بيانات الأنظمة والأجهزة —{' '}
          <button type="button" className="btn btn-secondary" onClick={() => void reloadAll()}>
            إعادة المحاولة
          </button>
        </div>
      )}

      <UpdatingIndicator visible={refreshing} />

      {summary != null && (summary.expiredLicensesOverlay > 0 || summary.expiringLicenses.length > 0) && (
        <section aria-label="تنبيهات التراخيص والضمانات" className="card">
          <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '0 0 8px' }}>
            تنبيهات التراخيص والضمانات
          </h2>
          {summary.expiredLicensesOverlay > 0 && (
            <p style={{ margin: '0 0 6px', color: 'var(--color-danger-fg)', fontWeight: 600 }}>
              تراخيص / ضمانات منتهية: <span className="tnum">{summary.expiredLicensesOverlay}</span>
            </p>
          )}
          {summary.expiringLicenses.map((alert) => (
            <p key={alert.id} style={{ margin: '0 0 4px', color: 'var(--color-text-secondary)', fontSize: '14px' }}>
              <BidiLtr>{alert.itemCode}</BidiLtr> — {alert.description}: ينتهي خلال{' '}
              <span className="tnum">{alert.daysRemaining}</span> يوماً (
              <span className="tnum">{alert.warrantyOrLicenseExpiry.slice(0, 10)}</span>)
            </p>
          ))}
        </section>
      )}

      {tab === 'systems' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', margin: 0 }}>
              سجل الأنظمة
            </h1>
            {isAdmin && (
              <button type="button" className="btn btn-primary" onClick={() => openSystemModal()}>
                إضافة نظام
              </button>
            )}
          </div>
          {rackItems.length > 0 && (
            <section aria-label="سعة الراكات" className="card">
              <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '0 0 8px' }}>
                سعة الكبائن (الراكات 42U)
              </h2>
              <p style={{ margin: 0, color: 'var(--color-text-secondary)' }}>
                عدد الراكات: <strong className="tnum">{rackItems.length}</strong> — السعة الكلية:{' '}
                <strong className="tnum">{rackTotalU}U</strong> — المشغولة:{' '}
                <strong className="tnum">{rackTotalU - rackFreeU}U</strong> — الحرة:{' '}
                <strong className="tnum">{rackFreeU}U</strong>
              </p>
            </section>
          )}
          {initialLoading ? (
            <TableSkeleton />
          ) : (
            SYSTEM_DOMAIN_GROUPS.map((group) => (
              <section key={group} aria-label={SYSTEM_DOMAIN_GROUP_LABELS_AR[group]}>
                <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '4px 0 10px' }}>
                  {SYSTEM_DOMAIN_GROUP_LABELS_AR[group]}
                </h2>
                <DataTableOrCards
                  rows={systems.filter((system) => system.domainGroup === group)}
                  columns={systemColumns}
                  getRowKey={(system) => system.id ?? system.code}
                  cardTitle={(system) => system.nameAr}
                  cardBadge={(system) => <BidiLtr>{system.shortToken}</BidiLtr>}
                  emptyMessageAr="لا توجد أنظمة في هذا النطاق بعد"
                />
              </section>
            ))
          )}
        </>
      )}

      {tab === 'dc' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', margin: 0 }}>
              القسم أ — جاهزية مركز البيانات الكهروميكانيكية
            </h1>
            {!initialLoading && (
              <span style={{ color: 'var(--color-text-secondary)', fontSize: '14px' }}>
                أنظمة ذات مشكلات: <strong className="tnum">{dcIssuesCount}</strong> من{' '}
                <strong className="tnum">{dcItems.length}</strong>
              </span>
            )}
          </div>
          {initialLoading ? (
            <TableSkeleton />
          ) : (
            <DataTableOrCards
              rows={dcItems}
              columns={dcColumns}
              getRowKey={(item) => item.systemKey}
              cardTitle={(item) => item.nameAr}
              cardBadge={(item) => <StatusBadge spec={EQUIPMENT_STATUS_BADGES[item.status]} />}
              emptyMessageAr="لا توجد بنود جاهزية مسجلة بعد"
            />
          )}
        </>
      )}

      {tab === 'equipment' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', margin: 0 }}>
              القسم ب — جرد الأجهزة والمعدات (MOHESR)
            </h1>
            <span style={{ display: 'inline-flex', gap: '8px', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary" onClick={() => void runExport()} disabled={isExporting}>
                تصدير Excel (MOHESR)
              </button>
              {isAdmin && (
                <button type="button" className="btn btn-primary" onClick={() => openEquipmentModal()}>
                  إضافة بند
                </button>
              )}
            </span>
          </div>

          {initialLoading ? (
            <CardsSkeleton />
          ) : (
            summary != null && (
              <SummaryMatrixCard summary={summary} mode={summaryMode} onModeChange={setSummaryMode} />
            )
          )}

          <section aria-label="عوامل تصفية الجرد" className="card">
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                gap: '12px',
              }}
            >
              <div>
                <label style={labelStyle} htmlFor="eq-filter-category">الفئة</label>
                <select id="eq-filter-category" style={inputStyle} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                  <option value="">كل الفئات</option>
                  {MOHESR_EQUIPMENT_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {MOHESR_EQUIPMENT_CATEGORY_LABELS_AR[category]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label style={labelStyle} htmlFor="eq-filter-status">الحالة</label>
                <select id="eq-filter-status" style={inputStyle} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="">كل الحالات</option>
                  {EQUIPMENT_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {EQUIPMENT_STATUS_BADGES[status].labelAr}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label style={labelStyle} htmlFor="eq-filter-building">المبنى</label>
                <select id="eq-filter-building" style={inputStyle} value={buildingFilter} onChange={(e) => setBuildingFilter(e.target.value)}>
                  <option value="">كل المباني</option>
                  {buildings.map((building) => (
                    <option key={building.id} value={building.id}>
                      {building.nameAr}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label style={labelStyle} htmlFor="eq-filter-system">النظام</label>
                <select id="eq-filter-system" style={inputStyle} value={systemFilter} onChange={(e) => setSystemFilter(e.target.value)}>
                  <option value="">كل الأنظمة</option>
                  {systems.map((system) => (
                    <option key={system.id} value={system.id}>
                      {system.nameAr}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label style={labelStyle} htmlFor="eq-filter-vendor">المقاول</label>
                <select id="eq-filter-vendor" style={inputStyle} value={vendorFilter} onChange={(e) => setVendorFilter(e.target.value)}>
                  <option value="">كل المقاولين</option>
                  {vendors.map((vendor) => (
                    <option key={vendor.id} value={vendor.id}>
                      {vendor.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginTop: '12px' }}>
              <label className="checkbox-row">
                <input type="checkbox" checked={expiredOnly} onChange={(e) => setExpiredOnly(e.target.checked)} />
                ترخيص منتهٍ فقط
              </label>
              <label className="checkbox-row">
                <input type="checkbox" checked={expiringSoon} onChange={(e) => setExpiringSoon(e.target.checked)} />
                ينتهي خلال 30 يوماً
              </label>
              {isAdmin && (
                <label className="checkbox-row">
                  <input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} />
                  إظهار المؤرشفة
                </label>
              )}
            </div>
          </section>

          {isAdmin && (
            <section aria-label="استيراد جرد الأجهزة" className="card">
              <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '0 0 8px' }}>
                استيراد من Excel (نفس صيغة ملف الوزارة)
              </h2>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  type="file"
                  accept=".xlsx"
                  aria-label="ملف جرد الأجهزة"
                  onChange={(e) => setImportFile(e.target.files?.[0] ?? null)}
                  style={{
                    // R2-013: a native file input defaults to ~26px high. Give
                    // it a full 44px target, 16px text and a shrinkable box so
                    // it fits the phone width next to the import button.
                    minHeight: '44px',
                    width: '100%',
                    maxWidth: '100%',
                    boxSizing: 'border-box',
                    padding: '10px 12px',
                    fontSize: '16px',
                    borderRadius: '10px',
                    border: '1px solid var(--color-border-strong)',
                    background: '#ffffff',
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={importFile == null || isImporting}
                  onClick={() => void runImport()}
                >
                  {isImporting ? 'جارٍ الاستيراد…' : 'استيراد'}
                </button>
              </div>
              {importError != null && (
                <p style={{ color: 'var(--color-danger-fg)', margin: '10px 0 0' }}>{importError}</p>
              )}
              {importResult != null && (
                <div style={{ marginTop: '10px', fontSize: '14px', color: 'var(--color-text-secondary)' }}>
                  <p style={{ margin: '0 0 4px' }}>
                    تم إنشاء <strong className="tnum">{importResult.createdCount}</strong> بنداً
                    وتحديث <strong className="tnum">{importResult.updatedCount}</strong> — تخطي{' '}
                    <strong className="tnum">{importResult.skippedUserModifiedCount}</strong> بنداً
                    عدّله مستخدم (لا يُستبدل أبداً) — تحديث القسم أ:{' '}
                    <strong className="tnum">{importResult.dcUpdatedCount}</strong>
                  </p>
                  {importResult.warnings.map((warning) => (
                    <p key={warning} style={{ margin: '0 0 2px' }}>{warning}</p>
                  ))}
                  {importResult.rowErrors.map((error) => (
                    <p key={error.rowNumber} style={{ margin: '0 0 2px', color: 'var(--color-danger-fg)' }}>
                      {error.messageAr}
                    </p>
                  ))}
                </div>
              )}
            </section>
          )}

          {initialLoading ? (
            <TableSkeleton />
          ) : (
            <DataTableOrCards
              rows={equipment}
              columns={equipmentColumns}
              getRowKey={(item) => item.id ?? item.seedKey}
              cardTitle={(item) => item.description}
              cardBadge={(item) => (
                <span style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap' }}>
                  <StatusBadge spec={EQUIPMENT_STATUS_BADGES[item.status]} />
                  {item.isLicenseExpired === true && <StatusBadge spec={LICENSE_EXPIRED_BADGE} />}
                </span>
              )}
              emptyMessageAr="لا توجد بنود أجهزة مطابقة لعوامل التصفية"
            />
          )}
        </>
      )}

      <ModalOrSheet
        open={systemModalOpen}
        onClose={() => setSystemModalOpen(false)}
        titleAr={editingSystemId == null ? 'إضافة نظام' : 'تعديل نظام'}
      >
        <form onSubmit={(event) => void submitSystemForm(event)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {editingSystemId == null && (
              <div>
                <label style={labelStyle} htmlFor="sys-code">رمز النظام</label>
                <input
                  id="sys-code"
                  style={inputStyle}
                  value={systemForm.code}
                  onChange={(e) => setSystemForm({ ...systemForm, code: e.target.value })}
                  required
                />
              </div>
            )}
            <div>
              <label style={labelStyle} htmlFor="sys-name">اسم النظام</label>
              <input
                id="sys-name"
                style={inputStyle}
                value={systemForm.nameAr}
                onChange={(e) => setSystemForm({ ...systemForm, nameAr: e.target.value })}
                required
              />
            </div>
            <div>
              <label style={labelStyle} htmlFor="sys-token">الرمز المختصر (لاتيني)</label>
              <input
                id="sys-token"
                style={inputStyle}
                value={systemForm.shortToken}
                onChange={(e) => setSystemForm({ ...systemForm, shortToken: e.target.value })}
                required
              />
            </div>
            <div>
              <label style={labelStyle} htmlFor="sys-domain">النطاق</label>
              <select
                id="sys-domain"
                style={inputStyle}
                value={systemForm.domainGroup}
                onChange={(e) =>
                  setSystemForm({ ...systemForm, domainGroup: e.target.value as SystemDomainGroup })
                }
              >
                {SYSTEM_DOMAIN_GROUPS.map((group) => (
                  <option key={group} value={group}>
                    {SYSTEM_DOMAIN_GROUP_LABELS_AR[group]}
                  </option>
                ))}
              </select>
            </div>
            <label style={{ display: 'inline-flex', gap: '8px', alignItems: 'center', fontSize: '14px' }}>
              <input
                type="checkbox"
                checked={systemForm.showInProgressMatrix}
                onChange={(e) => setSystemForm({ ...systemForm, showInProgressMatrix: e.target.checked })}
              />
              يظهر في مصفوفة تقدم الاستلام
            </label>
            <label style={{ display: 'inline-flex', gap: '8px', alignItems: 'center', fontSize: '14px' }}>
              <input
                type="checkbox"
                checked={systemForm.isActive}
                onChange={(e) => setSystemForm({ ...systemForm, isActive: e.target.checked })}
              />
              نشط
            </label>
            {formError != null && <p style={{ color: 'var(--color-danger-fg)', margin: 0 }}>{formError}</p>}
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setSystemModalOpen(false)}>
                إلغاء
              </button>
              <button type="submit" className="btn btn-primary" disabled={isSaving}>
                {isSaving ? 'جارٍ الحفظ…' : 'حفظ'}
              </button>
            </div>
          </div>
        </form>
      </ModalOrSheet>

      <ModalOrSheet
        open={dcModalOpen}
        onClose={() => setDcModalOpen(false)}
        titleAr="تحديث جاهزية مركز البيانات"
      >
        <form onSubmit={(event) => void submitDcForm(event)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div>
              <label style={labelStyle} htmlFor="dc-status">الحالة</label>
              <select
                id="dc-status"
                style={inputStyle}
                value={dcForm.status}
                onChange={(e) => setDcForm({ ...dcForm, status: e.target.value as EquipmentStatus })}
              >
                {EQUIPMENT_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {EQUIPMENT_STATUS_BADGES[status].labelAr}
                  </option>
                ))}
              </select>
            </div>
            <label style={{ display: 'inline-flex', gap: '8px', alignItems: 'center', fontSize: '14px' }}>
              <input
                type="checkbox"
                checked={dcForm.notesFlagBlocker}
                onChange={(e) => setDcForm({ ...dcForm, notesFlagBlocker: e.target.checked })}
              />
              الملاحظات توثق عائقاً قائماً (مشكلة حتى لو الحالة «يعمل»)
            </label>
            <div>
              <label style={labelStyle} htmlFor="dc-vendor">الجهة المسؤولة</label>
              <select
                id="dc-vendor"
                style={inputStyle}
                value={dcForm.responsibleVendorId}
                onChange={(e) => setDcForm({ ...dcForm, responsibleVendorId: e.target.value })}
              >
                <option value="">— بدون —</option>
                {vendors.map((vendor) => (
                  <option key={vendor.id} value={vendor.id}>
                    {vendor.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle} htmlFor="dc-date">التاريخ المتوقع</label>
              <input
                id="dc-date"
                type="date"
                style={inputStyle}
                value={dcForm.expectedDate}
                onChange={(e) => setDcForm({ ...dcForm, expectedDate: e.target.value })}
              />
            </div>
            <div>
              <label style={labelStyle} htmlFor="dc-notes">ملاحظات</label>
              <textarea
                id="dc-notes"
                style={inputStyle}
                value={dcForm.notes}
                onChange={(e) => setDcForm({ ...dcForm, notes: e.target.value })}
                rows={3}
              />
            </div>
            {formError != null && <p style={{ color: 'var(--color-danger-fg)', margin: 0 }}>{formError}</p>}
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setDcModalOpen(false)}>
                إلغاء
              </button>
              <button type="submit" className="btn btn-primary" disabled={isSaving}>
                {isSaving ? 'جارٍ الحفظ…' : 'حفظ'}
              </button>
            </div>
          </div>
        </form>
      </ModalOrSheet>

      <ModalOrSheet
        open={equipmentModalOpen}
        onClose={() => setEquipmentModalOpen(false)}
        titleAr={editingEquipmentId == null ? 'إضافة بند أجهزة / ترخيص' : 'تعديل بند أجهزة / ترخيص'}
      >
        <form onSubmit={(event) => void submitEquipmentForm(event)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {editingEquipmentId == null && (
              <div>
                <label style={labelStyle} htmlFor="eq-code">كود البند (اختياري — يُولّد تلقائياً)</label>
                <input
                  id="eq-code"
                  style={inputStyle}
                  value={equipmentForm.itemCode}
                  onChange={(e) => setEquipmentForm({ ...equipmentForm, itemCode: e.target.value })}
                />
              </div>
            )}
            <div>
              <label style={labelStyle} htmlFor="eq-desc">الوصف / الموديل</label>
              <input
                id="eq-desc"
                style={inputStyle}
                value={equipmentForm.description}
                onChange={(e) => setEquipmentForm({ ...equipmentForm, description: e.target.value })}
                required
              />
            </div>
            <div>
              <label style={labelStyle} htmlFor="eq-category">فئة الوزارة</label>
              <select
                id="eq-category"
                style={inputStyle}
                value={equipmentForm.mohesrCategory}
                onChange={(e) =>
                  setEquipmentForm({
                    ...equipmentForm,
                    mohesrCategory: e.target.value as MohesrEquipmentCategory,
                  })
                }
              >
                {MOHESR_EQUIPMENT_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {MOHESR_EQUIPMENT_CATEGORY_LABELS_AR[category]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle} htmlFor="eq-building">المبنى</label>
              <select
                id="eq-building"
                style={inputStyle}
                value={equipmentForm.buildingId}
                onChange={(e) => setEquipmentForm({ ...equipmentForm, buildingId: e.target.value })}
                required
              >
                {buildings.map((building) => (
                  <option key={building.id} value={building.id}>
                    {building.nameAr}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle} htmlFor="eq-system">النظام المرتبط</label>
              <select
                id="eq-system"
                style={inputStyle}
                value={equipmentForm.systemId}
                onChange={(e) => setEquipmentForm({ ...equipmentForm, systemId: e.target.value })}
                required
              >
                {systems.map((system) => (
                  <option key={system.id} value={system.id}>
                    {system.nameAr}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle} htmlFor="eq-qty">الكمية</label>
              <input
                id="eq-qty"
                type="number"
                min={1}
                style={inputStyle}
                value={equipmentForm.quantity}
                onChange={(e) => setEquipmentForm({ ...equipmentForm, quantity: e.target.value })}
                required
              />
            </div>
            <div>
              <label style={labelStyle} htmlFor="eq-status">الحالة</label>
              <select
                id="eq-status"
                style={inputStyle}
                value={equipmentForm.status}
                onChange={(e) =>
                  setEquipmentForm({ ...equipmentForm, status: e.target.value as EquipmentStatus })
                }
              >
                {EQUIPMENT_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {EQUIPMENT_STATUS_BADGES[status].labelAr}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle} htmlFor="eq-vendor">المقاول المسؤول</label>
              <select
                id="eq-vendor"
                style={inputStyle}
                value={equipmentForm.responsibleVendorId}
                onChange={(e) => setEquipmentForm({ ...equipmentForm, responsibleVendorId: e.target.value })}
              >
                <option value="">— بدون —</option>
                {vendors.map((vendor) => (
                  <option key={vendor.id} value={vendor.id}>
                    {vendor.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle} htmlFor="eq-proposed">تاريخ التسليم المقترح</label>
              <input
                id="eq-proposed"
                type="date"
                style={inputStyle}
                value={equipmentForm.proposedDeliveryDate}
                onChange={(e) => setEquipmentForm({ ...equipmentForm, proposedDeliveryDate: e.target.value })}
              />
            </div>
            <div>
              <label style={labelStyle} htmlFor="eq-expected">تاريخ الإنجاز المتوقع الحالي</label>
              <input
                id="eq-expected"
                type="date"
                style={inputStyle}
                value={equipmentForm.currentExpectedDate}
                onChange={(e) => setEquipmentForm({ ...equipmentForm, currentExpectedDate: e.target.value })}
              />
            </div>
            <div>
              <label style={labelStyle} htmlFor="eq-expiry">انتهاء الضمان / الترخيص</label>
              <input
                id="eq-expiry"
                type="date"
                style={inputStyle}
                value={equipmentForm.warrantyOrLicenseExpiry}
                onChange={(e) => setEquipmentForm({ ...equipmentForm, warrantyOrLicenseExpiry: e.target.value })}
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={labelStyle} htmlFor="eq-rack-total">سعة الراك الكلية (U)</label>
                <input
                  id="eq-rack-total"
                  type="number"
                  min={0}
                  style={inputStyle}
                  value={equipmentForm.rackTotalU}
                  onChange={(e) => setEquipmentForm({ ...equipmentForm, rackTotalU: e.target.value })}
                />
              </div>
              <div>
                <label style={labelStyle} htmlFor="eq-rack-free">السعة الحرة (U)</label>
                <input
                  id="eq-rack-free"
                  type="number"
                  min={0}
                  style={inputStyle}
                  value={equipmentForm.rackFreeU}
                  onChange={(e) => setEquipmentForm({ ...equipmentForm, rackFreeU: e.target.value })}
                />
              </div>
            </div>
            <div>
              <label style={labelStyle} htmlFor="eq-notes">ملاحظات</label>
              <textarea
                id="eq-notes"
                style={inputStyle}
                value={equipmentForm.notes}
                onChange={(e) => setEquipmentForm({ ...equipmentForm, notes: e.target.value })}
                rows={2}
              />
            </div>
            {formError != null && <p style={{ color: 'var(--color-danger-fg)', margin: 0 }}>{formError}</p>}
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setEquipmentModalOpen(false)}>
                إلغاء
              </button>
              <button type="submit" className="btn btn-primary" disabled={isSaving}>
                {isSaving ? 'جارٍ الحفظ…' : 'حفظ'}
              </button>
            </div>
          </div>
        </form>
      </ModalOrSheet>
    </div>
  );
}
