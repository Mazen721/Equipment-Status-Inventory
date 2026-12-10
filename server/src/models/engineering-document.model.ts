import { Schema, model, type Types } from 'mongoose';
import {
  seedProvenanceSchemaFields,
  type SeedProvenanceFields,
} from './mixins.js';

// data-model.md §2.9 — versioned Engineering Documents & As-Built Hub.
export type EngineeringDocType =
  | 'as_built'
  | 'cad_dwg'
  | 'manual_cert'
  | 'cable_test_otdr_fluke'
  | 'license'
  | 'handover_protocol';
export type EngineeringFileBadge = 'PDF' | 'DWG' | 'DXF' | 'XLSX' | 'OTHER';

export interface EngineeringDocumentVersion {
  version: number;
  fileId: string;
  sizeBytes: number;
  uploadedById: Types.ObjectId;
  uploadedAt: Date;
  changeNote?: string;
}

export interface EngineeringDocumentDocument extends SeedProvenanceFields {
  _id: Types.ObjectId;
  code: string;
  titleAr: string;
  docType: EngineeringDocType;
  fileBadge: EngineeringFileBadge;
  buildingId?: Types.ObjectId;
  systemId?: Types.ObjectId;
  vendorId?: Types.ObjectId;
  currentVersion: number;
  currentFileId: string;
  versions: EngineeringDocumentVersion[];
  createdAt: Date;
  updatedAt: Date;
}

const documentVersionSchema = new Schema<EngineeringDocumentVersion>(
  {
    version: { type: Number, required: true },
    fileId: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    uploadedById: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    uploadedAt: { type: Date, required: true },
    changeNote: { type: String },
  },
  { _id: false },
);

const engineeringDocumentSchema = new Schema<EngineeringDocumentDocument>(
  {
    code: { type: String, required: true, unique: true },
    titleAr: { type: String, required: true },
    docType: {
      type: String,
      enum: ['as_built', 'cad_dwg', 'manual_cert', 'cable_test_otdr_fluke', 'license', 'handover_protocol'],
      required: true,
    },
    fileBadge: { type: String, enum: ['PDF', 'DWG', 'DXF', 'XLSX', 'OTHER'], required: true },
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building' },
    systemId: { type: Schema.Types.ObjectId, ref: 'SystemCategory' },
    vendorId: { type: Schema.Types.ObjectId, ref: 'Vendor' },
    currentVersion: { type: Number, default: 1 },
    currentFileId: { type: String, required: true },
    versions: { type: [documentVersionSchema], default: [] },
    ...seedProvenanceSchemaFields,
  },
  { timestamps: true },
);

engineeringDocumentSchema.index({ buildingId: 1, systemId: 1, docType: 1 });
engineeringDocumentSchema.index({ updatedAt: -1 });

export const EngineeringDocumentModel = model<EngineeringDocumentDocument>(
  'EngineeringDocument',
  engineeringDocumentSchema,
);
