import { Schema, model, type Types } from 'mongoose';

// data-model.md §2.9 — every uploaded binary. The unguessable UUID/ULID
// fileId is the only identifier ever exposed in /api/files/:fileId URLs.
export type StoredFileCategory = 'floor_plan' | 'engineering_doc' | 'inspection_photo';
export type StoredFileLinkedEntityType = 'floor_plan' | 'engineering_doc' | 'inspection' | 'obstacle';

export interface StoredFileDocument {
  _id: Types.ObjectId;
  fileId: string;
  originalName: string;
  storageRelativePath: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  uploadedById: Types.ObjectId;
  category: StoredFileCategory;
  clientPhotoId?: string;
  clientOperationId?: string;
  linkedEntityType: StoredFileLinkedEntityType | null;
  linkedEntityId: string | null;
  isOrphanCandidate: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const storedFileSchema = new Schema<StoredFileDocument>(
  {
    fileId: { type: String, required: true, unique: true },
    originalName: { type: String, required: true },
    storageRelativePath: { type: String, required: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    sha256: { type: String, required: true },
    uploadedById: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    category: {
      type: String,
      enum: ['floor_plan', 'engineering_doc', 'inspection_photo'],
      required: true,
    },
    clientPhotoId: { type: String },
    clientOperationId: { type: String },
    linkedEntityType: {
      type: String,
      enum: ['floor_plan', 'engineering_doc', 'inspection', 'obstacle', null],
      default: null,
    },
    linkedEntityId: { type: String, default: null },
    isOrphanCandidate: { type: Boolean, default: false },
  },
  { timestamps: true },
);

storedFileSchema.index({ clientPhotoId: 1 }, { unique: true, sparse: true });
storedFileSchema.index({ clientOperationId: 1 });
storedFileSchema.index({ isOrphanCandidate: 1, createdAt: 1 });

export const StoredFileModel = model<StoredFileDocument>('StoredFile', storedFileSchema);
