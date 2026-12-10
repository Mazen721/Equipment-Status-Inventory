import { Schema, type Types } from 'mongoose';

// data-model.md §1.4 — the two cross-cutting field groups every seeded or
// archivable collection must carry identically. They are spread into each
// schema definition so the field shapes can never drift between models.

/** Seed provenance: set by `npm run seed`; user edits stamp `userModifiedAt`. */
export interface SeedProvenanceFields {
  seededFromSource: boolean;
  userModifiedAt: Date | null;
  /**
   * R2-022: stamped by the Excel importers. Both this AND userModifiedAt stop
   * a later seed run from overwriting user-supplied data.
   */
  importedAt?: Date | null;
}

export const seedProvenanceSchemaFields = {
  seededFromSource: { type: Boolean, default: false },
  userModifiedAt: { type: Date, default: null },
  importedAt: { type: Date, default: null },
} as const;

/** Soft archive: archived rows are excluded from rollups unless an admin asks. */
export interface SoftArchiveFields {
  isArchived: boolean;
  archivedAt: Date | null;
  archivedById: Types.ObjectId | null;
}

export const softArchiveSchemaFields = {
  isArchived: { type: Boolean, default: false },
  archivedAt: { type: Date, default: null },
  archivedById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
} as const;
