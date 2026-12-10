import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  READINESS_LIVE_METRIC_LABELS_AR,
  READINESS_RESPONSES,
  READINESS_RESPONSE_BADGES,
  type EngineeringDocumentView,
  type ReadinessAssessment,
  type ReadinessItemView,
  type ReadinessOverviewResponse,
  type ReadinessResponse,
  type UserDirectoryItemDTO,
  type VendorListItem,
} from 'shared';
import BidiLtr from '../components/ui/BidiLtr.js';
import {
  CardsSkeleton,
  TableSkeleton,
  UpdatingIndicator,
} from '../components/ui/LoadingSkeleton.js';
import ModalOrSheet from '../components/ui/ModalOrSheet.js';
import ProgressBar, { type ProgressBarTone } from '../components/ui/ProgressBar.js';
import StatusBadge from '../components/ui/StatusBadge.js';
import ReadinessPromptDisclosure from '../components/readiness/ReadinessPromptDisclosure.js';
import {
  ApiError,
  apiDownload,
  apiGet,
  apiPatch,
  apiPostForm,
  saveDownloadedFile,
} from '../lib/api-client.js';
import { useAuth } from '../lib/auth-context.js';
import { getUserDirectory, getVendors } from '../lib/reference-data.js';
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

const UNIVERSITY_INFO_FIELDS: { key: keyof ReadinessAssessment['universityInfo']; labelAr: string }[] = [
  { key: 'universityName', labelAr: 'اسم الجامعة' },
  { key: 'universityType', labelAr: 'نوع الجامعة' },
  { key: 'assessmentDate', labelAr: 'تاريخ التقييم' },
  { key: 'assessorNameTitle', labelAr: 'اسم المقيّم ولقبه' },
  { key: 'facultiesOnCampus', labelAr: 'الكليات داخل الحرم الجامعي' },
  { key: 'facultiesOffCampus', labelAr: 'الكليات خارج الحرم الجامعي' },
  { key: 'totalDepartmentsUnits', labelAr: 'إجمالي الأقسام والوحدات' },
  { key: 'buildingsMainCampus', labelAr: 'مباني الحرم الرئيسي' },
  { key: 'buildingsOffCampus', labelAr: 'المباني خارج الحرم' },
  { key: 'enrolledStudents', labelAr: 'الطلاب المسجلون' },
  { key: 'academicStaffCount', labelAr: 'أعضاء هيئة التدريس' },
  { key: 'administrativeStaffCount', labelAr: 'الموظفون الإداريون' },
  { key: 'itContactNameTitle', labelAr: 'مسؤول اتصال تقنية المعلومات' },
  { key: 'itContactPhone', labelAr: 'هاتف مسؤول الاتصال' },
  { key: 'itContactEmail', labelAr: 'بريد مسؤول الاتصال' },
];

const GENERAL_NOTES_FIELDS: { key: keyof ReadinessAssessment['generalNotes']; labelAr: string }[] = [
  { key: 'strengths', labelAr: 'نقاط القوة الملحوظة' },
  { key: 'gapsRisks', labelAr: 'الفجوات والمخاطر المحددة' },
  { key: 'priorityActions', labelAr: 'إجراءات الأولوية الموصى بها' },
  { key: 'additionalComments', labelAr: 'ملاحظات إضافية' },
];

const REMEDIATION_STATUS_LABELS_AR: Record<string, string> = {
  open: 'مفتوح',
  in_progress: 'قيد التنفيذ',
  done: 'منجز',
};

type GapFilter = 'all' | 'gaps' | 'unanswered' | 'remediation';

const GAP_FILTERS: { key: GapFilter; labelAr: string }[] = [
  { key: 'all', labelAr: 'كل البنود' },
  { key: 'gaps', labelAr: 'الفجوات (غير متحقق / جزئياً)' },
  { key: 'unanswered', labelAr: 'بدون إجابة' },
  { key: 'remediation', labelAr: 'لها إجراء معالجة' },
];

function scoreTone(score: number | null): ProgressBarTone {
  if (score == null) return 'navy';
  if (score >= 100) return 'success';
  if (score >= 50) return 'navy';
  return 'gold';
}

