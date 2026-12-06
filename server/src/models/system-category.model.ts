import { Schema, model, type Types } from 'mongoose';
import { SYSTEM_DOMAIN_GROUPS, type SystemDomainGroup } from 'shared';
import {
  seedProvenanceSchemaFields,
  type SeedProvenanceFields,
} from './mixins.js';

// data-model.md §2.5 — extensible systems registry across the 3 domain groups.
export interface SystemCategoryDocument extends SeedProvenanceFields {
  _id: Types.ObjectId;
  code: string;
  nameAr: string;
  shortToken: string;
  domainGroup: SystemDomainGroup;
  showInProgressMatrix: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const systemCategorySchema = new Schema<SystemCategoryDocument>(
  {
    code: { type: String, required: true, unique: true },
    nameAr: { type: String, required: true },
    shortToken: { type: String, required: true },
    domainGroup: { type: String, enum: SYSTEM_DOMAIN_GROUPS, required: true },
    showInProgressMatrix: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    ...seedProvenanceSchemaFields,
  },
  { timestamps: true },
);

export const SystemCategoryModel = model<SystemCategoryDocument>(
  'SystemCategory',
  systemCategorySchema,
);
