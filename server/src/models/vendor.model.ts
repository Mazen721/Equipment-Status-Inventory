import { Schema, model, type Types } from 'mongoose';
import {
  seedProvenanceSchemaFields,
  type SeedProvenanceFields,
} from './mixins.js';

// data-model.md §2.2 — non-login Contractors & Suppliers Directory.
export interface VendorDocument extends SeedProvenanceFields {
  _id: Types.ObjectId;
  code: string;
  name: string;
  assignedSystemCodes: string[];
  contactEngineerName: string;
  phone: string;
  email: string;
  contractReference?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const vendorSchema = new Schema<VendorDocument>(
  {
    code: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    assignedSystemCodes: { type: [String], default: [] },
    contactEngineerName: { type: String, default: '' },
    phone: { type: String, default: '' },
    email: { type: String, default: '' },
    contractReference: { type: String },
    isActive: { type: Boolean, default: true },
    ...seedProvenanceSchemaFields,
  },
  { timestamps: true },
);

vendorSchema.index({ assignedSystemCodes: 1 });

export const VendorModel = model<VendorDocument>('Vendor', vendorSchema);
