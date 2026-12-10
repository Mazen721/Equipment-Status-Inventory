import { useState } from 'react';
import {
  EQUIPMENT_STATUSES,
  EQUIPMENT_STATUS_BADGES,
  INSPECTION_STATUS_BADGES,
  MOHESR_EQUIPMENT_CATEGORIES,
  MOHESR_EQUIPMENT_CATEGORY_LABELS_AR,
  MOHESR_EQUIPMENT_CATEGORY_LABELS_EN,
  OBSTACLE_SEVERITY_BADGES,
  OBSTACLE_STATUS_BADGES,
  READINESS_RESPONSE_BADGES,
  ROOM_ATTRIBUTES,
  type AnyReportData,
  type DailyHandoverReportData,
  type FinalHandoverReportData,
  type MohesrEquipmentReportData,
  type MohesrReadinessReportData,
  type ObstaclesReportData,
  type ReportMeta,
  type SpacesSurveyReportData,
} from 'shared';
import BidiLtr from '../ui/BidiLtr.js';
import StatusBadge from '../ui/StatusBadge.js';

// The printable report documents (FR-023, DESIGN.md §10.11). Each sheet is a
// faithful paper rendering of the /api/reports/:reportType/data payload:
// reports 1–4 Arabic RTL, reports 5–6 bilingual MOHESR layout with Arabic
// status labels. Certificate #3 renders only snapshot fields — the payload
// itself is snapshot-sourced server-side.

function formatDateTime(iso: string | null): string {
  return iso == null ? '—' : iso.slice(0, 16).replace('T', ' ');
}

function formatDate(iso: string | null): string {
  return iso == null ? '—' : iso.slice(0, 10);
}

function ReportMasthead({ meta }: { meta: ReportMeta }) {
  const [emblemFailed, setEmblemFailed] = useState(false);
  return (
    <>
      <div className="sheet-masthead">
        {emblemFailed ? (
          <span aria-hidden="true" style={{ width: '64px', height: '64px', flexShrink: 0 }} />
        ) : (
          <img
            src="/mnu-emblem-128.png"
            alt="شعار جامعة المنصورة الأهلية"
            width={64}
            height={64}
            style={{ width: '64px', height: '64px', objectFit: 'contain' }}
            onError={() => setEmblemFailed(true)}
          />
        )}
        <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.4 }}>
          <span style={{ fontWeight: 800, fontSize: '16px', color: '#04143b' }}>
            جامعة المنصورة الأهلية
          </span>
          <span style={{ fontWeight: 600, fontSize: '13px', color: 'var(--color-text-secondary)' }}>
            منصة أنظمة التيار الخفيف والتحول الرقمي
          </span>
        </span>
      </div>
      <h1 className="sheet-title">{meta.titleAr}</h1>
      <p className="sheet-meta">
        أُصدر بتاريخ <BidiLtr>{formatDateTime(meta.generatedAt)}</BidiLtr> بواسطة{' '}
        {meta.generatedByNameAr}
      </p>
      <hr className="sheet-divider" />
    </>
  );
}

