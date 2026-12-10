import type { Model } from 'mongoose';

// Idempotent edit-preserving seed upsert (research §4.1): records a user has
// edited (userModifiedAt !== null) OR imported through Excel (importedAt !==
// null, R2-022) are NEVER overwritten by a re-seed; they are counted as
// skipped_user_modified instead.
export interface SeedCounts {
  created: number;
  updated: number;
  skippedUserModified: number;
}

export function emptySeedCounts(): SeedCounts {
  return { created: 0, updated: 0, skippedUserModified: 0 };
}

export function isSeedProtected(existing: {
  userModifiedAt?: Date | null;
  importedAt?: Date | null;
}): boolean {
  return existing.userModifiedAt != null || existing.importedAt != null;
}

export async function upsertSeededDocument(
  model: Model<any>,
  filter: Record<string, unknown>,
  document: Record<string, unknown>,
  counts: SeedCounts,
): Promise<void> {
  const existing = await model.findOne(filter);
  if (existing != null) {
    if (isSeedProtected(existing)) {
      counts.skippedUserModified += 1;
      return;
    }
    existing.set({ ...document, seededFromSource: true });
    await existing.save();
    counts.updated += 1;
    return;
  }
  await model.create({ ...document, seededFromSource: true });
  counts.created += 1;
}
