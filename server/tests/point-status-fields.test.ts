import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Doctor-requested changes (2026-12-10):
//  1. Manual point-status edit from the edit modal — admin or the assigned
//     inspector only, audited, revision-bumping, auto-closing active
//     obstacles when set to passed, rejected on locked points.
//  2. The three status dimensions (حالة الاستلام / الجاهزية / حالة التشغيل)
//     as first-class fields, lazily backfilled from the legacy description
//     text on read and parsed on Excel import — never losing free text.

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let inspectorToken: string;
let otherInspectorToken: string;
let executiveToken: string;
let inspectorId: string;
let buildingId: string;
let systemId: string;
let vendorId: string;

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function login(username: string): Promise<string> {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ identifier: username, password: 'Status@123' })
    .expect(200);
  return response.body.token as string;
}

async function createPoint(
  code: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const response = await request(app)
    .post('/api/handover-points')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      code,
      buildingId,
      systemId,
      titleAr: `نقطة ${code}`,
      descriptionAr: 'نقطة فحص للاختبار',
      assignedInspectorId: inspectorId,
      responsibleVendorId: vendorId,
      ...overrides,
    })
    .expect(201);
  return response.body.point.id as string;
}

async function getPoint(pointId: string) {
  const response = await request(app)
    .get(`/api/handover-points/${pointId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);
  return response.body.point;
}

function patchPoint(pointId: string, token: string, body: Record<string, unknown>) {
  return request(app)
    .patch(`/api/handover-points/${pointId}`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
}

/** Insert a point directly in Mongo, simulating pre-existing production data. */
async function insertLegacyPoint(code: string, descriptionAr: string): Promise<string> {
  const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
  const point = await HandoverPointModel.create({
    code,
    buildingId,
    systemId,
    titleAr: `نقطة ${code}`,
    descriptionAr,
    assignedInspectorId: inspectorId,
    responsibleVendorId: vendorId,
    status: 'blocked',
    revision: 3,
  });
  return point._id.toString();
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-point-status-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();

  const { UserModel } = await import('../src/models/user.model.js');
  const { BuildingModel } = await import('../src/models/building.model.js');
  const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
  const { VendorModel } = await import('../src/models/vendor.model.js');

  const passwordHash = await bcrypt.hash('Status@123', 10);
  const [, inspector] = await UserModel.create([
    { username: 'ps-admin', email: 'ps-admin@mansnu.edu.eg', passwordHash, fullNameAr: 'مدير النظام', titleAr: 'مدير', role: 'admin', isActive: true },
    { username: 'ps-inspector', email: 'ps-inspector@mansnu.edu.eg', passwordHash, fullNameAr: 'المهندس المعيّن', titleAr: 'مهندس فحص', role: 'inspector', isActive: true },
    { username: 'ps-inspector-2', email: 'ps-inspector-2@mansnu.edu.eg', passwordHash, fullNameAr: 'مهندس آخر', titleAr: 'مهندس فحص', role: 'inspector', isActive: true },
    { username: 'ps-executive', email: 'ps-executive@mansnu.edu.eg', passwordHash, fullNameAr: 'قيادة الجامعة', titleAr: 'رئيس الجامعة', role: 'executive', isActive: true },
  ]);
  inspectorId = inspector._id.toString();
  adminToken = await login('ps-admin');
  inspectorToken = await login('ps-inspector');
  otherInspectorToken = await login('ps-inspector-2');
  executiveToken = await login('ps-executive');

  const building = await BuildingModel.create({
    code: 'A', nameAr: 'مبنى الصيدلة', nameEn: 'Pharmacy', facultyAr: 'الصيدلة',
    isOutdoorZone: false, fiberConnectivity: 'dual_path', mdfCount: 1, sortOrder: 1,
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

describe('manual point-status edit (doctor request 1)', () => {
  it('admin changes status manually: audited, revision bumped, blocked without obstacle allowed', async () => {
    const pointId = await createPoint('HP-PS-001');
    const response = await patchPoint(pointId, adminToken, { status: 'blocked' }).expect(200);
    expect(response.body.point.status).toBe('blocked');
    expect(response.body.point.revision).toBe(2);
    expect(response.body.point.activeObstacles).toHaveLength(0);

    const { AuditEntryModel } = await import('../src/models/audit-entry.model.js');
    const entries = await AuditEntryModel.find({
      entityType: 'handover_point',
      entityId: pointId,
    }).sort({ createdAt: 1 });
    const manual = entries.find((entry) => entry.actionAr.includes('يدوياً'));
    expect(manual).toBeDefined();
    expect(manual!.actionAr).toContain('لم يُفحص بعد');
    expect(manual!.actionAr).toContain('معوق');
    expect(manual!.previousState).toMatchObject({ status: 'pending' });
    expect(manual!.newState).toMatchObject({ status: 'blocked', manualStatusChange: true });
  });

  it('assigned inspector may change status; other inspector and executive may not', async () => {
    const pointId = await createPoint('HP-PS-002');
    await patchPoint(pointId, otherInspectorToken, { status: 'passed' }).expect(403);
    await patchPoint(pointId, executiveToken, { status: 'passed' }).expect(403);
    expect((await getPoint(pointId)).status).toBe('pending');

    const response = await patchPoint(pointId, inspectorToken, { status: 'not_testable' }).expect(200);
    expect(response.body.point.status).toBe('not_testable');
    expect(response.body.point.revision).toBe(2);
  });

  it('assigned inspector still cannot edit content fields', async () => {
    const pointId = await createPoint('HP-PS-003');
    await patchPoint(pointId, inspectorToken, { titleAr: 'عنوان من المهندس' }).expect(403);
    await patchPoint(pointId, inspectorToken, { handoverStatus: 'final_received' }).expect(403);
  });

  it('setting passed auto-closes active obstacles with the manual-override note', async () => {
    const pointId = await createPoint('HP-PS-004');
    // Create a real obstacle through a blocked inspection with photo.
    const clientOperationId = randomUUID();
    const clientPhotoId = randomUUID();
    await request(app)
      .post('/api/inspections/photos')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .field('clientPhotoId', clientPhotoId)
      .field('clientOperationId', clientOperationId)
      .attach('file', PNG_BYTES, 'evidence.png')
      .expect(201);
    const sync = await request(app)
      .post('/api/inspections/sync')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({
        operations: [
          {
            operationType: 'inspection',
            clientOperationId,
            handoverPointId: pointId,
            baseRevision: 1,
            result: 'blocked',
            clientPhotoIds: [clientPhotoId],
            capturedAt: new Date().toISOString(),
            obstacle: {
              categoryAr: 'نقص كابلات',
              descriptionAr: 'الكابل غير موصّل',
              severity: 'high',
              responsibleVendorId: vendorId,
              targetDeadline: '2026-12-20',
            },
          },
        ],
      })
      .expect(200);
    expect(sync.body.results[0].pointStatus).toBe('blocked');
    const blocked = await getPoint(pointId);
    expect(blocked.activeObstacles).toHaveLength(1);
    const obstacleId = blocked.activeObstacles[0].id as string;

    const response = await patchPoint(pointId, adminToken, { status: 'passed' }).expect(200);
    expect(response.body.point.status).toBe('passed');
    expect(response.body.point.activeObstacles).toHaveLength(0);

    const { ObstacleModel } = await import('../src/models/obstacle.model.js');
    const obstacle = await ObstacleModel.findById(obstacleId);
    expect(obstacle!.status).toBe('closed');
    expect(obstacle!.closedAt).not.toBeNull();
    expect(obstacle!.resolutionNotes).toContain('أُغلق بتعديل يدوي للحالة');
  });

  it('locked (final-approved) points reject manual status changes with 409', async () => {
    // Separate scope so approving it does not lock the other tests.
    const { BuildingModel } = await import('../src/models/building.model.js');
    const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
    const building2 = await BuildingModel.create({
      code: 'D', nameAr: 'معامل الجامعة', nameEn: 'Labs', facultyAr: 'الجامعة',
      isOutdoorZone: false, fiberConnectivity: 'single_path', mdfCount: 1, sortOrder: 4,
    });
    const system2 = await SystemCategoryModel.create({
      code: 'ACS', nameAr: 'التحكم في الدخول', shortToken: 'ACS',
      domainGroup: 'low_current', isActive: true,
    });
    const pointId = await createPoint('HP-PS-LOCKED', {
      buildingId: building2._id.toString(),
      systemId: system2._id.toString(),
    });
    const plan = await request(app)
      .post('/api/handover-plans')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        buildingId: building2._id.toString(),
        systemId: system2._id.toString(),
        targetStartDate: '2026-09-01',
        targetEndDate: '2026-12-31',
        plannedPointCount: 1,
        leadInspectorId: inspectorId,
      })
      .expect(201);
    await request(app)
      .post(`/api/handover-plans/${plan.body.plan.id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ exceptionNotes: 'اعتماد نهائي للاختبار' })
      .expect(201);

    await patchPoint(pointId, adminToken, { status: 'passed' }).expect(409);
    await patchPoint(pointId, inspectorToken, { status: 'passed' }).expect(409);
    expect((await getPoint(pointId)).status).toBe('pending');
  });
});

