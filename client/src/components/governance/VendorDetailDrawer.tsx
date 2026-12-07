import {
  EQUIPMENT_STATUS_BADGES,
  INSPECTION_STATUS_BADGES,
  OBSTACLE_OVERDUE_BADGE,
  OBSTACLE_SEVERITY_BADGES,
  OBSTACLE_STATUS_BADGES,
  type EquipmentStatus,
  type InspectionStatus,
  type ObstacleSeverity,
  type ObstacleStatus,
  type VendorDetail,
} from 'shared';
import BidiLtr from '../ui/BidiLtr.js';
import ModalOrSheet from '../ui/ModalOrSheet.js';
import StatusBadge from '../ui/StatusBadge.js';

interface VendorDetailDrawerProps {
  vendor: VendorDetail | null;
  onClose: () => void;
  onReportShortcut: (reportType: 'obstacles' | 'mohesr-equipment', vendorId: string) => void;
}

function InfoRow({ labelAr, children }: { labelAr: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '7px 0', borderBottom: '1px solid var(--color-border)', fontSize: '14px' }}>
      <span style={{ color: 'var(--color-text-secondary)' }}>{labelAr}</span>
      <span style={{ color: 'var(--color-text-primary)', fontWeight: 600, textAlign: 'end' }}>{children}</span>
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 style={{ color: 'var(--color-text-primary)', fontSize: '15px', margin: '20px 0 8px' }}>
      {children}
    </h3>
  );
}

// Contractor profile drawer (FR-003): company/contact details plus every
// linked equipment item, handover point, and obstacle — and the one-click
// contractor-filtered report shortcuts. Contractors never get login
// accounts, so there is deliberately no credential action here.
export default function VendorDetailDrawer({ vendor, onClose, onReportShortcut }: VendorDetailDrawerProps) {
  return (
    <ModalOrSheet
      open={vendor != null}
      onClose={onClose}
      titleAr={vendor == null ? '' : `ملف المقاول — ${vendor.name}`}
    >
      {vendor != null && (
        <div style={{ padding: '4px 20px 20px' }}>
          <InfoRow labelAr="الرمز">
            <BidiLtr>{vendor.code}</BidiLtr>
          </InfoRow>
          <InfoRow labelAr="مهندس التواصل">{vendor.contactEngineerName || '—'}</InfoRow>
          <InfoRow labelAr="الهاتف">
            {vendor.phone ? <BidiLtr>{vendor.phone}</BidiLtr> : '—'}
          </InfoRow>
          <InfoRow labelAr="البريد الإلكتروني">
            {vendor.email ? <BidiLtr>{vendor.email}</BidiLtr> : '—'}
          </InfoRow>
          <InfoRow labelAr="الأنظمة المسندة">
            {vendor.assignedSystemCodes.length === 0 ? '—' : <BidiLtr>{vendor.assignedSystemCodes.join(', ')}</BidiLtr>}
          </InfoRow>
          <InfoRow labelAr="مرجع العقد">{vendor.contractReference ?? '—'}</InfoRow>
          <InfoRow labelAr="الحالة">{vendor.isActive ? 'نشط' : 'موقوف'}</InfoRow>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '16px' }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => vendor.id != null && onReportShortcut('obstacles', vendor.id)}
            >
              تقرير معوقات المقاول
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => vendor.id != null && onReportShortcut('mohesr-equipment', vendor.id)}
            >
              تقرير تسليم أجهزة المقاول
            </button>
          </div>

          <SectionTitle>الأجهزة المرتبطة ({vendor.equipment.length})</SectionTitle>
          {vendor.equipment.length === 0 && <EmptyNote />}
          {vendor.equipment.map((item) => (
            <div key={item.id} style={linkedRowStyle}>
              <span style={{ minWidth: 0 }}>
                <BidiLtr>{item.itemCode}</BidiLtr>
                {' — '}
                {item.description}
                {' · '}
                الكمية <span className="tnum">{item.quantity}</span>
              </span>
              <StatusBadge spec={EQUIPMENT_STATUS_BADGES[item.status as EquipmentStatus]} />
            </div>
          ))}

          <SectionTitle>نقاط الاستلام المرتبطة ({vendor.handoverPoints.length})</SectionTitle>
          {vendor.handoverPoints.length === 0 && <EmptyNote />}
          {vendor.handoverPoints.map((point) => (
            <div key={point.id} style={linkedRowStyle}>
              <span style={{ minWidth: 0 }}>
                <BidiLtr>{point.code}</BidiLtr>
                {' — '}
                {point.titleAr}
              </span>
              <StatusBadge spec={INSPECTION_STATUS_BADGES[point.status as InspectionStatus]} />
            </div>
          ))}

          <SectionTitle>المعوقات المفتوحة ({vendor.openObstacles.length})</SectionTitle>
          {vendor.openObstacles.length === 0 && <EmptyNote />}
          {vendor.openObstacles.map((obstacle) => (
            <div key={obstacle.id} style={linkedRowStyle}>
              <span style={{ minWidth: 0 }}>
                <BidiLtr>{obstacle.code}</BidiLtr>
                {' — '}
                {obstacle.descriptionAr}
              </span>
              <span style={{ display: 'inline-flex', gap: '6px', flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <StatusBadge spec={OBSTACLE_SEVERITY_BADGES[obstacle.severity as ObstacleSeverity]} />
                <StatusBadge spec={OBSTACLE_STATUS_BADGES[obstacle.status as ObstacleStatus]} />
                {obstacle.isOverdue && <StatusBadge spec={OBSTACLE_OVERDUE_BADGE} />}
              </span>
            </div>
          ))}

          <SectionTitle>المعوقات المغلقة ({vendor.closedObstacles.length})</SectionTitle>
          {vendor.closedObstacles.length === 0 && <EmptyNote />}
          {vendor.closedObstacles.map((obstacle) => (
            <div key={obstacle.id} style={linkedRowStyle}>
              <span style={{ minWidth: 0 }}>
                <BidiLtr>{obstacle.code}</BidiLtr>
                {' — '}
                {obstacle.descriptionAr}
              </span>
              <StatusBadge spec={OBSTACLE_STATUS_BADGES.closed} />
            </div>
          ))}
        </div>
      )}
    </ModalOrSheet>
  );
}

function EmptyNote() {
  return <p style={{ color: 'var(--color-text-muted)', fontSize: '14px', margin: '4px 0' }}>لا توجد عناصر مرتبطة</p>;
}

const linkedRowStyle = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '10px',
  padding: '8px 0',
  borderBottom: '1px solid var(--color-border)',
  fontSize: '14px',
} as const;
