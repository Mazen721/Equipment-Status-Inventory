// Status badge matrices — the single source of truth for badge label, tone,
// and colours, copied exactly from DESIGN.md Section 9 (bound by the shared
// contract, contracts/shared-schemas-and-cloud-iac.md §2). Client components
// render badges strictly from these specs; server reports reuse the labels.

import {
  POINT_HANDOVER_STATUS_LABELS_AR,
  POINT_OPERATION_STATUS_LABELS_AR,
  POINT_READINESS_STATUS_LABELS_AR,
  type EquipmentStatus,
  type InspectionStatus,
  type ObstacleSeverity,
  type ObstacleStatus,
  type PointHandoverStatus,
  type PointOperationStatus,
  type PointReadinessStatus,
  type ReadinessResponse,
  type RoomAttributeState,
} from './enums.js';

export type BadgeTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export interface StatusBadgeColors {
  background: string;
  text: string;
  border: string;
  dot: string;
}

export interface StatusBadgeSpec {
  labelAr: string;
  tone: BadgeTone;
  colors: StatusBadgeColors;
  dashedBorder?: boolean;
}

// DESIGN.md §9 token families — the one place these hex values live.
const SUCCESS_COLORS: StatusBadgeColors = {
  background: '#dcfce7',
  text: '#14532d',
  border: '#86efac',
  dot: '#15803d',
};
const WARNING_COLORS: StatusBadgeColors = {
  background: '#fef3c7',
  text: '#78350f',
  border: '#fcd34d',
  dot: '#b45309',
};
const DANGER_COLORS: StatusBadgeColors = {
  background: '#fee2e2',
  text: '#7f1d1d',
  border: '#fca5a5',
  dot: '#dc2626',
};
const INFO_COLORS: StatusBadgeColors = {
  background: '#dbeafe',
  text: '#04143b',
  border: '#93c5fd',
  dot: '#082773',
};
const NEUTRAL_COLORS: StatusBadgeColors = {
  background: '#f1f5f9',
  text: '#334155',
  border: '#cbd5e1',
  dot: '#64748b',
};
const SOLID_DANGER_COLORS: StatusBadgeColors = {
  background: '#b91c1c',
  text: '#ffffff',
  border: '#b91c1c',
  dot: '#ffffff',
};
const SOLID_WARNING_COLORS: StatusBadgeColors = {
  background: '#b45309',
  text: '#ffffff',
  border: '#b45309',
  dot: '#ffffff',
};

// DESIGN.md §9.1 — handover-point inspection result.
export const INSPECTION_STATUS_BADGES: Record<InspectionStatus, StatusBadgeSpec> = {
  passed: { labelAr: 'ناجح', tone: 'success', colors: SUCCESS_COLORS },
  blocked: { labelAr: 'معوق', tone: 'danger', colors: DANGER_COLORS },
  not_testable: { labelAr: 'غير قابل للفحص', tone: 'warning', colors: WARNING_COLORS },
  pending: { labelAr: 'لم يُفحص بعد', tone: 'neutral', colors: NEUTRAL_COLORS },
};

// Point status dimensions (doctor request 2026-12-10) — labels come from the
// enum label maps; tones reuse the §9 token families above.
export const POINT_HANDOVER_STATUS_BADGES: Record<PointHandoverStatus, StatusBadgeSpec> = {
  not_received: {
    labelAr: POINT_HANDOVER_STATUS_LABELS_AR.not_received,
    tone: 'danger',
    colors: DANGER_COLORS,
  },
  preliminary_received: {
    labelAr: POINT_HANDOVER_STATUS_LABELS_AR.preliminary_received,
    tone: 'warning',
    colors: WARNING_COLORS,
  },
  final_received: {
    labelAr: POINT_HANDOVER_STATUS_LABELS_AR.final_received,
    tone: 'success',
    colors: SUCCESS_COLORS,
  },
};

export const POINT_READINESS_STATUS_BADGES: Record<PointReadinessStatus, StatusBadgeSpec> = {
  ready: { labelAr: POINT_READINESS_STATUS_LABELS_AR.ready, tone: 'success', colors: SUCCESS_COLORS },
  partially_ready: {
    labelAr: POINT_READINESS_STATUS_LABELS_AR.partially_ready,
    tone: 'warning',
    colors: WARNING_COLORS,
  },
  not_ready: {
    labelAr: POINT_READINESS_STATUS_LABELS_AR.not_ready,
    tone: 'danger',
    colors: DANGER_COLORS,
  },
};

export const POINT_OPERATION_STATUS_BADGES: Record<PointOperationStatus, StatusBadgeSpec> = {
  operating_efficiently: {
    labelAr: POINT_OPERATION_STATUS_LABELS_AR.operating_efficiently,
    tone: 'success',
    colors: SUCCESS_COLORS,
  },
  partially_operating: {
    labelAr: POINT_OPERATION_STATUS_LABELS_AR.partially_operating,
    tone: 'info',
    colors: INFO_COLORS,
  },
  not_operating: {
    labelAr: POINT_OPERATION_STATUS_LABELS_AR.not_operating,
    tone: 'danger',
    colors: DANGER_COLORS,
  },
};

