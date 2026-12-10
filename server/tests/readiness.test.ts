import { promises as fs } from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  READINESS_SUB_TABLE_CODES,
  ROOM_ATTRIBUTE_KEYS,
  type ReadinessItemView,
  type ReadinessOverviewResponse,
} from 'shared';

const UPLOAD_DIR = '/tmp/mnu-test-uploads';
const DAY_MS = 86_400_000;

const PDF_BYTES = Buffer.from(
  `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>
endobj
trailer
<< /Root 1 0 R >>
%%EOF`,
);

// Item counts per storage sub-table (in READINESS_SUB_TABLE_CODES order)
// summing to the canonical 153 across all 20 sub-tables.
const SUB_TABLE_COUNTS = [18, 13, 4, 8, 4, 21, 15, 12, 5, 3, 13, 5, 7, 9, 4, 3, 2, 4, 2, 1];

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let inspectorToken: string;
let executiveToken: string;
let ownerUserId: string;
let vendorId: string;
let uploadDirBefore: Set<string>;

const SCREEN_ITEM_CODE = '1A-01';
const BUILDINGS_ITEM_CODE = '1A-02';
const PATCH_ITEM_CODE = '1A-03';

async function login(username: string): Promise<string> {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ identifier: username, password: 'Ready@123' })
    .expect(200);
  return response.body.token as string;
}

