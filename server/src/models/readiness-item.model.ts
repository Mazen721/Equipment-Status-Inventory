import { Schema, model, type Types } from 'mongoose';
import {
  READINESS_RESPONSES,
  READINESS_SUB_TABLE_CODES,
  type ReadinessLiveMetricKey,
  type ReadinessResponse,
  type ReadinessSubTableCode,
} from 'shared';
import {
  seedProvenanceSchemaFields,
  softArchiveSchemaFields,
  type SeedProvenanceFields,
  type SoftArchiveFields,
} from './mixins.js';

// data-model.md §2.10 — one of the 153 canonical MOHESR V2 checklist items.
export interface ReadinessRemediationAction {
  description?: string;
  ownerType?: 'user' | 'vendor';
  ownerUserId?: Types.ObjectId;
  ownerVendorId?: Types.ObjectId;
  targetDate?: Date;
  status?: 'open' | 'in_progress' | 'done';
}

export interface ReadinessItemDocument extends SeedProvenanceFields, SoftArchiveFields {
  _id: Types.ObjectId;
  code: string;
  sectionNumber: 1 | 2 | 3 | 4 | 5 | 6;
  sectionTitleEn: string;
  sectionTitleAr: string;
  subTableIndex: number;
  subTableCode: ReadinessSubTableCode;
  subTableTitle: string;
  sortOrder: number;
  promptEn: string;
  promptAr: string;
  referenceBenchmarkEn: string;
  referenceBenchmarkAr: string;
  response: ReadinessResponse;
  observedValueText: string;
  liveMetricKey?: ReadinessLiveMetricKey;
  notes: string;
  evidenceDocumentIds: Types.ObjectId[];
  remediationAction: ReadinessRemediationAction;
  createdAt: Date;
  updatedAt: Date;
}

const remediationActionSchema = new Schema<ReadinessRemediationAction>(
  {
    description: { type: String },
    ownerType: { type: String, enum: ['user', 'vendor'] },
    ownerUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    ownerVendorId: { type: Schema.Types.ObjectId, ref: 'Vendor' },
    targetDate: { type: Date },
    status: { type: String, enum: ['open', 'in_progress', 'done'] },
  },
  { _id: false },
);

const readinessItemSchema = new Schema<ReadinessItemDocument>(
  {
    code: { type: String, required: true, unique: true },
    sectionNumber: { type: Number, enum: [1, 2, 3, 4, 5, 6], required: true },
    sectionTitleEn: { type: String, required: true },
    sectionTitleAr: { type: String, required: true },
    subTableIndex: { type: Number, min: 1, max: 20, required: true },
    subTableCode: { type: String, enum: READINESS_SUB_TABLE_CODES, required: true },
    subTableTitle: { type: String, required: true },
    sortOrder: { type: Number, required: true },
    promptEn: { type: String, required: true },
    promptAr: { type: String, required: true },
    referenceBenchmarkEn: { type: String, default: '' },
    referenceBenchmarkAr: { type: String, default: '' },
    response: { type: String, enum: READINESS_RESPONSES, required: true },
    observedValueText: { type: String, default: '' },
    liveMetricKey: { type: String },
    notes: { type: String, default: '' },
    evidenceDocumentIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'EngineeringDocument' }],
      default: [],
    },
    remediationAction: { type: remediationActionSchema, default: () => ({}) },
    ...softArchiveSchemaFields,
    ...seedProvenanceSchemaFields,
  },
  { timestamps: true },
);

readinessItemSchema.index({ isArchived: 1, sectionNumber: 1, subTableIndex: 1, sortOrder: 1 });

export const ReadinessItemModel = model<ReadinessItemDocument>('ReadinessItem', readinessItemSchema);
