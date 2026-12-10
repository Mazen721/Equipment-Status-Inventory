import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ROOM_ATTRIBUTE_KEYS,
  type BuildingListItem,
  type RoomAttributeKey,
  type SpaceDetail,
  type SpaceImportResult,
  type SpacesRollupsResponse,
} from 'shared';

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let inspectorToken: string;
let executiveToken: string;
let buildingAId: string;
let buildingGId: string;
let spaceA101Id: string;
let spaceA102Id: string;
let spaceA103Id: string;

async function login(username: string): Promise<string> {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ identifier: username, password: 'Spaces@123' })
    .expect(200);
  return response.body.token as string;
}

function fullAttributes(
  overrides: Partial<Record<RoomAttributeKey, { state: string; quantity?: number }>>,
): Record<string, { state: string; quantity?: number }> {
  const attributes: Record<string, { state: string; quantity?: number }> = {};
  for (const key of ROOM_ATTRIBUTE_KEYS) attributes[key] = { state: 'unknown' };
  for (const [key, value] of Object.entries(overrides)) attributes[key] = value;
  return attributes;
}

const NO_PERIPHERALS = {
  labPcCount: 0,
  officePcCount: 0,
  zeroThinClientCount: 0,
  printerBwCount: 0,
  printerColorCount: 0,
  copierCount: 0,
  scannerCount: 0,
};

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-spaces-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();

  const { UserModel } = await import('../src/models/user.model.js');
  const { BuildingModel } = await import('../src/models/building.model.js');
  const { FloorModel } = await import('../src/models/floor.model.js');
  const { SpaceModel } = await import('../src/models/space.model.js');
  const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
  const { VendorModel } = await import('../src/models/vendor.model.js');
  const { HandoverPointModel } = await import('../src/models/handover-point.model.js');

  const passwordHash = await bcrypt.hash('Spaces@123', 10);
  const [inspector] = await UserModel.create([
    { username: 'sp-admin', email: 'sp-admin@mansnu.edu.eg', passwordHash, fullNameAr: 'مدير الفراغات', titleAr: 'مدير النظام', role: 'admin', isActive: true },
    { username: 'sp-inspector', email: 'sp-inspector@mansnu.edu.eg', passwordHash, fullNameAr: 'مهندس الفراغات', titleAr: 'مهندس فحص', role: 'inspector', isActive: true },
    { username: 'sp-executive', email: 'sp-executive@mansnu.edu.eg', passwordHash, fullNameAr: 'قيادة الفراغات', titleAr: 'رئيس الجامعة', role: 'executive', isActive: true },
  ]);

  const [buildingA, buildingG] = await BuildingModel.create([
    { code: 'A', nameAr: 'مبنى A', nameEn: 'Building A', facultyAr: 'كلية الصيدلة', mdfCount: 1, sortOrder: 1 },
    { code: 'G', nameAr: 'مبنى G', nameEn: 'Building G', facultyAr: 'كلية الطب البشري', mdfCount: 1, sortOrder: 7 },
    { code: 'X', nameAr: 'مبنى مؤرشف', nameEn: 'Archived', facultyAr: '—', sortOrder: 9, isArchived: true },
  ]);
  buildingAId = buildingA!._id.toString();
  buildingGId = buildingG!._id.toString();
  const [floorA, floorG] = await FloorModel.create([
    { buildingId: buildingA!._id, level: 'ground', labelAr: 'الأرضي', sortOrder: 0 },
    { buildingId: buildingG!._id, level: 'ground', labelAr: 'الأرضي', sortOrder: 0 },
  ]);

  const spaces = await SpaceModel.create([
    {
      buildingId: buildingA!._id, floorId: floorA!._id, code: 'A101', rawCode: 'A101',
      nameAr: 'قاعة A101', spaceType: 'classroom',
      attributes: fullAttributes({
        wifi: { state: 'not_installed' },
        electronicDoors: { state: 'installed_inactive' },
        interactiveScreen: { state: 'operating', quantity: 1 },
      }),
      peripheralsSummary: { ...NO_PERIPHERALS, labPcCount: 10, officePcCount: 2, zeroThinClientCount: 3 },
    },
    {
      buildingId: buildingA!._id, floorId: floorA!._id, code: 'A102', rawCode: 'A102',
      nameAr: 'قاعة A102', spaceType: 'classroom',
      attributes: fullAttributes({
        wifi: { state: 'unknown' },
        electronicDoors: { state: 'operating' },
        interactiveScreen: { state: 'not_installed' },
      }),
      peripheralsSummary: { ...NO_PERIPHERALS, labPcCount: 5 },
    },
    {
      buildingId: buildingA!._id, floorId: floorA!._id, code: 'A103', rawCode: 'A103',
      nameAr: 'قاعة A103', spaceType: 'classroom',
      attributes: fullAttributes({
        wifi: { state: 'operating' },
        electronicDoors: { state: 'installed_inactive' },
      }),
      peripheralsSummary: NO_PERIPHERALS,
    },
    {
      buildingId: buildingA!._id, floorId: floorA!._id, code: 'A104', rawCode: 'A104',
      nameAr: 'قاعة مؤرشفة', spaceType: 'classroom', isArchived: true,
      attributes: fullAttributes({
        wifi: { state: 'not_installed' },
        electronicDoors: { state: 'installed_inactive' },
      }),
      peripheralsSummary: { ...NO_PERIPHERALS, labPcCount: 99 },
    },
    {
      buildingId: buildingG!._id, floorId: floorG!._id, code: 'G201', rawCode: 'G201',
      nameAr: 'قاعة G201', spaceType: 'classroom',
      attributes: fullAttributes({
        wifi: { state: 'not_installed' },
        electronicDoors: { state: 'installed_inactive' },
      }),
      peripheralsSummary: NO_PERIPHERALS,
    },
    {
      buildingId: buildingG!._id, floorId: floorG!._id, code: 'G202', rawCode: 'G202',
      nameAr: 'قاعة G202', spaceType: 'classroom',
      attributes: fullAttributes({
        wifi: { state: 'unknown' },
        electronicDoors: { state: 'installed_inactive' },
      }),
      peripheralsSummary: NO_PERIPHERALS,
    },
  ]);
  spaceA101Id = spaces[0]!._id.toString();
  spaceA102Id = spaces[1]!._id.toString();
  spaceA103Id = spaces[2]!._id.toString();

  const [cctv] = await SystemCategoryModel.create([
    { code: 'CCTV', nameAr: 'كاميرات المراقبة', shortToken: 'CCTV', domainGroup: 'low_current', showInProgressMatrix: true },
  ]);
  const [teletech] = await VendorModel.create([
    { code: 'TELETECH', name: 'Teletech', assignedSystemCodes: ['CCTV'] },
  ]);
  await HandoverPointModel.create([
    {
      code: 'P-A101-1', buildingId: buildingA!._id, systemId: cctv!._id, spaceId: spaces[0]!._id,
      titleAr: 'كاميرا مدخل A101', descriptionAr: '', assignedInspectorId: inspector!._id,
      responsibleVendorId: teletech!._id, status: 'passed',
    },
    {
      code: 'P-A101-2', buildingId: buildingA!._id, systemId: cctv!._id, spaceId: spaces[0]!._id,
      titleAr: 'كاميرا خلفية A101', descriptionAr: '', assignedInspectorId: inspector!._id,
      responsibleVendorId: teletech!._id, status: 'pending',
    },
  ]);

  adminToken = await login('sp-admin');
  inspectorToken = await login('sp-inspector');
  executiveToken = await login('sp-executive');
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

