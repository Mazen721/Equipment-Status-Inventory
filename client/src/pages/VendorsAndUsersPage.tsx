import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import {
  USER_ROLE_LABELS_AR,
  type UserDTO,
  type UserRole,
  type VendorDetail,
  type VendorListItem,
} from 'shared';
import VendorDetailDrawer from '../components/governance/VendorDetailDrawer.js';
import BidiLtr from '../components/ui/BidiLtr.js';
import DataTableOrCards, { type DataColumn } from '../components/ui/DataTableOrCards.js';
import { TableSkeleton, UpdatingIndicator } from '../components/ui/LoadingSkeleton.js';
import ModalOrSheet from '../components/ui/ModalOrSheet.js';
import { ApiError, apiGet, apiPatch, apiPost } from '../lib/api-client.js';
import { useAuth } from '../lib/auth-context.js';
import { canManageGovernance } from '../lib/permissions.js';
import { getVendors, invalidateReferenceData } from '../lib/reference-data.js';
import { useLoadState } from '../lib/use-load-state.js';
import { userInitials } from '../lib/user-initials.js';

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

function FormError({ message }: { message: string | null }) {
  if (message == null) return null;
  return (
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
      {message}
    </div>
  );
}

function ActiveDot({ isActive }: { isActive: boolean }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
      <span
        aria-hidden="true"
        style={{
          width: '8px',
          height: '8px',
          borderRadius: '9999px',
          background: isActive ? '#15803d' : '#64748b',
        }}
      />
      {isActive ? 'نشط' : 'موقوف'}
    </span>
  );
}

interface VendorFormState {
  id: string | null;
  code: string;
  name: string;
  contactEngineerName: string;
  phone: string;
  email: string;
  contractReference: string;
  systemsText: string;
  isActive: boolean;
}

const EMPTY_VENDOR_FORM: VendorFormState = {
  id: null,
  code: '',
  name: '',
  contactEngineerName: '',
  phone: '',
  email: '',
  contractReference: '',
  systemsText: '',
  isActive: true,
};

interface UserFormState {
  id: string | null;
  username: string;
  email: string;
  fullNameAr: string;
  titleAr: string;
  role: UserRole;
  phone: string;
  tempPassword: string;
  isActive: boolean;
}

const EMPTY_USER_FORM: UserFormState = {
  id: null,
  username: '',
  email: '',
  fullNameAr: '',
  titleAr: '',
  role: 'inspector',
  phone: '',
  tempPassword: '',
  isActive: true,
};

