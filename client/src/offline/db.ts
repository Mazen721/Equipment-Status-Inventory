import Dexie, { type Table } from 'dexie';

// IndexedDB offline store (data-model.md §3): three tables only — the
// assigned-points cache, the pending-inspection queue and the photo blobs.
// The whole database is wiped on logout so another user on the same device
// never inherits queued inspections or cached points (FR-024).

export type OfflineOperationType = 'inspection' | 'obstacle_retest';
export type OfflineSyncState = 'queued' | 'uploading_photos' | 'syncing' | 'awaiting_photos' | 'error';
export type PhotoUploadState = 'pending' | 'uploading' | 'uploaded' | 'error' | 'failed';

// Cached HandoverPointDTO + display labels for the «فحصي» list (data-model §3).
export interface AssignedPointCacheRow {
  id: string;
  /** Real point code (HP-…) — stored so the offline list never shows raw ids. */
  code?: string;
  buildingId: string;
  floorId: string;
  spaceId: string;
  systemId: string;
  buildingNameAr: string;
  floorLabelAr: string;
  spaceCode: string;
  systemShortToken: string;
  titleAr: string;
  status: string;
  revision: number;
  linkedObstacles?: unknown[];
  cachedAt: string;
}

export interface OfflineInspectionQueueRow {
  clientOperationId: string;
  operationType: OfflineOperationType;
  handoverPointId: string;
  targetObstacleId?: string;
  baseRevision: number;
  result: string;
  notes?: string;
  obstaclePayload?: unknown;
  resolutionNotes?: string;
  photoClientIds: string[];
  capturedAt: string;
  syncState: OfflineSyncState;
  lastError?: string;
}

export interface OfflinePhotoBlobRow {
  clientPhotoId: string;
  clientOperationId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  uploadState: PhotoUploadState;
  /** Bounded retry counter; the blob is marked `failed` at the limit. */
  uploadAttempts?: number;
  serverFileId?: string;
  lastError?: string;
}

class OfflineDatabase extends Dexie {
  assignedPointsCache!: Table<AssignedPointCacheRow, string>;
  offlineInspectionQueue!: Table<OfflineInspectionQueueRow, string>;
  offlinePhotoBlobs!: Table<OfflinePhotoBlobRow, string>;

  constructor() {
    super('mnu-low-current-offline');
    this.version(1).stores({
      assignedPointsCache: 'id, buildingId, systemId, status',
      offlineInspectionQueue: 'clientOperationId, operationType, handoverPointId, syncState, capturedAt',
      offlinePhotoBlobs: 'clientPhotoId, clientOperationId, uploadState',
    });
  }
}

export const offlineDb = new OfflineDatabase();

export async function wipeOfflineDatabase(): Promise<void> {
  await offlineDb.delete();
  await offlineDb.open();
}
