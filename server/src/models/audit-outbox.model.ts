import { Schema, model, type Types } from 'mongoose';
import type { UserRole } from 'shared';
import type { AuditEntityType, AuditTone } from './audit-entry.model.js';

// R2-020: durable audit outbox for standalone MongoDB installations where the
// mutation cannot share a transaction with its audit entry. The outbox row is
// created BEFORE the mutation, filled with the concrete entries after the
// mutation returns, written to AuditEntry, then marked dispatched. A failed or
// interrupted audit write leaves a pending row that `drainAuditOutbox` retries.
export type AuditOutboxStatus = 'pending' | 'dispatched';

export interface AuditOutboxEntry {
  actor: {
    id: string;
    nameAr: string;
    role: UserRole;
  };
  entityType: AuditEntityType;
  entityId: string;
  entityCode?: string;
  actionAr: string;
  tone?: AuditTone;
  previousState?: Record<string, unknown> | null;
  newState?: Record<string, unknown> | null;
  notes?: string;
}

export interface AuditOutboxDocument {
  _id: Types.ObjectId;
  status: AuditOutboxStatus;
  entries: AuditOutboxEntry[];
  /** Entries already written to AuditEntry, so a retry never duplicates them. */
  dispatchedCount: number;
  attempts: number;
  lastError: string | null;
  dispatchedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const auditOutboxSchema = new Schema<AuditOutboxDocument>(
  {
    status: {
      type: String,
      enum: ['pending', 'dispatched'],
      default: 'pending',
      required: true,
    },
    entries: [Schema.Types.Mixed],
    dispatchedCount: { type: Number, default: 0, min: 0 },
    attempts: { type: Number, default: 0, min: 0 },
    lastError: { type: String, default: null },
    dispatchedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

auditOutboxSchema.index({ status: 1, createdAt: 1 });

export const AuditOutboxModel = model<AuditOutboxDocument>(
  'AuditOutbox',
  auditOutboxSchema,
);
