import { Schema, model, type Types } from 'mongoose';
import {
  INSPECTION_STATUSES,
  OBSTACLE_SEVERITIES,
  OBSTACLE_STATUSES,
  type InspectionStatus,
  type ObstacleSeverity,
  type ObstacleStatus,
} from 'shared';

// data-model.md §2.8 — frozen at final-handover approval time. The Final
// Handover Certificate (FR-023 #3) is generated strictly from this snapshot,
// never from the live mutable point/obstacle collections.
export interface SnapshotSummaryMetrics {
  plannedPointCount: number;
  totalPoints: number;
  passedPoints: number;
  blockedPoints: number;
  notTestablePoints: number;
  closedObstacles: number;
  openExceptionObstacles: number;
}

export interface SnapshotPointRosterEntry {
  handoverPointId: Types.ObjectId;
  code: string;
  titleAr: string;
  floorLabelAr?: string;
  spaceCode?: string;
  status: InspectionStatus;
  revision: number;
  lastInspectedAt?: Date;
  lastInspectedByNameAr?: string;
}

export interface SnapshotObstacleLogEntry {
  obstacleId: Types.ObjectId;
  code: string;
  handoverPointCode: string;
  categoryAr: string;
  descriptionAr: string;
  severity: ObstacleSeverity;
  status: ObstacleStatus;
  vendorName: string;
  reportedAt: Date;
  closedAt?: Date;
  closureDurationDays?: number;
  resolutionNotes?: string;
}

export interface HandoverApprovalSnapshotDocument {
  _id: Types.ObjectId;
  handoverPlanId: Types.ObjectId;
  buildingId: Types.ObjectId;
  buildingCode: string;
  buildingNameAr: string;
  systemId: Types.ObjectId;
  systemCode: string;
  systemNameAr: string;
  approvedById: Types.ObjectId;
  approvedByNameAr: string;
  approvedAt: Date;
  exceptionNotes?: string;
  summaryMetrics: SnapshotSummaryMetrics;
  pointRosterSnapshot: SnapshotPointRosterEntry[];
  obstacleLogSnapshot: SnapshotObstacleLogEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const summaryMetricsSchema = new Schema<SnapshotSummaryMetrics>(
  {
    plannedPointCount: { type: Number, required: true },
    totalPoints: { type: Number, required: true },
    passedPoints: { type: Number, required: true },
    blockedPoints: { type: Number, required: true },
    notTestablePoints: { type: Number, required: true },
    closedObstacles: { type: Number, required: true },
    openExceptionObstacles: { type: Number, required: true },
  },
  { _id: false },
);

const pointRosterEntrySchema = new Schema<SnapshotPointRosterEntry>(
  {
    handoverPointId: { type: Schema.Types.ObjectId, ref: 'HandoverPoint', required: true },
    code: { type: String, required: true },
    titleAr: { type: String, required: true },
    floorLabelAr: { type: String },
    spaceCode: { type: String },
    status: { type: String, enum: INSPECTION_STATUSES, required: true },
    revision: { type: Number, required: true },
    lastInspectedAt: { type: Date },
    lastInspectedByNameAr: { type: String },
  },
  { _id: false },
);

const obstacleLogEntrySchema = new Schema<SnapshotObstacleLogEntry>(
  {
    obstacleId: { type: Schema.Types.ObjectId, ref: 'Obstacle', required: true },
    code: { type: String, required: true },
    handoverPointCode: { type: String, required: true },
    categoryAr: { type: String, required: true },
    descriptionAr: { type: String, required: true },
    severity: { type: String, enum: OBSTACLE_SEVERITIES, required: true },
    status: { type: String, enum: OBSTACLE_STATUSES, required: true },
    vendorName: { type: String, required: true },
    reportedAt: { type: Date, required: true },
    closedAt: { type: Date },
    closureDurationDays: { type: Number },
    resolutionNotes: { type: String },
  },
  { _id: false },
);

const handoverApprovalSnapshotSchema = new Schema<HandoverApprovalSnapshotDocument>(
  {
    handoverPlanId: {
      type: Schema.Types.ObjectId,
      ref: 'HandoverPlan',
      required: true,
      unique: true,
    },
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', required: true },
    buildingCode: { type: String, required: true },
    buildingNameAr: { type: String, required: true },
    systemId: { type: Schema.Types.ObjectId, ref: 'SystemCategory', required: true },
    systemCode: { type: String, required: true },
    systemNameAr: { type: String, required: true },
    approvedById: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approvedByNameAr: { type: String, required: true },
    approvedAt: { type: Date, required: true },
    exceptionNotes: { type: String },
    summaryMetrics: { type: summaryMetricsSchema, required: true },
    pointRosterSnapshot: { type: [pointRosterEntrySchema], default: [] },
    obstacleLogSnapshot: { type: [obstacleLogEntrySchema], default: [] },
  },
  { timestamps: true },
);

export const HandoverApprovalSnapshotModel = model<HandoverApprovalSnapshotDocument>(
  'HandoverApprovalSnapshot',
  handoverApprovalSnapshotSchema,
);
