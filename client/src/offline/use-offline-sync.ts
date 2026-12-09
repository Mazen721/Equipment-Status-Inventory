import { useCallback, useEffect, useRef, useState } from 'react';
import type { SyncOperation, SyncOperationResult } from 'shared';
import { apiPost, apiPostForm } from '../lib/api-client.js';
import {
  offlineDb,
  type OfflineInspectionQueueRow,
  type OfflinePhotoBlobRow,
} from './db.js';

// Foreground offline sync (T059, SC-003, research.md §5): iOS Safari has no
// Background Sync, so draining is triggered by `online`, `visibilitychange`
// and window `focus` while the app is open — and the banner says exactly
// that («افتح التطبيق لإتمام المزامنة»). Photos upload first (chunked,
// keyed by clientPhotoId + clientOperationId), then the queue drains in
// sequential batches of at most 50 operations.

export type ToastTone = 'success' | 'danger' | 'standard';

export interface OfflineToast {
  id: number;
  messageAr: string;
  tone: ToastTone;
}

type ToastListener = (toast: OfflineToast) => void;
const toastListeners = new Set<ToastListener>();
let toastSequence = 0;

export function pushOfflineToast(messageAr: string, tone: ToastTone): void {
  toastSequence += 1;
  const toast: OfflineToast = { id: toastSequence, messageAr, tone };
  for (const listener of toastListeners) listener(toast);
}

export function subscribeOfflineToasts(listener: ToastListener): () => void {
  toastListeners.add(listener);
  return () => {
    toastListeners.delete(listener);
  };
}

export const OFFLINE_QUEUE_CHANGED_EVENT = 'mnu-offline-queue-changed';

export function announceQueueChanged(): void {
  window.dispatchEvent(new Event(OFFLINE_QUEUE_CHANGED_EVENT));
}

export interface EnqueueInspectionInput {
  operationType: 'inspection' | 'obstacle_retest';
  handoverPointId: string;
  targetObstacleId?: string;
  baseRevision: number;
  result: string;
  notes?: string;
  resolutionNotes?: string;
  obstaclePayload?: unknown;
  photos: { clientPhotoId: string; file: File }[];
}

/** Persists one captured operation + its photo blobs into the Dexie outbox. */
export async function enqueueOfflineOperation(input: EnqueueInspectionInput): Promise<string> {
  const clientOperationId = crypto.randomUUID();
  const photoRows: OfflinePhotoBlobRow[] = input.photos.map(({ clientPhotoId, file }) => ({
    clientPhotoId,
    clientOperationId,
    fileName: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    blob: file,
    uploadState: 'pending',
  }));
  const queueRow: OfflineInspectionQueueRow = {
    clientOperationId,
    operationType: input.operationType,
    handoverPointId: input.handoverPointId,
    targetObstacleId: input.targetObstacleId,
    baseRevision: input.baseRevision,
    result: input.result,
    notes: input.notes,
    obstaclePayload: input.obstaclePayload,
    resolutionNotes: input.resolutionNotes,
    photoClientIds: input.photos.map((photo) => photo.clientPhotoId),
    capturedAt: new Date().toISOString(),
    syncState: 'queued',
  };
  await offlineDb.transaction('rw', offlineDb.offlinePhotoBlobs, offlineDb.offlineInspectionQueue, async () => {
    if (photoRows.length > 0) await offlineDb.offlinePhotoBlobs.bulkAdd(photoRows);
    await offlineDb.offlineInspectionQueue.add(queueRow);
  });
  announceQueueChanged();
  return clientOperationId;
}

function toSyncOperation(row: OfflineInspectionQueueRow): SyncOperation {
  return {
    operationType: row.operationType,
    clientOperationId: row.clientOperationId,
    handoverPointId: row.handoverPointId,
    targetObstacleId: row.targetObstacleId,
    baseRevision: row.baseRevision,
    result: row.result as SyncOperation['result'],
    notes: row.notes,
    resolutionNotes: row.resolutionNotes,
    obstacle: row.obstaclePayload as SyncOperation['obstacle'],
    clientPhotoIds: row.photoClientIds,
    capturedAt: new Date(row.capturedAt),
  };
}

let drainInFlight = false;

/** Bounded retries per photo before it is parked in the terminal `failed` state. */
export const MAX_PHOTO_UPLOAD_ATTEMPTS = 5;

