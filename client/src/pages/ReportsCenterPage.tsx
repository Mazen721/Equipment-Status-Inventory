import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import {
  OBSTACLE_SEVERITIES,
  OBSTACLE_SEVERITY_BADGES,
  OBSTACLE_STATUSES,
  OBSTACLE_STATUS_BADGES,
  REPORT_TITLES_AR,
  REPORT_TYPES,
  type AnyReportData,
  type BuildingListItem,
  type HandoverPlanListItem,
  type ReportType,
  type SystemCategory,
  type VendorListItem,
} from 'shared';
import ReportSheet from '../components/reports/ReportSheet.js';
import { UpdatingIndicator } from '../components/ui/LoadingSkeleton.js';
import { ApiError, apiDownload, apiGet, saveDownloadedFile } from '../lib/api-client.js';
import { getBuildings, getSystems, getVendors } from '../lib/reference-data.js';
import { useLoadState } from '../lib/use-load-state.js';

// Official Reports Center (FR-023, T067): parameter filters per report,
// live A4 print preview of the /data payload (printed via @media print —
// never a server binary PDF), and .xlsx downloads. URL query params
// (?reportType=…&vendorId=…) auto-select a contractor-filtered report,
// which is how VendorsAndUsersPage deep-links here.

interface ReportFilters {
  date: string;
  dateFrom: string;
  dateTo: string;
  buildingId: string;
  systemId: string;
  severity: string;
  status: string;
  vendorId: string;
  handoverPlanId: string;
}

const EMPTY_FILTERS: ReportFilters = {
  date: new Date().toISOString().slice(0, 10),
  dateFrom: '',
  dateTo: '',
  buildingId: '',
  systemId: '',
  severity: '',
  status: '',
  vendorId: '',
  handoverPlanId: '',
};

const inputStyle = {
  width: '100%',
  minHeight: '44px',
  padding: '8px 10px',
  borderRadius: '10px',
  border: '1px solid var(--color-border-strong)',
  background: '#ffffff',
  color: 'var(--color-text-body)',
} as const;

function Field({ labelAr, children }: { labelAr: string; children: ReactNode }) {
  return (
    <label style={{ display: 'block', minWidth: '170px', flex: '1 1 170px' }}>
      <span
        style={{
          display: 'block',
          marginBottom: '6px',
          fontSize: '13px',
          fontWeight: 600,
          color: 'var(--color-text-secondary)',
        }}
      >
        {labelAr}
      </span>
      {children}
    </label>
  );
}

