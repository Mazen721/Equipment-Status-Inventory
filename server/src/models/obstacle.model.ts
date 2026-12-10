import { Schema, model, type Types } from 'mongoose';
import {
  OBSTACLE_SEVERITIES,
  OBSTACLE_STATUSES,
  type ObstacleSeverity,
  type ObstacleStatus,
} from 'shared';

// data-model.md §2.8 — snag/obstacle lifecycle. The unique sparse
// clientOperationId index guarantees a retried blocked-inspection batch can
// never create a duplicate obstacle.
export type ObstacleConflictResolution = 'confirmed' | 'discarded';

export interface ObstacleDocument {
  _id: Types.ObjectId;
  code: string;
  clientOperationId?: string;
  handoverPointId: Types.ObjectId;
  buildingId: Types.ObjectId;
  floorId?: Types.ObjectId;
  spaceId?: Types.ObjectId;
  systemId: Types.ObjectId;
  categoryAr: string;
  descriptionAr: string;
  severity: ObstacleSeverity;
  status: ObstacleStatus;
  responsibleVendorId: Types.ObjectId;
  reportedById: Types.ObjectId;
  reportedAt: Date;
  targetDeadline: Date;
  evidenceFileIds: string[];
  resolutionNotes?: string;
  resolutionFileIds: string[];
  retestedById: Types.ObjectId | null;
  closedAt: Date | null;
  conflictResolvedById: Types.ObjectId | null;
  conflictResolvedAt: Date | null;
  conflictResolution: ObstacleConflictResolution | null;
  createdAt: Date;
  updatedAt: Date;
  isOverdue: boolean;
  closureDurationDays: number | null;
}

export const ACTIVE_OBSTACLE_STATUSES: readonly ObstacleStatus[] = [
  'open',
  'in_progress',
  'awaiting_retest',
];

export function computeObstacleIsOverdue(status: ObstacleStatus, targetDeadline: Date): boolean {
  return ACTIVE_OBSTACLE_STATUSES.includes(status) && targetDeadline.getTime() < Date.now();
}

export function computeClosureDurationDays(
  reportedAt: Date,
  closedAt: Date | null | undefined,
): number | null {
  if (closedAt == null) return null;
  return Math.ceil((closedAt.getTime() - reportedAt.getTime()) / 86_400_000);
}

const obstacleSchema = new Schema<ObstacleDocument>(
  {
    code: { type: String, required: true, unique: true },
    clientOperationId: { type: String },
    handoverPointId: { type: Schema.Types.ObjectId, ref: 'HandoverPoint', required: true },
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', required: true },
    floorId: { type: Schema.Types.ObjectId, ref: 'Floor' },
    spaceId: { type: Schema.Types.ObjectId, ref: 'Space' },
    systemId: { type: Schema.Types.ObjectId, ref: 'SystemCategory', required: true },
    categoryAr: { type: String, required: true },
    descriptionAr: { type: String, required: true },
    severity: { type: String, enum: OBSTACLE_SEVERITIES, required: true },
    status: { type: String, enum: OBSTACLE_STATUSES, default: 'open' },
    responsibleVendorId: { type: Schema.Types.ObjectId, ref: 'Vendor', required: true },
    reportedById: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reportedAt: { type: Date, required: true },
    targetDeadline: { type: Date, required: true },
    evidenceFileIds: { type: [String], default: [] },
    resolutionNotes: { type: String },
    resolutionFileIds: { type: [String], default: [] },
    retestedById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    closedAt: { type: Date, default: null },
    conflictResolvedById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    conflictResolvedAt: { type: Date, default: null },
    conflictResolution: { type: String, enum: ['confirmed', 'discarded'], default: null },
  },
  { timestamps: true },
);

obstacleSchema.index({ clientOperationId: 1 }, { unique: true, sparse: true });
obstacleSchema.index({ handoverPointId: 1, status: 1 });
obstacleSchema.index({ status: 1, targetDeadline: 1 });
obstacleSchema.index({ responsibleVendorId: 1, status: 1 });
obstacleSchema.index({ buildingId: 1, systemId: 1, status: 1 });
// List endpoint sorts newest-first; without this it was an in-memory SORT.
obstacleSchema.index({ reportedAt: -1 });

obstacleSchema.virtual('isOverdue').get(function isOverdueGetter(this: ObstacleDocument) {
  return computeObstacleIsOverdue(this.status, this.targetDeadline);
});

obstacleSchema
  .virtual('closureDurationDays')
  .get(function closureDurationDaysGetter(this: ObstacleDocument) {
    return computeClosureDurationDays(this.reportedAt, this.closedAt);
  });

export const ObstacleModel = model<ObstacleDocument>('Obstacle', obstacleSchema);