export interface PhotoUploadOutcome {
  uploaded: number;
  failed: number;
  /** Photos that reached the retry limit during THIS pass. */
  exhausted: number;
}

interface PhotoBlobStore {
  update(clientPhotoId: string, changes: Partial<OfflinePhotoBlobRow>): Promise<unknown>;
}

/**
 * Uploads a batch of photos one by one, isolating failures: a photo that keeps
 * failing is recorded with its attempt count and the loop moves on, so one bad
 * blob never blocks the rest of the outbox (head-of-line blocking). The caller
 * receives the same error state and can surface it; nothing is thrown here.
 */
export async function uploadPhotoBatch(
  pending: readonly OfflinePhotoBlobRow[],
  uploadOne: (photo: OfflinePhotoBlobRow) => Promise<string>,
  store: PhotoBlobStore,
  maxAttempts: number = MAX_PHOTO_UPLOAD_ATTEMPTS,
): Promise<PhotoUploadOutcome> {
  let uploaded = 0;
  let failed = 0;
  let exhausted = 0;
  for (const photo of pending) {
    const attempts = photo.uploadAttempts ?? 0;
    if (photo.uploadState === 'failed' || attempts >= maxAttempts) {
      failed += 1;
      continue;
    }
    await store.update(photo.clientPhotoId, { uploadState: 'uploading' });
    try {
      const fileId = await uploadOne(photo);
      await store.update(photo.clientPhotoId, {
        uploadState: 'uploaded',
        serverFileId: fileId,
        uploadAttempts: attempts + 1,
        lastError: undefined,
      });
      uploaded += 1;
    } catch (err) {
      const nextAttempts = attempts + 1;
      const isExhausted = nextAttempts >= maxAttempts;
      await store.update(photo.clientPhotoId, {
        uploadState: isExhausted ? 'failed' : 'error',
        uploadAttempts: nextAttempts,
        lastError: err instanceof Error ? err.message : 'فشل رفع الصورة',
      });
      failed += 1;
      if (isExhausted) exhausted += 1;
    }
  }
  return { uploaded, failed, exhausted };
}

async function uploadPendingPhotos(): Promise<PhotoUploadOutcome> {
  const pending = await offlineDb.offlinePhotoBlobs
    .where('uploadState')
    .anyOf('pending', 'error')
    .toArray();
  return uploadPhotoBatch(
    pending,
    async (photo) => {
      const formData = new FormData();
      formData.append('clientPhotoId', photo.clientPhotoId);
      formData.append('clientOperationId', photo.clientOperationId);
      formData.append('file', photo.blob, photo.fileName);
      const response = await apiPostForm<{ fileId: string }>('/inspections/photos', formData);
      return response.fileId;
    },
    offlineDb.offlinePhotoBlobs,
  );
}

const COMPLETED_OUTCOMES: ReadonlySet<SyncOperationResult['outcome']> = new Set([
  'applied',
  'duplicate_noop',
  'conflict_preserved_blocked',
  'conflict_review_created',
  'rejected_locked',
]);

/**
 * Drains the outbox once: photos first, then sequential ≤50-op batches.
 * Returns true when the queue is fully drained.
 */
