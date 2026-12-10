import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { ROOM_ATTRIBUTE_KEYS } from 'shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';

// Phase 5 behavior suite (T047/T048): plan upload geometry extraction,
// marker placement/nudge, Clarification 3 marker preservation across plan
// revisions, versioned document hub immutability, and per-entity file
// authorization for superseded versions.

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

// 4x2 PNG header geometry is asserted via the SVG viewBox instead; this PNG
// only needs real magic bytes + a valid IHDR (2x2).
const PNG_2X2 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const SVG_PLAN = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800"><rect width="1200" height="800" fill="#fff"/></svg>',
  'utf8',
);

// Page 1 is portrait with /Rotate 90 (normalized viewport swaps to
// landscape); page 2 is natively landscape.
const PDF_TWO_PAGES = Buffer.from(
  `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 90 >>
endobj
4 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] >>
endobj
trailer
<< /Root 1 0 R >>
`,
  'latin1',
);

const DWG_BYTES = Buffer.concat([
  Buffer.from('AC1015', 'latin1'),
  Buffer.alloc(64, 0),
]);

function fullAttributes(): Record<string, { state: string }> {
  const attributes: Record<string, { state: string }> = {};
  for (const key of ROOM_ATTRIBUTE_KEYS) attributes[key] = { state: 'unknown' };
  return attributes;
}

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let inspectorToken: string;
let executiveToken: string;
let buildingId: string;
let floorId: string;
let spaceId: string;
let equipmentId: string;
let pointId: string;
let planId: string;
let planV1FileId: string;
let customMarkerId: string;
let documentId: string;
let documentV1FileId: string;