// DESIGN.md §9.1b — room smart-readiness attribute state.
export const ROOM_ATTRIBUTE_STATE_BADGES: Record<RoomAttributeState, StatusBadgeSpec> = {
  operating: { labelAr: 'متوفر ويعمل', tone: 'success', colors: SUCCESS_COLORS },
  installed_inactive: { labelAr: 'مركب غير مفعل', tone: 'warning', colors: WARNING_COLORS },
  manual_only: { labelAr: 'يدوي/تقليدي', tone: 'info', colors: INFO_COLORS },
  not_installed: { labelAr: 'غير متوفر', tone: 'danger', colors: DANGER_COLORS },
  unknown: { labelAr: 'غير معروف', tone: 'neutral', colors: NEUTRAL_COLORS, dashedBorder: true },
};

// DESIGN.md §9.2 — obstacle lifecycle.
export const OBSTACLE_STATUS_BADGES: Record<ObstacleStatus, StatusBadgeSpec> = {
  open: { labelAr: 'مفتوح', tone: 'danger', colors: DANGER_COLORS },
  conflict_review: { labelAr: 'قيد مراجعة التعارض', tone: 'warning', colors: WARNING_COLORS },
  in_progress: { labelAr: 'قيد الإصلاح', tone: 'warning', colors: WARNING_COLORS },
  awaiting_retest: { labelAr: 'بانتظار إعادة الفحص', tone: 'info', colors: INFO_COLORS },
  closed: { labelAr: 'مغلق', tone: 'success', colors: SUCCESS_COLORS },
};

// "Overdue" is computed from the deadline at read time — never a stored
// status — but it renders as its own badge, so it lives beside the matrix.
export const OBSTACLE_OVERDUE_BADGE: StatusBadgeSpec = {
  labelAr: 'متجاوز للموعد',
  tone: 'danger',
  colors: { background: '#7f1d1d', text: '#ffffff', border: '#7f1d1d', dot: '#fca5a5' },
};

// DESIGN.md §9.2 severity chips: critical = danger solid, high = warning
// solid, medium = warning tint, low = neutral tint.
export const OBSTACLE_SEVERITY_BADGES: Record<ObstacleSeverity, StatusBadgeSpec> = {
  critical: { labelAr: 'حرجة', tone: 'danger', colors: SOLID_DANGER_COLORS },
  high: { labelAr: 'عالية', tone: 'warning', colors: SOLID_WARNING_COLORS },
  medium: { labelAr: 'متوسطة', tone: 'warning', colors: WARNING_COLORS },
  low: { labelAr: 'منخفضة', tone: 'neutral', colors: NEUTRAL_COLORS },
};

// DESIGN.md §9.3 — the 5 stored equipment statuses (token families mapped
// to the §9 colour rows).
export const EQUIPMENT_STATUS_BADGES: Record<EquipmentStatus, StatusBadgeSpec> = {
  not_delivered: { labelAr: 'لم يُسلّم', tone: 'danger', colors: DANGER_COLORS },
  delivered_not_installed: { labelAr: 'سُلّم ولم يُركّب', tone: 'warning', colors: WARNING_COLORS },
  delivered_not_approved: { labelAr: 'سُلّم ولم يُعتمد', tone: 'warning', colors: WARNING_COLORS },
  partially_operating: { labelAr: 'يعمل جزئياً', tone: 'info', colors: INFO_COLORS },
  operating: { labelAr: 'يعمل', tone: 'success', colors: SUCCESS_COLORS },
};

// Derived overlay rendered next to the equipment status when a license is
// expired — deliberately NOT a member of EquipmentStatus.
export const LICENSE_EXPIRED_BADGE: StatusBadgeSpec = {
  labelAr: 'ترخيص منتهٍ',
  tone: 'danger',
  colors: DANGER_COLORS,
};

// DESIGN.md §9.4 — digital-readiness checklist response.
export const READINESS_RESPONSE_BADGES: Record<ReadinessResponse, StatusBadgeSpec> = {
  yes: { labelAr: 'متحقق', tone: 'success', colors: SUCCESS_COLORS },
  partially: { labelAr: 'جزئياً', tone: 'warning', colors: WARNING_COLORS },
  no: { labelAr: 'غير متحقق', tone: 'danger', colors: DANGER_COLORS },
  na: { labelAr: 'لا ينطبق', tone: 'neutral', colors: NEUTRAL_COLORS },
  unanswered: { labelAr: 'بدون إجابة', tone: 'neutral', colors: NEUTRAL_COLORS, dashedBorder: true },
};
