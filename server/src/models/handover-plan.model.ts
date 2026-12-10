import { Schema, model, type Types } from 'mongoose';
import {
  seedProvenanceSchemaFields,
  type SeedProvenanceFields,
} from './mixins.js';

// data-model.md §2.8 — one handover plan per (building, system).
export type HandoverApprovalStatus = 'in_progress' | 'approved';

export interface HandoverPlanDocument extends SeedProvenanceFields {
  _id: Types.ObjectId;
  buildingId: Types.ObjectId;
  systemId: Types.ObjectId;
  targetStartDate: Date;
  targetEndDate: Date;
  plannedPointCount: number;
  leadInspectorId: Types.ObjectId | null;
  approvalStatus: HandoverApprovalStatus;
  approvedById: Types.ObjectId | null;
  approvedAt: Date | null;
  exceptionNotes?: string;
  approvalSnapshotId: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const handoverPlanSchema = new Schema<HandoverPlanDocument>(
  {
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', required: true },
    systemId: { type: Schema.Types.ObjectId, ref: 'SystemCategory', required: true },
    targetStartDate: { type: Date, required: true },
    targetEndDate: { type: Date, required: true },
    plannedPointCount: { type: Number, min: 0, default: 0 },
    leadInspectorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    approvalStatus: { type: String, enum: ['in_progress', 'approved'], default: 'in_progress' },
    approvedById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    approvedAt: { type: Date, default: null },
    exceptionNotes: { type: String },
    approvalSnapshotId: {
      type: Schema.Types.ObjectId,
      ref: 'HandoverApprovalSnapshot',
      default: null,
    },
    ...seedProvenanceSchemaFields,
  },
  { timestamps: true },
);

handoverPlanSchema.index({ buildingId: 1, systemId: 1 }, { unique: true });
// Dashboard plan-deadline alerts filter/sort by these (second-pass audit).
handoverPlanSchema.index({ approvalStatus: 1, targetEndDate: 1 });

export const HandoverPlanModel = model<HandoverPlanDocument>('HandoverPlan', handoverPlanSchema);