function matchesFilter(item: ReadinessItemView, filter: GapFilter): boolean {
  if (filter === 'gaps') return item.response === 'no' || item.response === 'partially';
  if (filter === 'unanswered') return item.response === 'unanswered';
  if (filter === 'remediation') return item.remediationAction?.description != null || item.remediationAction?.ownerType != null;
  return true;
}

function liveMetricText(item: ReadinessItemView): string | null {
  if (item.liveMetricKey == null || item.liveValue == null) return null;
  const suffix = item.liveMetricKey === 'servers_warranty_pct' ? '٪' : '';
  return `${READINESS_LIVE_METRIC_LABELS_AR[item.liveMetricKey]}: ${item.liveValue}${suffix}`;
}

export default function DigitalReadinessPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [overview, setOverview] = useState<ReadinessOverviewResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedSection, setSelectedSection] = useState<number | null>(null);
  const [gapFilter, setGapFilter] = useState<GapFilter>('all');
  const [assessmentOpen, setAssessmentOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ReadinessItemView | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const { initialLoading, refreshing, run } = useLoadState();

  const reload = useCallback(async () => {
    // Wrapped so the first settle ends the skeleton (success or failure —
    // the error card replaces it) and later reloads keep the current
    // overview on screen behind the updating indicator.
    await run(async () => {
      try {
        const data = await apiGet<ReadinessOverviewResponse>(
          `/readiness${isAdmin ? '?includeArchived=true' : ''}`,
        );
        setOverview(data);
        setLoadError(null);
      } catch (err) {
        setLoadError(err instanceof ApiError ? err.message : 'تعذر تحميل تقييم الجاهزية');
      }
    });
  }, [isAdmin, run]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const visibleItems = useMemo(() => {
    if (overview == null) return [];
    return overview.items.filter(
      (item) =>
        (selectedSection == null || item.sectionNumber === selectedSection) &&
        matchesFilter(item, gapFilter),
    );
  }, [overview, selectedSection, gapFilter]);

  const subTablesInView = useMemo(() => {
    if (overview == null) return [];
    return overview.subTableScores.filter(
      (subTable) =>
        (selectedSection == null || subTable.sectionNumber === selectedSection) &&
        visibleItems.some((item) => item.subTableIndex === subTable.subTableIndex),
    );
  }, [overview, selectedSection, visibleItems]);

  const handleArchiveToggle = async (item: ReadinessItemView) => {
    setActionError(null);
    try {
      await apiPatch(`/readiness/items/${encodeURIComponent(item.code)}/archive`, {
        isArchived: !item.isArchived,
      });
      await reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'تعذر تحديث حالة الأرشفة');
    }
  };

  const handleDownloadEvidence = async (item: ReadinessItemView, fileId: string) => {
    try {
      const blob = await apiDownload(`/files/${fileId}`);
      const document = item.evidenceDocuments.find((doc) => doc.currentFileId === fileId);
      saveDownloadedFile(blob, document != null ? `${document.code}.pdf` : 'evidence.pdf');
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'تعذر تنزيل مستند الدليل');
    }
  };

  if (loadError != null) {
    return (
      <div className="card" style={{ marginTop: '20px' }}>
        <h1 className="type-h1" style={{ color: 'var(--color-text-primary)' }}>جاهزية التحول الرقمي</h1>
        <UpdatingIndicator visible={refreshing} />
        <p style={{ color: 'var(--color-danger, #dc2626)' }}>{loadError}</p>
        <button type="button" className="btn btn-secondary" onClick={() => void reload()}>
          إعادة المحاولة
        </button>
      </div>
    );
  }
  if (overview == null || initialLoading) {
    return (
      <div style={{ marginTop: '20px' }}>
        <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', margin: '0 0 16px' }}>
          جاهزية التحول الرقمي
        </h1>
        <CardsSkeleton />
      </div>
    );
  }

  const { assessment, totals } = overview;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginTop: '20px' }}>
      <UpdatingIndicator visible={refreshing} />
      <div className="card">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', margin: 0 }}>
              جاهزية التحول الرقمي — MOHESR Tier 1
            </h1>
            <p style={{ color: 'var(--color-text-secondary)', margin: '6px 0 0' }}>
              {totals.totalItems} بنداً عبر {overview.subTableScores.length} جدولاً فرعياً ·{' '}
              {totals.gapCount} فجوة (غير متحقق / جزئياً) · {totals.unansweredCount} بدون إجابة
            </p>
          </div>
          {isAdmin && (
            <button type="button" className="btn btn-primary" onClick={() => setAssessmentOpen(true)}>
              تعديل بيانات الجامعة والملاحظات
            </button>
          )}
        </div>
        <div style={{ marginTop: '14px' }}>
          <ProgressBar
            percentage={totals.scorePercentage ?? 0}
            tone={scoreTone(totals.scorePercentage)}
            labelAr={`النسبة الإجمالية للجاهزية ${totals.scorePercentage == null ? '—' : `${totals.scorePercentage}٪`}`}
          />
        </div>
        {assessment != null && (
          <dl
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(min(220px, 100%), 1fr))',
              gap: '10px 18px',
              margin: '16px 0 0',
            }}
          >
            {UNIVERSITY_INFO_FIELDS.map((field) => (
              <div key={field.key}>
                <dt style={{ fontSize: '12px', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                  {field.labelAr}
                </dt>
                <dd style={{ margin: '2px 0 0', fontSize: '14px', color: 'var(--color-text-primary)' }}>
                  {assessment.universityInfo[field.key] != null && assessment.universityInfo[field.key] !== ''
                    ? assessment.universityInfo[field.key]
                    : '—'}
                </dd>
              </div>
            ))}
            <div>
              <dt style={{ fontSize: '12px', fontWeight: 600, color: 'var(--color-text-secondary)' }}>اعتماد المقيّم</dt>
              <dd style={{ margin: '2px 0 0', fontSize: '14px', color: 'var(--color-text-primary)' }}>
                {assessment.signOff.assessedByName ?? '—'}
                {assessment.signOff.assessedDate != null && assessment.signOff.assessedDate !== ''
                  ? ` · ${assessment.signOff.assessedDate}`
                  : ''}
              </dd>
            </div>
          </dl>
        )}
        {assessment != null &&
          GENERAL_NOTES_FIELDS.map((field) =>
            assessment.generalNotes[field.key].length > 0 ? (
              <div key={field.key} style={{ marginTop: '14px' }}>
                <h3 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>
                  {field.labelAr}
                </h3>
                <ul style={{ margin: 0, paddingInlineStart: '20px', color: 'var(--color-text-secondary)', fontSize: '14px' }}>
                  {assessment.generalNotes[field.key].map((note, index) => (
                    <li key={index}>{note}</li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}
      </div>

      {actionError != null && (
        <p role="alert" style={{ color: 'var(--color-danger, #dc2626)', margin: 0 }}>
          {actionError}
        </p>
      )}

      <div className="card">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }} role="tablist" aria-label="أقسام التقييم">
          <button
            type="button"
            className={selectedSection == null ? 'btn btn-primary' : 'btn btn-secondary'}
            onClick={() => setSelectedSection(null)}
          >
            كل الأقسام
          </button>
          {overview.sectionScores.map((section) => (
            <button
              key={section.sectionNumber}
              type="button"
              className={selectedSection === section.sectionNumber ? 'btn btn-primary' : 'btn btn-secondary'}
              onClick={() => setSelectedSection(section.sectionNumber)}
            >
              {section.sectionNumber}. {section.sectionTitleAr}
            </button>
          ))}
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(min(240px, 100%), 1fr))',
            gap: '10px',
            marginTop: '14px',
          }}
        >
          {overview.sectionScores
            .filter((section) => selectedSection == null || section.sectionNumber === selectedSection)
            .map((section) => (
              <div
                key={section.sectionNumber}
                style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '10px 12px' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '13px', fontWeight: 700 }}>
                  <span style={{ color: 'var(--color-text-primary)' }}>{section.sectionTitleAr}</span>
                  <span style={{ color: 'var(--color-text-secondary)' }}>
                    {section.scorePercentage == null ? '—' : `${section.scorePercentage}٪`}
                  </span>
                </div>
                <div style={{ marginTop: '8px' }}>
                  <ProgressBar
                    percentage={section.scorePercentage ?? 0}
                    tone={scoreTone(section.scorePercentage)}
                    size={6}
                    labelAr={`جاهزية ${section.sectionTitleAr}`}
                  />
                </div>
                <p style={{ margin: '8px 0 0', fontSize: '12px', color: 'var(--color-text-secondary)' }}>
                  {section.totalItems} بنداً · {section.gapCount} فجوة
                </p>
              </div>
            ))}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '14px' }}>
          {GAP_FILTERS.map((filter) => (
            <button
              key={filter.key}
              type="button"
              className={gapFilter === filter.key ? 'btn btn-primary' : 'btn btn-secondary'}
              onClick={() => setGapFilter(filter.key)}
            >
              {filter.labelAr}
            </button>
          ))}
        </div>
      </div>

      {subTablesInView.map((subTable) => (
        <section key={subTable.subTableIndex} className="card" aria-label={subTable.subTableTitle}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between' }}>
            <h2 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>
              <BidiLtr>{subTable.subTableCode}</BidiLtr> — {subTable.subTableTitle}
            </h2>
            <div style={{ minWidth: '180px', flex: '0 1 260px' }}>
              <ProgressBar
                percentage={subTable.scorePercentage ?? 0}
                tone={scoreTone(subTable.scorePercentage)}
                size={6}
                labelAr={`جاهزية ${subTable.subTableTitle} ${subTable.scorePercentage == null ? '—' : `${subTable.scorePercentage}٪`}`}
              />
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '12px' }}>
            {visibleItems
              .filter((item) => item.subTableIndex === subTable.subTableIndex)
              .map((item) => (
                <ReadinessItemCard
                  key={item.code}
                  item={item}
                  isAdmin={isAdmin}
                  onEdit={() => setEditingItem(item)}
                  onArchiveToggle={() => void handleArchiveToggle(item)}
                  onDownloadEvidence={(fileId) => void handleDownloadEvidence(item, fileId)}
                />
              ))}
          </div>
        </section>
      ))}
      {subTablesInView.length === 0 && (
        <div className="card">
          <p style={{ color: 'var(--color-text-secondary)', margin: 0 }}>لا توجد بنود مطابقة للتصفية الحالية.</p>
        </div>
      )}

      {assessmentOpen && assessment != null && (
        <AssessmentEditor
          assessment={assessment}
          onClose={() => setAssessmentOpen(false)}
          onSaved={() => {
            setAssessmentOpen(false);
            void reload();
          }}
        />
      )}
      {editingItem != null && (
        <ItemEditor
          item={editingItem}
          onClose={() => setEditingItem(null)}
          onSaved={() => {
            setEditingItem(null);
            void reload();
          }}
        />
      )}
    </div>
  );
}