async function getOverview(token: string, query = ''): Promise<ReadinessOverviewResponse> {
  const response = await request(app)
    .get(`/api/readiness${query}`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  return response.body as ReadinessOverviewResponse;
}

function fullAttributes(
  overrides: Record<string, { state: string; quantity?: number }> = {},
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
  uploadDirBefore = new Set(await fs.readdir(UPLOAD_DIR).catch(() => [] as string[]));
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-readiness-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();

  const { UserModel } = await import('../src/models/user.model.js');
  const { VendorModel } = await import('../src/models/vendor.model.js');
  const { BuildingModel } = await import('../src/models/building.model.js');
  const { FloorModel } = await import('../src/models/floor.model.js');
  const { SpaceModel } = await import('../src/models/space.model.js');
  const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
  const { EquipmentItemModel } = await import('../src/models/equipment-item.model.js');
  const { ReadinessAssessmentModel } = await import('../src/models/readiness-assessment.model.js');
  const { ReadinessItemModel } = await import('../src/models/readiness-item.model.js');

  const passwordHash = await bcrypt.hash('Ready@123', 10);
  const users = await UserModel.create([
    { username: 'rd-admin', email: 'rd-admin@mansnu.edu.eg', passwordHash, fullNameAr: 'مدير الجاهزية', titleAr: 'مدير النظام', role: 'admin', isActive: true },
    { username: 'rd-inspector', email: 'rd-inspector@mansnu.edu.eg', passwordHash, fullNameAr: 'مهندس الجاهزية', titleAr: 'مهندس فحص', role: 'inspector', isActive: true },
    { username: 'rd-executive', email: 'rd-executive@mansnu.edu.eg', passwordHash, fullNameAr: 'قيادة الجاهزية', titleAr: 'رئيس الجامعة', role: 'executive', isActive: true },
    { username: 'rd-owner', email: 'rd-owner@mansnu.edu.eg', passwordHash, fullNameAr: 'مسؤول المعالجة', titleAr: 'مهندس نظم', role: 'inspector', isActive: true },
  ]);
  ownerUserId = users[3]!._id.toString();
  adminToken = await login('rd-admin');
  inspectorToken = await login('rd-inspector');
  executiveToken = await login('rd-executive');

  const [vendor] = await VendorModel.create([
    { code: 'TELETECH', name: 'Teletech', assignedSystemCodes: ['CCTV'], isActive: true },
  ]);
  vendorId = vendor!._id.toString();

  const [buildingA, outdoor] = await BuildingModel.create([
    { code: 'A', nameAr: 'مبنى الصيدلة والأعمال', nameEn: 'Building A', facultyAr: 'الصيدلة', sortOrder: 1 },
    { code: 'OUTDOOR', nameAr: 'المحيط الخارجي', nameEn: 'Outdoor', facultyAr: '—', sortOrder: 99, isOutdoorZone: true },
  ]);
  void outdoor;
  const [floor] = await FloorModel.create([
    { buildingId: buildingA!._id, level: 'ground', labelAr: 'الأرضي', sortOrder: 0, hasIdf: false },
  ]);
  await SpaceModel.create([
    {
      buildingId: buildingA!._id, floorId: floor!._id, code: 'A101', rawCode: 'A101',
      nameAr: 'قاعة A101', spaceType: 'classroom',
      attributes: fullAttributes({ interactiveScreen: { state: 'operating', quantity: 2 } }),
      peripheralsSummary: { ...NO_PERIPHERALS, labPcCount: 10, printerBwCount: 1 },
    },
    {
      buildingId: buildingA!._id, floorId: floor!._id, code: 'A102', rawCode: 'A102',
      nameAr: 'قاعة A102', spaceType: 'classroom',
      attributes: fullAttributes({ interactiveScreen: { state: 'operating', quantity: 3 } }),
      peripheralsSummary: { ...NO_PERIPHERALS, labPcCount: 5, copierCount: 1 },
    },
  ]);

  const systems = await SystemCategoryModel.create([
    { code: 'SWITCHES', nameAr: 'المحولات', shortToken: 'Switches', domainGroup: 'ict_infrastructure' },
    { code: 'WIFI', nameAr: 'الشبكة اللاسلكية', shortToken: 'WiFi', domainGroup: 'ict_infrastructure' },
    { code: 'CCTV', nameAr: 'كاميرات المراقبة', shortToken: 'CCTV', domainGroup: 'low_current', showInProgressMatrix: true },
    { code: 'SERVERS_STORAGE', nameAr: 'الخوادم والتخزين', shortToken: 'Servers', domainGroup: 'ict_infrastructure' },
  ]);
  const systemByCode = new Map(systems.map((system) => [system.code, system]));
  const equipmentBase = {
    buildingId: buildingA!._id,
    proposedDeliveryDate: null,
    currentExpectedDate: null,
    responsibleVendorId: null,
    notes: '',
    seededFromSource: true,
  };
  await EquipmentItemModel.create([
    { ...equipmentBase, seedKey: 'access-leaf-sw', itemCode: 'EQ-SW-1', mohesrCategory: 'active_equipment', systemId: systemByCode.get('SWITCHES')!._id, description: 'Leaf access switch', quantity: 10, status: 'operating', warrantyOrLicenseExpiry: null },
    { ...equipmentBase, seedKey: 'core-sw-1', itemCode: 'EQ-SW-2', mohesrCategory: 'active_equipment', systemId: systemByCode.get('SWITCHES')!._id, description: 'Core switch S12700E', quantity: 2, status: 'operating', warrantyOrLicenseExpiry: null },
    { ...equipmentBase, seedKey: 'wlc-1', itemCode: 'EQ-WF-1', mohesrCategory: 'active_equipment', systemId: systemByCode.get('WIFI')!._id, description: 'Wireless APs', quantity: 40, status: 'operating', warrantyOrLicenseExpiry: null },
    { ...equipmentBase, seedKey: 'cam-dome', itemCode: 'EQ-CAM-1', mohesrCategory: 'av_security', systemId: systemByCode.get('CCTV')!._id, description: 'Dome IP camera', quantity: 51, status: 'operating', warrantyOrLicenseExpiry: null },
    { ...equipmentBase, seedKey: 'dell-server-r750', itemCode: 'EQ-SRV-1', mohesrCategory: 'active_equipment', systemId: systemByCode.get('SERVERS_STORAGE')!._id, description: 'Dell Server R750', quantity: 3, status: 'operating', warrantyOrLicenseExpiry: new Date(Date.now() + 365 * DAY_MS) },
    { ...equipmentBase, seedKey: 'dell-server-r540', itemCode: 'EQ-SRV-2', mohesrCategory: 'active_equipment', systemId: systemByCode.get('SERVERS_STORAGE')!._id, description: 'Dell Server R540', quantity: 1, status: 'operating', warrantyOrLicenseExpiry: new Date(Date.now() - 10 * DAY_MS) },
  ]);

  await ReadinessAssessmentModel.create({
    universityInfo: {},
    generalNotes: { strengths: [], gapsRisks: [], priorityActions: [], additionalComments: [] },
    signOff: {},
    seededFromSource: true,
  });

  // Deterministic response distribution: 100 yes / 20 partially / 20 no /
  // 13 na across the 153 generated items.
  const items: Record<string, unknown>[] = [];
  let sortOrder = 0;
  READINESS_SUB_TABLE_CODES.forEach((subTableCode, tableIdx) => {
    const sectionNumber = Number(subTableCode.charAt(0));
    for (let i = 0; i < SUB_TABLE_COUNTS[tableIdx]!; i += 1) {
      sortOrder += 1;
      const code = `${subTableCode.replace('.', '')}-${String(i + 1).padStart(2, '0')}`;
      items.push({
        code,
        sectionNumber,
        sectionTitleEn: `Section ${sectionNumber}`,
        sectionTitleAr: `القسم ${sectionNumber}`,
        subTableIndex: tableIdx + 1,
        subTableCode,
        subTableTitle: `Sub ${subTableCode}`,
        sortOrder,
        promptEn: `Prompt ${code}`,
        promptAr: `بند ${code}`,
        referenceBenchmarkEn: '',
        referenceBenchmarkAr: '',
        response:
          sortOrder <= 100 ? 'yes' : sortOrder <= 120 ? 'partially' : sortOrder <= 140 ? 'no' : 'na',
        observedValueText: '',
        notes: '',
        evidenceDocumentIds: [],
        remediationAction: {},
        seededFromSource: true,
      });
    }
  });
  const screenItem = items.find((item) => item.code === SCREEN_ITEM_CODE)!;
  screenItem.liveMetricKey = 'interactive_screens_count';
  screenItem.observedValueText = '643';
  const buildingsItem = items.find((item) => item.code === BUILDINGS_ITEM_CODE)!;
  buildingsItem.liveMetricKey = 'campus_buildings_count';
  await ReadinessItemModel.create(items);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
  const after = await fs.readdir(UPLOAD_DIR).catch(() => [] as string[]);
  await Promise.all(
    after
      .filter((name) => !uploadDirBefore.has(name))
      .map((name) => fs.rm(path.join(UPLOAD_DIR, name), { force: true }).catch(() => undefined)),
  );
});

