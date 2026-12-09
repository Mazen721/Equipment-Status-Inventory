import { describe, expect, it } from 'vitest';
import type { OfflinePhotoBlobRow } from '../src/offline/db.js';
import {
  MAX_PHOTO_UPLOAD_ATTEMPTS,
  uploadPhotoBatch,
} from '../src/offline/use-offline-sync.js';

function photo(
  clientPhotoId: string,
  overrides: Partial<OfflinePhotoBlobRow> = {},
): OfflinePhotoBlobRow {
  return {
    clientPhotoId,
    clientOperationId: 'op-1',
    fileName: 'evidence.png',
    mimeType: 'image/png',
    sizeBytes: 1,
    blob: new Blob(['x']),
    uploadState: 'pending',
    ...overrides,
  };
}

interface UpdateCall {
  id: string;
  changes: Partial<OfflinePhotoBlobRow>;
}

function recordingStore(): { updates: UpdateCall[]; update: (id: string, changes: Partial<OfflinePhotoBlobRow>) => Promise<void> } {
  const updates: UpdateCall[] = [];
  return {
    updates,
    update: async (id, changes) => {
      updates.push({ id, changes });
    },
  };
}

describe('offline photo upload isolation (BUG-010)', () => {
  it('a failing photo never blocks the photos behind it', async () => {
    const store = recordingStore();
    const outcome = await uploadPhotoBatch(
      [photo('bad'), photo('good'), photo('already-failed', { uploadState: 'failed' })],
      async (candidate) => {
        if (candidate.clientPhotoId === 'bad') throw new Error('network down');
        return `file-${candidate.clientPhotoId}`;
      },
      store,
    );

    expect(outcome).toEqual({ uploaded: 1, failed: 2, exhausted: 0 });
    expect(
      store.updates.find(
        (call) => call.id === 'good' && call.changes.uploadState === 'uploaded',
      )?.changes.serverFileId,
    ).toBe('file-good');
    const bad = store.updates.filter((call) => call.id === 'bad').at(-1)?.changes;
    expect(bad?.uploadState).toBe('error');
    expect(bad?.uploadAttempts).toBe(1);
    expect(bad?.lastError).toBe('network down');
    expect(store.updates.some((call) => call.id === 'already-failed')).toBe(false);
  });

  it('parks a photo in the terminal failed state after the bounded retry limit', async () => {
    const store = recordingStore();
    const outcome = await uploadPhotoBatch(
      [photo('retry', { uploadAttempts: MAX_PHOTO_UPLOAD_ATTEMPTS - 1 })],
      async () => {
        throw new Error('still offline');
      },
      store,
    );

    expect(outcome).toEqual({ uploaded: 0, failed: 1, exhausted: 1 });
    const last = store.updates.filter((call) => call.id === 'retry').at(-1)?.changes;
    expect(last?.uploadState).toBe('failed');
    expect(last?.uploadAttempts).toBe(MAX_PHOTO_UPLOAD_ATTEMPTS);
  });

  it('skips photos that already exhausted their attempts', async () => {
    const store = recordingStore();
    const outcome = await uploadPhotoBatch(
      [photo('spent', { uploadAttempts: MAX_PHOTO_UPLOAD_ATTEMPTS })],
      async () => 'never-called',
      store,
    );
    expect(outcome).toEqual({ uploaded: 0, failed: 1, exhausted: 0 });
    expect(store.updates).toHaveLength(0);
  });
});
