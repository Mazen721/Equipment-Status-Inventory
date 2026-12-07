import { Schema, model, type Types } from 'mongoose';
import {
  seedProvenanceSchemaFields,
  softArchiveSchemaFields,
  type SeedProvenanceFields,
  type SoftArchiveFields,
} from './mixins.js';

// data-model.md §2.3 — campus buildings plus the OUTDOOR perimeter zone.
export type FiberConnectivity = 'dual_path' | 'single_path' | 'not_connected';

export interface BuildingDocument extends SeedProvenanceFields, SoftArchiveFields {
  _id: Types.ObjectId;
  code: string;
  nameAr: string;
  nameEn: string;
  facultyAr: string;
  isOutdoorZone: boolean;
  fiberConnectivity: FiberConnectivity;
  mdfCount: number;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const buildingSchema = new Schema<BuildingDocument>(
  {
    code: { type: String, required: true, unique: true },
    nameAr: { type: String, required: true },
    // Optional in the API contract (createBuildingSchema defaults them to
    // ''), so they carry defaults here rather than `required` — Mongoose
    // treats '' as missing for required strings.
    nameEn: { type: String, default: '' },
    facultyAr: { type: String, default: '' },
    isOutdoorZone: { type: Boolean, default: false },
    fiberConnectivity: {
      type: String,
      enum: ['dual_path', 'single_path', 'not_connected'],
      default: 'not_connected',
    },
    mdfCount: { type: Number, min: 0, default: 0 },
    sortOrder: { type: Number, default: 0 },
    ...softArchiveSchemaFields,
    ...seedProvenanceSchemaFields,
  },
  { timestamps: true },
);

buildingSchema.index({ isArchived: 1, sortOrder: 1 });

export const BuildingModel = model<BuildingDocument>('Building', buildingSchema);
