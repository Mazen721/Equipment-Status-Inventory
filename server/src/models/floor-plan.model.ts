import { Schema, model, type Types } from 'mongoose';
import {
  seedProvenanceSchemaFields,
  type SeedProvenanceFields,
} from './mixins.js';

// data-model.md §2.9 — versioned floor/campus plans. Markers live on the
// linked entities (Space.mapPosition, EquipmentItem.mapPosition,
// HandoverPoint.mapMarker) plus standalone customMarkers, all in per-page
// normalized (xPercent, yPercent) coordinates so they survive v1 → v2.
export interface FloorPlanPageDimension {
  pageNumber: number;
  widthPx: number;
  heightPx: number;
  rotationDeg: 0 | 90 | 180 | 270;
}

export interface FloorPlanVersion {
  version: number;
  fileId: string;
  uploadedById: Types.ObjectId;
  uploadedAt: Date;
  notes?: string;
}

export interface FloorPlanCustomMarker {
  // Stable identity for nudge/delete targeting; assigned by the API on
  // creation (seeded/legacy markers without one resolve by index).
  markerId?: string;
  labelAr?: string;
  pageNumber: number;
  xPercent: number;
  yPercent: number;
}

export interface FloorPlanDocument extends SeedProvenanceFields {
  _id: Types.ObjectId;
  scope: 'campus' | 'floor';
  buildingId?: Types.ObjectId;
  floorId?: Types.ObjectId;
  titleAr: string;
  currentVersion: number;
  fileId: string;
  fileKind: 'image' | 'pdf';
  pageCount: number;
  pageDimensions: FloorPlanPageDimension[];
  versions: FloorPlanVersion[];
  customMarkers: FloorPlanCustomMarker[];
  createdAt: Date;
  updatedAt: Date;
}

const pageDimensionSchema = new Schema<FloorPlanPageDimension>(
  {
    pageNumber: { type: Number, required: true },
    widthPx: { type: Number, required: true },
    heightPx: { type: Number, required: true },
    rotationDeg: { type: Number, enum: [0, 90, 180, 270], default: 0 },
  },
  { _id: false },
);

const floorPlanVersionSchema = new Schema<FloorPlanVersion>(
  {
    version: { type: Number, required: true },
    fileId: { type: String, required: true },
    uploadedById: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    uploadedAt: { type: Date, required: true },
    notes: { type: String },
  },
  { _id: false },
);

const customMarkerSchema = new Schema<FloorPlanCustomMarker>(
  {
    markerId: { type: String },
    labelAr: { type: String },
    pageNumber: { type: Number, required: true },
    xPercent: { type: Number, required: true },
    yPercent: { type: Number, required: true },
  },
  { _id: false },
);

const floorPlanSchema = new Schema<FloorPlanDocument>(
  {
    scope: { type: String, enum: ['campus', 'floor'], required: true },
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building' },
    floorId: { type: Schema.Types.ObjectId, ref: 'Floor' },
    titleAr: { type: String, required: true },
    currentVersion: { type: Number, default: 1 },
    fileId: { type: String, required: true },
    fileKind: { type: String, enum: ['image', 'pdf'], required: true },
    pageCount: { type: Number, default: 1 },
    pageDimensions: { type: [pageDimensionSchema], default: [] },
    versions: { type: [floorPlanVersionSchema], default: [] },
    customMarkers: { type: [customMarkerSchema], default: [] },
    ...seedProvenanceSchemaFields,
  },
  { timestamps: true },
);

floorPlanSchema.index({ buildingId: 1, floorId: 1 });
floorPlanSchema.index({ buildingId: 1, floorId: 1, updatedAt: -1 });

export const FloorPlanModel = model<FloorPlanDocument>('FloorPlan', floorPlanSchema);
