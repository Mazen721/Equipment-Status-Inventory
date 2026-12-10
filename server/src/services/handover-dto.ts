import type {
  HandoverPlan,
  HandoverPoint,
  InspectionRecord,
  Obstacle,
} from 'shared';
import type { ClientSession } from 'mongoose';
import { AppError } from '../middleware/error-handler.js';
import { HandoverPlanModel } from '../models/handover-plan.model.js';
import type { HandoverPlanDocument } from '../models/handover-plan.model.js';
import type { HandoverPointDocument } from '../models/handover-point.model.js';
import type { InspectionRecordDocument } from '../models/inspection-record.model.js';
import {
  computeClosureDurationDays,
  computeObstacleIsOverdue,
  type ObstacleDocument,
} from '../models/obstacle.model.js';

// Shared serializers + the Final-Handover lock lookup for every Phase 7
// surface (plans, points, inspections, obstacles). A point is locked exactly
// when the plan covering its (buildingId, systemId) pair is approved
// (data-model.md §4 rule 1).

export function toHandoverPlanDTO(plan: HandoverPlanDocument): HandoverPlan {
  return {
    id: plan._id.toString(),
    buildingId: plan.buildingId.toString(),
    systemId: plan.systemId.toString(),
    targetStartDate: plan.targetStartDate,
    targetEndDate: plan.targetEndDate,
    plannedPointCount: plan.plannedPointCount,
    leadInspectorId: plan.leadInspectorId?.toString(),
    approvalStatus: plan.approvalStatus,
    approvedById: plan.approvedById?.toString(),
    approvedAt: plan.approvedAt ?? undefined,
    exceptionNotes: plan.exceptionNotes,
    approvalSnapshotId: plan.approvalSnapshotId?.toString(),
    seededFromSource: plan.seededFromSource,
    userModifiedAt: plan.userModifiedAt,
  };
}

export function toHandoverPointDTO(point: HandoverPointDocument): HandoverPoint {
  return {
    id: point._id.toString(),
    code: point.code,
    buildingId: point.buildingId.toString(),
    floorId: point.floorId?.toString(),
    spaceId: point.spaceId?.toString(),
    systemId: point.systemId.toString(),
    equipmentItemId: point.equipmentItemId?.toString(),
    titleAr: point.titleAr,
    descriptionAr: point.descriptionAr,
    assignedInspectorId: point.assignedInspectorId?.toString(),
    responsibleVendorId: point.responsibleVendorId?.toString(),
    status: point.status,
    handoverStatus: point.handoverStatus ?? null,
    readinessStatus: point.readinessStatus ?? null,
    operationStatus: point.operationStatus ?? null,
    revision: point.revision,
    lastInspectedAt: point.lastInspectedAt ?? undefined,
    lastInspectedById: point.lastInspectedById?.toString(),
    mapMarker:
      point.mapMarker == null
        ? undefined
        : {
            floorPlanId: point.mapMarker.floorPlanId?.toString(),
            pageNumber: point.mapMarker.pageNumber,
            xPercent: point.mapMarker.xPercent,
            yPercent: point.mapMarker.yPercent,
          },
    isArchived: point.isArchived,
    archivedAt: point.archivedAt,
    archivedById: point.archivedById?.toString(),
    seededFromSource: point.seededFromSource,
    userModifiedAt: point.userModifiedAt,
  };
}

export function toObstacleDTO(obstacle: ObstacleDocument): Obstacle {
  return {
    id: obstacle._id.toString(),
    code: obstacle.code,
    clientOperationId: obstacle.clientOperationId,
    handoverPointId: obstacle.handoverPointId.toString(),
    buildingId: obstacle.buildingId.toString(),
    floorId: obstacle.floorId?.toString(),
    spaceId: obstacle.spaceId?.toString(),
    systemId: obstacle.systemId.toString(),
    categoryAr: obstacle.categoryAr,
    descriptionAr: obstacle.descriptionAr,
    severity: obstacle.severity,
    status: obstacle.status,
    responsibleVendorId: obstacle.responsibleVendorId.toString(),
    reportedById: obstacle.reportedById.toString(),
    reportedAt: obstacle.reportedAt,
    targetDeadline: obstacle.targetDeadline,
    evidenceFileIds: obstacle.evidenceFileIds,
    resolutionNotes: obstacle.resolutionNotes,
    resolutionFileIds: obstacle.resolutionFileIds,
    retestedById: obstacle.retestedById?.toString(),
    closedAt: obstacle.closedAt ?? undefined,
    conflictResolvedById: obstacle.conflictResolvedById?.toString(),
    conflictResolvedAt: obstacle.conflictResolvedAt ?? undefined,
    conflictResolution: obstacle.conflictResolution,
    isOverdue: computeObstacleIsOverdue(obstacle.status, obstacle.targetDeadline),
    closureDurationDays: computeClosureDurationDays(obstacle.reportedAt, obstacle.closedAt),
  };
}

export function toInspectionRecordDTO(record: InspectionRecordDocument): InspectionRecord {
  return {
    id: record._id.toString(),
    clientOperationId: record.clientOperationId,
    handoverPointId: record.handoverPointId.toString(),
    targetObstacleId: record.targetObstacleId?.toString(),
    baseRevision: record.baseRevision,
    inspectorId: record.inspectorId.toString(),
    inspectionType: record.inspectionType,
    result: record.result,
    notes: record.notes,
    photoFileIds: record.photoFileIds,
    capturedOffline: record.capturedOffline,
    capturedAt: record.capturedAt,
    syncedAt: record.syncedAt,
    syncOutcome: record.syncOutcome,
  };
}

/** The approved plan locking a (building, system) pair, or null. */
export async function findLockingPlan(
  buildingId: string,
  systemId: string,
  session?: ClientSession,
): Promise<HandoverPlanDocument | null> {
  return HandoverPlanModel.findOne(
    {
      buildingId,
      systemId,
      approvalStatus: 'approved',
    },
    null,
    session ? { session } : undefined,
  );
}

export async function isPointLocked(point: {
  buildingId: { toString(): string };
  systemId: { toString(): string };
}): Promise<boolean> {
  return (await findLockingPlan(point.buildingId.toString(), point.systemId.toString())) != null;
}

/**
 * R2-018: shared Final-Handover lock guard used by every mutation surface that
 * can touch a handover point (point edits and floor-plan marker moves). The
 * caller may pass the transaction session so the check and the write commit
 * atomically.
 */
export async function assertPointUnlocked(
  point: {
    buildingId: { toString(): string };
    systemId: { toString(): string };
  },
  session?: ClientSession,
): Promise<void> {
  const lockingPlan = await findLockingPlan(
    point.buildingId.toString(),
    point.systemId.toString(),
    session,
  );
  if (lockingPlan != null) {
    throw new AppError(
      409,
      'CONFLICT',
      'هذه النقطة مقفلة باعتماد نهائي — لا يُسمح بأي تعديل عليها',
    );
  }
}