function auth(token: string): [string, string] {
  return ['Authorization', `Bearer ${token}`];
}

describe('buildings endpoints (T042)', () => {
  it('lists buildings with floor counts, readiness rollups, and handover progress', async () => {
    const response = await request(app)
      .get('/api/buildings')
      .set(...auth(executiveToken))
      .expect(200);
    const buildings = response.body.buildings as BuildingListItem[];
    // The archived building X is hidden by default.
    expect(buildings.map((b) => b.code)).toEqual(['A', 'G']);
    const buildingA = buildings[0]!;
    expect(buildingA.floorCount).toBe(1);
    expect(buildingA.mdfCount).toBe(1);
    expect(buildingA.readiness).toEqual({
      totalSpaces: 3,
      smartClassroomsCount: 1,
      roomsWithInactiveElectronicDoors: 2,
      // A102's wifi is `unknown` — it must NOT count as lacking Wi-Fi, and
      // the archived A104 must not count at all.
      roomsLackingWifi: 1,
      labPcTotal: 15,
      officePcTotal: 2,
      zeroThinClientTotal: 3,
    });
    expect(buildingA.handoverProgress).toEqual({
      totalPoints: 2,
      passedPoints: 1,
      completionPercentage: 50,
    });
  });

  it('reveals archived buildings only to an admin who asks for them', async () => {
    const adminResponse = await request(app)
      .get('/api/buildings?includeArchived=true')
      .set(...auth(adminToken))
      .expect(200);
    expect((adminResponse.body.buildings as BuildingListItem[]).map((b) => b.code)).toEqual([
      'A',
      'G',
      'X',
    ]);
    const executiveResponse = await request(app)
      .get('/api/buildings?includeArchived=true')
      .set(...auth(executiveToken))
      .expect(200);
    expect((executiveResponse.body.buildings as BuildingListItem[]).map((b) => b.code)).toEqual([
      'A',
      'G',
    ]);
  });

  it('creates a building with default floors for admin only', async () => {
    await request(app)
      .post('/api/buildings')
      .set(...auth(inspectorToken))
      .send({ code: 'H', nameAr: 'مبنى H' })
      .expect(403);

    const created = await request(app)
      .post('/api/buildings')
      .set(...auth(adminToken))
      .send({ code: 'H', nameAr: 'مبنى H — الهندسة', floorLevels: ['ground', 'first'] })
      .expect(201);
    const floors = await request(app)
      .get(`/api/buildings/${created.body.building.id}/floors`)
      .set(...auth(adminToken))
      .expect(200);
    expect(floors.body.floors.map((f: { level: string }) => f.level)).toEqual(['ground', 'first']);

    const withDefaults = await request(app)
      .post('/api/buildings')
      .set(...auth(adminToken))
      .send({ code: 'I', nameAr: 'مبنى I' })
      .expect(201);
    const defaultFloors = await request(app)
      .get(`/api/buildings/${withDefaults.body.building.id}/floors`)
      .set(...auth(adminToken))
      .expect(200);
    expect(defaultFloors.body.floors).toHaveLength(7);

    await request(app)
      .post('/api/buildings')
      .set(...auth(adminToken))
      .send({ code: 'H', nameAr: 'مكرر' })
      .expect(409);

    await request(app)
      .post(`/api/buildings/${created.body.building.id}/floors`)
      .set(...auth(adminToken))
      .send({ level: 'ground' })
      .expect(409);
  });
});

