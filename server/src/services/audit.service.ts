import mongoose, { type ClientSession } from 'mongoose';
import type { UserRole } from 'shared';
import {
  AuditEntryModel,
  type AuditEntityType,
  type AuditTone,
} from '../models/audit-entry.model.js';
import {
  AuditOutboxModel,
  type AuditOutboxEntry,
  type AuditOutboxStatus,
} from '../models/audit-outbox.model.js';

// Append-only Audit Timeline (data-model.md §2.11). Mutations and their audit
// entries commit together inside a MongoDB transaction on replica sets. On
// standalone dev/test instances transactions are unavailable, so R2-020 records
// the audit intent in a persisted outbox BEFORE the mutation, writes the audit
// entries afterwards, and only then marks the outbox dispatched. A crash or an
// audit-write failure leaves a pending row that `drainAuditOutbox` retries.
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

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Writes the entries an outbox row still owes to AuditEntry, then marks it
 * dispatched. Idempotent: already-dispatched rows are ignored and entries whose
 * index is below `dispatchedCount` are skipped.
 */
export async function dispatchAuditOutbox(outboxId: string): Promise<boolean> {
  const outbox = await AuditOutboxModel.findById(outboxId);
  if (outbox == null || outbox.status === 'dispatched') return false;
  const entries = outbox.entries as AuditEntryInput[];
  if (entries.length === 0) return false;
  try {
    for (let index = outbox.dispatchedCount; index < entries.length; index += 1) {
      await recordAuditEntry(entries[index]!);
      await AuditOutboxModel.updateOne(
        { _id: outbox._id },
        { $set: { dispatchedCount: index + 1 } },
      );
    }
    await AuditOutboxModel.updateOne(
      { _id: outbox._id },
      { $set: { status: 'dispatched', dispatchedAt: new Date(), lastError: null } },
    );
    return true;
  } catch (err) {
    await AuditOutboxModel.updateOne(
      { _id: outbox._id },
      { $inc: { attempts: 1 }, $set: { lastError: errorMessage(err) } },
    );
    throw err;
  }
}

export interface AuditOutboxDrainResult {
  dispatched: number;
  failed: number;
  remainingPending: number;
}

/**
 * Retry helper for the audit outbox (scheduled + callable from tests/ops).
 * Empty pending rows are skipped: they represent an interrupted mutation and
 * carry no audit content to reconstruct.
 */
export async function drainAuditOutbox(limit = 100): Promise<AuditOutboxDrainResult> {
  const pending = await AuditOutboxModel.find({ status: 'pending' })
    .sort({ createdAt: 1 })
    .limit(limit);
  let dispatched = 0;
  let failed = 0;
  for (const outbox of pending) {
    if ((outbox.entries as AuditEntryInput[]).length === 0) continue;
    try {
      if (await dispatchAuditOutbox(outbox._id.toString())) dispatched += 1;
    } catch (err) {
      failed += 1;
      console.error(`[audit] outbox ${outbox._id.toString()} retry failed:`, err);
    }
  }
  const remainingPending = await AuditOutboxModel.countDocuments({ status: 'pending' });
  return { dispatched, failed, remainingPending };
}

/**
 * Standalone fallback: persist intent before the mutation, then dispatch the
 * concrete entries. Audit failures no longer roll back or fail the already
 * committed mutation — they leave a durable pending outbox row instead.
 */
async function runWithOutbox<T>(
  mutation: (session: ClientSession | undefined) => Promise<T>,
  auditEntries: (mutationResult: T) => AuditEntryInput[],
): Promise<T> {
  const outbox = await AuditOutboxModel.create({
    status: 'pending' satisfies AuditOutboxStatus,
    entries: [],
    dispatchedCount: 0,
    attempts: 0,
    lastError: null,
    dispatchedAt: null,
  });
  let result: T;
  try {
    result = await mutation(undefined);
  } catch (err) {
    // The mutation did not commit, so there is nothing to audit.
    await AuditOutboxModel.deleteOne({ _id: outbox._id });
    throw err;
  }
  let entries: AuditEntryInput[];
  try {
    entries = auditEntries(result);
    await AuditOutboxModel.updateOne(
      { _id: outbox._id },
      { $set: { entries: entries as AuditOutboxEntry[] } },
    );
  } catch (err) {
    await AuditOutboxModel.updateOne(
      { _id: outbox._id },
      { $set: { lastError: errorMessage(err) } },
    );
    console.error('[audit] failed to build audit entries for a committed mutation:', err);
    return result;
  }
  try {
    await dispatchAuditOutbox(outbox._id.toString());
  } catch (err) {
    // Durable intent survives; drainAuditOutbox retries it later.
    console.error(`[audit] outbox ${outbox._id.toString()} left pending:`, err);
  }
  return result;
}

/**
 * Runs `mutation` and writes its audit entries atomically where MongoDB
 * supports transactions; on standalone instances it uses the persisted audit
 * outbox described above.
 */
export async function runAudited<T>(
  mutation: (session: ClientSession | undefined) => Promise<T>,
  auditEntries: (mutationResult: T) => AuditEntryInput[],
): Promise<T> {
  if (transactionsSupported === false) {
    return runWithOutbox(mutation, auditEntries);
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
      return runWithOutbox(mutation, auditEntries);
    }
    throw err;
  } finally {
    await session.endSession();
  }
}