describe('GET /api/readiness (T062)', () => {
  it('loads all 153 items across exactly 20 sub-tables with reconciled scores', async () => {
    const overview = await getOverview(executiveToken);
    expect(overview.items).toHaveLength(153);
    expect(overview.subTableScores).toHaveLength(20);
    expect(
      overview.subTableScores.reduce((sum, subTable) => sum + subTable.totalItems, 0),
    ).toBe(153);
    expect(overview.sectionScores.map((section) => section.sectionNumber)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(overview.totals).toMatchObject({
      totalItems: 153,
      yesCount: 100,
      partiallyCount: 20,
      noCount: 20,
      naCount: 13,
      gapCount: 40,
      scorePercentage: 79,
    });
    expect(overview.assessment).not.toBeNull();
  });

  it('computes live metrics from the real inventory without overwriting observed text', async () => {
    const overview = await getOverview(adminToken);
    // The top-level liveMetrics map duplicated every item's liveValue and
    // was removed from the DTO (second-pass audit); assert per item.
    const { computeLiveMetrics } = await import(
      '../src/services/readiness-metrics.service.js'
    );
    expect(await computeLiveMetrics()).toMatchObject({
      campus_buildings_count: 1,
      smart_classrooms_count: 2,
      interactive_screens_count: 5,
      lab_pcs_count: 15,
      printers_copiers_scanners: 2,
      access_switches_count: 10,
      core_switches_count: 2,
      wifi_aps_count: 40,
      physical_servers_count: 4,
      ip_cameras_count: 51,
      servers_warranty_pct: 75,
    });
    const screenItem = overview.items.find((item) => item.code === SCREEN_ITEM_CODE)!;
    expect(screenItem.liveValue).toBe(5);
    expect(screenItem.observedValueText).toBe('643');
    const buildingsItem = overview.items.find((item) => item.code === BUILDINGS_ITEM_CODE)!;
    expect(buildingsItem.liveValue).toBe(1);
  });

  it('recomputes the live metric when inventory changes (read-time, non-destructive)', async () => {
    const { BuildingModel } = await import('../src/models/building.model.js');
    const { FloorModel } = await import('../src/models/floor.model.js');
    const { SpaceModel } = await import('../src/models/space.model.js');
    const building = await BuildingModel.findOne({ code: 'A' });
    const floor = await FloorModel.findOne({ buildingId: building!._id });
    await SpaceModel.create({
      buildingId: building!._id, floorId: floor!._id, code: 'A103', rawCode: 'A103',
      nameAr: 'قاعة A103', spaceType: 'classroom',
      attributes: fullAttributes({ interactiveScreen: { state: 'operating', quantity: 4 } }),
      peripheralsSummary: { ...NO_PERIPHERALS },
    });
    const overview = await getOverview(adminToken);
    const screenItem = overview.items.find((item) => item.code === SCREEN_ITEM_CODE)!;
    expect(screenItem.liveValue).toBe(9);
    expect(screenItem.observedValueText).toBe('643');
  });

  it('rejects unauthenticated reads', async () => {
    await request(app).get('/api/readiness').expect(401);
  });
});

describe('PATCH /api/readiness/items/:code (T062)', () => {
  it('persists verdict and metric as independent fields and writes an audit entry', async () => {
    const patched = await request(app)
      .patch(`/api/readiness/items/${PATCH_ITEM_CODE}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ response: 'no', observedValueText: '454' })
      .expect(200);
    expect(patched.body.item).toMatchObject({ response: 'no', observedValueText: '454' });

    const metricOnly = await request(app)
      .patch(`/api/readiness/items/${PATCH_ITEM_CODE}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ observedValueText: '70%' })
      .expect(200);
    expect(metricOnly.body.item).toMatchObject({ response: 'no', observedValueText: '70%' });

    const { AuditEntryModel } = await import('../src/models/audit-entry.model.js');
    const entries = await AuditEntryModel.find({
      entityType: 'readiness_item',
      entityCode: PATCH_ITEM_CODE,
    }).sort({ createdAt: 1, _id: 1 });
    expect(entries.length).toBeGreaterThanOrEqual(2);
    expect(entries[0]!.newState).toMatchObject({ response: 'no', observedValueText: '454' });
  });

  it('enforces remediation owner rules: user XOR vendor, existing owners only', async () => {
    const asUser = await request(app)
      .patch(`/api/readiness/items/${PATCH_ITEM_CODE}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        remediationAction: {
          description: 'استكمال التغطية',
          ownerType: 'user',
          ownerUserId,
          targetDate: '2027-01-15',
          status: 'open',
        },
      })
      .expect(200);
    expect(asUser.body.item.remediationAction).toMatchObject({
      ownerType: 'user',
      ownerUserId,
      status: 'open',
    });
    expect(asUser.body.item.remediationAction.ownerVendorId).toBeUndefined();

    const asVendor = await request(app)
      .patch(`/api/readiness/items/${PATCH_ITEM_CODE}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ remediationAction: { ownerType: 'vendor', ownerVendorId: vendorId } })
      .expect(200);
    expect(asVendor.body.item.remediationAction).toMatchObject({
      ownerType: 'vendor',
      ownerVendorId: vendorId,
      description: 'استكمال التغطية',
    });
    expect(asVendor.body.item.remediationAction.ownerUserId).toBeUndefined();

    await request(app)
      .patch(`/api/readiness/items/${PATCH_ITEM_CODE}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ remediationAction: { ownerType: 'user', ownerUserId: null } })
      .expect(422);
    await request(app)
      .patch(`/api/readiness/items/${PATCH_ITEM_CODE}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ remediationAction: { ownerType: 'user', ownerUserId: new mongoose.Types.ObjectId().toString() } })
      .expect(404);
  });

  it('rejects unknown item codes', async () => {
    await request(app)
      .patch('/api/readiness/items/XX-99')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ response: 'yes' })
      .expect(404);
  });
});

