import { z } from 'zod';
import { OBSTACLE_SEVERITIES, USER_ROLES } from '../enums.js';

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

// Structural rendering of the GET /api/dashboard/overview payload described
// in contracts/rest-api.md §5.
export const dashboardOverviewSchema = z.object({
  kpis: z.object({
    buildingsCount: z.number().int().min(0),
    spacesCount: z.number().int().min(0),
    equipmentCount: z.number().int().min(0),
    openObstaclesCount: z.number().int().min(0),
    overdueObstaclesCount: z.number().int().min(0),
    overallCompletionPercentage: z.number().min(0).max(100),
  }),
  buildingSystemMatrix: z.array(
    z.object({
      buildingId: objectId,
      buildingCode: z.string(),
      systemCode: z.string(),
      plannedCount: z.number().int().min(0),
      passedCount: z.number().int().min(0),
      completionPercentage: z.number().min(0).max(100),
    }),
  ),
  obstaclesBySeverity: z.record(z.enum(OBSTACLE_SEVERITIES), z.number().int().min(0)),
  obstaclesByVendor: z.array(
    z.object({
      vendorId: objectId,
      openCount: z.number().int().min(0),
      overdueCount: z.number().int().min(0),
      conflictReviewCount: z.number().int().min(0),
    }),
  ),
  roomReadinessSummary: z.array(
    z.object({
      attributeKey: z.string(),
      missingCount: z.number().int().min(0),
      inactiveCount: z.number().int().min(0),
    }),
  ),
  alerts: z.array(
    z.object({
      kind: z.enum(['license_expiry', 'obstacle_deadline']),
      labelAr: z.string(),
      dueDate: z.coerce.date(),
      relatedEntityId: z.string().optional(),
    }),
  ),
  readinessSectionScores: z.array(
    z.object({
      sectionNumber: z.number().int().min(1).max(6),
      sectionTitleEn: z.string(),
      scorePercentage: z.number().min(0).max(100),
    }),
  ),
});
export type DashboardOverview = z.infer<typeof dashboardOverviewSchema>;
