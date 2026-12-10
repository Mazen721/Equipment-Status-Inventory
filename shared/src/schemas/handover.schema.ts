import { z } from 'zod';
import {
  INSPECTION_STATUSES,
  OBSTACLE_SEVERITIES,
  OBSTACLE_STATUSES,
  POINT_HANDOVER_STATUSES,
  POINT_OPERATION_STATUSES,
  POINT_READINESS_STATUSES,
} from '../enums.js';
import { archiveFields, mapPositionSchema, provenanceFields } from './campus.schema.js';

const objectId = z.string().min(1);

export const handoverPlanSchema = z.object({
  id: objectId.optional(),
  buildingId: objectId,
  systemId: objectId,
  targetStartDate: z.coerce.date().optional(),
  targetEndDate: z.coerce.date().optional(),
  plannedPointCount: z.number().int().min(0),
  leadInspectorId: objectId.optional(),
  approvalStatus: z.enum(['in_progress', 'approved']),
  approvedById: objectId.optional(),
  approvedAt: z.coerce.date().optional(),
  exceptionNotes: z.string().optional(),
  approvalSnapshotId: objectId.optional(),
  ...provenanceFields,
});
export type HandoverPlan = z.infer<typeof handoverPlanSchema>;

// Immutable approval evidence written once at final approval; the
// final-handover report reads ONLY from this snapshot (data-model.md §2.8).
export const handoverApprovalSnapshotSchema = z.object({
  id: objectId.optional(),
  handoverPlanId: objectId,
  buildingId: objectId,
  buildingCode: z.string(),
  buildingNameAr: z.string(),
  systemId: objectId,
  systemCode: z.string(),
  systemNameAr: z.string(),
  approvedById: objectId,
  approvedByNameAr: z.string(),
  approvedAt: z.coerce.date(),
  exceptionNotes: z.string().optional(),
  summaryMetrics: z.object({
    plannedPointCount: z.number().int().min(0),
    totalPoints: z.number().int().min(0),
    passedPoints: z.number().int().min(0),
    blockedPoints: z.number().int().min(0),
    notTestablePoints: z.number().int().min(0),
    closedObstacles: z.number().int().min(0),
    openExceptionObstacles: z.number().int().min(0),
  }),
  pointRosterSnapshot: z.array(
    z.object({
      handoverPointId: z.string(),
      code: z.string(),
      titleAr: z.string(),
      floorLabelAr: z.string().optional(),
      spaceCode: z.string().optional(),
      status: z.enum(INSPECTION_STATUSES),
      revision: z.number().int().min(1),
      lastInspectedAt: z.coerce.date().optional(),
      lastInspectedByNameAr: z.string().optional(),
    }),
  ),
  obstacleLogSnapshot: z.array(
    z.object({
      obstacleId: z.string(),
      code: z.string(),
      handoverPointCode: z.string(),
      categoryAr: z.string(),
      descriptionAr: z.string(),
      severity: z.enum(OBSTACLE_SEVERITIES),
      status: z.enum(OBSTACLE_STATUSES),
      vendorName: z.string(),
      reportedAt: z.coerce.date(),
      closedAt: z.coerce.date().optional(),
      closureDurationDays: z.number().int().min(0).optional(),
      resolutionNotes: z.string().optional(),
    }),
  ),
  createdAt: z.coerce.date().optional(),
});
export type HandoverApprovalSnapshot = z.infer<typeof handoverApprovalSnapshotSchema>;

