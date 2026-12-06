import { Schema, model, type Types } from 'mongoose';
import { USER_ROLES, type UserRole } from 'shared';

// data-model.md §2.11 — append-only audit timeline. No update/delete
// endpoints or hooks exist for this collection by design.
export const AUDIT_ENTITY_TYPES = [
  'auth',
  'user',
  'vendor',
  'building',
  'space',
  'system',
  'dc_readiness',
  'equipment',
  'handover_plan',
  'handover_approval_snapshot',
  'handover_point',
  'inspection',
  'obstacle',
  'floor_plan',
  'document',
  'file_download',
  'report',
  'readiness_item',
  'readiness_assessment',
] as const;
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

export type AuditTone = 'latest' | 'success' | 'danger' | 'standard';

export interface AuditEntryDocument {
  _id: Types.ObjectId;
  actorId: Types.ObjectId;
  actorNameAr: string;
  actorRole: UserRole;
  entityType: AuditEntityType;
  entityId: string;
  entityCode?: string;
  actionAr: string;
  tone: AuditTone;
  previousState: Record<string, unknown> | null;
  newState: Record<string, unknown> | null;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const auditEntrySchema = new Schema<AuditEntryDocument>(
  {
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    actorNameAr: { type: String, required: true },
    actorRole: { type: String, enum: USER_ROLES, required: true },
    entityType: { type: String, enum: AUDIT_ENTITY_TYPES, required: true },
    entityId: { type: String, required: true },
    entityCode: { type: String },
    actionAr: { type: String, required: true },
    tone: { type: String, enum: ['latest', 'success', 'danger', 'standard'], default: 'standard' },
    previousState: { type: Schema.Types.Mixed, default: null },
    newState: { type: Schema.Types.Mixed, default: null },
    notes: { type: String },
  },
  { timestamps: true },
);

auditEntrySchema.index({ entityType: 1, entityId: 1, createdAt: -1 });
auditEntrySchema.index({ createdAt: -1 });

export const AuditEntryModel = model<AuditEntryDocument>('AuditEntry', auditEntrySchema);
