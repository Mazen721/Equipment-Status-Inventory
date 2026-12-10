import { Schema, model, type Types } from 'mongoose';
import {
  EQUIPMENT_STATUSES,
  MOHESR_EQUIPMENT_CATEGORIES,
  type EquipmentStatus,
  type MohesrEquipmentCategory,
} from 'shared';
import {
  seedProvenanceSchemaFields,
  softArchiveSchemaFields,
  type SeedProvenanceFields,
  type SoftArchiveFields,
} from './mixins.js';
import { mapPositionSchema, type MapPositionDocument } from './space.model.js';

// data-model.md §2.7 — MOHESR Section B equipment & campus asset inventory.
export interface EquipmentItemDocument extends SeedProvenanceFields, SoftArchiveFields {
  _id: Types.ObjectId;
  seedKey: string;
  itemCode: string;
  mohesrCategory: MohesrEquipmentCategory;
  buildingId: Types.ObjectId;
  floorId?: Types.ObjectId;
  spaceId?: Types.ObjectId;
  mapPosition?: MapPositionDocument;
  systemId: Types.ObjectId;
  description: string;
  quantity: number;
  rackTotalU?: number;
  rackFreeU?: number;
  proposedDeliveryDate: Date | null;
  currentExpectedDate: Date | null;
  warrantyOrLicenseExpiry: Date | null;
  status: EquipmentStatus;
  rawSourceStatus?: string;
  responsibleVendorId: Types.ObjectId | null;
  notes: string;
  createdAt: Date;
  updatedAt: Date;
  isLicenseExpired: boolean;
}

// Derived overlay (data-model.md §2.7): expired licence/warranty is computed
// at read time and NEVER overwrites the stored operational status.
export function computeIsLicenseExpired(warrantyOrLicenseExpiry: Date | null | undefined): boolean {
  if (warrantyOrLicenseExpiry == null) return false;
  const startOfTodayUtc = new Date();
  startOfTodayUtc.setUTCHours(0, 0, 0, 0);
  return warrantyOrLicenseExpiry.getTime() < startOfTodayUtc.getTime();
}

const equipmentItemSchema = new Schema<EquipmentItemDocument>(
  {
    seedKey: { type: String, required: true, unique: true },
    itemCode: { type: String, required: true },
    mohesrCategory: { type: String, enum: MOHESR_EQUIPMENT_CATEGORIES, required: true },
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', required: true },
    floorId: { type: Schema.Types.ObjectId, ref: 'Floor' },
    spaceId: { type: Schema.Types.ObjectId, ref: 'Space' },
    mapPosition: { type: mapPositionSchema },
    systemId: { type: Schema.Types.ObjectId, ref: 'SystemCategory', required: true },
    description: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    rackTotalU: { type: Number },
    rackFreeU: { type: Number },
    proposedDeliveryDate: { type: Date, default: null },
    currentExpectedDate: { type: Date, default: null },
    warrantyOrLicenseExpiry: { type: Date, default: null },
    status: { type: String, enum: EQUIPMENT_STATUSES, required: true },
    rawSourceStatus: { type: String },
    responsibleVendorId: { type: Schema.Types.ObjectId, ref: 'Vendor', default: null },
    notes: { type: String, default: '' },
    ...softArchiveSchemaFields,
    ...seedProvenanceSchemaFields,
  },
  { timestamps: true },
);

equipmentItemSchema.index({ isArchived: 1, mohesrCategory: 1, status: 1 });
equipmentItemSchema.index({ isArchived: 1, buildingId: 1, systemId: 1, status: 1 });
equipmentItemSchema.index({ responsibleVendorId: 1, status: 1 });
equipmentItemSchema.index({ warrantyOrLicenseExpiry: 1 });
// License alerts + equipment list sort.
equipmentItemSchema.index({ isArchived: 1, warrantyOrLicenseExpiry: 1 });
equipmentItemSchema.index({ itemCode: 1 });
equipmentItemSchema.index({ 'mapPosition.floorPlanId': 1 });

equipmentItemSchema
  .virtual('isLicenseExpired')
  .get(function isLicenseExpiredGetter(this: EquipmentItemDocument) {
    return computeIsLicenseExpired(this.warrantyOrLicenseExpiry);
  });

export const EquipmentItemModel = model<EquipmentItemDocument>(
  'EquipmentItem',
  equipmentItemSchema,
);