export const handoverPointSchema = z.object({
  id: objectId.optional(),
  code: z.string().min(1),
  buildingId: objectId,
  floorId: objectId.optional(),
  spaceId: objectId.optional(),
  systemId: objectId,
  equipmentItemId: objectId.optional(),
  titleAr: z.string().min(1),
  descriptionAr: z.string().optional(),
  assignedInspectorId: objectId.optional(),
  responsibleVendorId: objectId.optional(),
  status: z.enum(INSPECTION_STATUSES),
  // The doctor's three status dimensions; null until set (or backfilled from
  // the legacy description text on read).
  handoverStatus: z.enum(POINT_HANDOVER_STATUSES).nullable().optional(),
  readinessStatus: z.enum(POINT_READINESS_STATUSES).nullable().optional(),
  operationStatus: z.enum(POINT_OPERATION_STATUSES).nullable().optional(),
  // Monotonic concurrency counter starting at 1; offline operations carry
  // the revision they were based on (baseRevision) for conflict protection.
  revision: z.number().int().min(1),
  lastInspectedAt: z.coerce.date().optional(),
  lastInspectedById: objectId.optional(),
  mapMarker: mapPositionSchema.optional(),
  ...archiveFields,
  ...provenanceFields,
});
export type HandoverPoint = z.infer<typeof handoverPointSchema>;

export const INSPECTION_RESULTS = ['passed', 'blocked', 'not_testable'] as const;
export type InspectionResult = (typeof INSPECTION_RESULTS)[number];

export const SYNC_OUTCOMES = [
  'applied',
  'duplicate_noop',
  'conflict_preserved_blocked',
  'conflict_review_created',
  'rejected_locked',
] as const;
export type SyncOutcome = (typeof SYNC_OUTCOMES)[number];

export const inspectionRecordSchema = z.object({
  id: objectId.optional(),
  clientOperationId: z.string().min(1),
  handoverPointId: objectId,
  targetObstacleId: objectId.optional(),
  baseRevision: z.number().int().min(1),
  inspectorId: objectId,
  inspectionType: z.enum(['initial_or_followup', 'obstacle_retest']),
  result: z.enum(INSPECTION_RESULTS),
  notes: z.string().optional(),
  photoFileIds: z.array(z.string()),
  capturedOffline: z.boolean(),
  capturedAt: z.coerce.date(),
  syncedAt: z.coerce.date().optional(),
  syncOutcome: z.enum(SYNC_OUTCOMES),
});
export type InspectionRecord = z.infer<typeof inspectionRecordSchema>;

// One offline outbox operation (contracts/rest-api.md §4). Photos travel
// separately through the chunked upload endpoint and are referenced here by
// clientPhotoIds; a blocked operation cannot commit before its photos land.
export const syncOperationSchema = z.object({
  operationType: z.enum(['inspection', 'obstacle_retest']),
  clientOperationId: z.string().min(1),
  handoverPointId: objectId,
  baseRevision: z.number().int().min(1),
  result: z.enum(INSPECTION_RESULTS),
  targetObstacleId: objectId.optional(),
  notes: z.string().optional(),
  // Mandatory on a passing obstacle re-test (contracts/rest-api.md §4).
  resolutionNotes: z.string().optional(),
  clientPhotoIds: z.array(z.string()),
  capturedAt: z.coerce.date(),
  obstacle: z
    .object({
      categoryAr: z.string().min(1),
      descriptionAr: z.string().min(1),
      severity: z.enum(OBSTACLE_SEVERITIES),
      responsibleVendorId: objectId.optional(),
      targetDeadline: z.coerce.date().optional(),
    })
    .optional(),
});
export type SyncOperation = z.infer<typeof syncOperationSchema>;

// One offline outbox flush: bounded so a single request can never carry an
// unbounded inspection history.
export const syncBatchSchema = z.object({
  operations: z.array(syncOperationSchema).min(1).max(50),
});
export type SyncBatch = z.infer<typeof syncBatchSchema>;

// Per-operation sync response; `awaiting_photos` exists only at this level —
// a blocked operation whose photos have not all arrived yet.
export const syncOperationResultSchema = z.object({
  clientOperationId: z.string().min(1),
  outcome: z.enum(['awaiting_photos', ...SYNC_OUTCOMES]),
  pointStatus: z.enum(INSPECTION_STATUSES),
  pointRevision: z.number().int().min(1),
  obstacleId: z.string().optional(),
});
export type SyncOperationResult = z.infer<typeof syncOperationResultSchema>;