describe('spaces rollups (T044)', () => {
  it('reconciles per-building and campus rollups with direct database counts', async () => {
    const { SpaceModel } = await import('../src/models/space.model.js');
    const response = await request(app)
      .get('/api/spaces/rollups')
      .set(...auth(adminToken))
      .expect(200);
    const rollups = response.body as SpacesRollupsResponse;

    const activeSpaces = await SpaceModel.find({ isArchived: false }).lean();
    const directCount = (predicate: (space: (typeof activeSpaces)[number]) => boolean) =>
      activeSpaces.filter(predicate).length;
    expect(rollups.campus.totalSpaces).toBe(activeSpaces.length);
    expect(rollups.campus.wifiMissingCount).toBe(
      directCount((s) => s.attributes.wifi.state === 'not_installed'),
    );
    expect(rollups.campus.wifiUnknownCount).toBe(
      directCount((s) => s.attributes.wifi.state === 'unknown'),
    );
    expect(rollups.campus.inactiveElectronicDoorsCount).toBe(
      directCount((s) => s.attributes.electronicDoors.state === 'installed_inactive'),
    );
    expect(rollups.campus.labPcTotal).toBe(
      activeSpaces.reduce((sum, s) => sum + s.peripheralsSummary.labPcCount, 0),
    );
    expect(rollups.campus.officePcTotal).toBe(
      activeSpaces.reduce((sum, s) => sum + s.peripheralsSummary.officePcCount, 0),
    );
    // Exact fixture expectations: unknown Wi-Fi cells are reported but are
    // never gaps, and the archived A104 (labPcCount 99) is excluded.
    expect(rollups.campus).toMatchObject({
      totalSpaces: 5,
      wifiMissingCount: 2,
      wifiUnknownCount: 2,
      inactiveElectronicDoorsCount: 4,
      labPcTotal: 15,
      officePcTotal: 2,
      zeroThinClientTotal: 3,
      smartClassroomsCount: 1,
      interactiveScreensTotal: 1,
    });
    const gapFor = (key: string) => rollups.campus.attributeGaps.find((g) => g.attributeKey === key);
    expect(gapFor('wifi')).toEqual({ attributeKey: 'wifi', missingCount: 2, inactiveCount: 0 });
    expect(gapFor('electronicDoors')).toEqual({
      attributeKey: 'electronicDoors',
      missingCount: 0,
      inactiveCount: 4,
    });
    expect(rollups.campus.attributeGaps).toHaveLength(ROOM_ATTRIBUTE_KEYS.length);

    const buildingG = rollups.buildings.find((b) => b.buildingCode === 'G')!;
    expect(buildingG).toMatchObject({
      totalSpaces: 2,
      wifiMissingCount: 1,
      wifiUnknownCount: 1,
      inactiveElectronicDoorsCount: 2,
    });
  });
});