function ReadinessItemCard({
  item,
  isAdmin,
  onEdit,
  onArchiveToggle,
  onDownloadEvidence,
}: {
  item: ReadinessItemView;
  isAdmin: boolean;
  onEdit: () => void;
  onArchiveToggle: () => void;
  onDownloadEvidence: (fileId: string) => void;
}) {
  const [promptOpen, setPromptOpen] = useState(false);
  const liveText = liveMetricText(item);
  const remediation = item.remediationAction;
  return (
    <article
      style={{
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-md)',
        padding: '12px 14px',
        opacity: item.isArchived ? 0.65 : 1,
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
        <span
          style={{
            fontWeight: 800,
            fontSize: '13px',
            color: 'var(--color-text-primary)',
            background: 'var(--color-surface-muted, #f1f5f9)',
            borderRadius: '8px',
            padding: '3px 8px',
          }}
        >
          <BidiLtr>{item.code}</BidiLtr>
        </span>
        <StatusBadge spec={READINESS_RESPONSE_BADGES[item.response]} />
        {item.isArchived && (
          <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--color-text-secondary)' }}>مؤرشف</span>
        )}
        {liveText != null && (
          <span
            style={{
              fontSize: '12px',
              fontWeight: 700,
              color: '#04143b',
              background: 'rgba(212, 175, 55, 0.18)',
              border: '1px solid rgba(212, 175, 55, 0.55)',
              borderRadius: '9999px',
              padding: '3px 10px',
            }}
          >
            قيمة حية من المنصة — {liveText}
          </span>
        )}
        {isAdmin && (
          <span style={{ marginInlineStart: 'auto', display: 'inline-flex', gap: '6px' }}>
            <button type="button" className="btn btn-secondary" onClick={onEdit}>
              تعديل
            </button>
            <button type="button" className="btn btn-secondary" onClick={onArchiveToggle}>
              {item.isArchived ? 'استعادة' : 'أرشفة'}
            </button>
          </span>
        )}
      </div>
      <p style={{ margin: '10px 0 0', fontSize: '15px', fontWeight: 600, color: 'var(--color-text-primary)' }}>
        {item.promptAr != null && item.promptAr !== '' ? item.promptAr : item.promptEn}
      </p>
      <ReadinessPromptDisclosure
        open={promptOpen}
        onToggle={() => setPromptOpen((open) => !open)}
      >
        <div style={{ marginTop: '6px', fontSize: '13px', color: 'var(--color-text-secondary)' }}>
          <p dir="ltr" style={{ textAlign: 'left', margin: '0 0 6px' }}>
            {item.promptEn}
          </p>
          {item.referenceBenchmarkAr != null && item.referenceBenchmarkAr !== '' && (
            <p style={{ margin: '0 0 4px' }}>المرجع (Tier 1): {item.referenceBenchmarkAr}</p>
          )}
          {item.referenceBenchmarkEn != null && item.referenceBenchmarkEn !== '' && (
            <p dir="ltr" style={{ textAlign: 'left', margin: 0 }}>
              Benchmark: {item.referenceBenchmarkEn}
            </p>
          )}
        </div>
      </ReadinessPromptDisclosure>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 18px', marginTop: '8px', fontSize: '13px', color: 'var(--color-text-secondary)' }}>
        <span>
          القيمة المُدخلة: <strong style={{ color: 'var(--color-text-primary)' }}>{item.observedValueText !== '' ? item.observedValueText : '—'}</strong>
        </span>
        {item.notes !== '' && <span>ملاحظات: {item.notes}</span>}
      </div>
      {item.evidenceDocuments.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
          {item.evidenceDocuments.map((document) => (
            <button
              key={document.id}
              type="button"
              className="btn btn-secondary"
              onClick={() => onDownloadEvidence(document.currentFileId)}
            >
              دليل: {document.titleAr} (<BidiLtr>{document.fileBadge}</BidiLtr>)
            </button>
          ))}
        </div>
      )}
      {remediation != null && (remediation.description != null || remediation.ownerType != null) && (
        <p style={{ margin: '8px 0 0', fontSize: '13px', color: 'var(--color-text-secondary)' }}>
          إجراء معالجة: {remediation.description ?? '—'}
          {remediation.status != null && ` · الحالة: ${REMEDIATION_STATUS_LABELS_AR[remediation.status] ?? remediation.status}`}
          {remediation.targetDate != null && ` · المستهدف: ${String(remediation.targetDate).slice(0, 10)}`}
        </p>
      )}
    </article>
  );
}

