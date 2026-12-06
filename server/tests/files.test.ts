import { promises as fs } from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { ulid } from 'ulid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';

const UPLOAD_DIR = '/tmp/mnu-test-uploads';

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let inspectorToken: string;
let planFileId: string;
let svgFileId: string;
let archivedFileId: string;

async function login(username: string, password: string): Promise<string> {
  const response = await request(app).post('/api/auth/login').send({ identifier: username, password }).expect(200);
  return response.body.token as string;
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-files-test'));
  const { createApp } = await import('../src/app.js');
  const { UserModel } = await import('../src/models/user.model.js');
  const { StoredFileModel } = await import('../src/models/stored-file.model.js');
  const { BuildingModel } = await import('../src/models/building.model.js');
  const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
  const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
  const { InspectionRecordModel } = await import('../src/models/inspection-record.model.js');
  app = createApp();

  const passwordHash = await bcrypt.hash('Files@12345', 10);
  const admin = await UserModel.create({
    username: 'filesadmin', email: 'filesadmin@mansnu.edu.eg', passwordHash,
    fullNameAr: 'مدير الملفات', titleAr: 'مدير', role: 'admin', isActive: true, mustChangePassword: false,
  });
  const inspector = await UserModel.create({
    username: 'filesinspector', email: 'filesinspector@mansnu.edu.eg', passwordHash,
    fullNameAr: 'مفتش الملفات', titleAr: 'مفتش', role: 'inspector', isActive: true, mustChangePassword: false,
  });

  const building = await BuildingModel.create({
    code: 'TST', nameAr: 'مبنى الاختبار', nameEn: 'Test', facultyAr: 'كلية الهندسة', buildingType: 'academic',
    status: 'handed_over', totalFloors: 1, fiberConnectivity: 'not_connected', mdfCount: 0,
  });
  const system = await SystemCategoryModel.create({
    code: 'CCTV', nameAr: 'كاميرات المراقبة', shortToken: 'CCTV', domainGroup: 'low_current',
    showInProgressMatrix: true, isActive: true,
  });
  const archivedPoint = await HandoverPointModel.create({
    code: 'HP-TST-001', buildingId: building._id, systemId: system._id,
    titleAr: 'نقطة مؤرشفة', status: 'passed', revision: 1, isArchived: true, archivedAt: new Date(),
  });
  const record = await InspectionRecordModel.create({
    clientOperationId: ulid(), handoverPointId: archivedPoint._id, baseRevision: 1,
    inspectorId: inspector._id, inspectionType: 'initial_or_followup', result: 'passed',
    capturedAt: new Date(), syncedAt: new Date(), syncOutcome: 'applied',
  });

  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  const writeStored = async (spec: {
    name: string;
    content: string;
    mimeType: string;
    category: string;
    uploadedById: string;
    linkedEntityType?: string;
    linkedEntityId?: string;
  }): Promise<string> => {
    const fileId = ulid();
    await fs.writeFile(path.join(UPLOAD_DIR, spec.name), spec.content, 'utf8');
    await StoredFileModel.create({
      fileId,
      originalName: spec.name,
      storageRelativePath: spec.name,
      mimeType: spec.mimeType,
      sizeBytes: Buffer.byteLength(spec.content),
      sha256: 'a'.repeat(64),
      uploadedById: spec.uploadedById,
      category: spec.category,
      linkedEntityType: spec.linkedEntityType ?? null,
      linkedEntityId: spec.linkedEntityId ?? null,
      isOrphanCandidate: false,
    });
    return fileId;
  };

  planFileId = await writeStored({
    name: 'test-plan.pdf', content: '%PDF-1.4 test', mimeType: 'application/pdf',
    category: 'floor_plan', uploadedById: admin._id.toString(),
  });
  svgFileId = await writeStored({
    name: 'test-plan.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', mimeType: 'image/svg+xml',
    category: 'floor_plan', uploadedById: admin._id.toString(),
  });
  archivedFileId = await writeStored({
    name: 'test-archived-evidence.jpg', content: 'jpeg-bytes', mimeType: 'image/jpeg',
    category: 'inspection_photo', uploadedById: inspector._id.toString(),
    linkedEntityType: 'inspection', linkedEntityId: record._id.toString(),
  });

  adminToken = await login('filesadmin', 'Files@12345');
  inspectorToken = await login('filesinspector', 'Files@12345');
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('file serving hardening (T027)', () => {
  it('serves a floor plan to any authenticated user', async () => {
    await request(app)
      .get(`/api/files/${planFileId}`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
  });

  it('serves SVG only as an attachment with nosniff', async () => {
    const response = await request(app)
      .get(`/api/files/${svgFileId}`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .expect(200);
    expect(response.headers['content-disposition']).toContain('attachment');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('rejects files of archived entities for non-admins but serves them to admins', async () => {
    await request(app)
      .get(`/api/files/${archivedFileId}`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .expect(403);
    await request(app)
      .get(`/api/files/${archivedFileId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  it('returns 404 for an unknown fileId and 401 without a token', async () => {
    await request(app)
      .get(`/api/files/${ulid()}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
    await request(app).get(`/api/files/${planFileId}`).expect(401);
  });

  it('records a file_download audit entry for every download', async () => {
    const { AuditEntryModel } = await import('../src/models/audit-entry.model.js');
    const entries = await AuditEntryModel.find({ entityType: 'file_download' }).lean();
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.some((entry) => entry.entityId === planFileId)).toBe(true);
  });
});
