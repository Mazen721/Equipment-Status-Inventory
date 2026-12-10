import { Schema, model, type Types } from 'mongoose';
import {
  ROOM_ATTRIBUTE_KEYS,
  ROOM_ATTRIBUTE_STATES,
  SPACE_TYPES,
  type RoomAttributeKey,
  type RoomAttributeState,
  type SpaceType,
} from 'shared';
import {
  seedProvenanceSchemaFields,
  softArchiveSchemaFields,
  type SeedProvenanceFields,
  type SoftArchiveFields,
} from './mixins.js';

// data-model.md §2.4 — rooms with the embedded 22-attribute smart profile.
export interface RoomAttributeValueDocument {
  state: RoomAttributeState;
  quantity?: number;
  sizeInches?: number;
  specNote?: string;
  rawText?: string;
}

export interface PeripheralsSummaryDocument {
  labPcCount: number;
  officePcCount: number;
  zeroThinClientCount: number;
  printerBwCount: number;
  printerColorCount: number;
  copierCount: number;
  scannerCount: number;
}

export interface MapPositionDocument {
  floorPlanId?: Types.ObjectId;
  pageNumber?: number;
  xPercent?: number;
  yPercent?: number;
}

export interface SpaceDocument extends SeedProvenanceFields, SoftArchiveFields {
  _id: Types.ObjectId;
  buildingId: Types.ObjectId;
  floorId: Types.ObjectId;
  code: string;
  rawCode: string;
  nameAr: string;
  spaceType: SpaceType;
  studentCapacity: number | null;
  areaSqm: number | null;
  attributes: Record<RoomAttributeKey, RoomAttributeValueDocument>;
  peripheralsSummary: PeripheralsSummaryDocument;
  mapPosition?: MapPositionDocument;
  createdAt: Date;
  updatedAt: Date;
}

function makeRoomAttributeValueSchema(): Schema<RoomAttributeValueDocument> {
  return new Schema<RoomAttributeValueDocument>(
    {
      state: { type: String, enum: ROOM_ATTRIBUTE_STATES, required: true },
      quantity: { type: Number },
      sizeInches: { type: Number },
      specNote: { type: String },
      rawText: { type: String },
    },
    { _id: false },
  );
}

// The attributes map is generated from the shared canonical key list so a
// 23rd key can never appear here without appearing in shared/ first.
const attributesDefinition: Record<string, Schema<RoomAttributeValueDocument>> = {};
for (const key of ROOM_ATTRIBUTE_KEYS) {
  attributesDefinition[key] = makeRoomAttributeValueSchema();
}
const attributesSchema = new Schema<Record<RoomAttributeKey, RoomAttributeValueDocument>>(
  attributesDefinition,
  { _id: false },
);

const peripheralsSummarySchema = new Schema<PeripheralsSummaryDocument>(
  {
    labPcCount: { type: Number, default: 0 },
    officePcCount: { type: Number, default: 0 },
    zeroThinClientCount: { type: Number, default: 0 },
    printerBwCount: { type: Number, default: 0 },
    printerColorCount: { type: Number, default: 0 },
    copierCount: { type: Number, default: 0 },
    scannerCount: { type: Number, default: 0 },
  },
  { _id: false },
);

export const mapPositionSchema = new Schema<MapPositionDocument>(
  {
    floorPlanId: { type: Schema.Types.ObjectId, ref: 'FloorPlan' },
    pageNumber: { type: Number },
    xPercent: { type: Number },
    yPercent: { type: Number },
  },
  { _id: false },
);

const spaceSchema = new Schema<SpaceDocument>(
  {
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', required: true },
    floorId: { type: Schema.Types.ObjectId, ref: 'Floor', required: true },
    code: { type: String, required: true },
    rawCode: { type: String, required: true },
    nameAr: { type: String, required: true },
    spaceType: { type: String, enum: SPACE_TYPES, required: true },
    studentCapacity: { type: Number, default: null },
    areaSqm: { type: Number, default: null },
    attributes: { type: attributesSchema, required: true },
    peripheralsSummary: { type: peripheralsSummarySchema, required: true, default: () => ({}) },
    mapPosition: { type: mapPositionSchema },
    ...softArchiveSchemaFields,
    ...seedProvenanceSchemaFields,
  },
  { timestamps: true },
);

spaceSchema.index({ buildingId: 1, code: 1 }, { unique: true });
spaceSchema.index({ isArchived: 1, buildingId: 1, spaceType: 1 });
spaceSchema.index({ floorId: 1 });
spaceSchema.index({ 'attributes.electronicDoors.state': 1 });
spaceSchema.index({ 'attributes.wifi.state': 1 });
spaceSchema.index({ 'attributes.interactiveScreen.state': 1 });

export const SpaceModel = model<SpaceDocument>('Space', spaceSchema);