function linesToList(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

function AssessmentEditor({
  assessment,
  onClose,
  onSaved,
}: {
  assessment: ReadinessAssessment;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [info, setInfo] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(
      UNIVERSITY_INFO_FIELDS.map((field) => [field.key, assessment.universityInfo[field.key] ?? '']),
    ),
  }));
  const [notes, setNotes] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(
      GENERAL_NOTES_FIELDS.map((field) => [field.key, assessment.generalNotes[field.key].join('\n')]),
    ),
  }));
  const [signOff, setSignOff] = useState({
    assessedByName: assessment.signOff.assessedByName ?? '',
    assessedDate: assessment.signOff.assessedDate ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiPatch('/readiness/assessment', {
        universityInfo: info,
        generalNotes: Object.fromEntries(
          GENERAL_NOTES_FIELDS.map((field) => [field.key, linesToList(notes[field.key] ?? '')]),
        ),
        signOff,
      });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر حفظ بيانات التقييم');
      setSaving(false);
    }
  };

  return (
    <ModalOrSheet open onClose={onClose} titleAr="بيانات الجامعة والملاحظات العامة">
      <form onSubmit={(event) => void handleSubmit(event)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {UNIVERSITY_INFO_FIELDS.map((field) => (
          <div key={field.key}>
            <label style={labelStyle} htmlFor={`uni-${field.key}`}>{field.labelAr}</label>
            <input
              id={`uni-${field.key}`}
              style={inputStyle}
              value={info[field.key] ?? ''}
              onChange={(event) => setInfo((prev) => ({ ...prev, [field.key]: event.target.value }))}
            />
          </div>
        ))}
        {GENERAL_NOTES_FIELDS.map((field) => (
          <div key={field.key}>
            <label style={labelStyle} htmlFor={`notes-${field.key}`}>{field.labelAr} (سطر لكل نقطة)</label>
            <textarea
              id={`notes-${field.key}`}
              style={{ ...inputStyle, minHeight: '72px' }}
              value={notes[field.key] ?? ''}
              onChange={(event) => setNotes((prev) => ({ ...prev, [field.key]: event.target.value }))}
            />
          </div>
        ))}
        <div>
          <label style={labelStyle} htmlFor="signoff-name">اسم المقيّم (الاعتماد)</label>
          <input
            id="signoff-name"
            style={inputStyle}
            value={signOff.assessedByName}
            onChange={(event) => setSignOff((prev) => ({ ...prev, assessedByName: event.target.value }))}
          />
        </div>
        <div>
          <label style={labelStyle} htmlFor="signoff-date">تاريخ الاعتماد</label>
          <input
            id="signoff-date"
            style={inputStyle}
            value={signOff.assessedDate}
            onChange={(event) => setSignOff((prev) => ({ ...prev, assessedDate: event.target.value }))}
          />
        </div>
        {error != null && (
          <p role="alert" style={{ color: 'var(--color-danger, #dc2626)', margin: 0 }}>{error}</p>
        )}
        <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>إلغاء</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'جارٍ الحفظ…' : 'حفظ'}
          </button>
        </div>
      </form>
    </ModalOrSheet>
  );
}