describe('spaces list, detail, and edits (T044)', () => {
  it('filters spaces by building + attribute state (the Building G doors case)', async () => {
    const response = await request(app)
      .get(
        `/api/spaces?buildingId=${buildingGId}&attributeKey=electronicDoors&attributeState=installed_inactive`,
      )
      .set(...auth(executiveToken))
      .expect(200);
    expect(response.body.total).toBe(2);
    expect(response.body.spaces.map((s: { code: string }) => s.code)).toEqual(['G201', 'G202']);
  });

  it('returns the full room profile with linked handover points', async () => {
    const response = await request(app)
      .get(`/api/spaces/${spaceA101Id}`)
      .set(...auth(inspectorToken))
      .expect(200);
    const detail = response.body.space as SpaceDetail;
    expect(detail.code).toBe('A101');
    expect(detail.buildingCode).toBe('A');
    expect(detail.floorLabelAr).toBe('الأرضي');
    expect(detail.attributes.wifi.state).toBe('not_installed');
    expect(detail.linkedHandoverPoints.map((p) => p.code)).toEqual(['P-A101-1', 'P-A101-2']);
  });

  it('lets an inspector edit attributes and stamps userModifiedAt; executive is read-only', async () => {
    await request(app)
      .patch(`/api/spaces/${spaceA102Id}`)
      .set(...auth(executiveToken))
      .send({ attributes: { wifi: { state: 'operating' } } })
      .expect(403);

    const { SpaceModel } = await import('../src/models/space.model.js');
    const before = await SpaceModel.findById(spaceA102Id);
    expect(before?.userModifiedAt).toBeNull();

    const patched = await request(app)
      .patch(`/api/spaces/${spaceA102Id}`)
      .set(...auth(inspectorToken))
      .send({ attributes: { wifi: { state: 'operating', specNote: 'Orange' } } })
      .expect(200);
    expect(patched.body.space.attributes.wifi.state).toBe('operating');

    const after = await SpaceModel.findById(spaceA102Id);
    expect(after?.userModifiedAt).not.toBeNull();
    expect(after?.attributes.wifi.state).toBe('operating');

    const detail = await request(app)
      .get(`/api/spaces/${spaceA102Id}`)
      .set(...auth(adminToken))
      .expect(200);
    const timeline = (detail.body.space as SpaceDetail).auditTimeline;
    expect(timeline.some((entry) => entry.actionAr === 'تعديل ملف جاهزية فراغ')).toBe(true);
  });

  it('archives and unarchives a space for admin, removing it from lists and rollups', async () => {
    await request(app)
      .patch(`/api/spaces/${spaceA103Id}/archive`)
      .set(...auth(inspectorToken))
      .send({ isArchived: true })
      .expect(403);

    await request(app)
      .patch(`/api/spaces/${spaceA103Id}/archive`)
      .set(...auth(adminToken))
      .send({ isArchived: true })
      .expect(200);
    const list = await request(app)
      .get(`/api/spaces?buildingId=${buildingAId}`)
      .set(...auth(adminToken))
      .expect(200);
    expect(list.body.spaces.map((s: { code: string }) => s.code)).not.toContain('A103');

    await request(app)
      .patch(`/api/spaces/${spaceA103Id}/archive`)
      .set(...auth(adminToken))
      .send({ isArchived: false })
      .expect(200);
    const restored = await request(app)
      .get(`/api/spaces?buildingId=${buildingAId}`)
      .set(...auth(adminToken))
      .expect(200);
    expect(restored.body.spaces.map((s: { code: string }) => s.code)).toContain('A103');
  });

  it('creates a space for admin with partial attributes defaulting to unknown', async () => {
    const floors = await request(app)
      .get(`/api/buildings/${buildingAId}/floors`)
      .set(...auth(adminToken))
      .expect(200);
    const floorId = floors.body.floors[0].id as string;

    const created = await request(app)
      .post('/api/spaces')
      .set(...auth(adminToken))
      .send({
        buildingId: buildingAId,
        floorId,
        code: 'A900',
        nameAr: 'مخزن جديد',
        spaceType: 'office',
        attributes: { wifi: { state: 'operating' } },
      })
      .expect(201);
    expect(created.body.space.attributes.wifi.state).toBe('operating');
    expect(created.body.space.attributes.camera.state).toBe('unknown');

    await request(app)
      .post('/api/spaces')
      .set(...auth(adminToken))
      .send({
        buildingId: buildingAId,
        floorId,
        code: 'A900',
        nameAr: 'مكرر',
        spaceType: 'office',
      })
      .expect(409);

    await request(app)
      .post('/api/spaces')
      .set(...auth(inspectorToken))
      .send({
        buildingId: buildingAId,
        floorId,
        code: 'A901',
        nameAr: 'غير مصرح',
        spaceType: 'office',
      })
      .expect(403);
  });
});

