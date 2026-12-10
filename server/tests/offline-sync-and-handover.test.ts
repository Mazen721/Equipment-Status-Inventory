import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runOrphanPhotoSweepJob } from '../src/jobs/scheduler.js';
import { resolveStoredFilePath } from '../src/middleware/upload.js';
import { StoredFileModel } from '../src/models/stored-file.model.js';

// T070 — the piece of the offline-sync lifecycle the Phase 7 suite does not
// exercise: the 24h orphan-photo sweep. A chunked photo uploaded for an
// inspection that never arrives stays an orphan candidate; the scheduler
// deletes record + bytes only after 24 hours, and never touches a photo
// that a sync has linked. (Sync outcomes, conflicts, re-tests, closure and
// the approval snapshot live in handover-sync.test.ts / reports.test.ts.)

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const HOUR_MS = 60 * 60 * 1000;

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let inspectorToken: string;
let inspectorId: string;
let buildingId: string;
let systemId: string;
let vendorId: string;

async function login(username: string): Promise<string> {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ identifier: username, password: 'Sweep@12345' })
    .expect(200);
  return response.body.token as string;
}

async function uploadOrphanPhoto(clientPhotoId: string): Promise<string> {
  const response = await request(app)
    .post('/api/inspections/photos')
    .set('Authorization', `Bearer ${inspectorToken}`)
    .field('clientPhotoId', clientPhotoId)
    .field('clientOperationId', randomUUID())
    .attach('file', PNG_BYTES, 'evidence.png')
    .expect(201);
  return response.body.fileId as string;
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-orphan-sweep-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();

  const { UserModel } = await import('../src/models/user.model.js');
  const { BuildingModel } = await import('../src/models/building.model.js');
  const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
  const { VendorModel } = await import('../src/models/vendor.model.js');

  const passwordHash = await bcrypt.hash('Sweep@12345', 10);
  const [admin, inspector] = await UserModel.create([
    { username: 'sw-admin', email: 'sw-admin@mansnu.edu.eg', passwordHash, fullNameAr: 'مدير الكنس', titleAr: 'مدير النظام', role: 'admin', isActive: true },
    { username: 'sw-inspector', email: 'sw-inspector@mansnu.edu.eg', passwordHash, fullNameAr: 'مهندس الكنس', titleAr: 'مهندس فحص', role: 'inspector', isActive: true },
  ]);
  void admin;
  inspectorId = inspector._id.toString();
  adminToken = await login('sw-admin');
  inspectorToken = await login('sw-inspector');

  const building = await BuildingModel.create({
    code: 'G', nameAr: 'مبنى الطب', nameEn: 'Medicine', facultyAr: 'الطب',
    isOutdoorZone: false, fiberConnectivity: 'dual_path', mdfCount: 1, sortOrder: 7,
  });
  buildingId = building._id.toString();
  const system = await SystemCategoryModel.create({
    code: 'CCTV', nameAr: 'كاميرات المراقبة', shortToken: 'CCTV',
    domainGroup: 'low_current', isActive: true,
  });
  systemId = system._id.toString();
  const vendor = await VendorModel.create({
    code: 'TELETECH', name: 'Teletech', assignedSystemCodes: ['CCTV'],
    contactEngineerName: 'مهندس المقاول', phone: '01000000000', email: 'vendor@example.com', isActive: true,
  });
  vendorId = vendor._id.toString();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('orphan photo sweep (T070)', () => {
  it('keeps an unlinked photo inside 24h, then deletes record + bytes after it', async () => {
    const clientPhotoId = randomUUID();
    const fileId = await uploadOrphanPhoto(clientPhotoId);
    const stored = await StoredFileModel.findOne({ fileId });
    if (stored == null) throw new Error('uploaded photo was not stored');
    expect(stored.isOrphanCandidate).toBe(true);
    const diskPath = resolveStoredFilePath(stored);
    expect(existsSync(diskPath)).toBe(true);

    const uploadedAt = stored.createdAt.getTime();
    expect(await runOrphanPhotoSweepJob(new Date(uploadedAt + 1 * HOUR_MS))).toBe(0);
    expect(await StoredFileModel.findOne({ fileId })).not.toBeNull();
    expect(existsSync(diskPath)).toBe(true);

    expect(await runOrphanPhotoSweepJob(new Date(uploadedAt + 25 * HOUR_MS))).toBe(1);
    expect(await StoredFileModel.findOne({ fileId })).toBeNull();
    expect(existsSync(diskPath)).toBe(false);
    await request(app)
      .get(`/api/files/${fileId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
  });

  it('sweeps only the aged orphan when a fresh one sits next to it', async () => {
    const agedId = await uploadOrphanPhoto(randomUUID());
    const freshId = await uploadOrphanPhoto(randomUUID());
    // Age the record through the raw driver: Mongoose treats createdAt as
    // immutable, so a model update would silently keep the upload time.
    await StoredFileModel.collection.updateOne(
      { fileId: agedId },
      { $set: { createdAt: new Date(Date.now() - 30 * HOUR_MS) } },
    );
    expect(await runOrphanPhotoSweepJob(new Date())).toBe(1);
    expect(await StoredFileModel.findOne({ fileId: agedId })).toBeNull();
    expect(await StoredFileModel.findOne({ fileId: freshId })).not.toBeNull();
  });

  it('never sweeps a photo that a sync linked, however old it is', async () => {
    const pointResponse = await request(app)
      .post('/api/handover-points')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'HP-SW-001',
        buildingId,
        systemId,
        titleAr: 'نقطة اختبار الكنس',
        descriptionAr: 'صورة مرتبطة لا تُكنس أبداً',
        assignedInspectorId: inspectorId,
        responsibleVendorId: vendorId,
      })
      .expect(201);
    const pointId = pointResponse.body.point.id as string;

    const clientPhotoId = randomUUID();
    const clientOperationId = randomUUID();
    const uploaded = await request(app)
      .post('/api/inspections/photos')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .field('clientPhotoId', clientPhotoId)
      .field('clientOperationId', clientOperationId)
      .attach('file', PNG_BYTES, 'evidence.png')
      .expect(201);
    const fileId = uploaded.body.fileId as string;

    const syncResponse = await request(app)
      .post('/api/inspections/sync')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({
        operations: [
          {
            operationType: 'inspection',
            clientOperationId,
            handoverPointId: pointId,
            baseRevision: pointResponse.body.point.revision ?? 1,
            result: 'blocked',
            clientPhotoIds: [clientPhotoId],
            capturedAt: new Date().toISOString(),
            obstacle: {
              categoryAr: 'عطل جهاز',
              descriptionAr: 'الكاميرا لا تعمل',
              severity: 'high',
              responsibleVendorId: vendorId,
              targetDeadline: '2026-12-20',
            },
          },
        ],
      })
      .expect(200);
    expect(syncResponse.body.results[0].outcome).toBe('applied');

    const linked = await StoredFileModel.findOne({ fileId });
    if (linked == null) throw new Error('linked photo missing');
    expect(linked.isOrphanCandidate).toBe(false);
    expect(linked.linkedEntityId).not.toBeNull();

    // Age the linked photo far beyond the sweep horizon: it must survive.
    await StoredFileModel.collection.updateOne(
      { fileId },
      { $set: { createdAt: new Date(Date.now() - 72 * HOUR_MS) } },
    );
    expect(await runOrphanPhotoSweepJob(new Date())).toBe(0);
    await request(app)
      .get(`/api/files/${fileId}`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .expect(200);
  });

  it('keeps the record and bytes when a sync links the photo mid-sweep (R2-008 race)', async () => {
    const clientPhotoId = randomUUID();
    const fileId = await uploadOrphanPhoto(clientPhotoId);
    await StoredFileModel.collection.updateOne(
      { fileId },
      { $set: { createdAt: new Date(Date.now() - 30 * HOUR_MS) } },
    );
    const aged = await StoredFileModel.findOne({ fileId });
    if (aged == null) throw new Error('aged orphan missing');
    const diskPath = resolveStoredFilePath(aged);
    expect(existsSync(diskPath)).toBe(true);

    // Deterministically simulate the race: the sweep has already snapshotted
    // the candidate, and a sync links it immediately before the conditional
    // delete executes. The old unconditional delete removed record + bytes.
    const originalFindOneAndDelete = StoredFileModel.findOneAndDelete.bind(StoredFileModel);
    let raced = false;
    const spy = vi
      .spyOn(StoredFileModel, 'findOneAndDelete')
      .mockImplementation((async (filter: { _id?: unknown }, options?: unknown) => {
        if (!raced) {
          raced = true;
          await StoredFileModel.collection.updateOne(
            { _id: filter._id },
            {
              $set: {
                isOrphanCandidate: false,
                linkedEntityType: 'inspection',
                linkedEntityId: 'inspection:race',
              },
            },
          );
        }
        return originalFindOneAndDelete(filter as never, options as never);
      }) as unknown as typeof StoredFileModel.findOneAndDelete);
    let swept = -1;
    try {
      swept = await runOrphanPhotoSweepJob(new Date());
    } finally {
      spy.mockRestore();
    }

    expect(raced).toBe(true);
    expect(swept).toBe(0);
    const survivor = await StoredFileModel.findOne({ fileId });
    expect(survivor).not.toBeNull();
    expect(survivor?.isOrphanCandidate).toBe(false);
    expect(survivor?.linkedEntityId).toBe('inspection:race');
    expect(existsSync(diskPath)).toBe(true);
  });

  it('recovers a queued inspection after the sweep purges its photo (client re-upload path)', async () => {
    const pointResponse = await request(app)
      .post('/api/handover-points')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'HP-SW-002',
        buildingId,
        systemId,
        titleAr: 'نقطة استرجاع بعد الكنس',
        descriptionAr: 'صورة كُنسَت ثم أُعيد رفعها',
        assignedInspectorId: inspectorId,
        responsibleVendorId: vendorId,
      })
      .expect(201);
    const pointId = pointResponse.body.point.id as string;
    const baseRevision = (pointResponse.body.point.revision as number) ?? 1;

    const clientPhotoId = randomUUID();
    const clientOperationId = randomUUID();
    const firstUpload = await request(app)
      .post('/api/inspections/photos')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .field('clientPhotoId', clientPhotoId)
      .field('clientOperationId', clientOperationId)
      .attach('file', PNG_BYTES, 'evidence.png')
      .expect(201);
    const sweptFileId = firstUpload.body.fileId as string;

    // Simulate the device being closed past the 24h horizon.
    await StoredFileModel.collection.updateOne(
      { fileId: sweptFileId },
      { $set: { createdAt: new Date(Date.now() - 30 * HOUR_MS) } },
    );
    expect(await runOrphanPhotoSweepJob(new Date())).toBeGreaterThanOrEqual(1);
    expect(await StoredFileModel.findOne({ fileId: sweptFileId })).toBeNull();

    // The client recovery pass re-arms the blob and re-uploads the same
    // clientPhotoId; the server must register a fresh fileId.
    const reUpload = await request(app)
      .post('/api/inspections/photos')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .field('clientPhotoId', clientPhotoId)
      .field('clientOperationId', clientOperationId)
      .attach('file', PNG_BYTES, 'evidence.png')
      .expect(201);
    expect(reUpload.body.fileId).not.toBe(sweptFileId);

    const syncResponse = await request(app)
      .post('/api/inspections/sync')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({
        operations: [
          {
            operationType: 'inspection',
            clientOperationId,
            handoverPointId: pointId,
            baseRevision,
            result: 'blocked',
            clientPhotoIds: [clientPhotoId],
            capturedAt: new Date().toISOString(),
            obstacle: {
              categoryAr: 'عطل جهاز',
              descriptionAr: 'الكاميرا لا تعمل',
              severity: 'high',
              responsibleVendorId: vendorId,
              targetDeadline: '2026-12-20',
            },
          },
        ],
      })
      .expect(200);
    expect(syncResponse.body.results[0].outcome).toBe('applied');

    const linked = await StoredFileModel.findOne({ clientPhotoId });
    expect(linked?.fileId).toBe(reUpload.body.fileId);
    expect(linked?.isOrphanCandidate).toBe(false);
    expect(linked?.linkedEntityId).not.toBeNull();
  });
});
