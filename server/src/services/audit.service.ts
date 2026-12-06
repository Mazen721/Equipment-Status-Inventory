import mongoose, { type ClientSession } from 'mongoose';
import type { UserRole } from 'shared';
import {
  AuditEntryModel,
  type AuditEntityType,
  type AuditTone,
} from '../models/audit-entry.model.js';

// Append-only Audit Timeline (data-model.md §2.11). Mutations and their audit
// entries commit together: runAudited wraps the mutation in a MongoDB
// transaction on replica sets, and falls back to sequential writes (the
// transactional-outbox rule) on standalone dev instances where transactions
// are unavailable.
export interface AuditActor {
  id: string;
  nameAr: string;
  role: UserRole;
}

export interface AuditEntryInput {
  actor: AuditActor;
  entityType: AuditEntityType;
  entityId: string;
  entityCode?: string;
  actionAr: string;
  tone?: AuditTone;
  previousState?: Record<string, unknown> | null;
  newState?: Record<string, unknown> | null;
  notes?: string;
}

export async function recordAuditEntry(
  input: AuditEntryInput,
  session?: ClientSession,
): Promise<void> {
  await AuditEntryModel.create(
    [
      {
        actorId: new mongoose.Types.ObjectId(input.actor.id),
        actorNameAr: input.actor.nameAr,
        actorRole: input.actor.role,
        entityType: input.entityType,
        entityId: input.entityId,
        entityCode: input.entityCode,
        actionAr: input.actionAr,
        tone: input.tone ?? 'standard',
        previousState: input.previousState ?? null,
        newState: input.newState ?? null,
        notes: input.notes,
      },
    ],
    session ? { session } : undefined,
  );
}

let transactionsSupported: boolean | null = null;

function isTransactionUnsupportedError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /replica set|mongos|Transaction numbers are only allowed/i.test(message);
}

/**
 * Runs `mutation` and writes its audit entries atomically where MongoDB
 * supports transactions; on standalone instances it runs the mutation first
 * and then appends the audit entries (outbox fallback, research §2).
 */
export async function runAudited<T>(
  mutation: (session: ClientSession | undefined) => Promise<T>,
  auditEntries: (mutationResult: T) => AuditEntryInput[],
): Promise<T> {
  if (transactionsSupported === false) {
    const result = await mutation(undefined);
    for (const entry of auditEntries(result)) {
      await recordAuditEntry(entry);
    }
    return result;
  }
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await mutation(session);
      for (const entry of auditEntries(result)) {
        await recordAuditEntry(entry, session);
      }
    });
    transactionsSupported = true;
    return result;
  } catch (err) {
    if (isTransactionUnsupportedError(err)) {
      transactionsSupported = false;
      const result = await mutation(undefined);
      for (const entry of auditEntries(result)) {
        await recordAuditEntry(entry);
      }
      return result;
    }
    throw err;
  } finally {
    await session.endSession();
  }
}