interface ItemFormState {
  response: ReadinessResponse;
  observedValueText: string;
  notes: string;
  evidenceDocumentIds: string[];
  remediationDescription: string;
  ownerType: '' | 'user' | 'vendor';
  ownerUserId: string;
  ownerVendorId: string;
  targetDate: string;
  remediationStatus: '' | 'open' | 'in_progress' | 'done';
}

function ItemEditor({
  item,
  onClose,
  onSaved,
}: {
  item: ReadinessItemView;
  onClose: () => void;
  onSaved: () => void;
}) {
  const remediation = item.remediationAction;
  const [form, setForm] = useState<ItemFormState>({
    response: item.response,
    observedValueText: item.observedValueText ?? '',
    notes: item.notes ?? '',
    evidenceDocumentIds: [...item.evidenceDocumentIds],
    remediationDescription: remediation?.description ?? '',
    ownerType: remediation?.ownerType ?? '',
    ownerUserId: remediation?.ownerUserId ?? '',
    ownerVendorId: remediation?.ownerVendorId ?? '',
    targetDate: remediation?.targetDate != null ? String(remediation.targetDate).slice(0, 10) : '',
    remediationStatus: remediation?.status ?? '',
  });
  const [documents, setDocuments] = useState<EngineeringDocumentView[]>([]);
  const [directory, setDirectory] = useState<UserDirectoryItemDTO[]>([]);
  const [vendors, setVendors] = useState<VendorListItem[]>([]);
  const [evidenceTitle, setEvidenceTitle] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const { initialLoading: listsInitialLoading, run: runListsLoad } = useLoadState();

  useEffect(() => {
    // Documents stay a direct fetch; directory/vendors come from the
    // session reference cache. All three still load in parallel.
    void runListsLoad(async () => {
      try {
        const [docs, loadedDirectory, loadedVendors] = await Promise.all([
          apiGet<EngineeringDocumentView[]>('/documents'),
          getUserDirectory(),
          getVendors(),
        ]);
        setDocuments(docs);
        setDirectory(loadedDirectory);
        setVendors(loadedVendors);
      } catch {
        setError('تعذر تحميل قوائم الأدلة والمسؤولين');
      }
    });
  }, [runListsLoad]);

  const set = <K extends keyof ItemFormState>(key: K, value: ItemFormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const toggleEvidence = (documentId: string) =>
    setForm((prev) => ({
      ...prev,
      evidenceDocumentIds: prev.evidenceDocumentIds.includes(documentId)
        ? prev.evidenceDocumentIds.filter((id) => id !== documentId)
        : [...prev.evidenceDocumentIds, documentId],
    }));

  const handleUploadEvidence = async () => {
    if (evidenceFile == null || evidenceTitle.trim() === '') {
      setError('أدخل عنوان المستند واختر الملف أولاً');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('titleAr', evidenceTitle.trim());
      formData.append('docType', 'manual_cert');
      formData.append('file', evidenceFile);
      const created = await apiPostForm<EngineeringDocumentView>('/documents', formData);
      setDocuments((prev) => [created, ...prev]);
      if (created.id != null) {
        const createdId = created.id;
        setForm((prev) => ({ ...prev, evidenceDocumentIds: [...prev.evidenceDocumentIds, createdId] }));
      }
      setEvidenceTitle('');
      setEvidenceFile(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر رفع مستند الدليل');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const remediationAction: Record<string, unknown> = {
        description: form.remediationDescription.trim() === '' ? undefined : form.remediationDescription.trim(),
        targetDate: form.targetDate === '' ? null : form.targetDate,
        status: form.remediationStatus === '' ? undefined : form.remediationStatus,
      };
      if (form.ownerType === 'user') {
        remediationAction.ownerType = 'user';
        remediationAction.ownerUserId = form.ownerUserId === '' ? null : form.ownerUserId;
      } else if (form.ownerType === 'vendor') {
        remediationAction.ownerType = 'vendor';
        remediationAction.ownerVendorId = form.ownerVendorId === '' ? null : form.ownerVendorId;
      }
      await apiPatch(`/readiness/items/${encodeURIComponent(item.code)}`, {
        response: form.response,
        observedValueText: form.observedValueText,
        notes: form.notes,
        evidenceDocumentIds: form.evidenceDocumentIds,
        remediationAction,
      });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذر حفظ البند');
      setSaving(false);
    }
  };

  return (
    <ModalOrSheet open onClose={onClose} titleAr={`تعديل البند ${item.code}`}>
      <form onSubmit={(event) => void handleSubmit(event)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <p style={{ margin: 0, fontSize: '14px', fontWeight: 600, color: 'var(--color-text-primary)' }}>
          {item.promptAr != null && item.promptAr !== '' ? item.promptAr : item.promptEn}
        </p>
        <div>
          <label style={labelStyle} htmlFor="item-response">حالة التحقق (§9.4)</label>
          <select
            id="item-response"
            style={inputStyle}
            value={form.response}
            onChange={(event) => set('response', event.target.value as ReadinessResponse)}
          >
            {READINESS_RESPONSES.map((response) => (
              <option key={response} value={response}>
                {READINESS_RESPONSE_BADGES[response].labelAr}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label style={labelStyle} htmlFor="item-observed">القيمة المُدخلة (المقياس المُبلّغ)</label>
          <input
            id="item-observed"
            style={inputStyle}
            value={form.observedValueText}
            onChange={(event) => set('observedValueText', event.target.value)}
          />
          {liveMetricText(item) != null && (
            <p style={{ margin: '6px 0 0', fontSize: '12px', color: 'var(--color-text-secondary)' }}>
              القيمة الحية من المنصة (للقراءة فقط): {liveMetricText(item)}
            </p>
          )}
        </div>
        <div>
          <label style={labelStyle} htmlFor="item-notes">ملاحظات</label>
          <textarea
            id="item-notes"
            style={{ ...inputStyle, minHeight: '60px' }}
            value={form.notes}
            onChange={(event) => set('notes', event.target.value)}
          />
        </div>
        <fieldset style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '10px 12px' }}>
          <legend style={{ fontSize: '13px', fontWeight: 700 }}>مستندات الأدلة</legend>
          {listsInitialLoading ? (
            <TableSkeleton rows={2} />
          ) : (
            <>
              {documents.length === 0 && (
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--color-text-secondary)' }}>لا توجد مستندات مسجلة بعد — ارفع مستنداً جديداً بالأسفل.</p>
              )}
              {documents.map((document) => {
                const documentId = document.id;
                if (documentId == null) return null;
                return (
                  <label key={documentId} style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '14px', padding: '4px 0' }}>
                    <input
                      type="checkbox"
                      checked={form.evidenceDocumentIds.includes(documentId)}
                      onChange={() => toggleEvidence(documentId)}
                    />
                    {document.titleAr} (<BidiLtr>{document.code}</BidiLtr>)
                  </label>
                );
              })}
            </>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '10px' }}>
            <input
              style={inputStyle}
              placeholder="عنوان مستند دليل جديد"
              value={evidenceTitle}
              onChange={(event) => setEvidenceTitle(event.target.value)}
              aria-label="عنوان مستند دليل جديد"
            />
            <input
              type="file"
              accept=".pdf,.dwg,.dxf,.xlsx"
              onChange={(event) => setEvidenceFile(event.target.files?.[0] ?? null)}
              aria-label="ملف مستند الدليل"
            />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={uploading}
              onClick={() => void handleUploadEvidence()}
            >
              {uploading ? 'جارٍ الرفع…' : 'رفع وربط كدليل'}
            </button>
          </div>
        </fieldset>
        <fieldset style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '10px 12px' }}>
          <legend style={{ fontSize: '13px', fontWeight: 700 }}>إجراء المعالجة (الفجوة)</legend>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div>
              <label style={labelStyle} htmlFor="rem-description">وصف الإجراء</label>
              <input
                id="rem-description"
                style={inputStyle}
                value={form.remediationDescription}
                onChange={(event) => set('remediationDescription', event.target.value)}
              />
            </div>
            <div>
              <label style={labelStyle} htmlFor="rem-owner-type">نوع المسؤول</label>
              <select
                id="rem-owner-type"
                style={inputStyle}
                value={form.ownerType}
                onChange={(event) => set('ownerType', event.target.value as ItemFormState['ownerType'])}
              >
                <option value="">بدون مسؤول</option>
                <option value="user">مستخدم داخلي</option>
                <option value="vendor">مقاول / مورد</option>
              </select>
            </div>
            {form.ownerType === 'user' && (
              <div>
                <label style={labelStyle} htmlFor="rem-owner-user">المستخدم المسؤول</label>
                <select
                  id="rem-owner-user"
                  style={inputStyle}
                  value={form.ownerUserId}
                  onChange={(event) => set('ownerUserId', event.target.value)}
                >
                  <option value="">اختر مستخدماً…</option>
                  {directory.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.fullNameAr}</option>
                  ))}
                </select>
              </div>
            )}
            {form.ownerType === 'vendor' && (
              <div>
                <label style={labelStyle} htmlFor="rem-owner-vendor">المقاول المسؤول</label>
                <select
                  id="rem-owner-vendor"
                  style={inputStyle}
                  value={form.ownerVendorId}
                  onChange={(event) => set('ownerVendorId', event.target.value)}
                >
                  <option value="">اختر مقاولاً…</option>
                  {vendors.map((vendor) => (
                    <option key={vendor.id} value={vendor.id}>{vendor.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label style={labelStyle} htmlFor="rem-target">التاريخ المستهدف</label>
              <input
                id="rem-target"
                type="date"
                style={inputStyle}
                value={form.targetDate}
                onChange={(event) => set('targetDate', event.target.value)}
              />
            </div>
            <div>
              <label style={labelStyle} htmlFor="rem-status">حالة الإجراء</label>
              <select
                id="rem-status"
                style={inputStyle}
                value={form.remediationStatus}
                onChange={(event) => set('remediationStatus', event.target.value as ItemFormState['remediationStatus'])}
              >
                <option value="">غير محددة</option>
                <option value="open">مفتوح</option>
                <option value="in_progress">قيد التنفيذ</option>
                <option value="done">منجز</option>
              </select>
            </div>
          </div>
        </fieldset>
        {error != null && (
          <p role="alert" style={{ color: 'var(--color-danger, #dc2626)', margin: 0 }}>{error}</p>
        )}
        <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>إلغاء</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'جارٍ الحفظ…' : 'حفظ البند'}
          </button>
        </div>
      </form>
    </ModalOrSheet>
  );
}