// Canonical survey headers (same layout as reference-data/buildings-survey).
const SURVEY_HEADERS = [
  'الدور', 'رقم القاعة', 'اسم القاعة/المعمل', 'النوع (قاعة / مدرج / معمل)', 'السعة (عدد الطلاب)',
  'شاشة تفاعلية', 'داتاشو', 'كاميرا', 'نظام صوت', 'ستائر كهربائية', 'نظام غياب آلي',
  'أبواب إلكترونية', 'كمبيوتر المحاضر', 'وحدة راك', 'شاشة تليفزيون', 'واي فاي', 'Smart Board',
  'منصة تحكم مركزية', 'إمكانية البث المباشر', 'شاحن سلكى /لاسلكي', 'نظام تسجيل المحاضرات',
  'قارئ باركود', 'منصة تفاعلية للطلاب', 'سبورة رقمية سحابية', 'نظام إدارة الطاقة',
  'كاميرا 360 درجة', 'ملاحظات',
];

function surveyRow(cells: {
  floor?: string;
  code: string;
  name?: string;
  type?: string;
  capacity?: string;
  attributes?: Partial<Record<RoomAttributeKey, string>>;
}): unknown[] {
  const row: unknown[] = new Array(27).fill('');
  row[0] = cells.floor ?? '';
  row[1] = cells.code;
  row[2] = cells.name ?? '';
  row[3] = cells.type ?? 'قاعة';
  row[4] = cells.capacity ?? '';
  ROOM_ATTRIBUTE_KEYS.forEach((key, index) => {
    row[5 + index] = cells.attributes?.[key] ?? '';
  });
  return row;
}

async function buildSurveyBuffer(rows: unknown[][]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Sheet1');
  sheet.addRow(SURVEY_HEADERS);
  for (const row of rows) sheet.addRow(row as ExcelJS.CellValue[]);
  return Buffer.from((await workbook.xlsx.writeBuffer()) as Uint8Array);
}