describe('three status dimension fields (doctor request 2)', () => {
  it('backfills legacy description text on read, strips the segment, persists', async () => {
    const pointId = await insertLegacyPoint(
      'HP-PS-101',
      'حالة الاستلام: استلام مبدئي | الجاهزية: جاهز | حالة التشغيل: يعمل جزئياً',
    );
    const point = await getPoint(pointId);
    expect(point.handoverStatus).toBe('preliminary_received');
    expect(point.readinessStatus).toBe('ready');
    expect(point.operationStatus).toBe('partially_operating');
    expect(point.descriptionAr).toBe('');
    // Representation change only: revision is untouched.
    expect(point.revision).toBe(3);

    const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
    const stored = await HandoverPointModel.findById(pointId).lean();
    expect(stored!.handoverStatus).toBe('preliminary_received');
    expect(stored!.descriptionAr).toBe('');
  });

  it('keeps surrounding notes when backfilling from the list endpoint', async () => {
    const pointId = await insertLegacyPoint(
      'HP-PS-102',
      'بانتظار توريد الشاشات. حالة الاستلام: لم يتم الاستلام | الجاهزية: غير جاهز | حالة التشغيل: لا يعمل',
    );
    const list = await request(app)
      .get(`/api/handover-points?buildingId=${buildingId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const item = (list.body.points as Array<Record<string, unknown>>).find(
      (point) => point.id === pointId,
    );
    expect(item).toBeDefined();
    expect(item!.handoverStatus).toBe('not_received');
    expect(item!.readinessStatus).toBe('not_ready');
    expect(item!.operationStatus).toBe('not_operating');
    expect(item!.descriptionAr).toContain('بانتظار توريد الشاشات');
  });

  it('leaves the description untouched when a value is unrecognized', async () => {
    const description = 'حالة الاستلام: استلام مبدئي | الجاهزية: ممتازة | حالة التشغيل: يعمل جزئياً';
    const pointId = await insertLegacyPoint('HP-PS-103', description);
    const point = await getPoint(pointId);
    expect(point.handoverStatus).toBeNull();
    expect(point.readinessStatus).toBeNull();
    expect(point.operationStatus).toBeNull();
    expect(point.descriptionAr).toBe(description);
  });

  it('admin edits the three fields via PATCH; filters match them', async () => {
    const pointId = await createPoint('HP-PS-104');
    const response = await patchPoint(pointId, adminToken, {
      handoverStatus: 'final_received',
      readinessStatus: 'partially_ready',
      operationStatus: 'operating_efficiently',
    }).expect(200);
    expect(response.body.point.handoverStatus).toBe('final_received');
    expect(response.body.point.readinessStatus).toBe('partially_ready');
    expect(response.body.point.operationStatus).toBe('operating_efficiently');

    const filtered = await request(app)
      .get('/api/handover-points?handoverStatus=final_received&operationStatus=operating_efficiently')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const codes = (filtered.body.points as Array<{ code: string }>).map((point) => point.code);
    expect(codes).toContain('HP-PS-104');
    expect(codes).not.toContain('HP-PS-101');

    const none = await request(app)
      .get('/api/handover-points?readinessStatus=ready&operationStatus=not_operating')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const noneCodes = (none.body.points as Array<{ code: string }>).map((point) => point.code);
    expect(noneCodes).not.toContain('HP-PS-104');
  });

  it('dimension filters also match legacy points on first read (backfill before filter)', async () => {
    await insertLegacyPoint(
      'HP-PS-105',
      'حالة الاستلام: استلام نهائي | الجاهزية: جاهز | حالة التشغيل: يعمل بكفاءة',
    );
    const filtered = await request(app)
      .get('/api/handover-points?handoverStatus=final_received&readinessStatus=ready')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const codes = (filtered.body.points as Array<{ code: string }>).map((point) => point.code);
    expect(codes).toContain('HP-PS-105');
  });

  it('Excel import parses the segment into the fields', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('points');
    sheet.addRow(['code', 'titleAr', 'buildingCode', 'systemCode', 'descriptionAr']);
    sheet.addRow([
      'HP-PS-106',
      'نقطة مستوردة',
      'A',
      'CCTV',
      'حالة الاستلام: لم يتم الاستلام | الجاهزية: جاهز | حالة التشغيل: يعمل جزئياً',
    ]);
    const buffer = Buffer.from((await workbook.xlsx.writeBuffer()) as unknown as Uint8Array);
    const response = await request(app)
      .post('/api/handover-points/import-excel')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', buffer, 'points.xlsx')
      .expect(200);
    expect(response.body.result.createdCount).toBe(1);

    const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
    const stored = await HandoverPointModel.findOne({ code: 'HP-PS-106' }).lean();
    expect(stored!.handoverStatus).toBe('not_received');
    expect(stored!.readinessStatus).toBe('ready');
    expect(stored!.operationStatus).toBe('partially_operating');
    expect(stored!.descriptionAr).toBe('');
  });
});
