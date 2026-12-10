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
      immutable: true,
    },
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', required: true, immutable: true },
    buildingCode: { type: String, required: true, immutable: true },
    buildingNameAr: { type: String, required: true, immutable: true },
    systemId: { type: Schema.Types.ObjectId, ref: 'SystemCategory', required: true, immutable: true },
    systemCode: { type: String, required: true, immutable: true },
    systemNameAr: { type: String, required: true, immutable: true },
    approvedById: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    approvedByNameAr: { type: String, required: true, immutable: true },
    approvedAt: { type: Date, required: true, immutable: true },
    // The single post-approval mutable field: admins may append exception notes.
    exceptionNotes: { type: String },
    summaryMetrics: { type: summaryMetricsSchema, required: true, immutable: true },
    pointRosterSnapshot: { type: [pointRosterEntrySchema], default: [], immutable: true },
    obstacleLogSnapshot: { type: [obstacleLogEntrySchema], default: [], immutable: true },
  },
  { timestamps: true },
);

// R2-025: `immutable: true` alone silently ignores writes, which hides bugs.
// These guards fail loudly on any attempted change to a frozen field, while
// still allowing the documented exceptionNotes append.
function immutableSnapshotError(): Error {
  return new Error(
    'لقطة اعتماد الاستلام مجمّدة — لا يُسمح بتعديل أي حقل بعد الاعتماد باستثناء ملاحظات الاستثناء',
  );
}

function assertOnlyExceptionNotesPaths(
  paths: Iterable<string>,
  allowed: ReadonlySet<string>,
): void {
  for (const path of paths) {
    if (!allowed.has(path)) throw immutableSnapshotError();
  }
}

function assertOnlyExceptionNotesUpdate(update: unknown): void {
  if (update == null) return;
  // Update pipelines can rewrite arbitrary fields, so they are never allowed.
  if (Array.isArray(update)) throw immutableSnapshotError();
  const record = update as Record<string, unknown>;
  const allowedSetPaths = new Set(['exceptionNotes', 'updatedAt']);
  const allowedUnsetPaths = new Set(['exceptionNotes']);
  // Mongoose timestamps adds `$setOnInsert.createdAt` to every update query.
  const allowedSetOnInsertPaths = new Set(['createdAt']);
  const operatorKeys = Object.keys(record).filter((key) => key.startsWith('$'));
  // A plain document body is treated by Mongoose as an implicit $set.
  if (operatorKeys.length === 0) {
    assertOnlyExceptionNotesPaths(Object.keys(record), allowedSetPaths);
    return;
  }
  if (operatorKeys.length !== Object.keys(record).length) throw immutableSnapshotError();
  for (const operator of operatorKeys) {
    if (operator !== '$set' && operator !== '$unset' && operator !== '$setOnInsert') {
      throw immutableSnapshotError();
    }
  }
  const set = (record.$set ?? {}) as Record<string, unknown>;
  const unset = (record.$unset ?? {}) as Record<string, unknown>;
  const setOnInsert = (record.$setOnInsert ?? {}) as Record<string, unknown>;
  assertOnlyExceptionNotesPaths(Object.keys(set), allowedSetPaths);
  assertOnlyExceptionNotesPaths(Object.keys(unset), allowedUnsetPaths);
  assertOnlyExceptionNotesPaths(Object.keys(setOnInsert), allowedSetOnInsertPaths);
}

handoverApprovalSnapshotSchema.pre('save', function (next) {
  // Creation is the only time frozen fields may be written.
  if (this.isNew) return next();
  try {
    assertOnlyExceptionNotesPaths(
      this.modifiedPaths(),
      new Set(['exceptionNotes', 'updatedAt']),
    );
  } catch (err) {
    return next(err as Error);
  }
  return next();
});

handoverApprovalSnapshotSchema.pre('updateOne', function (next) {
  try {
    assertOnlyExceptionNotesUpdate(this.getUpdate());
  } catch (err) {
    return next(err as Error);
  }
  return next();
});

handoverApprovalSnapshotSchema.pre('findOneAndUpdate', function (next) {
  try {
    assertOnlyExceptionNotesUpdate(this.getUpdate());
  } catch (err) {
    return next(err as Error);
  }
  return next();
});

export const HandoverApprovalSnapshotModel = model<HandoverApprovalSnapshotDocument>(
  'HandoverApprovalSnapshot',
  handoverApprovalSnapshotSchema,
);