// Slim read DTO (second-pass audit): reporter/conflict/file-id fields the
// client never reads stay in the database only (~112+ B/row saved).
export const obstacleSchema = z.object({
  id: objectId.optional(),
  code: z.string().min(1),
  handoverPointId: objectId,
  buildingId: objectId,
  systemId: objectId,
  categoryAr: z.string().min(1),
  descriptionAr: z.string().min(1),
  severity: z.enum(OBSTACLE_SEVERITIES),
  status: z.enum(OBSTACLE_STATUSES),
  responsibleVendorId: objectId,
  reportedAt: z.coerce.date(),
  targetDeadline: z.coerce.date(),
  resolutionNotes: z.string().optional(),
  // Embedded by the obstacles list endpoint so the obstacles page does not
  // need to download the entire handover-points list just to label rows
  // and gate the retest button (2026-12-10 perf audit: that was a ~320KB
  // payload at production-shaped volume).
  pointCode: z.string().optional(),
  pointAssignedInspectorId: objectId.nullable().optional(),
  // Point revision for the retest baseRevision — embedded so opening a
  // retest no longer fetches the full point detail (50 inspections + 50
  // audit entries) to read one integer.
  pointRevision: z.number().int().min(1).optional(),
  // Computed at read time (data-model.md §2.8 virtual fields).
  isOverdue: z.boolean().optional(),
  closureDurationDays: z.number().int().min(0).nullable().optional(),
});
export type Obstacle = z.infer<typeof obstacleSchema>;

// ---------------------------------------------------------------------------
// Phase 7 write contracts (contracts/rest-api.md §4)
// ---------------------------------------------------------------------------

export const createHandoverPlanSchema = z.object({
  buildingId: objectId,
  systemId: objectId,
  targetStartDate: z.coerce.date(),
  targetEndDate: z.coerce.date(),
  plannedPointCount: z.number().int().min(0),
  leadInspectorId: objectId.nullable().optional(),
});
export type CreateHandoverPlanRequest = z.infer<typeof createHandoverPlanSchema>;

export const updateHandoverPlanSchema = createHandoverPlanSchema
  .omit({ buildingId: true, systemId: true })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'يجب إرسال حقل واحد على الأقل للتعديل',
  });
export type UpdateHandoverPlanRequest = z.infer<typeof updateHandoverPlanSchema>;

// Final approval is allowed below 100% ONLY with documented admin exception
// notes (data-model.md §4 rule 3); the service enforces that gate.
export const approveHandoverPlanSchema = z.object({
  exceptionNotes: z.string().trim().min(1).optional(),
});
export type ApproveHandoverPlanRequest = z.infer<typeof approveHandoverPlanSchema>;

export const exceptionNotesSchema = z.object({
  exceptionNotes: z.string().trim().min(1),
});
export type ExceptionNotesRequest = z.infer<typeof exceptionNotesSchema>;

export const createHandoverPointSchema = z.object({
  code: z.string().trim().min(1),
  buildingId: objectId,
  floorId: objectId.optional(),
  spaceId: objectId.optional(),
  systemId: objectId,
  equipmentItemId: objectId.optional(),
  titleAr: z.string().trim().min(1),
  descriptionAr: z.string().trim().default(''),
  assignedInspectorId: objectId.nullable().optional(),
  responsibleVendorId: objectId.nullable().optional(),
  handoverStatus: z.enum(POINT_HANDOVER_STATUSES).nullable().optional(),
  readinessStatus: z.enum(POINT_READINESS_STATUSES).nullable().optional(),
  operationStatus: z.enum(POINT_OPERATION_STATUSES).nullable().optional(),
  mapMarker: mapPositionSchema.optional(),
});
export type CreateHandoverPointRequest = z.infer<typeof createHandoverPointSchema>;