async function login(username: string): Promise<string> {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ identifier: username, password: 'Plans@12345' })
    .expect(200);
  return response.body.token as string;
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-plans-test'));
  const { createApp } = await import('../src/app.js');
  const { UserModel } = await import('../src/models/user.model.js');
  const { BuildingModel } = await import('../src/models/building.model.js');
  const { FloorModel } = await import('../src/models/floor.model.js');
  const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
  const { VendorModel } = await import('../src/models/vendor.model.js');
  const { SpaceModel } = await import('../src/models/space.model.js');
  const { EquipmentItemModel } = await import('../src/models/equipment-item.model.js');
  const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
  const { ObstacleModel } = await import('../src/models/obstacle.model.js');
  app = createApp();

  const passwordHash = await bcrypt.hash('Plans@12345', 10);
  const makeUser = (username: string, role: string) =>
    UserModel.create({
      username,
      email: `${username}@mansnu.edu.eg`,
      passwordHash,
      fullNameAr: `مستخدم ${username}`,
      titleAr: 'مهندس',
      role,
      isActive: true,
      mustChangePassword: false,
    });
  const admin = await makeUser('plansadmin', 'admin');
  const inspector = await makeUser('plansinspector', 'inspector');
  await makeUser('plansexecutive', 'executive');

  const building = await BuildingModel.create({
    code: 'G',
    nameAr: 'مبنى الطب',
    nameEn: 'Medicine',
    facultyAr: 'كلية الطب',
    buildingType: 'academic',
    status: 'handed_over',
    totalFloors: 3,
    fiberConnectivity: 'dual_path',
    mdfCount: 1,
  });
  buildingId = building._id.toString();
  const floor = await FloorModel.create({
    buildingId: building._id,
    level: 'ground',
    labelAr: 'الدور الأرضي',
    sortOrder: 1,
  });
  floorId = floor._id.toString();
  const system = await SystemCategoryModel.create({
    code: 'CCTV',
    nameAr: 'كاميرات المراقبة',
    shortToken: 'CCTV',
    domainGroup: 'low_current',
    showInProgressMatrix: true,
    isActive: true,
  });
  const vendor = await VendorModel.create({
    code: 'TELETECH',
    name: 'Teletech',
    assignedSystemCodes: ['CCTV'],
    contactEngineerName: 'مهندس المقاول',
    phone: '01000000000',
    email: 'vendor@example.com',
    isActive: true,
  });

  const space = await SpaceModel.create({
    buildingId: building._id,
    floorId: floor._id,
    code: 'G101',
    rawCode: 'G101',
    nameAr: 'قاعة محاضرات',
    spaceType: 'lecture_hall',
    studentCapacity: 60,
    areaSqm: 90,
    attributes: fullAttributes(),
    peripheralsSummary: {
      labPcCount: 0,
      officePcCount: 0,
      zeroThinClientCount: 0,
      printerBwCount: 0,
      printerColorCount: 0,
      copierCount: 0,
      scannerCount: 0,
    },
  });
  spaceId = space._id.toString();

  const equipment = await EquipmentItemModel.create({
    seedKey: 'test-cam-001',
    itemCode: 'CAM-G-001',
    mohesrCategory: 'av_security',
    buildingId: building._id,
    floorId: floor._id,
    spaceId: space._id,
    systemId: system._id,
    description: 'كاميرا قبة داخلية',
    quantity: 1,
    proposedDeliveryDate: null,
    currentExpectedDate: null,
    warrantyOrLicenseExpiry: null,
    status: 'operating',
    responsibleVendorId: vendor._id,
    notes: '',
  });
  equipmentId = equipment._id.toString();

  const point = await HandoverPointModel.create({
    code: 'HP-G-CCTV-001',
    buildingId: building._id,
    floorId: floor._id,
    spaceId: space._id,
    systemId: system._id,
    titleAr: 'نقطة كاميرا المدخل',
    descriptionAr: '',
    assignedInspectorId: inspector._id,
    responsibleVendorId: vendor._id,
    status: 'blocked',
    revision: 1,
  });
  pointId = point._id.toString();

  await ObstacleModel.create([
    {
      code: 'OBS-2026-9001',
      handoverPointId: point._id,
      buildingId: building._id,
      systemId: system._id,
      categoryAr: 'نقص كابلات',
      descriptionAr: 'كابل الكاميرا غير ممدود',
      severity: 'high',
      status: 'open',
      responsibleVendorId: vendor._id,
      reportedById: inspector._id,
      reportedAt: new Date(),
      targetDeadline: new Date(Date.now() + 7 * 86_400_000),
    },
    {
      code: 'OBS-2026-9002',
      handoverPointId: point._id,
      buildingId: building._id,
      systemId: system._id,
      categoryAr: 'عدم اكتمال برمجة',
      descriptionAr: 'تمت البرمجة وأُغلق المعوق',
      severity: 'low',
      status: 'closed',
      responsibleVendorId: vendor._id,
      reportedById: inspector._id,
      reportedAt: new Date(),
      targetDeadline: new Date(),
      closedAt: new Date(),
    },
  ]);
  void admin;

  adminToken = await login('plansadmin');
  inspectorToken = await login('plansinspector');
  executiveToken = await login('plansexecutive');
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('floor plan uploads (T047)', () => {
  it('extracts PNG geometry on upload and writes an audit entry', async () => {
    const response = await request(app)
      .post('/api/floor-plans')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .field('scope', 'floor')
      .field('titleAr', 'مخطط الدور الأرضي — مبنى G')
      .field('buildingId', buildingId)
      .field('floorId', floorId)
      .attach('file', PNG_1X1, 'g-ground.png')
      .expect(201);
    expect(response.body.fileKind).toBe('image');
    expect(response.body.pageCount).toBe(1);
    expect(response.body.pageDimensions).toEqual([
      { pageNumber: 1, widthPx: 1, heightPx: 1, rotationDeg: 0 },
    ]);
    expect(response.body.currentVersion).toBe(1);
    expect(response.body.versions).toHaveLength(1);
    expect(response.body.markers).toEqual([]);
    planId = response.body.id as string;
    planV1FileId = response.body.fileId as string;

    const { AuditEntryModel } = await import('../src/models/audit-entry.model.js');
    const entries = await AuditEntryModel.find({ entityType: 'floor_plan', entityId: planId });
    expect(entries.map((entry) => entry.actionAr)).toContain('رفع مخطط جديد');
  });

  it('extracts per-page PDF geometry with rotation normalization', async () => {
    const response = await request(app)
      .post('/api/floor-plans')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('scope', 'floor')
      .field('titleAr', 'مخطط PDF تجريبي')
      .field('buildingId', buildingId)
      .attach('file', PDF_TWO_PAGES, 'plan.pdf')
      .expect(201);
    expect(response.body.fileKind).toBe('pdf');
    expect(response.body.pageCount).toBe(2);
    expect(response.body.pageDimensions).toEqual([
      { pageNumber: 1, widthPx: 842, heightPx: 595, rotationDeg: 90 },
      { pageNumber: 2, widthPx: 842, heightPx: 595, rotationDeg: 0 },
    ]);
  });

  it('reads SVG plan dimensions from the viewBox', async () => {
    const response = await request(app)
      .post('/api/floor-plans')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('scope', 'campus')
      .field('titleAr', 'مخطط الحرم الجامعي')
      .attach('file', SVG_PLAN, 'campus.svg')
      .expect(201);
    expect(response.body.pageDimensions).toEqual([
      { pageNumber: 1, widthPx: 1200, heightPx: 800, rotationDeg: 0 },
    ]);
  });

  it('rejects non-plan file types and executive uploads', async () => {
    await request(app)
      .post('/api/floor-plans')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('scope', 'floor')
      .field('titleAr', 'ملف غير صالح')
      .attach('file', Buffer.from('not a plan at all'), 'notes.txt')
      .expect(422);
    await request(app)
      .post('/api/floor-plans')
      .set('Authorization', `Bearer ${executiveToken}`)
      .field('scope', 'floor')
      .field('titleAr', 'مخطط تنفيذي')
      .attach('file', PNG_1X1, 'exec.png')
      .expect(403);
  });
});

