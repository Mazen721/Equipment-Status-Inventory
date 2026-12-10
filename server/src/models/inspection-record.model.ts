import { Schema, model, type Types } from 'mongoose';

// data-model.md §2.8 — every committed inspection / re-test attempt. The
// unique clientOperationId index is the engineered idempotency guarantee for
// offline batch retries.
export type InspectionType = 'initial_or_followup' | 'obstacle_retest';
export type InspectionResult = 'passed' | 'blocked' | 'not_testable';
export type SyncOutcome =
  | 'applied'
  | 'duplicate_noop'
  | 'conflict_preserved_blocked'
  | 'conflict_review_created'
  | 'rejected_locked';

export interface InspectionRecordDocument {
  _id: Types.ObjectId;
  clientOperationId: string;
  handoverPointId: Types.ObjectId;
  targetObstacleId: Types.ObjectId | null;
  baseRevision: number;
  inspectorId: Types.ObjectId;
  inspectionType: InspectionType;
  result: InspectionResult;
  notes: string;
  photoFileIds: string[];
  capturedOffline: boolean;
  capturedAt: Date;
  syncedAt: Date;
  syncOutcome: SyncOutcome;
  createdAt: Date;
  updatedAt: Date;
}

const inspectionRecordSchema = new Schema<InspectionRecordDocument>(
  {
    clientOperationId: { type: String, required: true, unique: true },
    handoverPointId: { type: Schema.Types.ObjectId, ref: 'HandoverPoint', required: true },
    targetObstacleId: { type: Schema.Types.ObjectId, ref: 'Obstacle', default: null },
    baseRevision: { type: Number, required: true },
    inspectorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    inspectionType: {
      type: String,
      enum: ['initial_or_followup', 'obstacle_retest'],
      required: true,
    },
    result: { type: String, enum: ['passed', 'blocked', 'not_testable'], required: true },
    notes: { type: String, default: '' },
    photoFileIds: { type: [String], default: [] },
    capturedOffline: { type: Boolean, default: false },
    capturedAt: { type: Date, required: true },
    syncedAt: { type: Date, required: true },
    syncOutcome: {
      type: String,
      enum: [
        'applied',
        'duplicate_noop',
        'conflict_preserved_blocked',
        'conflict_review_created',
        'rejected_locked',
      ],
      required: true,
    },
  },
  { timestamps: true },
);

inspectionRecordSchema.index({ handoverPointId: 1, syncedAt: -1 });
inspectionRecordSchema.index({ inspectorId: 1, syncedAt: -1 });
// Daily report filters/sorts by syncedAt alone.
inspectionRecordSchema.index({ syncedAt: 1 });

export const InspectionRecordModel = model<InspectionRecordDocument>(
  'InspectionRecord',
  inspectionRecordSchema,
);
