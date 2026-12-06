import { Schema, model, type Types } from 'mongoose';
import { FLOOR_LEVELS, type FloorLevel } from 'shared';
import {
  seedProvenanceSchemaFields,
  type SeedProvenanceFields,
} from './mixins.js';

// data-model.md §2.3 — one floor record per (building, level).
export interface FloorDocument extends SeedProvenanceFields {
  _id: Types.ObjectId;
  buildingId: Types.ObjectId;
  level: FloorLevel;
  labelAr: string;
  sortOrder: number;
  hasIdf: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const floorSchema = new Schema<FloorDocument>(
  {
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', required: true },
    level: { type: String, enum: FLOOR_LEVELS, required: true },
    labelAr: { type: String, required: true },
    sortOrder: { type: Number, required: true },
    hasIdf: { type: Boolean, default: false },
    ...seedProvenanceSchemaFields,
  },
  { timestamps: true },
);

floorSchema.index({ buildingId: 1, level: 1 }, { unique: true });

export const FloorModel = model<FloorDocument>('Floor', floorSchema);