export async function drainOfflineQueue(): Promise<boolean> {
  if (drainInFlight || !navigator.onLine) return false;
  drainInFlight = true;
  try {
    const initialUpload = await uploadPendingPhotos();
    if (initialUpload.exhausted > 0) {
      pushOfflineToast(
        `${initialUpload.exhausted} صورة تعذر رفعها بعد عدة محاولات — تحقق من الاتصال`,
        'danger',
      );
    }
    // Bounded recovery pass: photos purged by the 24h orphan sweep are
    // re-armed once, re-uploaded, and the same batch is retried immediately.
    let photoRecoveryAttempted = false;
    for (;;) {
      const queued = await offlineDb.offlineInspectionQueue
        .orderBy('capturedAt')
        .limit(50)
        .toArray();
      if (queued.length === 0) return true;
      const response = await apiPost<{ results: SyncOperationResult[] }>('/inspections/sync', {
        operations: queued.map(toSyncOperation),
      });
      const resultByOperationId = new Map(
        response.results.map((result) => [result.clientOperationId, result]),
      );
      let appliedCount = 0;
      let conflictCount = 0;
      let lockedCount = 0;
      let waitingCount = 0;
      let resetPhotoCount = 0;
      for (const row of queued) {
        const result = resultByOperationId.get(row.clientOperationId);
        if (result == null) continue;
        if (result.outcome === 'awaiting_photos') {
          waitingCount += 1;
          await offlineDb.offlineInspectionQueue.update(row.clientOperationId, {
            syncState: 'awaiting_photos',
          });
          // The server may have swept the photo as a 24h orphan while the
          // device was closed. Re-arm the local blobs so the recovery pass
          // re-registers them (idempotent when the server still has them).
          if (row.photoClientIds.length > 0) {
            resetPhotoCount += await offlineDb.offlinePhotoBlobs
              .where('clientPhotoId')
              .anyOf(row.photoClientIds)
              .filter(
                (photo) =>
                  photo.uploadState !== 'failed' &&
                  (photo.uploadAttempts ?? 0) < MAX_PHOTO_UPLOAD_ATTEMPTS,
              )
              .modify((photo) => {
                photo.uploadState = 'pending';
                delete photo.serverFileId;
                photo.lastError = undefined;
              });
          }
          continue;
        }
        if (COMPLETED_OUTCOMES.has(result.outcome)) {
          if (result.outcome === 'applied' || result.outcome === 'duplicate_noop') appliedCount += 1;
          if (
            result.outcome === 'conflict_preserved_blocked' ||
            result.outcome === 'conflict_review_created'
          ) {
            conflictCount += 1;
          }
          if (result.outcome === 'rejected_locked') lockedCount += 1;
          await offlineDb.offlineInspectionQueue.delete(row.clientOperationId);
          await offlineDb.offlinePhotoBlobs
            .where('clientOperationId')
            .equals(row.clientOperationId)
            .delete();
        }
      }
      if (appliedCount > 0) {
        pushOfflineToast(`تمت مزامنة ${appliedCount} فحص بنجاح`, 'success');
      }
      if (conflictCount > 0) {
        pushOfflineToast(
          `${conflictCount} فحص فيه تعارض — راجع شاشة المعوقات لحسمه`,
          'danger',
        );
      }
      if (lockedCount > 0) {
        pushOfflineToast(
          `${lockedCount} فحص رُفض لأن النقطة مقفلة باعتماد نهائي`,
          'danger',
        );
      }
      // A batch that only waits for photos must not spin forever in one drain.
      if (waitingCount === queued.length) {
        if (resetPhotoCount > 0 && !photoRecoveryAttempted) {
          photoRecoveryAttempted = true;
          await uploadPendingPhotos();
          continue;
        }
        return false;
      }
      announceQueueChanged();
    }
  } catch {
    // Network or authorization failure: rows stay queued for the next
    // foreground trigger; the banner keeps showing the exact pending count.
    return false;
  } finally {
    drainInFlight = false;
    announceQueueChanged();
  }
}

export interface OfflineSyncState {
  isOnline: boolean;
  pendingCount: number;
  isSyncing: boolean;
  syncNow: () => void;
}

export function useOfflineSync(): OfflineSyncState {
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [pendingCount, setPendingCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const mountedRef = useRef(true);

  const refreshPendingCount = useCallback(async () => {
    const count = await offlineDb.offlineInspectionQueue.count();
    if (mountedRef.current) setPendingCount(count);
  }, []);

  const syncNow = useCallback(() => {
    setIsSyncing(true);
    void drainOfflineQueue().finally(() => {
      if (mountedRef.current) setIsSyncing(false);
      void refreshPendingCount();
    });
  }, [refreshPendingCount]);

  useEffect(() => {
    mountedRef.current = true;
    void refreshPendingCount();
    syncNow();
    const handleOnline = () => {
      setIsOnline(true);
      syncNow();
    };
    const handleOffline = () => setIsOnline(false);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') syncNow();
    };
    const handleFocus = () => syncNow();
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', handleFocus);
    window.addEventListener(OFFLINE_QUEUE_CHANGED_EVENT, refreshPendingCount);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener(OFFLINE_QUEUE_CHANGED_EVENT, refreshPendingCount);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshPendingCount, syncNow]);

  return { isOnline, pendingCount, isSyncing, syncNow };
}