describe('plan markers (T047)', () => {
  it('places space, equipment, and handover markers and aggregates live status', async () => {
    await request(app)
      .patch(`/api/floor-plans/${planId}/markers`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({
        updates: [
          { kind: 'space', id: spaceId, pageNumber: 1, xPercent: 10, yPercent: 20 },
          { kind: 'equipment', id: equipmentId, pageNumber: 1, xPercent: 30, yPercent: 40 },
          { kind: 'handover_point', id: pointId, pageNumber: 1, xPercent: 50, yPercent: 60 },
        ],
      })
      .expect(200);

    const detail = await request(app)
      .get(`/api/floor-plans/${planId}`)
      .set('Authorization', `Bearer ${executiveToken}`)
      .expect(200);
    expect(detail.body.markers).toHaveLength(3);
    const pointMarker = detail.body.markers.find(
      (marker: { kind: string }) => marker.kind === 'handover_point',
    );
    expect(pointMarker).toMatchObject({
      code: 'HP-G-CCTV-001',
      status: 'blocked',
      systemShortToken: 'CCTV',
      activeObstacleCount: 1,
      xPercent: 50,
      yPercent: 60,
    });
    const spaceMarker = detail.body.markers.find(
      (marker: { kind: string }) => marker.kind === 'space',
    );
    expect(spaceMarker).toMatchObject({ code: 'G101', xPercent: 10, yPercent: 20 });
  });

  it('adds, nudges, and deletes a custom marker', async () => {
    const created = await request(app)
      .post(`/api/floor-plans/${planId}/markers`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({ labelAr: 'لوحة التوزيع', pageNumber: 1, xPercent: 5, yPercent: 5 })
      .expect(201);
    customMarkerId = created.body.markerId as string;
    expect(customMarkerId).toBeTruthy();

    const nudged = await request(app)
      .patch(`/api/floor-plans/${planId}/markers`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        updates: [
          { kind: 'custom', id: customMarkerId, pageNumber: 1, xPercent: 7.5, yPercent: 8.5 },
          { kind: 'handover_point', id: pointId, pageNumber: 1, xPercent: 55, yPercent: 65 },
        ],
      })
      .expect(200);
    const custom = nudged.body.markers.find(
      (marker: { kind: string }) => marker.kind === 'custom',
    );
    expect(custom).toMatchObject({ labelAr: 'لوحة التوزيع', xPercent: 7.5, yPercent: 8.5 });

    const afterDelete = await request(app)
      .delete(`/api/floor-plans/${planId}/markers/${customMarkerId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(
      afterDelete.body.markers.some((marker: { kind: string }) => marker.kind === 'custom'),
    ).toBe(false);
  });

  it('rejects markers beyond the plan page count and unknown entities', async () => {
    await request(app)
      .patch(`/api/floor-plans/${planId}/markers`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        updates: [{ kind: 'space', id: spaceId, pageNumber: 9, xPercent: 1, yPercent: 1 }],
      })
      .expect(422);
    await request(app)
      .patch(`/api/floor-plans/${planId}/markers`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        updates: [
          {
            kind: 'space',
            id: new mongoose.Types.ObjectId().toString(),
            pageNumber: 1,
            xPercent: 1,
            yPercent: 1,
          },
        ],
      })
      .expect(404);
  });

  it('refuses to move a handover-point marker on a Final-Handover locked scope (R2-018)', async () => {
    const { HandoverPlanModel } = await import('../src/models/handover-plan.model.js');
    const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
    const before = await HandoverPointModel.findById(pointId).lean();
    const lockingPlan = await HandoverPlanModel.create({
      buildingId: before!.buildingId,
      systemId: before!.systemId,
      targetStartDate: new Date(),
      targetEndDate: new Date(),
      plannedPointCount: 1,
      approvalStatus: 'approved',
      approvedAt: new Date(),
    });
    try {
      const blocked = await request(app)
        .patch(`/api/floor-plans/${planId}/markers`)
        .set('Authorization', `Bearer ${inspectorToken}`)
        .send({
          updates: [
            { kind: 'handover_point', id: pointId, pageNumber: 1, xPercent: 80, yPercent: 80 },
          ],
        })
        .expect(409);
      expect(blocked.body.error.code).toBe('CONFLICT');
      const after = await HandoverPointModel.findById(pointId).lean();
      expect(after?.mapMarker?.xPercent).toBe(before?.mapMarker?.xPercent);
      expect(after?.mapMarker?.yPercent).toBe(before?.mapMarker?.yPercent);

      // The lock is scoped to handover points: ordinary space markers can move.
      await request(app)
        .patch(`/api/floor-plans/${planId}/markers`)
        .set('Authorization', `Bearer ${inspectorToken}`)
        .send({
          updates: [{ kind: 'space', id: spaceId, pageNumber: 1, xPercent: 81, yPercent: 82 }],
        })
        .expect(200);
    } finally {
      await HandoverPlanModel.deleteOne({ _id: lockingPlan._id });
    }
  });
});

describe('plan revisions (T047, Clarification 3)', () => {
  it('preserves every marker across a v1 → v2 revision and keeps v1 downloadable', async () => {
    const before = await request(app)
      .get(`/api/floor-plans/${planId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const markersBefore = before.body.markers;

    const revised = await request(app)
      .post(`/api/floor-plans/${planId}/versions`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .field('notes', 'تعديل مسار الكابلات')
      .attach('file', PNG_2X2, 'g-ground-v2.png')
      .expect(201);
    expect(revised.body.currentVersion).toBe(2);
    expect(revised.body.versions).toHaveLength(2);
    expect(revised.body.fileId).not.toBe(planV1FileId);
    expect(revised.body.markers).toEqual(markersBefore);

    // The superseded v1 file remains downloadable by a non-admin through the
    // per-entity authorization (versions[] lookup), not just the current one.
    await request(app)
      .get(`/api/files/${planV1FileId}`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .expect(200)
      .expect('Content-Type', /image\/png/);
  });
});

describe('engineering documents hub (T048)', () => {
  it('creates a v1 document with a derived badge and rejects duplicate codes', async () => {
    const response = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('code', 'DOC-TEST-001')
      .field('titleAr', 'مخططات As-Built — كاميرات مبنى G')
      .field('docType', 'as_built')
      .field('buildingId', buildingId)
      .attach('file', PDF_TWO_PAGES, 'asbuilt.pdf')
      .expect(201);
    expect(response.body.fileBadge).toBe('PDF');
    expect(response.body.currentVersion).toBe(1);
    expect(response.body.buildingNameAr).toBe('مبنى الطب');
    documentId = response.body.id as string;
    documentV1FileId = response.body.currentFileId as string;

    await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('code', 'DOC-TEST-001')
      .field('titleAr', 'مستند مكرر')
      .field('docType', 'as_built')
      .attach('file', PDF_TWO_PAGES, 'dup.pdf')
      .expect(409);
  });

  it('increments versions, preserves history, and keeps v1 downloadable', async () => {
    const revised = await request(app)
      .post(`/api/documents/${documentId}/versions`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .field('changeNote', 'اعتماد النسخة المحدثة')
      .attach('file', PDF_TWO_PAGES, 'asbuilt-v2.pdf')
      .expect(201);
    expect(revised.body.currentVersion).toBe(2);
    expect(revised.body.versions).toHaveLength(2);
    expect(revised.body.versions[0].fileId).toBe(documentV1FileId);
    expect(revised.body.versions[1].changeNote).toBe('اعتماد النسخة المحدثة');

    await request(app)
      .get(`/api/files/${documentV1FileId}`)
      .set('Authorization', `Bearer ${executiveToken}`)
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
    await request(app).get(`/api/files/${documentV1FileId}`).expect(401);
  });

  it('accepts DWG uploads with the CAD badge and filters the hub list', async () => {
    const dwg = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .field('titleAr', 'رسم CAD — الدور الأرضي')
      .field('docType', 'cad_dwg')
      .field('buildingId', buildingId)
      .attach('file', DWG_BYTES, 'floor.dwg')
      .expect(201);
    expect(dwg.body.fileBadge).toBe('DWG');
    expect(dwg.body.code).toMatch(/^DOC-/);

    const filtered = await request(app)
      .get('/api/documents')
      .query({ docType: 'as_built', search: 'DOC-TEST' })
      .set('Authorization', `Bearer ${executiveToken}`)
      .expect(200);
    expect(filtered.body).toHaveLength(1);
    expect(filtered.body[0].code).toBe('DOC-TEST-001');

    await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${executiveToken}`)
      .field('titleAr', 'مستند تنفيذي')
      .field('docType', 'license')
      .attach('file', PDF_TWO_PAGES, 'exec.pdf')
      .expect(403);
  });
});
