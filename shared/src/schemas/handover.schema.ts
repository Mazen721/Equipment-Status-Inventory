import { z } from 'zod';
import {
  INSPECTION_STATUSES,
  OBSTACLE_SEVERITIES,
  OBSTACLE_STATUSES,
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

// One offline outbox operation (contracts/rest-api.md §3). Photos travel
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

export const obstacleSchema = z.object({
  id: objectId.optional(),
  code: z.string().min(1),
  clientOperationId: z.string().optional(),
  handoverPointId: objectId,
  buildingId: objectId,
  floorId: objectId.optional(),
  spaceId: objectId.optional(),
  systemId: objectId,
  categoryAr: z.string().min(1),
  descriptionAr: z.string().min(1),
  severity: z.enum(OBSTACLE_SEVERITIES),
  status: z.enum(OBSTACLE_STATUSES),
  responsibleVendorId: objectId,
  reportedById: objectId,
  reportedAt: z.coerce.date(),
  targetDeadline: z.coerce.date(),
  evidenceFileIds: z.array(z.string()),
  resolutionNotes: z.string().optional(),
  resolutionFileIds: z.array(z.string()),
  retestedById: objectId.optional(),
  closedAt: z.coerce.date().optional(),
  conflictResolvedById: objectId.optional(),
  conflictResolvedAt: z.coerce.date().optional(),
  conflictResolution: z.enum(['confirmed', 'discarded']).nullable().optional(),
  // Computed at read time (data-model.md §2.8 virtual fields).
  isOverdue: z.boolean().optional(),
  closureDurationDays: z.number().int().min(0).nullable().optional(),
});
export type Obstacle = z.infer<typeof obstacleSchema>;