describe('spaces Excel import/export (T043/T044)', () => {
  it('imports a valid survey, carries merged floors forward, and preserves user edits on re-import', async () => {
    const buffer = await buildSurveyBuffer([
      surveyRow({
        floor: 'الأرضي', code: 'A901', name: 'قاعة مستوردة', capacity: '40',
        attributes: { wifi: 'نعم', electronicDoors: 'غير مفعله' },
      }),
      // Empty floor cell: Building G-style merged-cell carry-forward.
      surveyRow({ code: 'A902', name: 'مكتب مستورد', type: 'مكتب', attributes: { wifi: 'لا' } }),
    ]);

    await request(app)
      .post('/api/spaces/import-excel')
      .set(...auth(inspectorToken))
      .attach('file', buffer, 'survey.xlsx')
      .expect(403);

    const imported = await request(app)
      .post('/api/spaces/import-excel')
      .set(...auth(adminToken))
      .attach('file', buffer, 'survey.xlsx')
      .expect(200);
    const result = imported.body as SpaceImportResult;
    expect(result).toMatchObject({ upsertedCount: 2, skippedUserModifiedCount: 0, rowErrors: [] });

    // BUG-012: the import writes and its audit entry are committed together
    // through runAudited (sequential fallback on this standalone instance).
    const audit = await request(app)
      .get('/api/audit?entityType=space')
      .set(...auth(adminToken))
      .expect(200);
    expect(
      (audit.body.entries as Array<{ actionAr: string }>).map((entry) => entry.actionAr),
    ).toContain('استيراد مسح الفراغات من ملف Excel');

    const { SpaceModel } = await import('../src/models/space.model.js');
    const importedA901 = await SpaceModel.findOne({ code: 'A901' });
    expect(importedA901?.attributes.electronicDoors.state).toBe('installed_inactive');
    expect(importedA901?.attributes.wifi.state).toBe('operating');
    const importedA902 = await SpaceModel.findOne({ code: 'A902' });
    expect(importedA902?.floorId.toString()).toBe(importedA901?.floorId.toString());
    expect(importedA902?.attributes.wifi.state).toBe('not_installed');
    // R2-022: importer writes carry the importedAt provenance marker.
    expect(importedA901?.importedAt).toBeInstanceOf(Date);
    expect(importedA902?.importedAt).toBeInstanceOf(Date);

    // A user edits A901 through the API; a re-import must skip it untouched.
    await request(app)
      .patch(`/api/spaces/${importedA901!._id.toString()}`)
      .set(...auth(inspectorToken))
      .send({ attributes: { wifi: { state: 'not_installed' } } })
      .expect(200);
    const reimported = await request(app)
      .post('/api/spaces/import-excel')
      .set(...auth(adminToken))
      .attach('file', buffer, 'survey.xlsx')
      .expect(200);
    expect(reimported.body).toMatchObject({ upsertedCount: 1, skippedUserModifiedCount: 1 });
    const preserved = await SpaceModel.findOne({ code: 'A901' });
    expect(preserved?.attributes.wifi.state).toBe('not_installed');

    // R2-022: a later seed run must skip imported (not just user-edited)
    // rows. A902 has no userModifiedAt, so this proves importedAt protects it.
    const { emptySeedCounts, upsertSeededDocument } = await import(
      '../src/seed/seed-upsert.js'
    );
    const counts = emptySeedCounts();
    await upsertSeededDocument(
      SpaceModel,
      { code: 'A902' },
      { nameAr: 'قيمة الزرع التي يجب ألا تكتب' },
      counts,
    );
    expect(counts.skippedUserModified).toBe(1);
    const afterSeed = await SpaceModel.findOne({ code: 'A902' });
    expect(afterSeed?.nameAr).not.toBe('قيمة الزرع التي يجب ألا تكتب');
    expect(afterSeed?.importedAt).toBeInstanceOf(Date);
  });

  it('rejects a column-shifted row with a loud Arabic row error and imports nothing from it', async () => {
    // 'لا (يدوية)' belongs to the curtains column; in the sound-system
    // column it proves the row shifted — user imports skip it (the A218
    // realignment exists ONLY in the canonical seed path).
    const buffer = await buildSurveyBuffer([
      surveyRow({
        floor: 'الأرضي', code: 'A903', name: 'صف مزاح',
        attributes: { soundSystem: 'لا (يدوية)' },
      }),
    ]);
    const response = await request(app)
      .post('/api/spaces/import-excel')
      .set(...auth(adminToken))
      .attach('file', buffer, 'shifted.xlsx')
      .expect(200);
    const result = response.body as SpaceImportResult;
    expect(result.upsertedCount).toBe(0);
    expect(result.rowErrors).toHaveLength(1);
    expect(result.rowErrors[0]?.rowNumber).toBe(2);
    expect(result.rowErrors[0]?.code).toBe('A903');
    expect(result.rowErrors[0]?.messageAr).toContain('إزاحة في الأعمدة');
    expect(result.rowErrors[0]?.messageAr).toContain('الصف 2');

    const { SpaceModel } = await import('../src/models/space.model.js');
    expect(await SpaceModel.findOne({ code: 'A903' })).toBeNull();
  });

  it('exports the survey with the navy header and writes a report audit entry', async () => {
    const response = await request(app)
      .get(`/api/spaces/export-excel?buildingId=${buildingAId}`)
      .set(...auth(executiveToken))
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(response.headers['content-type']).toContain('spreadsheetml');
    const buffer = response.body as Buffer;
    expect(buffer.subarray(0, 2).toString('latin1')).toBe('PK');

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const sheet = workbook.worksheets[0]!;
    const headerCell = sheet.getRow(1).getCell(1);
    expect((headerCell.fill as ExcelJS.FillPattern).fgColor?.argb).toContain('04143B');
    const codes: string[] = [];
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber > 1) codes.push(String(row.getCell(3).value ?? ''));
    });
    expect(codes).toContain('A101');

    const { AuditEntryModel } = await import('../src/models/audit-entry.model.js');
    const exportEntries = await AuditEntryModel.countDocuments({ entityType: 'report' });
    expect(exportEntries).toBeGreaterThanOrEqual(1);
  });
});