function buildQuery(reportType: ReportType, filters: ReportFilters): string {
  const params = new URLSearchParams();
  const set = (key: string, value: string) => {
    if (value !== '') params.set(key, value);
  };
  if (reportType === 'daily-handover') {
    set('date', filters.date);
    set('buildingId', filters.buildingId);
    set('systemId', filters.systemId);
    set('vendorId', filters.vendorId);
  } else if (reportType === 'obstacles') {
    set('buildingId', filters.buildingId);
    set('systemId', filters.systemId);
    set('severity', filters.severity);
    set('status', filters.status);
    set('vendorId', filters.vendorId);
    set('dateFrom', filters.dateFrom);
    set('dateTo', filters.dateTo);
  } else if (reportType === 'final-handover') {
    set('handoverPlanId', filters.handoverPlanId);
  } else if (reportType === 'spaces-survey') {
    set('buildingId', filters.buildingId);
  } else if (reportType === 'mohesr-equipment') {
    set('vendorId', filters.vendorId);
  }
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

function initialReportState(search: string): {
  type: ReportType;
  filters: ReportFilters;
} {
  const params = new URLSearchParams(search);
  const typeParam = params.get('reportType');
  const vendorParam = params.get('vendorId');
  if (typeParam == null && vendorParam == null) {
    return { type: 'daily-handover', filters: EMPTY_FILTERS };
  }
  return {
    type: REPORT_TYPES.includes(typeParam as ReportType)
      ? (typeParam as ReportType)
      : 'obstacles',
    filters: { ...EMPTY_FILTERS, vendorId: vendorParam ?? '' },
  };
}

export default function ReportsCenterPage() {
  const location = useLocation();
  // Lazy-init from URL params: initializing to daily-handover and then
  // applying params in an effect fetched the wrong report first.
  const [initial] = useState(() => initialReportState(location.search));
  const [reportType, setReportType] = useState<ReportType>(initial.type);
  const [filters, setFilters] = useState<ReportFilters>(initial.filters);
  const [applied, setApplied] = useState<{ type: ReportType; filters: ReportFilters }>(initial);
  const [data, setData] = useState<AnyReportData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);

  const { initialLoading: refsInitialLoading, run: runRefs } = useLoadState();
  const [buildings, setBuildings] = useState<BuildingListItem[]>([]);
  const [systems, setSystems] = useState<SystemCategory[]>([]);
  const [vendors, setVendors] = useState<VendorListItem[]>([]);
  const [plans, setPlans] = useState<HandoverPlanListItem[]>([]);

  // One-click contractor reports arrive as URL query params (also when
  // navigating here while already mounted).
  const appliedSearchRef = useRef(location.search);
  useEffect(() => {
    if (appliedSearchRef.current === location.search) return;
    appliedSearchRef.current = location.search;
    const next = initialReportState(location.search);
    setReportType(next.type);
    setFilters(next.filters);
    setApplied(next);
  }, [location.search]);

  useEffect(() => {
    void runRefs(async () => {
      try {
        const [buildingsRes, systemsRes, vendorsRes, plansRes] = await Promise.all([
          getBuildings(),
          getSystems(),
          getVendors(),
          apiGet<{ plans: HandoverPlanListItem[] }>('/handover-plans'),
        ]);
        setBuildings(buildingsRes);
        setSystems(systemsRes);
        setVendors(vendorsRes);
        setPlans(plansRes.plans.filter((plan) => plan.approvalStatus === 'approved'));
      } catch {
        // Filter option lists are auxiliary; the report itself reports errors.
      }
    });
  }, [runRefs]);

  const loadSequence = useRef(0);
  const loadReport = useCallback(async (type: ReportType, activeFilters: ReportFilters) => {
    // Any earlier in-flight response becomes stale the moment the applied
    // report changes; ignoring it prevents a slow daily-handover response from
    // repopulating the screen after the user moved to final-handover (R2-010).
    const sequence = ++loadSequence.current;
    // R2-010: the final-handover certificate is generated strictly from a
    // frozen snapshot, so the endpoint returns 422 until an approved plan is
    // chosen. Skip the request entirely (no console/network error) and let the
    // empty state prompt for a plan instead.
    if (type === 'final-handover' && activeFilters.handoverPlanId === '') {
      setData(null);
      setLoadError(null);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setLoadError(null);
    try {
      const payload = await apiGet<AnyReportData>(
        `/reports/${type}/data${buildQuery(type, activeFilters)}`,
      );
      if (sequence !== loadSequence.current) return;
      setData(payload);
    } catch (err) {
      if (sequence !== loadSequence.current) return;
      setData(null);
      setLoadError(
        err instanceof ApiError ? err.message : 'تعذر تحميل التقرير، حاول مرة أخرى',
      );
    } finally {
      if (sequence === loadSequence.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport(applied.type, applied.filters);
  }, [applied, loadReport]);

  const buildingNameById = useMemo(
    () => new Map(buildings.map((b) => [b.id ?? '', b.nameAr])),
    [buildings],
  );
  const systemNameById = useMemo(
    () => new Map(systems.map((s) => [s.id ?? '', s.nameAr])),
    [systems],
  );

  const applyFilters = () => setApplied({ type: reportType, filters });
  const changeReportType = (next: ReportType) => {
    setReportType(next);
    // Applying the type lets the load effect clear stale data; its R2-010
    // guard suppresses the fetch until a final-handover plan is chosen.
    setApplied({ type: next, filters });
  };

  const downloadExcel = async () => {
    setIsDownloading(true);
    try {
      const blob = await apiDownload(
        `/reports/${applied.type}/excel${buildQuery(applied.type, applied.filters)}`,
      );
      saveDownloadedFile(blob, `${applied.type}.xlsx`);
    } catch (err) {
      setLoadError(
        err instanceof ApiError ? err.message : 'تعذر تنزيل ملف Excel، حاول مرة أخرى',
      );
    } finally {
      setIsDownloading(false);
    }
  };

  const showBuilding = ['daily-handover', 'obstacles', 'spaces-survey'].includes(reportType);
  const showSystem = ['daily-handover', 'obstacles'].includes(reportType);
  const showVendor = ['daily-handover', 'obstacles', 'mohesr-equipment'].includes(reportType);

  return (
    <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <section className="card no-print">
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '12px',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', margin: 0 }}>
            مركز التقارير الرسمية
          </h1>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void downloadExcel()}
              disabled={isDownloading || data == null}
            >
              {isDownloading ? 'جارٍ التنزيل…' : 'تنزيل Excel'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.print()}
              disabled={data == null}
            >
              طباعة / حفظ PDF
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', marginTop: '16px' }}>
          <Field labelAr="نوع التقرير">
            <select
              style={inputStyle}
              value={reportType}
              onChange={(event) => changeReportType(event.target.value as ReportType)}
            >
              {REPORT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {REPORT_TITLES_AR[type]}
                </option>
              ))}
            </select>
          </Field>

          {reportType === 'daily-handover' && (
            <Field labelAr="تاريخ اليوم">
              <input
                type="date"
                style={inputStyle}
                value={filters.date}
                onChange={(event) => setFilters({ ...filters, date: event.target.value })}
              />
            </Field>
          )}

          {reportType === 'final-handover' && (
            <Field labelAr="خطة الاستلام المعتمدة">
              <select
                style={inputStyle}
                disabled={refsInitialLoading}
                value={filters.handoverPlanId}
                onChange={(event) =>
                  setFilters({ ...filters, handoverPlanId: event.target.value })
                }
              >
                <option value="">اختر خطة معتمدة…</option>
                {plans.map((plan) => (
                  <option key={plan.id} value={plan.id ?? ''}>
                    {buildingNameById.get(plan.buildingId) ?? plan.buildingId} ×{' '}
                    {systemNameById.get(plan.systemId) ?? plan.systemId}
                  </option>
                ))}
              </select>
            </Field>
          )}

          {showBuilding && (
            <Field labelAr="المبنى">
              <select
                style={inputStyle}
                disabled={refsInitialLoading}
                value={filters.buildingId}
                onChange={(event) => setFilters({ ...filters, buildingId: event.target.value })}
              >
                <option value="">كل المباني</option>
                {buildings.map((building) => (
                  <option key={building.id} value={building.id ?? ''}>
                    {building.nameAr}
                  </option>
                ))}
              </select>
            </Field>
          )}

          {showSystem && (
            <Field labelAr="النظام">
              <select
                style={inputStyle}
                disabled={refsInitialLoading}
                value={filters.systemId}
                onChange={(event) => setFilters({ ...filters, systemId: event.target.value })}
              >
                <option value="">كل الأنظمة</option>
                {systems.map((system) => (
                  <option key={system.id} value={system.id ?? ''}>
                    {system.nameAr}
                  </option>
                ))}
              </select>
            </Field>
          )}

          {reportType === 'obstacles' && (
            <>
              <Field labelAr="الخطورة">
                <select
                  style={inputStyle}
                  value={filters.severity}
                  onChange={(event) => setFilters({ ...filters, severity: event.target.value })}
                >
                  <option value="">كل درجات الخطورة</option>
                  {OBSTACLE_SEVERITIES.map((severity) => (
                    <option key={severity} value={severity}>
                      {OBSTACLE_SEVERITY_BADGES[severity].labelAr}
                    </option>
                  ))}
                </select>
              </Field>
              <Field labelAr="الحالة">
                <select
                  style={inputStyle}
                  value={filters.status}
                  onChange={(event) => setFilters({ ...filters, status: event.target.value })}
                >
                  <option value="">كل الحالات</option>
                  {OBSTACLE_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {OBSTACLE_STATUS_BADGES[status].labelAr}
                    </option>
                  ))}
                </select>
              </Field>
              <Field labelAr="من تاريخ">
                <input
                  type="date"
                  style={inputStyle}
                  value={filters.dateFrom}
                  onChange={(event) => setFilters({ ...filters, dateFrom: event.target.value })}
                />
              </Field>
              <Field labelAr="إلى تاريخ">
                <input
                  type="date"
                  style={inputStyle}
                  value={filters.dateTo}
                  onChange={(event) => setFilters({ ...filters, dateTo: event.target.value })}
                />
              </Field>
            </>
          )}

          {showVendor && (
            <Field labelAr="المقاول">
              <select
                style={inputStyle}
                disabled={refsInitialLoading}
                value={filters.vendorId}
                onChange={(event) => setFilters({ ...filters, vendorId: event.target.value })}
              >
                <option value="">كل المقاولين</option>
                {vendors.map((vendor) => (
                  <option key={vendor.id} value={vendor.id ?? ''}>
                    {vendor.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>

        <div style={{ marginTop: '14px' }}>
          <button type="button" className="btn btn-primary" onClick={applyFilters}>
            تطبيق المرشحات
          </button>
        </div>
        {loadError != null && (
          <p style={{ color: 'var(--color-danger-fg)', margin: '12px 0 0' }} role="alert">
            {loadError}
          </p>
        )}
      </section>

      {isLoading && data == null ? (
        <div className="skeleton-block" style={{ height: '420px' }} aria-label="جارٍ تحميل التقرير" />
      ) : data != null ? (
        <div>
          <div className="no-print">
            <UpdatingIndicator visible={isLoading} />
          </div>
          <ReportSheet data={data} />
        </div>
      ) : (
        !isLoading &&
        loadError == null && (
          <section className="card">
            <p style={{ color: 'var(--color-text-secondary)', margin: 0 }}>
              {reportType === 'final-handover' && filters.handoverPlanId === ''
                ? 'اختر خطة استلام معتمدة ثم اضغط «تطبيق المرشحات» لعرض شهادة الاستلام النهائي.'
                : 'اختر نوع التقرير والمرشحات لعرض المعاينة الرسمية.'}
            </p>
          </section>
        )
      )}
    </div>
  );
}
