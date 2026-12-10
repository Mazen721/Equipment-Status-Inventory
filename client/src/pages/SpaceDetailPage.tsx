import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import {
  INSPECTION_STATUS_BADGES,
  ROOM_ATTRIBUTES,
  ROOM_ATTRIBUTE_STATE_BADGES,
  ROOM_ATTRIBUTE_STATES,
  SPACE_TYPES,
  SPACE_TYPE_LABELS_AR,
  type Floor,
  type PeripheralsSummary,
  type RoomAttributeKey,
  type RoomAttributeState,
  type SpaceDetail,
} from 'shared';
import AuditTimeline from '../components/ui/AuditTimeline.js';
import BidiLtr from '../components/ui/BidiLtr.js';
import { CardsSkeleton, UpdatingIndicator } from '../components/ui/LoadingSkeleton.js';
import StatusBadge from '../components/ui/StatusBadge.js';
import { ApiError, apiGet, apiPatch } from '../lib/api-client.js';
import { useAuth } from '../lib/auth-context.js';
import { canManageGovernance, canMutateRecords } from '../lib/permissions.js';
import { getFloors } from '../lib/reference-data.js';
import { useLoadState } from '../lib/use-load-state.js';

const inputStyle = {
  width: '100%',
  padding: '10px 12px',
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

interface AttributeDraft {
  state: RoomAttributeState;
  quantity: string;
  sizeInches: string;
  specNote: string;
}

type AttributeDrafts = Record<RoomAttributeKey, AttributeDraft>;

const PERIPHERAL_FIELDS: Array<{ key: keyof PeripheralsSummary; labelAr: string }> = [
  { key: 'labPcCount', labelAr: 'أجهزة معامل' },
  { key: 'officePcCount', labelAr: 'أجهزة مكاتب وقاعات' },
  { key: 'zeroThinClientCount', labelAr: 'عملاء خفيفون (Zero/Thin)' },
  { key: 'printerBwCount', labelAr: 'طابعات أبيض وأسود' },
  { key: 'printerColorCount', labelAr: 'طابعات ألوان' },
  { key: 'copierCount', labelAr: 'ماكينات تصوير' },
  { key: 'scannerCount', labelAr: 'ماسحات ضوئية' },
];

function draftsFromDetail(detail: SpaceDetail): AttributeDrafts {
  const drafts = {} as AttributeDrafts;
  for (const attribute of ROOM_ATTRIBUTES) {
    const value = detail.attributes[attribute.key];
    drafts[attribute.key] = {
      state: value?.state ?? 'unknown',
      quantity: value?.quantity == null ? '' : String(value.quantity),
      sizeInches: value?.sizeInches == null ? '' : String(value.sizeInches),
      specNote: value?.specNote ?? '',
    };
  }
  return drafts;
}

// Room profile & 22-attribute smart-readiness editor (FR-007/FR-008):
// `admin` and `inspector` may edit; `executive` is strictly read-only.
export default function SpaceDetailPage({ spaceId }: { spaceId: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canEdit = user != null && canMutateRecords(user.role);
  const isAdmin = user != null && canManageGovernance(user.role);
  const [detail, setDetail] = useState<SpaceDetail | null>(null);
  const [floors, setFloors] = useState<Floor[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [drafts, setDrafts] = useState<AttributeDrafts | null>(null);
  const [nameAr, setNameAr] = useState('');
  const [spaceType, setSpaceType] = useState('');
  const [floorId, setFloorId] = useState('');
  const [studentCapacity, setStudentCapacity] = useState('');
  const [areaSqm, setAreaSqm] = useState('');
  const [peripherals, setPeripherals] = useState<Record<keyof PeripheralsSummary, string> | null>(null);
  const [peripheralsDirty, setPeripheralsDirty] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const { initialLoading, refreshing, run } = useLoadState();

  // Space → floors stays sequential: floors need the space's buildingId.
  const reload = useCallback(
    () =>
      run(async () => {
        const response = await apiGet<{ space: SpaceDetail }>(`/spaces/${spaceId}`);
        setDetail(response.space);
        setFloors(await getFloors(response.space.buildingId));
        setLoadFailed(false);
      }),
    [spaceId, run],
  );

  useEffect(() => {
    void reload().catch(() => setLoadFailed(true));
  }, [reload]);

  function startEditing() {
    if (detail == null) return;
    setDrafts(draftsFromDetail(detail));
    setNameAr(detail.nameAr);
    setSpaceType(detail.spaceType);
    setFloorId(detail.floorId ?? '');
    setStudentCapacity(detail.studentCapacity == null ? '' : String(detail.studentCapacity));
    setAreaSqm(detail.areaSqm == null ? '' : String(detail.areaSqm));
    const peripheralDraft = {} as Record<keyof PeripheralsSummary, string>;
    for (const field of PERIPHERAL_FIELDS) {
      peripheralDraft[field.key] = String(detail.peripheralsSummary[field.key]);
    }
    setPeripherals(peripheralDraft);
    setPeripheralsDirty(false);
    setFormError(null);
    setIsEditing(true);
  }

  async function submitEdit(event: FormEvent) {
    event.preventDefault();
    if (detail == null || drafts == null || peripherals == null) return;
    setIsSaving(true);
    setFormError(null);
    const attributes: Record<string, unknown> = {};
    for (const attribute of ROOM_ATTRIBUTES) {
      const draft = drafts[attribute.key];
      const original = detail.attributes[attribute.key];
      attributes[attribute.key] = {
        state: draft.state,
        quantity: draft.quantity === '' ? undefined : Number(draft.quantity),
        sizeInches: draft.sizeInches === '' ? undefined : Number(draft.sizeInches),
        specNote: draft.specNote.trim() === '' ? undefined : draft.specNote.trim(),
        rawText: original?.rawText,
      };
    }
    const payload: Record<string, unknown> = {
      nameAr: nameAr.trim(),
      spaceType,
      floorId: floorId === '' ? undefined : floorId,
      studentCapacity: studentCapacity === '' ? null : Number(studentCapacity),
      areaSqm: areaSqm === '' ? null : Number(areaSqm),
      attributes,
    };
    if (peripheralsDirty) {
      const summary: Record<string, number> = {};
      for (const field of PERIPHERAL_FIELDS) {
        summary[field.key] = Number(peripherals[field.key] || 0);
      }
      payload['peripheralsSummary'] = summary;
    }
    try {
      await apiPatch(`/spaces/${spaceId}`, payload);
      setIsEditing(false);
      await reload();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'تعذر حفظ تعديلات الفراغ');
    } finally {
      setIsSaving(false);
    }
  }

  async function toggleArchive() {
    if (detail == null) return;
    try {
      await apiPatch(`/spaces/${spaceId}/archive`, { isArchived: !detail.isArchived });
      await reload();
    } catch {
      setLoadFailed(true);
    }
  }

  if (loadFailed) {
    return (
      <div className="card" style={{ marginTop: '20px', color: 'var(--color-danger-fg)' }}>
        تعذر تحميل ملف الفراغ —{' '}
        <button type="button" className="btn btn-secondary" onClick={() => void reload()}>
          إعادة المحاولة
        </button>
      </div>
    );
  }
  if (initialLoading || detail == null) {
    return (
      <div style={{ marginTop: '20px' }}>
        <CardsSkeleton labelAr="جارٍ تحميل ملف الفراغ" />
      </div>
    );
  }

  return (
    <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div>
        <button type="button" className="btn btn-secondary" onClick={() => navigate('/buildings')}>
          عودة إلى المباني والفراغات
        </button>
      </div>
      <UpdatingIndicator visible={refreshing} />

      <section className="card" aria-label="بيانات الفراغ">
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
          <div>
            <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', margin: '0 0 6px' }}>
              <BidiLtr>{detail.code}</BidiLtr> — {detail.nameAr}
            </h1>
            <p style={{ color: 'var(--color-text-secondary)', margin: 0, fontSize: '14px' }}>
              {detail.buildingNameAr} (<BidiLtr>{detail.buildingCode}</BidiLtr>) · {detail.floorLabelAr} ·{' '}
              {SPACE_TYPE_LABELS_AR[detail.spaceType]}
              {detail.studentCapacity != null && (
                <span className="tnum"> · السعة {detail.studentCapacity} طالباً</span>
              )}
              {detail.areaSqm != null && <span className="tnum"> · المساحة {detail.areaSqm} م²</span>}
              {detail.isArchived && <span> · مؤرشف</span>}
            </p>
          </div>
          <span style={{ display: 'inline-flex', gap: '8px', flexWrap: 'wrap' }}>
            {canEdit && !isEditing && (
              <button type="button" className="btn btn-primary" onClick={startEditing}>
                تعديل ملف الجاهزية
              </button>
            )}
            {isAdmin && (
              <button type="button" className="btn btn-secondary" onClick={() => void toggleArchive()}>
                {detail.isArchived ? 'إلغاء الأرشفة' : 'أرشفة الفراغ'}
              </button>
            )}
          </span>
        </div>

        <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '18px 0 10px' }}>
          التجهيزات الطرفية
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '12px' }}>
          {PERIPHERAL_FIELDS.map((field) => (
            <div key={field.key} style={{ background: 'var(--color-surface-muted)', borderRadius: 'var(--radius-md)', padding: '10px 12px' }}>
              <div className="tnum" style={{ fontSize: '20px', fontWeight: 700, color: '#04143b' }}>
                {detail.peripheralsSummary[field.key]}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>{field.labelAr}</div>
            </div>
          ))}
        </div>
        <p style={{ color: 'var(--color-text-muted)', fontSize: '13px', margin: '10px 0 0' }}>
          أجهزة المعامل منفصلة عن أجهزة المكاتب والقاعات: أجهزة فراغات المعامل والمحاكاة تُحسب معامل،
          وأجهزة المحاضر والموظفين في بقية الفراغات تُحسب مكاتب وقاعات.
        </p>
      </section>

      {isEditing && drafts != null && peripherals != null ? (
        <form onSubmit={submitEdit} className="card" aria-label="تحرير ملف الجاهزية">
          <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '0 0 14px' }}>
            تحرير بيانات الفراغ وخصائصه
          </h2>
          {formError != null && (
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
              {formError}
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginBottom: '18px' }}>
            <div>
              <label style={labelStyle} htmlFor="space-name">اسم الفراغ</label>
              <input id="space-name" style={inputStyle} value={nameAr} onChange={(e) => setNameAr(e.target.value)} required />
            </div>
            <div>
              <label style={labelStyle} htmlFor="space-type">نوع الفراغ</label>
              <select id="space-type" style={inputStyle} value={spaceType} onChange={(e) => setSpaceType(e.target.value)}>
                {SPACE_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {SPACE_TYPE_LABELS_AR[type]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle} htmlFor="space-floor">الدور</label>
              <select id="space-floor" style={inputStyle} value={floorId} onChange={(e) => setFloorId(e.target.value)}>
                {floors.map((floor) => (
                  <option key={floor.id ?? floor.level} value={floor.id ?? ''}>
                    {floor.labelAr}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle} htmlFor="space-capacity">السعة (عدد الطلاب)</label>
              <input id="space-capacity" style={inputStyle} type="number" min={0} value={studentCapacity} onChange={(e) => setStudentCapacity(e.target.value)} />
            </div>
            <div>
              <label style={labelStyle} htmlFor="space-area">المساحة (م²)</label>
              <input id="space-area" style={inputStyle} type="number" min={0} value={areaSqm} onChange={(e) => setAreaSqm(e.target.value)} />
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {ROOM_ATTRIBUTES.map((attribute) => {
              const draft = drafts[attribute.key];
              return (
                <div
                  key={attribute.key}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                    gap: '10px',
                    alignItems: 'end',
                    borderBottom: '1px solid var(--color-border)',
                    paddingBottom: '10px',
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: '14px', color: 'var(--color-text-primary)' }}>
                    {attribute.labelAr}
                  </div>
                  <div>
                    <label style={labelStyle} htmlFor={`attr-state-${attribute.key}`}>الحالة</label>
                    <select
                      id={`attr-state-${attribute.key}`}
                      style={inputStyle}
                      value={draft.state}
                      onChange={(e) =>
                        setDrafts({ ...drafts, [attribute.key]: { ...draft, state: e.target.value as RoomAttributeState } })
                      }
                    >
                      {ROOM_ATTRIBUTE_STATES.map((state) => (
                        <option key={state} value={state}>
                          {ROOM_ATTRIBUTE_STATE_BADGES[state].labelAr}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={labelStyle} htmlFor={`attr-qty-${attribute.key}`}>العدد</label>
                    <input
                      id={`attr-qty-${attribute.key}`}
                      style={inputStyle}
                      type="number"
                      min={0}
                      value={draft.quantity}
                      onChange={(e) => setDrafts({ ...drafts, [attribute.key]: { ...draft, quantity: e.target.value } })}
                    />
                  </div>
                  <div>
                    <label style={labelStyle} htmlFor={`attr-size-${attribute.key}`}>المقاس (بوصة)</label>
                    <input
                      id={`attr-size-${attribute.key}`}
                      style={inputStyle}
                      type="number"
                      min={0}
                      value={draft.sizeInches}
                      onChange={(e) => setDrafts({ ...drafts, [attribute.key]: { ...draft, sizeInches: e.target.value } })}
                    />
                  </div>
                  <div>
                    <label style={labelStyle} htmlFor={`attr-note-${attribute.key}`}>ملاحظة فنية</label>
                    <input
                      id={`attr-note-${attribute.key}`}
                      style={inputStyle}
                      value={draft.specNote}
                      onChange={(e) => setDrafts({ ...drafts, [attribute.key]: { ...draft, specNote: e.target.value } })}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <h3 style={{ fontSize: '15px', color: 'var(--color-text-primary)', margin: '18px 0 10px' }}>
            عدّادات التجهيزات الطرفية (اتركها كما هي ليعاد اشتقاقها من نصوص الخصائص)
          </h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '12px', marginBottom: '18px' }}>
            {PERIPHERAL_FIELDS.map((field) => (
              <div key={field.key}>
                <label style={labelStyle} htmlFor={`periph-${field.key}`}>{field.labelAr}</label>
                <input
                  id={`periph-${field.key}`}
                  style={inputStyle}
                  type="number"
                  min={0}
                  value={peripherals[field.key]}
                  onChange={(e) => {
                    setPeripherals({ ...peripherals, [field.key]: e.target.value });
                    setPeripheralsDirty(true);
                  }}
                />
              </div>
            ))}
          </div>

          <span style={{ display: 'inline-flex', gap: '8px' }}>
            <button type="submit" className="btn btn-primary" disabled={isSaving}>
              {isSaving ? 'جارٍ الحفظ…' : 'حفظ التعديلات'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setIsEditing(false)}>
              إلغاء
            </button>
          </span>
        </form>
      ) : (
        <section className="card" aria-label="الخصائص الفنية للفراغ">
          <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '0 0 14px' }}>
            الخصائص الفنية والجاهزية الذكية (22 خاصية)
          </h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '12px' }}>
            {ROOM_ATTRIBUTES.map((attribute) => {
              const value = detail.attributes[attribute.key];
              return (
                <div
                  key={attribute.key}
                  style={{
                    border: '1px solid var(--color-border)',
                    borderRadius: 'var(--radius-md)',
                    padding: '10px 12px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '6px' }}>
                    <strong style={{ fontSize: '14px', color: 'var(--color-text-primary)' }}>{attribute.labelAr}</strong>
                    <StatusBadge spec={ROOM_ATTRIBUTE_STATE_BADGES[value?.state ?? 'unknown']} />
                  </div>
                  <div className="tnum" style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>
                    {value?.quantity != null && <span>العدد: {value.quantity} · </span>}
                    {value?.sizeInches != null && <span>المقاس: {value.sizeInches} بوصة · </span>}
                    {value?.specNote != null && value.specNote !== '' && <span>{value.specNote}</span>}
                    {value?.quantity == null && value?.sizeInches == null && (value?.specNote == null || value.specNote === '') && (
                      <span>—</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="card" aria-label="نقاط الاستلام المرتبطة">
        <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '0 0 12px' }}>
          نقاط الاستلام المرتبطة
        </h2>
        {detail.linkedHandoverPoints.length === 0 ? (
          <p style={{ color: 'var(--color-text-muted)', margin: 0 }}>لا توجد نقاط استلام مرتبطة بهذا الفراغ بعد</p>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {detail.linkedHandoverPoints.map((point) => (
              <li key={point.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <strong>
                  <BidiLtr>{point.code}</BidiLtr>
                </strong>
                <span>{point.titleAr}</span>
                <StatusBadge spec={INSPECTION_STATUS_BADGES[point.status]} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-label="سجل نشاط الفراغ">
        <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '0 0 14px' }}>
          سجل النشاط
        </h2>
        <AuditTimeline entries={detail.auditTimeline} />
      </section>
    </div>
  );
}