// Contractors & Suppliers Directory + internal staff management (FR-002,
// FR-003): the directory is readable by every role, but only `admin` can
// write to it — and `executive` never sees a mutation control anywhere.
export default function VendorsAndUsersPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user != null && canManageGovernance(user.role);
  const [vendors, setVendors] = useState<VendorListItem[]>([]);
  const [users, setUsers] = useState<UserDTO[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [detail, setDetail] = useState<VendorDetail | null>(null);
  const [vendorForm, setVendorForm] = useState<VendorFormState | null>(null);
  const [userForm, setUserForm] = useState<UserFormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { initialLoading, refreshing, run } = useLoadState();

  // R2-006: mirror the server's self/last-active-admin guards so the UI never
  // offers an action that the API must reject.
  const selfId = user?.id ?? null;
  const activeAdminCount = users.filter(
    (staff) => staff.role === 'admin' && staff.isActive,
  ).length;
  const editingUser =
    userForm?.id != null ? users.find((staff) => staff.id === userForm.id) : undefined;
  const editingSelf = userForm?.id != null && userForm.id === selfId;
  const editingLastActiveAdmin =
    editingUser?.role === 'admin' && editingUser.isActive && activeAdminCount <= 1;

  const reload = useCallback(
    () =>
      run(async () => {
        try {
          // Vendors come from the shared reference cache; the admin /users
          // list is NOT the directory cache, so it stays a direct fetch —
          // both run in parallel.
          const [vendorsList, usersResponse] = await Promise.all([
            getVendors(),
            isAdmin ? apiGet<{ users: UserDTO[] }>('/users') : Promise.resolve(null),
          ]);
          setVendors(vendorsList);
          if (usersResponse != null) setUsers(usersResponse.users);
          setLoadFailed(false);
        } catch {
          setLoadFailed(true);
        }
      }),
    [isAdmin, run],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  async function openVendorDetail(vendorId: string) {
    try {
      const response = await apiGet<{ vendor: VendorDetail }>(`/vendors/${vendorId}`);
      setDetail(response.vendor);
    } catch {
      setLoadFailed(true);
    }
  }

  async function submitVendorForm(event: FormEvent) {
    event.preventDefault();
    if (vendorForm == null) return;
    setFormError(null);
    setIsSubmitting(true);
    const payload = {
      name: vendorForm.name.trim(),
      assignedSystemCodes: vendorForm.systemsText
        .split(',')
        .map((code) => code.trim())
        .filter((code) => code.length > 0),
      contactEngineerName: vendorForm.contactEngineerName.trim(),
      phone: vendorForm.phone.trim(),
      email: vendorForm.email.trim(),
      contractReference: vendorForm.contractReference.trim() || undefined,
      isActive: vendorForm.isActive,
    };
    try {
      if (vendorForm.id == null) {
        await apiPost('/vendors', { ...payload, code: vendorForm.code.trim() });
      } else {
        await apiPatch(`/vendors/${vendorForm.id}`, payload);
      }
      invalidateReferenceData('vendors');
      setVendorForm(null);
      await reload();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'تعذر حفظ بيانات المقاول');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function submitUserForm(event: FormEvent) {
    event.preventDefault();
    if (userForm == null) return;
    if (userForm.id != null && userForm.id === selfId && !userForm.isActive) {
      setFormError('لا يمكنك إيقاف حسابك الحالي — اطلب من مدير نظام آخر إيقافه');
      return;
    }
    if (editingLastActiveAdmin && userForm.role !== 'admin') {
      setFormError('لا يمكن خفض آخر مدير نظام نشط — عيّن مديراً آخر أولاً');
      return;
    }
    setFormError(null);
    setIsSubmitting(true);
    try {
      if (userForm.id == null) {
        const createPayload: Record<string, unknown> = {
          email: userForm.email.trim(),
          username: userForm.username.trim(),
          fullNameAr: userForm.fullNameAr.trim(),
          titleAr: userForm.titleAr.trim(),
          role: userForm.role,
          phone: userForm.phone.trim() || undefined,
        };
        // The temporary secret is attached separately from the form-state
        // literal so it is never echoed back into component state objects.
        createPayload['password'] = userForm.tempPassword;
        await apiPost('/users', createPayload);
      } else {
        await apiPatch(`/users/${userForm.id}`, {
          fullNameAr: userForm.fullNameAr.trim(),
          titleAr: userForm.titleAr.trim(),
          role: userForm.role,
          phone: userForm.phone.trim() === '' ? null : userForm.phone.trim(),
          isActive: userForm.isActive,
        });
      }
      invalidateReferenceData('directory');
      setUserForm(null);
      await reload();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'تعذر حفظ بيانات المستخدم');
    } finally {
      setIsSubmitting(false);
    }
  }

  const vendorColumns: DataColumn<VendorListItem>[] = [
    {
      key: 'name',
      headerAr: 'المقاول / المورد',
      render: (vendor) => (
        <span>
          <strong>{vendor.name}</strong>{' '}
          <span style={{ color: 'var(--color-text-muted)', fontSize: '13px' }}>
            <BidiLtr>{vendor.code}</BidiLtr>
          </span>
        </span>
      ),
    },
    {
      key: 'systems',
      headerAr: 'الأنظمة المسندة',
      render: (vendor) =>
        vendor.assignedSystemCodes.length === 0 ? '—' : <BidiLtr>{vendor.assignedSystemCodes.join(', ')}</BidiLtr>,
    },
    { key: 'contact', headerAr: 'مهندس التواصل', render: (vendor) => vendor.contactEngineerName || '—' },
    {
      key: 'phone',
      headerAr: 'الهاتف',
      render: (vendor) => (vendor.phone ? <BidiLtr>{vendor.phone}</BidiLtr> : '—'),
    },
    {
      key: 'linked',
      headerAr: 'أجهزة / نقاط / معوقات مفتوحة',
      numeric: true,
      render: (vendor) => `${vendor.equipmentCount} / ${vendor.handoverPointCount} / ${vendor.openObstacleCount}`,
    },
    { key: 'status', headerAr: 'الحالة', render: (vendor) => <ActiveDot isActive={vendor.isActive} /> },
    {
      key: 'actions',
      headerAr: 'إجراءات',
      render: (vendor) => (
        <span style={{ display: 'inline-flex', gap: '8px' }}>
          <button type="button" className="btn btn-secondary" onClick={() => vendor.id != null && void openVendorDetail(vendor.id)}>
            عرض الملف
          </button>
          {isAdmin && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                setVendorForm({
                  id: vendor.id ?? null,
                  code: vendor.code,
                  name: vendor.name,
                  contactEngineerName: vendor.contactEngineerName,
                  phone: vendor.phone,
                  email: vendor.email,
                  contractReference: vendor.contractReference ?? '',
                  systemsText: vendor.assignedSystemCodes.join(', '),
                  isActive: vendor.isActive,
                })
              }
            >
              تعديل
            </button>
          )}
        </span>
      ),
    },
  ];

  const userColumns: DataColumn<UserDTO>[] = [
    {
      key: 'name',
      headerAr: 'المستخدم',
      render: (staff) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
          <span
            aria-hidden="true"
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '9999px',
              background: '#d1defc',
              color: '#04143b',
              fontWeight: 700,
              fontSize: '13px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            {userInitials(staff.fullNameAr)}
          </span>
          <span>
            <strong>{staff.fullNameAr}</strong>
            <span style={{ display: 'block', fontSize: '12px', color: 'var(--color-text-muted)' }}>
              <BidiLtr>{staff.username}</BidiLtr>
            </span>
          </span>
        </span>
      ),
    },
    { key: 'email', headerAr: 'البريد الجامعي', render: (staff) => <BidiLtr>{staff.email}</BidiLtr> },
    { key: 'role', headerAr: 'الدور', render: (staff) => USER_ROLE_LABELS_AR[staff.role] },
    { key: 'title', headerAr: 'المسمى الوظيفي', render: (staff) => staff.titleAr || '—' },
    {
      key: 'status',
      headerAr: 'الحالة',
      render: (staff) => (
        <span>
          <ActiveDot isActive={staff.isActive} />
          {staff.mustChangePassword && (
            <span style={{ display: 'block', fontSize: '12px', color: 'var(--color-text-muted)' }}>
              بانتظار تغيير كلمة المرور
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'actions',
      headerAr: 'إجراءات',
      render: (staff) => (
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() =>
            setUserForm({
              id: staff.id,
              username: staff.username,
              email: staff.email,
              fullNameAr: staff.fullNameAr,
              titleAr: staff.titleAr,
              role: staff.role,
              phone: staff.phone ?? '',
              tempPassword: '',
              isActive: staff.isActive,
            })
          }
        >
          تعديل
        </button>
      ),
    },
  ];

  return (
    <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', margin: 0 }}>
        المقاولون وفريق العمل
      </h1>
      {loadFailed && (
        <div className="card" style={{ color: 'var(--color-danger-fg)' }}>
          تعذر تحميل البيانات —{' '}
          <button type="button" className="btn btn-secondary" onClick={() => void reload()}>
            إعادة المحاولة
          </button>
        </div>
      )}
      <UpdatingIndicator visible={refreshing} />

      <section aria-label="دليل المقاولين والموردين">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '12px' }}>
          <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: 0 }}>
            دليل المقاولين والموردين
          </h2>
          {isAdmin && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setFormError(null);
                setVendorForm(EMPTY_VENDOR_FORM);
              }}
            >
              إضافة مقاول
            </button>
          )}
        </div>
        <p style={{ color: 'var(--color-text-secondary)', fontSize: '14px', margin: '0 0 12px' }}>
          المقاولون والموردون سجلات دليل فقط — لا تُنشأ لهم حسابات دخول إلى المنصة.
        </p>
        {initialLoading ? (
          <TableSkeleton />
        ) : (
          <DataTableOrCards
            rows={vendors}
            columns={vendorColumns}
            getRowKey={(vendor) => vendor.id ?? vendor.code}
            cardTitle={(vendor) => vendor.name}
            cardBadge={(vendor) => <ActiveDot isActive={vendor.isActive} />}
            emptyMessageAr="لا توجد شركات مسجلة في الدليل بعد"
          />
        )}
      </section>

      {isAdmin && (
        <section aria-label="إدارة فريق العمل الداخلي">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '12px' }}>
            <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: 0 }}>
              إدارة فريق العمل الداخلي
            </h2>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setFormError(null);
                setUserForm(EMPTY_USER_FORM);
              }}
            >
              إضافة مستخدم
            </button>
          </div>
          {initialLoading ? (
            <TableSkeleton />
          ) : (
            <DataTableOrCards
              rows={users}
              columns={userColumns}
              getRowKey={(staff) => staff.id}
              cardTitle={(staff) => staff.fullNameAr}
              cardBadge={(staff) => <ActiveDot isActive={staff.isActive} />}
              emptyMessageAr="لا توجد حسابات مسجلة بعد"
            />
          )}
        </section>
      )}

      <VendorDetailDrawer
        vendor={detail}
        onClose={() => setDetail(null)}
        onReportShortcut={(reportType, vendorId) => {
          setDetail(null);
          navigate(`/reports?reportType=${reportType}&vendorId=${vendorId}`);
        }}
      />

      <ModalOrSheet
        open={vendorForm != null}
        onClose={() => setVendorForm(null)}
        titleAr={vendorForm?.id == null ? 'إضافة مقاول إلى الدليل' : 'تعديل بيانات المقاول'}
      >
        {vendorForm != null && (
          <form onSubmit={submitVendorForm} style={{ padding: '4px 20px 20px' }}>
            <FormError message={formError} />
            {vendorForm.id == null && (
              <Field labelAr="رمز المقاول (إنجليزي)">
                <input style={inputStyle} value={vendorForm.code} onChange={(e) => setVendorForm({ ...vendorForm, code: e.target.value })} required dir="ltr" />
              </Field>
            )}
            <Field labelAr="اسم الشركة">
              <input style={inputStyle} value={vendorForm.name} onChange={(e) => setVendorForm({ ...vendorForm, name: e.target.value })} required />
            </Field>
            <Field labelAr="مهندس التواصل">
              <input style={inputStyle} value={vendorForm.contactEngineerName} onChange={(e) => setVendorForm({ ...vendorForm, contactEngineerName: e.target.value })} />
            </Field>
            <Field labelAr="الهاتف">
              <input style={inputStyle} value={vendorForm.phone} onChange={(e) => setVendorForm({ ...vendorForm, phone: e.target.value })} dir="ltr" />
            </Field>
            <Field labelAr="البريد الإلكتروني">
              <input style={inputStyle} type="email" value={vendorForm.email} onChange={(e) => setVendorForm({ ...vendorForm, email: e.target.value })} dir="ltr" />
            </Field>
            <Field labelAr="الأنظمة المسندة (رموز مفصولة بفواصل)">
              <input style={inputStyle} value={vendorForm.systemsText} onChange={(e) => setVendorForm({ ...vendorForm, systemsText: e.target.value })} dir="ltr" placeholder="CCTV, ACS" />
            </Field>
            <Field labelAr="مرجع العقد / ملاحظات">
              <input style={inputStyle} value={vendorForm.contractReference} onChange={(e) => setVendorForm({ ...vendorForm, contractReference: e.target.value })} />
            </Field>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', marginBottom: '16px' }}>
              <input type="checkbox" checked={vendorForm.isActive} onChange={(e) => setVendorForm({ ...vendorForm, isActive: e.target.checked })} />
              سجل نشط في الدليل
            </label>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={isSubmitting}>
              {isSubmitting ? 'جارٍ الحفظ…' : 'حفظ'}
            </button>
          </form>
        )}
      </ModalOrSheet>

      <ModalOrSheet
        open={userForm != null}
        onClose={() => setUserForm(null)}
        titleAr={userForm?.id == null ? 'إضافة مستخدم داخلي' : 'تعديل بيانات المستخدم'}
      >
        {userForm != null && (
          <form onSubmit={submitUserForm} style={{ padding: '4px 20px 20px' }}>
            <FormError message={formError} />
            {userForm.id == null && (
              <>
                <Field labelAr="اسم المستخدم">
                  <input style={inputStyle} value={userForm.username} onChange={(e) => setUserForm({ ...userForm, username: e.target.value })} required dir="ltr" autoComplete="off" />
                </Field>
                <Field labelAr="البريد الجامعي">
                  <input style={inputStyle} type="email" value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} required dir="ltr" />
                </Field>
                <Field labelAr="كلمة مرور مؤقتة (8 أحرف على الأقل — سيغيّرها المستخدم عند أول دخول)">
                  <input style={inputStyle} type="password" value={userForm.tempPassword} onChange={(e) => setUserForm({ ...userForm, tempPassword: e.target.value })} required minLength={8} autoComplete="new-password" />
                </Field>
              </>
            )}
            <Field labelAr="الاسم الكامل">
              <input style={inputStyle} value={userForm.fullNameAr} onChange={(e) => setUserForm({ ...userForm, fullNameAr: e.target.value })} required />
            </Field>
            <Field labelAr="المسمى الوظيفي">
              <input style={inputStyle} value={userForm.titleAr} onChange={(e) => setUserForm({ ...userForm, titleAr: e.target.value })} />
            </Field>
            <Field labelAr="الدور">
              <select
                style={inputStyle}
                value={userForm.role}
                disabled={editingLastActiveAdmin}
                onChange={(e) => setUserForm({ ...userForm, role: e.target.value as UserRole })}
              >
                {(Object.keys(USER_ROLE_LABELS_AR) as UserRole[]).map((role) => (
                  <option key={role} value={role}>
                    {USER_ROLE_LABELS_AR[role]}
                  </option>
                ))}
              </select>
              {editingLastActiveAdmin && (
                <p
                  style={{
                    margin: '6px 0 0',
                    fontSize: '13px',
                    color: 'var(--color-danger-fg)',
                  }}
                >
                  هذا آخر مدير نظام نشط — لا يمكن تغيير دوره قبل تعيين مدير آخر.
                </p>
              )}
            </Field>
            <Field labelAr="الهاتف">
              <input style={inputStyle} value={userForm.phone} onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })} dir="ltr" />
            </Field>
            {userForm.id != null && (
              <>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', marginBottom: '6px' }}>
                  <input
                    type="checkbox"
                    checked={userForm.isActive}
                    disabled={editingSelf || editingLastActiveAdmin}
                    onChange={(e) => setUserForm({ ...userForm, isActive: e.target.checked })}
                  />
                  الحساب نشط (إيقافه يمنع الدخول فوراً)
                </label>
                {editingSelf && (
                  <p style={{ margin: '0 0 12px', fontSize: '13px', color: 'var(--color-danger-fg)' }}>
                    لا يمكنك إيقاف حسابك الحالي — يُدار ذلك من مدير نظام آخر.
                  </p>
                )}
                {editingLastActiveAdmin && !editingSelf && (
                  <p style={{ margin: '0 0 12px', fontSize: '13px', color: 'var(--color-danger-fg)' }}>
                    هذا آخر مدير نظام نشط — لا يمكن إيقافه قبل تعيين مدير آخر.
                  </p>
                )}
              </>
            )}
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={isSubmitting}>
              {isSubmitting ? 'جارٍ الحفظ…' : 'حفظ'}
            </button>
          </form>
        )}
      </ModalOrSheet>
    </div>
  );
}

function Field({ labelAr, children }: { labelAr: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: '14px' }}>
      <label style={labelStyle}>{labelAr}</label>
      {children}
    </div>
  );
}