// Admin reassigns / any editor nudges map coordinates; the service rejects
// every patch on a Final-Handover-locked point with 409 CONFLICT. `status`
// is the manual status override (admin or the assigned inspector only —
// enforced in the route); the three dimension fields follow the same
// permission as the other content fields.
export const updateHandoverPointSchema = z
  .object({
    titleAr: z.string().trim().min(1),
    descriptionAr: z.string().trim(),
    assignedInspectorId: objectId.nullable(),
    responsibleVendorId: objectId.nullable(),
    status: z.enum(INSPECTION_STATUSES),
    handoverStatus: z.enum(POINT_HANDOVER_STATUSES).nullable(),
    readinessStatus: z.enum(POINT_READINESS_STATUSES).nullable(),
    operationStatus: z.enum(POINT_OPERATION_STATUSES).nullable(),
    mapMarker: mapPositionSchema.nullable(),
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'يجب إرسال حقل واحد على الأقل للتعديل',
  });
export type UpdateHandoverPointRequest = z.infer<typeof updateHandoverPointSchema>;

// Single online inspection (POST /api/inspections): same payload shape as one
// offline sync operation, minus the operation type (always an inspection).
export const onlineInspectionSchema = syncOperationSchema.omit({ operationType: true });
export type OnlineInspectionRequest = z.infer<typeof onlineInspectionSchema>;

export const obstacleStatusUpdateSchema = z.object({
  status: z.enum(['in_progress', 'awaiting_retest']),
});
export type ObstacleStatusUpdateRequest = z.infer<typeof obstacleStatusUpdateSchema>;

export const resolveConflictSchema = z.object({
  decision: z.enum(['confirm', 'discard']),
  notes: z.string().trim().default(''),
});
export type ResolveConflictRequest = z.infer<typeof resolveConflictSchema>;

export const retestObstacleSchema = z.object({
  clientOperationId: z.string().min(1),
  baseRevision: z.number().int().min(1),
  result: z.enum(['passed', 'blocked']),
  resolutionNotes: z.string().trim().min(1),
  clientPhotoIds: z.array(z.string()).default([]),
  capturedAt: z.coerce.date().optional(),
});
export type RetestObstacleRequest = z.infer<typeof retestObstacleSchema>;

// ---------------------------------------------------------------------------
// Phase 7 read DTOs
// ---------------------------------------------------------------------------

// Plan row enriched with live completion against its non-archived points:
// `completionPct` is measured against the ACTUAL point count, while
// `plannedPointCount` stays visible so plan-vs-actual drift is explicit.
export type HandoverPlanListItem = HandoverPlan & {
  totalPoints: number;
  passedPoints: number;
  completionPct: number;
  isDelayed: boolean;
};

// Point row for lists and the `mine=true` offline bootstrap; `activeObstacles`
// carries the open/in_progress/awaiting_retest obstacles so the client can
// offer offline re-tests without another round-trip.
// What the points table + inspect tab actually read from an embedded
// active obstacle (count, code, category, id for the retest button).
export interface ActiveObstacleSummary {
  id: string;
  code: string;
  categoryAr: string;
}

export type HandoverPointListItem = HandoverPoint & {
  isLocked: boolean;
  activeObstacles: ActiveObstacleSummary[];
};

export type HandoverPointDetail = HandoverPointListItem & {
  inspections: InspectionRecord[];
  auditTimeline: import('./reports.schema.js').AuditEntry[];
};

// POST /api/handover-points/import-excel result: malformed rows are skipped
// loudly with Arabic row-number errors; existing point codes are never
// silently overwritten by an import.
export interface HandoverPointImportRowError {
  rowNumber: number;
  code: string | null;
  messageAr: string;
}

export interface HandoverPointImportResult {
  createdCount: number;
  rowErrors: HandoverPointImportRowError[];
}
