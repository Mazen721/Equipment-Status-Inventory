import { z } from 'zod';
import {
  OBSTACLE_SEVERITIES,
  OBSTACLE_STATUSES,
  ROOM_ATTRIBUTE_KEYS,
  USER_ROLES,
} from '../enums.js';

const objectId = z.string().min(1);

// The auditable entity types (data-model.md §2.11).
export const AUDIT_ENTITY_TYPES = [
  'auth',
  'user',
  'vendor',
  'building',
  'space',
  'system',
  'dc_readiness',
  'equipment',
  'handover_plan',
  'handover_approval_snapshot',
  'handover_point',
  'inspection',
  'obstacle',
  'floor_plan',
  'document',
  'file_download',
  'report',
  'readiness_item',
  'readiness_assessment',
] as const;
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

// Append-only audit record; the tone drives the AuditTimeline node colour
// (DESIGN.md §10.8).
export const auditEntrySchema = z.object({
  id: objectId.optional(),
  actorId: objectId,
  actorNameAr: z.string().min(1),
  actorRole: z.enum(USER_ROLES),
  entityType: z.enum(AUDIT_ENTITY_TYPES),
  entityId: z.string().min(1),
  entityCode: z.string().optional(),
  actionAr: z.string().min(1),
  tone: z.enum(['latest', 'success', 'danger', 'standard']),
  previousState: z.record(z.string(), z.unknown()).nullable().optional(),
  newState: z.record(z.string(), z.unknown()).nullable().optional(),
  notes: z.string().optional(),
  createdAt: z.coerce.date().optional(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

export const NOTIFICATION_KINDS = [
  'obstacle_approaching_deadline',
  'obstacle_overdue',
  'awaiting_retest',
  'sync_conflict',
  'conflict_review_required',
  'license_expiring',
  'plan_delayed',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const notificationSchema = z.object({
  id: objectId.optional(),
  recipientUserId: objectId,
  kind: z.enum(NOTIFICATION_KINDS),
  titleAr: z.string().min(1),
  bodyAr: z.string(),
  linkPath: z.string(),
  isRead: z.boolean(),
  // Unique per (recipientUserId, dedupeKey) so scheduler sweeps never spam
  // duplicate bells (data-model.md §2.11).
  dedupeKey: z.string().min(1),
  createdAt: z.coerce.date().optional(),
});
export type Notification = z.infer<typeof notificationSchema>;

// The 6 official report types (contracts/rest-api.md §5).
export const REPORT_TYPES = [
  'daily-handover',
  'obstacles',
  'final-handover',
  'spaces-survey',
  'mohesr-equipment',
  'mohesr-readiness',
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const reportTypeSchema = z.enum(REPORT_TYPES);

// Query filters shared by report data/excel endpoints; vendorId powers the
// contractor-filtered obstacle report.
export const reportExportQuerySchema = z.object({
  buildingId: objectId.optional(),
  systemId: objectId.optional(),
  vendorId: objectId.optional(),
  handoverPlanId: objectId.optional(),
  date: z.coerce.date().optional(),
});
export type ReportExportQuery = z.infer<typeof reportExportQuerySchema>;

// GET /api/dashboard/overview payload (contracts/rest-api.md §5, FR-022,
// T038). All counts cover non-archived records only, and the KPI totals are
// sums of the same grouped point counts the matrix cells render, so the two
// views reconcile exactly (SC-004). Completion percentages are null — never
// a fabricated 0 — when their denominator is zero.
const completionPercentage = z.number().min(0).max(100).nullable();
const nonNegativeInt = z.number().int().min(0);

export const dashboardOverviewSchema = z.object({
  kpis: z.object({
    buildingsCount: nonNegativeInt,
    spacesCount: nonNegativeInt,
    equipmentCount: nonNegativeInt,
    totalPoints: nonNegativeInt,
    passedPoints: nonNegativeInt,
    blockedPoints: nonNegativeInt,
    pendingPoints: nonNegativeInt,
    notTestablePoints: nonNegativeInt,
    overallCompletionPercentage: completionPercentage,
    openObstaclesCount: nonNegativeInt,
    overdueObstaclesCount: nonNegativeInt,
    conflictReviewObstaclesCount: nonNegativeInt,
    awaitingRetestObstaclesCount: nonNegativeInt,
    licensesExpiringWithin30DaysCount: nonNegativeInt,
    activeVendorsCount: nonNegativeInt,
  }),
  // One entry per building (rows) and per matrix system (columns) so the
  // client can render headers without extra lookups; cells join by id.
  matrixBuildings: z.array(
    z.object({ buildingId: objectId, buildingCode: z.string(), buildingNameAr: z.string() }),
  ),
  matrixSystems: z.array(
    z.object({
      systemId: objectId,
      systemCode: z.string(),
      systemNameAr: z.string(),
      systemShortToken: z.string(),
    }),
  ),
  buildingSystemMatrix: z.array(
    z.object({
      buildingId: objectId,
      buildingCode: z.string(),
      systemId: objectId,
      systemCode: z.string(),
      totalCount: nonNegativeInt,
      passedCount: nonNegativeInt,
      blockedCount: nonNegativeInt,
      notTestableCount: nonNegativeInt,
      pendingCount: nonNegativeInt,
      completionPercentage,
    }),
  ),
  // Severity breakdown counts ACTIVE obstacles only (status ≠ closed);
  // the status breakdown is the full lifecycle distribution.
  obstaclesBySeverity: z.record(z.enum(OBSTACLE_SEVERITIES), nonNegativeInt),
  obstaclesByStatus: z.record(z.enum(OBSTACLE_STATUSES), nonNegativeInt),
  obstaclesByVendor: z.array(
    z.object({
      vendorId: objectId,
      vendorCode: z.string(),
      vendorName: z.string(),
      openCount: nonNegativeInt,
      overdueCount: nonNegativeInt,
      conflictReviewCount: nonNegativeInt,
      closedCount: nonNegativeInt,
    }),
  ),
  roomTotals: z.object({
    totalSpaces: nonNegativeInt,
    smartClassroomsCount: nonNegativeInt,
    roomsWithInactiveElectronicDoors: nonNegativeInt,
    roomsLackingWifi: nonNegativeInt,
    labPcTotal: nonNegativeInt,
    officePcTotal: nonNegativeInt,
    zeroThinClientTotal: nonNegativeInt,
  }),
  // Per-attribute gaps: missingCount counts state `not_installed` only, so
  // `unknown` survey cells never inflate a negative gap (FR-008/FR-009).
  roomReadinessSummary: z.array(
    z.object({
      attributeKey: z.enum(ROOM_ATTRIBUTE_KEYS),
      missingCount: nonNegativeInt,
      inactiveCount: nonNegativeInt,
    }),
  ),
  alerts: z.array(
    z.object({
      kind: z.enum([
        'license_expired',
        'license_expiring',
        'obstacle_overdue',
        'obstacle_deadline',
        'plan_deadline',
      ]),
      labelAr: z.string(),
      detailAr: z.string(),
      dueDate: z.coerce.date(),
      // Whole days from today; negative once the date has passed.
      daysRemaining: z.number().int(),
      relatedEntityId: z.string().optional(),
      linkPath: z.string(),
    }),
  ),
  // Section compliance score: (yes + 0.5 × partially) ÷ applicable items,
  // where `na` items are not applicable and leave the denominator; null when
  // a section has no applicable items.
  readinessSectionScores: z.array(
    z.object({
      sectionNumber: z.number().int().min(1).max(6),
      sectionTitleAr: z.string(),
      sectionTitleEn: z.string(),
      totalItems: nonNegativeInt,
      yesCount: nonNegativeInt,
      partiallyCount: nonNegativeInt,
      noCount: nonNegativeInt,
      naCount: nonNegativeInt,
      unansweredCount: nonNegativeInt,
      scorePercentage: completionPercentage,
    }),
  ),
});
export type DashboardOverview = z.infer<typeof dashboardOverviewSchema>;
export type DashboardMatrixCell = DashboardOverview['buildingSystemMatrix'][number];
export type DashboardAlertItem = DashboardOverview['alerts'][number];
export type DashboardReadinessSectionScore =
  DashboardOverview['readinessSectionScores'][number];
export type DashboardVendorObstacleRow = DashboardOverview['obstaclesByVendor'][number];
