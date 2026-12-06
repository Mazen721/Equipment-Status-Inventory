import { Schema, model, type Types } from 'mongoose';
import { INSPECTION_STATUSES, type InspectionStatus } from 'shared';
import {
  seedProvenanceSchemaFields,
  softArchiveSchemaFields,
  type SeedProvenanceFields,
  type SoftArchiveFields,
} from './mixins.js';
import { mapPositionSchema, type MapPositionDocument } from './space.model.js';

// data-model.md §2.8 — a point may carry multiple obstacles simultaneously;
// there is deliberately no singular activeObstacleId field.
export interface HandoverPointDocument extends SeedProvenanceFields, SoftArchiveFields {
  _id: Types.ObjectId;
  code: string;
  buildingId: Types.ObjectId;
  floorId?: Types.ObjectId;
  spaceId?: Types.ObjectId;
  systemId: Types.ObjectId;
  equipmentItemId?: Types.ObjectId;
  titleAr: string;
  descriptionAr: string;
  assignedInspectorId: Types.ObjectId | null;
  responsibleVendorId: Types.ObjectId | null;
  status: InspectionStatus;
  revision: number;
  lastInspectedAt: Date | null;
  lastInspectedById: Types.ObjectId | null;
  mapMarker?: MapPositionDocument;
  createdAt: Date;
  updatedAt: Date;
}

const handoverPointSchema = new Schema<HandoverPointDocument>(
  {
    code: { type: String, required: true, unique: true },
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', required: true },
    floorId: { type: Schema.Types.ObjectId, ref: 'Floor' },
    spaceId: { type: Schema.Types.ObjectId, ref: 'Space' },
    systemId: { type: Schema.Types.ObjectId, ref: 'SystemCategory', required: true },
    equipmentItemId: { type: Schema.Types.ObjectId, ref: 'EquipmentItem' },
    titleAr: { type: String, required: true },
    descriptionAr: { type: String, default: '' },
    assignedInspectorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    responsibleVendorId: { type: Schema.Types.ObjectId, ref: 'Vendor', default: null },
    status: { type: String, enum: INSPECTION_STATUSES, default: 'pending' },
    revision: { type: Number, default: 1, min: 1 },
    lastInspectedAt: { type: Date, default: null },
    lastInspectedById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    mapMarker: { type: mapPositionSchema },
    ...softArchiveSchemaFields,
    ...seedProvenanceSchemaFields,
  },
  { timestamps: true },
);

handoverPointSchema.index({ isArchived: 1, buildingId: 1, systemId: 1, status: 1 });
handoverPointSchema.index({ isArchived: 1, assignedInspectorId: 1, buildingId: 1, status: 1 });
handoverPointSchema.index({ 'mapMarker.floorPlanId': 1 });

export const HandoverPointModel = model<HandoverPointDocument>(
  'HandoverPoint',
  handoverPointSchema,
);