function SummaryTable({ rows }: { rows: Array<[string, string | number]> }) {
  return (
    <table className="report-table" style={{ maxWidth: '560px' }}>
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <td style={{ fontWeight: 700, color: '#04143b', width: '55%' }}>{label}</td>
            <td className="numeric">{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PreparedBySignature({ nameAr }: { nameAr: string }) {
  return (
    <div className="signature-block">
      <div className="signature-cell">
        <div className="signature-line">إعداد: {nameAr}</div>
      </div>
      <div className="signature-cell">
        <div className="signature-line">الاعتماد</div>
      </div>
    </div>
  );
}

function DailyHandoverSheet({ data }: { data: DailyHandoverReportData }) {
  return (
    <>
      <SummaryTable
        rows={[
          ['تاريخ التقرير', data.date],
          ['إجمالي الفحوصات', data.summary.inspectedCount],
          ['ناجح', data.summary.passedCount],
          ['معوق', data.summary.blockedCount],
          ['غير قابل للفحص', data.summary.notTestableCount],
          ['معوقات جديدة', data.summary.newObstaclesCount],
        ]}
      />
      <h2 className="sheet-section-title">فحوصات اليوم</h2>
      <div className="report-table-wrap">
        <table className="report-table">
          <thead>
            <tr>
              <th>كود النقطة</th>
              <th>النقطة</th>
              <th>المبنى</th>
              <th>النظام</th>
              <th>المفتش</th>
              <th>النتيجة</th>
              <th>وقت الفحص</th>
              <th>ملاحظات</th>
            </tr>
          </thead>
          <tbody>
            {data.inspections.map((row) => (
              <tr key={`${row.pointCode}-${row.syncedAt}`}>
                <td>
                  <BidiLtr>{row.pointCode}</BidiLtr>
                </td>
                <td>{row.pointTitleAr}</td>
                <td>{row.buildingNameAr}</td>
                <td>{row.systemNameAr}</td>
                <td>{row.inspectorNameAr}</td>
                <td>{row.resultLabelAr}</td>
                <td>
                  <BidiLtr>{formatDateTime(row.capturedAt)}</BidiLtr>
                </td>
                <td>{row.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2 className="sheet-section-title">المعوقات الجديدة</h2>
      <div className="report-table-wrap">
        <table className="report-table">
          <thead>
            <tr>
              <th>الكود</th>
              <th>نقطة الفحص</th>
              <th>التصنيف</th>
              <th>الوصف</th>
              <th>الخطورة</th>
              <th>المقاول المسؤول</th>
              <th>الموعد المستهدف</th>
            </tr>
          </thead>
          <tbody>
            {data.newObstacles.map((row) => (
              <tr key={row.code}>
                <td>
                  <BidiLtr>{row.code}</BidiLtr>
                </td>
                <td>
                  <BidiLtr>{row.pointCode}</BidiLtr>
                </td>
                <td>{row.categoryAr}</td>
                <td>{row.descriptionAr}</td>
                <td>{row.severityLabelAr}</td>
                <td>{row.vendorName}</td>
                <td>
                  <BidiLtr>{formatDate(row.targetDeadline)}</BidiLtr>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PreparedBySignature nameAr={data.meta.generatedByNameAr} />
    </>
  );
}

function ObstaclesSheet({ data }: { data: ObstaclesReportData }) {
  return (
    <>
      <SummaryTable
        rows={[
          ['إجمالي المعوقات', data.summary.total],
          ['مغلقة', data.summary.closedCount],
          ['متجاوزة للموعد', data.summary.overdueCount],
          [
            'متوسط مدة الإغلاق (يوم)',
            data.summary.averageClosureDays ?? '—',
          ],
        ]}
      />
      <h2 className="sheet-section-title">سجل المعوقات</h2>
      <div className="report-table-wrap">
        <table className="report-table">
          <thead>
            <tr>
              <th>الكود</th>
              <th>نقطة الفحص</th>
              <th>المبنى / النظام</th>
              <th>التصنيف والوصف</th>
              <th>الخطورة</th>
              <th>الحالة</th>
              <th>المقاول</th>
              <th>تاريخ البلاغ</th>
              <th>الموعد المستهدف</th>
              <th>مدة الإغلاق (يوم)</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.code}>
                <td>
                  <BidiLtr>{row.code}</BidiLtr>
                </td>
                <td>
                  <BidiLtr>{row.pointCode}</BidiLtr>
                </td>
                <td>
                  {row.buildingNameAr}
                  <br />
                  {row.systemNameAr}
                </td>
                <td>
                  <strong>{row.categoryAr}</strong>
                  <br />
                  {row.descriptionAr}
                  {row.resolutionNotes !== '' && (
                    <>
                      <br />
                      <em>الحل: {row.resolutionNotes}</em>
                    </>
                  )}
                </td>
                <td>
                  <StatusBadge spec={OBSTACLE_SEVERITY_BADGES[row.severity]} />
                </td>
                <td>
                  <StatusBadge spec={OBSTACLE_STATUS_BADGES[row.status]} />
                  {row.isOverdue && (
                    <div style={{ color: '#b91c1c', fontWeight: 700, marginTop: '4px' }}>
                      متجاوز للموعد
                    </div>
                  )}
                </td>
                <td>{row.vendorName}</td>
                <td>
                  <BidiLtr>{formatDate(row.reportedAt)}</BidiLtr>
                </td>
                <td>
                  <BidiLtr>{formatDate(row.targetDeadline)}</BidiLtr>
                </td>
                <td className="numeric">{row.closureDurationDays ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PreparedBySignature nameAr={data.meta.generatedByNameAr} />
    </>
  );
}

function FinalHandoverSheet({ data }: { data: FinalHandoverReportData }) {
  const metrics = data.summaryMetrics;
  return (
    <>
      <SummaryTable
        rows={[
          ['المبنى', `${data.buildingNameAr} (${data.buildingCode})`],
          ['النظام', `${data.systemNameAr} (${data.systemCode})`],
          ['النقاط المخططة', metrics.plannedPointCount],
          ['إجمالي النقاط', metrics.totalPoints],
          ['ناجح', metrics.passedPoints],
          ['معوق', metrics.blockedPoints],
          ['غير قابل للفحص', metrics.notTestablePoints],
          ['معوقات مغلقة', metrics.closedObstacles],
          ['معوقات مفتوحة (استثناء)', metrics.openExceptionObstacles],
        ]}
      />
      {data.exceptionNotes != null && (
        <p style={{ marginTop: '12px' }}>
          <strong style={{ color: '#04143b' }}>ملاحظات الاستثناء:</strong> {data.exceptionNotes}
        </p>
      )}
      <h2 className="sheet-section-title">سجل نقاط الفحص</h2>
      <div className="report-table-wrap">
        <table className="report-table">
          <thead>
            <tr>
              <th>الكود</th>
              <th>النقطة</th>
              <th>الدور</th>
              <th>الفراغ</th>
              <th>الحالة</th>
              <th>آخر فحص</th>
              <th>المفتش</th>
            </tr>
          </thead>
          <tbody>
            {data.pointRoster.map((row) => (
              <tr key={row.code}>
                <td>
                  <BidiLtr>{row.code}</BidiLtr>
                </td>
                <td>{row.titleAr}</td>
                <td>{row.floorLabelAr ?? '—'}</td>
                <td>{row.spaceCode != null ? <BidiLtr>{row.spaceCode}</BidiLtr> : '—'}</td>
                <td>
                  <StatusBadge spec={INSPECTION_STATUS_BADGES[row.status]} />
                </td>
                <td>
                  <BidiLtr>{formatDateTime(row.lastInspectedAt)}</BidiLtr>
                </td>
                <td>{row.lastInspectedByNameAr ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2 className="sheet-section-title">سجل المعوقات</h2>
      <div className="report-table-wrap">
        <table className="report-table">
          <thead>
            <tr>
              <th>الكود</th>
              <th>نقطة الفحص</th>
              <th>التصنيف والوصف</th>
              <th>الخطورة</th>
              <th>الحالة</th>
              <th>المقاول</th>
              <th>تاريخ البلاغ</th>
              <th>تاريخ الإغلاق</th>
              <th>مدة الإغلاق (يوم)</th>
            </tr>
          </thead>
          <tbody>
            {data.obstacleLog.map((row) => (
              <tr key={row.code}>
                <td>
                  <BidiLtr>{row.code}</BidiLtr>
                </td>
                <td>
                  <BidiLtr>{row.handoverPointCode}</BidiLtr>
                </td>
                <td>
                  <strong>{row.categoryAr}</strong>
                  <br />
                  {row.descriptionAr}
                </td>
                <td>{row.severityLabelAr}</td>
                <td>{row.statusLabelAr}</td>
                <td>{row.vendorName}</td>
                <td>
                  <BidiLtr>{formatDate(row.reportedAt)}</BidiLtr>
                </td>
                <td>
                  <BidiLtr>{formatDate(row.closedAt)}</BidiLtr>
                </td>
                <td className="numeric">{row.closureDurationDays ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="signature-block">
        <div className="signature-cell">
          <div className="signature-line">توقيع المُسلِّم (المقاول)</div>
        </div>
        <div className="signature-cell">
          <div className="signature-line">توقيع المستلم (مهندس الفحص)</div>
        </div>
        <div className="signature-cell">
          <div className="signature-line">اعتماد: {data.approvedByNameAr}</div>
          <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>
            بتاريخ <BidiLtr>{formatDateTime(data.approvedAt)}</BidiLtr>
          </div>
        </div>
      </div>
    </>
  );
}

function SpacesSurveySheet({ data }: { data: SpacesSurveyReportData }) {
  return (
    <>
      <h2 className="sheet-section-title" style={{ marginTop: 0 }}>
        إجماليات المباني
      </h2>
      <div className="report-table-wrap">
        <table className="report-table">
          <thead>
            <tr>
              <th>المبنى</th>
              <th className="numeric">عدد الفراغات</th>
              <th className="numeric">إجمالي الطلاب</th>
              <th className="numeric">إجمالي المساحة (م²)</th>
            </tr>
          </thead>
          <tbody>
            {data.buildingTotals.map((row) => (
              <tr key={row.buildingCode}>
                <td>
                  {row.buildingNameAr} (<BidiLtr>{row.buildingCode}</BidiLtr>)
                </td>
                <td className="numeric">{row.spacesCount}</td>
                <td className="numeric">{row.studentCapacityTotal}</td>
                <td className="numeric">{row.areaSqmTotal}</td>
              </tr>
            ))}
            <tr>
              <td style={{ fontWeight: 700 }}>الإجمالي العام</td>
              <td className="numeric" style={{ fontWeight: 700 }}>
                {data.totals.spacesCount}
              </td>
              <td className="numeric" style={{ fontWeight: 700 }}>
                {data.totals.studentCapacityTotal}
              </td>
              <td className="numeric" style={{ fontWeight: 700 }}>
                {data.totals.areaSqmTotal}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <h2 className="sheet-section-title">مصفوفة الفراغات والتجهيزات الذكية</h2>
      <div className="report-table-wrap">
        <table className="report-table report-table-wide">
          <thead>
            <tr>
              <th>المبنى</th>
              <th>الدور</th>
              <th>الكود</th>
              <th>الفراغ</th>
              <th>النوع</th>
              <th className="numeric">الطلاب</th>
              <th className="numeric">المساحة</th>
              {ROOM_ATTRIBUTES.map((attribute) => (
                <th key={attribute.key}>{attribute.labelAr}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={`${row.buildingCode}-${row.code}`}>
                <td>
                  <BidiLtr>{row.buildingCode}</BidiLtr>
                </td>
                <td>{row.floorLabelAr}</td>
                <td>
                  <BidiLtr>{row.code}</BidiLtr>
                </td>
                <td>{row.nameAr}</td>
                <td>{row.spaceTypeLabelAr}</td>
                <td className="numeric">{row.studentCapacity ?? '—'}</td>
                <td className="numeric">{row.areaSqm ?? '—'}</td>
                {ROOM_ATTRIBUTES.map((attribute) => (
                  <td key={attribute.key}>{row.attributeTexts[attribute.key]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PreparedBySignature nameAr={data.meta.generatedByNameAr} />
    </>
  );
}

function MohesrEquipmentSheet({ data }: { data: MohesrEquipmentReportData }) {
  return (
    <>
      <h2 className="sheet-section-title" style={{ marginTop: 0 }}>
        ملف الجامعة — University Profile
      </h2>
      <SummaryTable
        rows={[
          ['University Name / اسم الجامعة', data.universityProfile?.universityName ?? '—'],
          ['University Type / نوع الجامعة', data.universityProfile?.universityType ?? '—'],
          ['Assessment Date / تاريخ التقييم', data.universityProfile?.assessmentDate ?? '—'],
        ]}
      />
      <h2 className="sheet-section-title">
        القسم أ — جاهزية مركز البيانات / Section A — Data Center Readiness
      </h2>
      <div className="report-table-wrap">
        <table className="report-table">
          <thead>
            <tr>
              <th>System / النظام</th>
              <th>Description / الوصف</th>
              <th>Status / الحالة</th>
              <th>Responsible Party / الجهة المسؤولة</th>
              <th>Expected Date / التاريخ المتوقع</th>
              <th>Notes / ملاحظات</th>
            </tr>
          </thead>
          <tbody>
            {data.dcRows.map((row) => (
              <tr key={row.nameEn}>
                <td>
                  <BidiLtr>{row.nameEn}</BidiLtr> / {row.nameAr}
                </td>
                <td>{row.description}</td>
                <td>
                  <BidiLtr>{row.statusLabelEn}</BidiLtr>
                  <br />
                  {row.statusLabelAr}
                </td>
                <td>{row.vendorName}</td>
                <td>
                  <BidiLtr>{formatDate(row.expectedDate)}</BidiLtr>
                </td>
                <td>{row.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2 className="sheet-section-title">القسم ب — جرد الأجهزة / Section B — Equipment Inventory</h2>
      <div className="report-table-wrap">
        <table className="report-table">
          <thead>
            <tr>
              <th>Item Code / الكود</th>
              <th>Category / الفئة</th>
              <th>Building / المبنى</th>
              <th>Description / الوصف</th>
              <th className="numeric">Qty / الكمية</th>
              <th>Status / الحالة</th>
              <th>Responsible Party / الجهة المسؤولة</th>
              <th>Warranty / License Expiry / انتهاء الضمان أو الترخيص</th>
            </tr>
          </thead>
          <tbody>
            {data.equipmentRows.map((row) => (
              <tr key={row.itemCode}>
                <td>
                  <BidiLtr>{row.itemCode}</BidiLtr>
                </td>
                <td>
                  <BidiLtr>{row.categoryLabelEn}</BidiLtr>
                  <br />
                  {row.categoryLabelAr}
                </td>
                <td>{row.buildingLabel}</td>
                <td>{row.description}</td>
                <td className="numeric">{row.quantity}</td>
                <td>
                  <StatusBadge spec={EQUIPMENT_STATUS_BADGES[row.status]} />
                  <div style={{ marginTop: '4px' }}>
                    <BidiLtr>{row.statusLabelEn}</BidiLtr>
                  </div>
                  {row.licenseExpired && (
                    <div style={{ color: '#b91c1c', fontWeight: 700, marginTop: '4px' }}>
                      ترخيص منتهٍ
                    </div>
                  )}
                </td>
                <td>{row.vendorName}</td>
                <td>
                  <BidiLtr>{formatDate(row.warrantyOrLicenseExpiry)}</BidiLtr>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2 className="sheet-section-title">الملخص — Summary Matrix</h2>
      <div className="report-table-wrap">
        <table className="report-table">
          <thead>
            <tr>
              <th>Category / الفئة</th>
              {EQUIPMENT_STATUSES.map((status) => (
                <th key={status} className="numeric">
                  {EQUIPMENT_STATUS_BADGES[status].labelAr}
                </th>
              ))}
              <th className="numeric">Total / الإجمالي</th>
            </tr>
          </thead>
          <tbody>
            {MOHESR_EQUIPMENT_CATEGORIES.map((category) => (
              <tr key={category}>
                <td>
                  <BidiLtr>{MOHESR_EQUIPMENT_CATEGORY_LABELS_EN[category]}</BidiLtr>
                  <br />
                  {MOHESR_EQUIPMENT_CATEGORY_LABELS_AR[category]}
                </td>
                {EQUIPMENT_STATUSES.map((status) => (
                  <td key={status} className="numeric">
                    {data.summary.matrix[category][status]}
                  </td>
                ))}
                <td className="numeric" style={{ fontWeight: 700 }}>
                  {data.summary.categoryTotals[category]}
                </td>
              </tr>
            ))}
            <tr>
              <td style={{ fontWeight: 700 }}>Total / الإجمالي</td>
              {EQUIPMENT_STATUSES.map((status) => (
                <td key={status} className="numeric" style={{ fontWeight: 700 }}>
                  {data.summary.statusTotals[status]}
                </td>
              ))}
              <td className="numeric" style={{ fontWeight: 700 }}>
                {data.summary.grandTotal}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p style={{ marginTop: '10px' }}>
        تراخيص منتهية (مؤشر إضافي) / Expired Licences (overlay):{' '}
        <strong>{data.summary.expiredLicensesOverlay}</strong>
      </p>
      <PreparedBySignature nameAr={data.meta.generatedByNameAr} />
    </>
  );
}

const READINESS_INFO_LABELS: Array<{
  key: 'universityName' | 'universityType' | 'assessmentDate' | 'assessorNameTitle' | 'facultiesOnCampus' | 'facultiesOffCampus' | 'totalDepartmentsUnits' | 'buildingsMainCampus' | 'buildingsOffCampus' | 'enrolledStudents' | 'academicStaffCount' | 'administrativeStaffCount' | 'itContactNameTitle' | 'itContactPhone' | 'itContactEmail';
  labelAr: string;
  labelEn: string;
}> = [
  { key: 'universityName', labelAr: 'اسم الجامعة', labelEn: 'University Name' },
  { key: 'universityType', labelAr: 'نوع الجامعة', labelEn: 'University Type' },
  { key: 'assessmentDate', labelAr: 'تاريخ التقييم', labelEn: 'Assessment Date' },
  { key: 'assessorNameTitle', labelAr: 'اسم المقيّم ولقبه', labelEn: 'Assessor Name & Title' },
  { key: 'facultiesOnCampus', labelAr: 'الكليات داخل الحرم الجامعي', labelEn: 'Faculties on Campus' },
  { key: 'facultiesOffCampus', labelAr: 'الكليات خارج الحرم الجامعي', labelEn: 'Faculties off Campus' },
  { key: 'totalDepartmentsUnits', labelAr: 'إجمالي الأقسام والوحدات', labelEn: 'Total Departments / Units' },
  { key: 'buildingsMainCampus', labelAr: 'مباني الحرم الرئيسي', labelEn: 'Buildings — Main Campus' },
  { key: 'buildingsOffCampus', labelAr: 'المباني خارج الحرم', labelEn: 'Buildings — Off Campus' },
  { key: 'enrolledStudents', labelAr: 'الطلاب المسجلون', labelEn: 'Enrolled Students' },
  { key: 'academicStaffCount', labelAr: 'أعضاء هيئة التدريس', labelEn: 'Academic Staff' },
  { key: 'administrativeStaffCount', labelAr: 'الموظفون الإداريون', labelEn: 'Administrative Staff' },
  { key: 'itContactNameTitle', labelAr: 'مسؤول اتصال تقنية المعلومات', labelEn: 'IT Contact Name & Title' },
  { key: 'itContactPhone', labelAr: 'هاتف مسؤول الاتصال', labelEn: 'IT Contact Phone' },
  { key: 'itContactEmail', labelAr: 'بريد مسؤول الاتصال', labelEn: 'IT Contact Email' },
];

const READINESS_NOTES_LABELS: Array<{
  key: 'strengths' | 'gapsRisks' | 'priorityActions' | 'additionalComments';
  labelAr: string;
  labelEn: string;
}> = [
  { key: 'strengths', labelAr: 'نقاط القوة الملحوظة', labelEn: 'Observed Strengths' },
  { key: 'gapsRisks', labelAr: 'الفجوات والمخاطر المحددة', labelEn: 'Identified Gaps & Risks' },
  { key: 'priorityActions', labelAr: 'إجراءات الأولوية الموصى بها', labelEn: 'Recommended Priority Actions' },
  { key: 'additionalComments', labelAr: 'ملاحظات إضافية', labelEn: 'Additional Comments' },
];

function MohesrReadinessSheet({ data }: { data: MohesrReadinessReportData }) {
  return (
    <>
      <h2 className="sheet-section-title" style={{ marginTop: 0 }}>
        بيانات الجامعة — University Information
      </h2>
      <table className="report-table" style={{ maxWidth: '720px' }}>
        <tbody>
          {READINESS_INFO_LABELS.map((field) => (
            <tr key={field.key}>
              <td style={{ fontWeight: 700, color: '#04143b', width: '45%' }}>
                <BidiLtr>{field.labelEn}</BidiLtr> / {field.labelAr}
              </td>
              <td>{data.universityInfo?.[field.key] ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className="sheet-section-title">درجات الأقسام — Section Scores</h2>
      <div className="report-table-wrap">
        <table className="report-table">
          <thead>
            <tr>
              <th>Section / القسم</th>
              <th className="numeric">Total / الإجمالي</th>
              <th className="numeric">Yes / متحقق</th>
              <th className="numeric">Partially / جزئياً</th>
              <th className="numeric">No / غير متحقق</th>
              <th className="numeric">N/A / لا ينطبق</th>
              <th className="numeric">Score % / الامتثال</th>
            </tr>
          </thead>
          <tbody>
            {data.sectionScores.map((section) => (
              <tr key={section.sectionNumber}>
                <td>
                  <BidiLtr>{section.sectionTitleEn}</BidiLtr> / {section.sectionTitleAr}
                </td>
                <td className="numeric">{section.totalItems}</td>
                <td className="numeric">{section.yesCount}</td>
                <td className="numeric">{section.partiallyCount}</td>
                <td className="numeric">{section.noCount}</td>
                <td className="numeric">{section.naCount}</td>
                <td className="numeric">{section.scorePercentage ?? '—'}</td>
              </tr>
            ))}
            <tr>
              <td style={{ fontWeight: 700 }}>Total / الإجمالي العام</td>
              <td className="numeric" style={{ fontWeight: 700 }}>
                {data.totals.totalItems}
              </td>
              <td className="numeric" style={{ fontWeight: 700 }}>
                {data.totals.yesCount}
              </td>
              <td className="numeric" style={{ fontWeight: 700 }}>
                {data.totals.partiallyCount}
              </td>
              <td className="numeric" style={{ fontWeight: 700 }}>
                {data.totals.noCount}
              </td>
              <td className="numeric" style={{ fontWeight: 700 }}>
                {data.totals.naCount}
              </td>
              <td className="numeric" style={{ fontWeight: 700 }}>
                {data.totals.scorePercentage ?? '—'}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2 className="sheet-section-title">بنود التقييم — Assessment Items</h2>
      <div className="report-table-wrap">
        <table className="report-table">
          <thead>
            <tr>
              <th>Code / الكود</th>
              <th>Item / البند</th>
              <th>Benchmark / المعيار المرجعي</th>
              <th>Status / الحالة</th>
              <th>Observed / المرصود</th>
              <th>Live / الحي</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.code}>
                <td>
                  <BidiLtr>{item.code}</BidiLtr>
                  <br />
                  <span style={{ color: 'var(--color-text-secondary)', fontSize: '11px' }}>
                    {item.subTableCode} — {item.subTableTitle}
                  </span>
                </td>
                <td>
                  {item.promptAr}
                  <br />
                  <span style={{ color: 'var(--color-text-secondary)', fontSize: '11.5px' }}>
                    {item.promptEn}
                  </span>
                </td>
                <td>
                  {item.referenceBenchmarkAr !== '' ? item.referenceBenchmarkAr : '—'}
                  {item.referenceBenchmarkEn !== '' && (
                    <>
                      <br />
                      <span style={{ color: 'var(--color-text-secondary)', fontSize: '11.5px' }}>
                        {item.referenceBenchmarkEn}
                      </span>
                    </>
                  )}
                </td>
                <td>
                  <StatusBadge spec={READINESS_RESPONSE_BADGES[item.response]} />
                </td>
                <td>{item.observedValueText !== '' ? item.observedValueText : '—'}</td>
                <td className="numeric">
                  {item.liveValue ?? '—'}
                  {item.liveMetricLabelAr != null && (
                    <div style={{ color: 'var(--color-text-secondary)', fontSize: '11px' }}>
                      {item.liveMetricLabelAr}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="sheet-section-title">الملاحظات العامة — General Notes</h2>
      {READINESS_NOTES_LABELS.map((field) => (
        <div key={field.key} style={{ marginBottom: '10px' }}>
          <strong style={{ color: '#04143b' }}>
            {field.labelAr} — <BidiLtr>{field.labelEn}</BidiLtr>
          </strong>
          {(data.generalNotes?.[field.key] ?? []).length === 0 ? (
            <p style={{ margin: '4px 0' }}>—</p>
          ) : (
            <ul style={{ margin: '4px 0', paddingInlineStart: '20px' }}>
              {(data.generalNotes?.[field.key] ?? []).map((entry) => (
                <li key={entry}>{entry}</li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {data.signOff?.assessedByName != null && (
        <div className="signature-block">
          <div className="signature-cell">
            <div className="signature-line">قيّم بواسطة: {data.signOff.assessedByName}</div>
            {data.signOff.assessedDate != null && (
              <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>
                <BidiLtr>{data.signOff.assessedDate}</BidiLtr>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export default function ReportSheet({ data }: { data: AnyReportData }) {
  return (
    <article className="print-sheet">
      <ReportMasthead meta={data.meta} />
      {data.meta.reportType === 'daily-handover' && (
        <DailyHandoverSheet data={data as DailyHandoverReportData} />
      )}
      {data.meta.reportType === 'obstacles' && <ObstaclesSheet data={data as ObstaclesReportData} />}
      {data.meta.reportType === 'final-handover' && (
        <FinalHandoverSheet data={data as FinalHandoverReportData} />
      )}
      {data.meta.reportType === 'spaces-survey' && (
        <SpacesSurveySheet data={data as SpacesSurveyReportData} />
      )}
      {data.meta.reportType === 'mohesr-equipment' && (
        <MohesrEquipmentSheet data={data as MohesrEquipmentReportData} />
      )}
      {data.meta.reportType === 'mohesr-readiness' && (
        <MohesrReadinessSheet data={data as MohesrReadinessReportData} />
      )}
    </article>
  );
}
