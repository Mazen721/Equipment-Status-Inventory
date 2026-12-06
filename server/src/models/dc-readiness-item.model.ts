import { Schema, model, type Types } from 'mongoose';
import { EQUIPMENT_STATUSES, type EquipmentStatus } from 'shared';
import {
  seedProvenanceSchemaFields,
  type SeedProvenanceFields,
} from './mixins.js';

// data-model.md §2.6 — MOHESR Section A: 7 Data Center electromechanical rows.
export interface DcReadinessItemDocument extends SeedProvenanceFields {
  _id: Types.ObjectId;
  systemKey: string;
  nameEn: string;
  nameAr: string;
  description: string;
  status: EquipmentStatus;
  rawSourceStatus?: string;
  hasIssue: boolean;
  notesFlagBlocker: boolean;
  responsibleVendorId: Types.ObjectId | null;
  expectedDate: Date | null;
  rawExpectedDateNote?: string;
  notes: string;
  createdAt: Date;
  updatedAt: Date;
}

// Exact verbatim rule (data-model.md §2.6): an item has an issue when its
// status is one of the three incomplete states, or its notes flag a blocker.
export function computeDcHasIssue(status: EquipmentStatus, notesFlagBlocker: boolean): boolean {
  return (
    notesFlagBlocker ||
    status === 'not_delivered' ||
    status === 'delivered_not_installed' ||
    status === 'partially_operating'
  );
}

const dcReadinessItemSchema = new Schema<DcReadinessItemDocument>(
  {
    systemKey: { type: String, required: true, unique: true },
    nameEn: { type: String, required: true },
    nameAr: { type: String, required: true },
    description: { type: String, default: '' },
    status: { type: String, enum: EQUIPMENT_STATUSES, required: true },
    rawSourceStatus: { type: String },
    hasIssue: { type: Boolean, default: false },
    notesFlagBlocker: { type: Boolean, default: false },
    responsibleVendorId: { type: Schema.Types.ObjectId, ref: 'Vendor', default: null },
    expectedDate: { type: Date, default: null },
    rawExpectedDateNote: { type: String },
    notes: { type: String, default: '' },
    ...seedProvenanceSchemaFields,
  },
  { timestamps: true },
);

dcReadinessItemSchema.pre('save', function recomputeHasIssue() {
  this.hasIssue = computeDcHasIssue(this.status, this.notesFlagBlocker);
});

export const DcReadinessItemModel = model<DcReadinessItemDocument>(
  'DcReadinessItem',
  dcReadinessItemSchema,
);