describe('readiness role gating (T062)', () => {
  it('keeps inspector and executive read-only on every mutation', async () => {
    for (const token of [inspectorToken, executiveToken]) {
      await request(app)
        .patch(`/api/readiness/items/${PATCH_ITEM_CODE}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ response: 'yes' })
        .expect(403);
      await request(app)
        .patch('/api/readiness/assessment')
        .set('Authorization', `Bearer ${token}`)
        .send({ signOff: { assessedByName: 'x' } })
        .expect(403);
      await request(app)
        .patch(`/api/readiness/items/${PATCH_ITEM_CODE}/archive`)
        .set('Authorization', `Bearer ${token}`)
        .send({ isArchived: true })
        .expect(403);
    }
  });

  it('lets admin update the assessment header and sign-off', async () => {
    const patched = await request(app)
      .patch('/api/readiness/assessment')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        universityInfo: { enrolledStudents: '12000' },
        generalNotes: { strengths: ['بنية تحتية حديثة'] },
        signOff: { assessedByName: 'د. مقيّم', assessedDate: '2026-12-01' },
      })
      .expect(200);
    expect(patched.body.assessment.universityInfo.enrolledStudents).toBe('12000');
    expect(patched.body.assessment.generalNotes.strengths).toEqual(['بنية تحتية حديثة']);
    expect(patched.body.assessment.signOff.assessedByName).toBe('د. مقيّم');
    const { ReadinessAssessmentModel } = await import(
      '../src/models/readiness-assessment.model.js'
    );
    const storedAssessment = await ReadinessAssessmentModel.findOne({}).lean();
    expect(storedAssessment?.userModifiedAt).not.toBeNull();
  });
});

describe('readiness evidence (T062)', () => {
  let evidenceFileId: string;

  it('uploads evidence through the documents service, links it, and downloads it back', async () => {
    const uploaded = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('code', 'DOC-READINESS-EV')
      .field('titleAr', 'دليل جاهزية — تقرير فحص')
      .field('docType', 'manual_cert')
      .attach('file', PDF_BYTES, 'evidence.pdf')
      .expect(201);
    const documentId = uploaded.body.id as string;
    evidenceFileId = uploaded.body.currentFileId as string;

    const linked = await request(app)
      .patch(`/api/readiness/items/${PATCH_ITEM_CODE}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ evidenceDocumentIds: [documentId] })
      .expect(200);
    const item = linked.body.item as ReadinessItemView;
    expect(item.evidenceDocumentIds).toEqual([documentId]);
    expect(item.evidenceDocuments).toHaveLength(1);
    expect(item.evidenceDocuments[0]).toMatchObject({
      id: documentId,
      code: 'DOC-READINESS-EV',
      fileBadge: 'PDF',
      currentFileId: evidenceFileId,
    });

    await request(app)
      .get(`/api/files/${evidenceFileId}`)
      .set('Authorization', `Bearer ${executiveToken}`)
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
    await request(app).get(`/api/files/${evidenceFileId}`).expect(401);
  });

  it('rejects linking a non-existent evidence document', async () => {
    await request(app)
      .patch(`/api/readiness/items/${PATCH_ITEM_CODE}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ evidenceDocumentIds: [new mongoose.Types.ObjectId().toString()] })
      .expect(422);
  });
});

describe('readiness archive (T062)', () => {
  it('excludes archived items from rollups and default reads, admins can still see them', async () => {
    const archived = await request(app)
      .patch(`/api/readiness/items/${PATCH_ITEM_CODE}/archive`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isArchived: true })
      .expect(200);
    expect(archived.body.item.isArchived).toBe(true);

    const defaultView = await getOverview(executiveToken);
    expect(defaultView.items).toHaveLength(152);
    expect(defaultView.totals.totalItems).toBe(152);
    expect(defaultView.items.some((item) => item.code === PATCH_ITEM_CODE)).toBe(false);

    const adminView = await getOverview(adminToken, '?includeArchived=true');
    expect(adminView.items).toHaveLength(153);
    expect(adminView.totals.totalItems).toBe(152);

    const inspectorView = await getOverview(inspectorToken, '?includeArchived=true');
    expect(inspectorView.items).toHaveLength(152);

    await request(app)
      .patch(`/api/readiness/items/${PATCH_ITEM_CODE}/archive`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isArchived: false })
      .expect(200);
    const restored = await getOverview(executiveToken);
    expect(restored.items).toHaveLength(153);
  });
});
