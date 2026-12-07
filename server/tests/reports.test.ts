import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ROOM_ATTRIBUTE_KEYS,
  type DailyHandoverReportData,
  type FinalHandoverReportData,
  type MohesrEquipmentReportData,
  type MohesrReadinessReportData,
  type ObstaclesReportData,
  type SpacesSurveyReportData,
} from 'shared';

// Phase 9 behavior suite (T064/T065): the 6 official reports exercised
// through the real HTTP API against a real (in-memory) MongoDB — data and
// Excel channels, certificate isolation from the frozen snapshot,
// contractor filtering, audit entries, and role gating. No mocked internals.

const DAY_MS = 86_400_000;
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let inspectorToken: string;
let executiveToken: string;
let passwordChangeToken: string;
let inspectorId: string;
let buildingId: string;
let systemId: string;
let vendorAId: string;
let vendorBId: string;
let planId: string;
let unapprovedPlanId: string;
let pointPassedId: string;
let obstacleVendorACode: string;
let obstacleVendorBCode: string;
let snapshotMetricsBeforeAppend: unknown;
let snapshotRosterCodesBeforeAppend: string[];

async function login(username: string): Promise<string> {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ identifier: username, password: 'Reports@123' })
    .expect(200);
  return response.body.token as string;
}

async function getReport<T>(token: string, path: string): Promise<T> {
  const response = await request(app)
    .get(path)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  return response.body as T;
}

async function downloadWorkbook(token: string, path: string): Promise<ExcelJS.Workbook> {
  const response = await request(app)
    .get(path)
    .set('Authorization', `Bearer ${token}`)
    .buffer(true)
    .parse((res, callback) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
    })
    .expect(200);
  expect(response.headers['content-type']).toContain('spreadsheetml.sheet');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(response.body as unknown as ExcelJS.Buffer);
  return workbook;
}

function workbookText(workbook: ExcelJS.Workbook): string {
  const texts: string[] = [];
  workbook.eachSheet((sheet) => {
    sheet.eachRow((row) => {
      row.eachCell((cell) => {
        if (cell.value != null) texts.push(String(cell.value));
      });
    });
  });
  return texts.join('\n');
}

function fullAttributes(): Record<string, { state: string }> {
  const attributes: Record<string, { state: string }> = {};
  for (const key of ROOM_ATTRIBUTE_KEYS) attributes[key] = { state: 'unknown' };
  attributes.wifi = { state: 'operating' };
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

async function createPoint(code: string): Promise<string> {
  const response = await request(app)
    .post('/api/handover-points')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      code,
      buildingId,
      systemId,
      titleAr: `نقطة ${code}`,
      descriptionAr: 'نقطة فحص لاختبار التقارير',
      assignedInspectorId: inspectorId,
      responsibleVendorId: vendorAId,
    })
    .expect(201);
  return response.body.point.id as string;
}

async function inspectPassed(pointId: string): Promise<void> {
  const response = await request(app)
    .post('/api/inspections')
    .set('Authorization', `Bearer ${inspectorToken}`)
    .send({
      clientOperationId: randomUUID(),
      handoverPointId: pointId,
      baseRevision: 1,
      result: 'passed',
      clientPhotoIds: [],
      capturedAt: new Date().toISOString(),
    })
    .expect(200);
  expect(response.body.result.outcome).toBe('applied');
}

async function inspectBlocked(pointId: string, vendorId: string): Promise<void> {
  const clientOperationId = randomUUID();
  const clientPhotoId = randomUUID();
  await request(app)
    .post('/api/inspections/photos')
    .set('Authorization', `Bearer ${inspectorToken}`)
    .field('clientPhotoId', clientPhotoId)
    .field('clientOperationId', clientOperationId)
    .attach('file', PNG_BYTES, 'evidence.png')
    .expect(201);
  const response = await request(app)
    .post('/api/inspections')
    .set('Authorization', `Bearer ${inspectorToken}`)
    .send({
      clientOperationId,
      handoverPointId: pointId,
      baseRevision: 1,
      result: 'blocked',
      clientPhotoIds: [clientPhotoId],
      capturedAt: new Date().toISOString(),
      obstacle: {
        categoryAr: 'نقص تجهيزات',
        descriptionAr: 'التجهيزات غير مكتملة',
        severity: 'high',
        responsibleVendorId: vendorId,
        targetDeadline: new Date(Date.now() + 7 * DAY_MS).toISOString(),
      },
    })
    .expect(200);
  expect(response.body.result.outcome).toBe('applied');
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-reports-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();

  const { UserModel } = await import('../src/models/user.model.js');
  const { VendorModel } = await import('../src/models/vendor.model.js');
  const { BuildingModel } = await import('../src/models/building.model.js');
  const { FloorModel } = await import('../src/models/floor.model.js');
  const { SpaceModel } = await import('../src/models/space.model.js');
  const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
  const { EquipmentItemModel } = await import('../src/models/equipment-item.model.js');
  const { DcReadinessItemModel } = await import('../src/models/dc-readiness-item.model.js');
  const { ReadinessAssessmentModel } = await import('../src/models/readiness-assessment.model.js');
  const { ReadinessItemModel } = await import('../src/models/readiness-item.model.js');

  const passwordHash = await bcrypt.hash('Reports@123', 10);
  const users = await UserModel.create([
    { username: 'rp-admin', email: 'rp-admin@mansnu.edu.eg', passwordHash, fullNameAr: 'مدير التقارير', titleAr: 'مدير النظام', role: 'admin', isActive: true },
    { username: 'rp-inspector', email: 'rp-inspector@mansnu.edu.eg', passwordHash, fullNameAr: 'مهندس التقارير', titleAr: 'مهندس فحص', role: 'inspector', isActive: true },
    { username: 'rp-executive', email: 'rp-executive@mansnu.edu.eg', passwordHash, fullNameAr: 'قيادة التقارير', titleAr: 'رئيس الجامعة', role: 'executive', isActive: true },
    { username: 'rp-newhire', email: 'rp-newhire@mansnu.edu.eg', passwordHash, fullNameAr: 'مستخدم جديد', titleAr: 'مهندس', role: 'inspector', isActive: true, mustChangePassword: true },
  ]);
  inspectorId = users[1]!._id.toString();

  const vendors = await VendorModel.create([
    { code: 'TELETECH', name: 'Teletech', isActive: true },
    { code: 'WE', name: 'WE (Telecom Egypt)', isActive: true },
  ]);
  vendorAId = vendors[0]!._id.toString();
  vendorBId = vendors[1]!._id.toString();

  const building = await BuildingModel.create({
    code: 'G',
    nameAr: 'مبنى كلية الطب',
    sortOrder: 7,
    isOutdoorZone: false,
  });
  buildingId = building._id.toString();
  const floor = await FloorModel.create({
    buildingId: building._id,
    level: 'ground',
    labelAr: 'الأرضي',
    sortOrder: 0,
    hasIdf: false,
  });
  const system = await SystemCategoryModel.create({
    code: 'ACS',
    nameAr: 'التحكم في الدخول',
    shortToken: 'ACS',
    domainGroup: 'low_current',
    showInProgressMatrix: true,
    isActive: true,
  });
  systemId = system._id.toString();

  await SpaceModel.create({
    buildingId: building._id,
    floorId: floor._id,
    code: 'G101',
    rawCode: 'G101',
    nameAr: 'قاعة دراسية 101',
    spaceType: 'classroom',
    studentCapacity: 40,
    areaSqm: 55,
    attributes: fullAttributes(),
    peripheralsSummary: NO_PERIPHERALS,
  });

  await EquipmentItemModel.create([
    {
      seedKey: 'test:vendor-a-switch',
      itemCode: 'EQ-T-A1',
      mohesrCategory: 'active_equipment',
      buildingId: building._id,
      systemId: system._id,
      description: 'Access switch — vendor A',
      quantity: 2,
      proposedDeliveryDate: null,
      currentExpectedDate: null,
      warrantyOrLicenseExpiry: null,
      status: 'delivered_not_approved',
      responsibleVendorId: vendors[0]!._id,
      notes: '',
    },
    {
      seedKey: 'test:vendor-b-camera',
      itemCode: 'EQ-T-B1',
      mohesrCategory: 'av_security',
      buildingId: building._id,
      systemId: system._id,
      description: 'Dome camera — vendor B',
      quantity: 5,
      proposedDeliveryDate: null,
      currentExpectedDate: null,
      warrantyOrLicenseExpiry: null,
      status: 'operating',
      responsibleVendorId: vendors[1]!._id,
      notes: '',
    },
  ]);
  await DcReadinessItemModel.create({
    systemKey: 'UPS',
    nameEn: 'UPS System',
    nameAr: 'نظام الطاقة غير المنقطعة',
    description: 'UPS readiness',
    status: 'operating',
    notesFlagBlocker: false,
    responsibleVendorId: vendors[0]!._id,
    expectedDate: null,
    notes: '',
  });

  await ReadinessAssessmentModel.create({
    universityInfo: { universityName: 'جامعة المنصورة الأهلية', universityType: 'أهلية' },
    generalNotes: { strengths: ['بنية تحتية حديثة'], gapsRisks: [], priorityActions: [], additionalComments: [] },
    signOff: {},
  });
  await ReadinessItemModel.create([
    {
      code: 'T-01', sectionNumber: 1, sectionTitleEn: 'Campus', sectionTitleAr: 'الحرم',
      subTableIndex: 1, subTableCode: '1.A', subTableTitle: 'جدول 1', sortOrder: 1,
      promptEn: 'Prompt one', promptAr: 'البند الأول', response: 'yes', observedValueText: '8',
      notes: '', evidenceDocumentIds: [], remediationAction: {},
    },
    {
      code: 'T-02', sectionNumber: 1, sectionTitleEn: 'Campus', sectionTitleAr: 'الحرم',
      subTableIndex: 1, subTableCode: '1.A', subTableTitle: 'جدول 1', sortOrder: 2,
      promptEn: 'Prompt two', promptAr: 'البند الثاني', response: 'no', observedValueText: '',
      notes: '', evidenceDocumentIds: [], remediationAction: {},
    },
  ]);

  adminToken = await login('rp-admin');
  inspectorToken = await login('rp-inspector');
  executiveToken = await login('rp-executive');
  passwordChangeToken = await login('rp-newhire');

  // The Phase 7-style scenario: plan + 3 points — one passed, two blocked
  // (one obstacle per vendor) — then final approval with exception notes.
  const planResponse = await request(app)
    .post('/api/handover-plans')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      buildingId,
      systemId,
      targetStartDate: '2026-09-01',
      targetEndDate: '2026-12-31',
      plannedPointCount: 3,
      leadInspectorId: inspectorId,
    })
    .expect(201);
  planId = planResponse.body.plan.id as string;

  pointPassedId = await createPoint('RP-T-001');
  const pointBlockedA = await createPoint('RP-T-002');
  const pointBlockedB = await createPoint('RP-T-003');
  await inspectPassed(pointPassedId);
  await inspectBlocked(pointBlockedA, vendorAId);
  await inspectBlocked(pointBlockedB, vendorBId);

  const obstaclesResponse = await request(app)
    .get('/api/obstacles')
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);
  const obstacleByPoint = new Map<string, string>(
    (obstaclesResponse.body.obstacles as Array<{ handoverPointId: string; code: string }>).map(
      (obstacle) => [obstacle.handoverPointId, obstacle.code],
    ),
  );
  obstacleVendorACode = obstacleByPoint.get(pointBlockedA)!;
  obstacleVendorBCode = obstacleByPoint.get(pointBlockedB)!;

  const approveResponse = await request(app)
    .post(`/api/handover-plans/${planId}/approve`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ exceptionNotes: 'اعتماد مع استثناء موثق للمعوقات المفتوحة' })
    .expect(201);
  expect(approveResponse.body.snapshotId).toBeTruthy();

  const { HandoverApprovalSnapshotModel } = await import(
    '../src/models/handover-approval-snapshot.model.js'
  );
  const snapshot = await HandoverApprovalSnapshotModel.findOne({ handoverPlanId: planId }).lean();
  snapshotMetricsBeforeAppend = snapshot!.summaryMetrics;
  snapshotRosterCodesBeforeAppend = snapshot!.pointRosterSnapshot.map((entry) => entry.code);

  // Post-approval: an exception note is appended, and a NEW live obstacle is
  // recorded against the passed point — the certificate must ignore both
  // changes to roster/metrics (the note only extends the snapshot's notes).
  await request(app)
    .patch(`/api/handover-plans/${planId}/exception-notes`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ exceptionNotes: 'ملاحظة لاحقة بعد الاعتماد' })
    .expect(200);

  const { ObstacleModel } = await import('../src/models/obstacle.model.js');
  await ObstacleModel.create({
    code: 'OBS-T-LATE',
    handoverPointId: pointPassedId,
    buildingId,
    systemId,
    categoryAr: 'ملاحظة لاحقة',
    descriptionAr: 'معوق سُجّل بعد تجميد المحضر — يجب ألا يظهر في الشهادة',
    severity: 'low',
    status: 'closed',
    responsibleVendorId: vendorAId,
    reportedById: inspectorId,
    reportedAt: new Date(Date.now() - 10 * DAY_MS),
    targetDeadline: new Date(Date.now() - 5 * DAY_MS),
    closedAt: new Date(Date.now() - 4 * DAY_MS),
    resolutionNotes: 'تم الحل',
  });

  // A second, never-approved plan for the gating tests.
  const otherSystem = await SystemCategoryModel.create({
    code: 'CCTV',
    nameAr: 'كاميرات المراقبة',
    shortToken: 'CCTV',
    domainGroup: 'low_current',
    showInProgressMatrix: true,
    isActive: true,
  });
  const unapproved = await request(app)
    .post('/api/handover-plans')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      buildingId,
      systemId: otherSystem._id.toString(),
      targetStartDate: '2026-09-01',
      targetEndDate: '2026-12-31',
      plannedPointCount: 1,
      leadInspectorId: inspectorId,
    })
    .expect(201);
  unapprovedPlanId = unapproved.body.plan.id as string;
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('reports role gating & routing (T065)', () => {
  it('rejects anonymous callers and unknown report types', async () => {
    await request(app).get('/api/reports/obstacles/data').expect(401);
    await request(app)
      .get('/api/reports/not-a-report/data')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
    await request(app)
      .get('/api/reports/not-a-report/excel')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
  });

  it('blocks accounts that must change password, and serves every role', async () => {
    await request(app)
      .get('/api/reports/obstacles/data')
      .set('Authorization', `Bearer ${passwordChangeToken}`)
      .expect(403);
    for (const token of [adminToken, inspectorToken, executiveToken]) {
      await request(app)
        .get('/api/reports/obstacles/data')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    }
  });
});

describe('daily handover & obstacles reports (T064)', () => {
  it('summarizes today: 1 passed, 2 blocked, 2 new obstacles; an empty day stays empty', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const data = await getReport<DailyHandoverReportData>(
      executiveToken,
      `/api/reports/daily-handover/data?date=${today}`,
    );
    expect(data.summary).toEqual({
      inspectedCount: 3,
      passedCount: 1,
      blockedCount: 2,
      notTestableCount: 0,
      newObstaclesCount: 2,
    });
    expect(data.inspections.map((row) => row.pointCode).sort()).toEqual([
      'RP-T-001',
      'RP-T-002',
      'RP-T-003',
    ]);
    expect(data.newObstacles.map((row) => row.code).sort()).toEqual(
      [obstacleVendorACode, obstacleVendorBCode].sort(),
    );

    const yesterday = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
    const empty = await getReport<DailyHandoverReportData>(
      adminToken,
      `/api/reports/daily-handover/data?date=${yesterday}`,
    );
    expect(empty.summary.inspectedCount).toBe(0);
    expect(empty.summary.newObstaclesCount).toBe(0);
  });

  it('narrows the obstacles report to one contractor — in data and in Excel', async () => {
    const filtered = await getReport<ObstaclesReportData>(
      adminToken,
      `/api/reports/obstacles/data?vendorId=${vendorAId}`,
    );
    // Vendor A owns the blocked-point obstacle AND the late closed obstacle.
    expect(filtered.rows).toHaveLength(2);
    expect(filtered.rows.every((row) => row.vendorName === 'Teletech')).toBe(true);
    const codes = filtered.rows.map((row) => row.code);
    expect(codes).toContain(obstacleVendorACode);
    expect(codes).not.toContain(obstacleVendorBCode);

    const lateRow = filtered.rows.find((row) => row.code === 'OBS-T-LATE')!;
    expect(lateRow.status).toBe('closed');
    expect(lateRow.closureDurationDays).toBe(6);

    const workbook = await downloadWorkbook(
      adminToken,
      `/api/reports/obstacles/excel?vendorId=${vendorBId}`,
    );
    const text = workbookText(workbook);
    expect(text).toContain(obstacleVendorBCode);
    expect(text).not.toContain(obstacleVendorACode);
    expect(text).not.toContain('OBS-T-LATE');
  });

  it('applies severity and status filters', async () => {
    const closedOnly = await getReport<ObstaclesReportData>(
      adminToken,
      '/api/reports/obstacles/data?status=closed',
    );
    expect(closedOnly.rows.map((row) => row.code)).toEqual(['OBS-T-LATE']);
    expect(closedOnly.summary.averageClosureDays).toBe(6);

    const lowOnly = await getReport<ObstaclesReportData>(
      adminToken,
      '/api/reports/obstacles/data?severity=low',
    );
    expect(lowOnly.rows.map((row) => row.code)).toEqual(['OBS-T-LATE']);
  });
});

describe('final handover certificate — strictly from the snapshot (T064)', () => {
  it('requires an approved plan', async () => {
    await request(app)
      .get('/api/reports/final-handover/data')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(422);
    await request(app)
      .get(`/api/reports/final-handover/data?handoverPlanId=${unapprovedPlanId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(422);
    await request(app)
      .get(`/api/reports/final-handover/data?handoverPlanId=${new mongoose.Types.ObjectId().toString()}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
  });

  it('matches the frozen snapshot even after the exception-note append and a late live obstacle', async () => {
    const data = await getReport<FinalHandoverReportData>(
      executiveToken,
      `/api/reports/final-handover/data?handoverPlanId=${planId}`,
    );
    expect(data.summaryMetrics).toEqual(snapshotMetricsBeforeAppend);
    expect(data.pointRoster.map((row) => row.code)).toEqual(snapshotRosterCodesBeforeAppend);
    expect(data.summaryMetrics).toMatchObject({
      plannedPointCount: 3,
      totalPoints: 3,
      passedPoints: 1,
      blockedPoints: 2,
      closedObstacles: 0,
      openExceptionObstacles: 2,
    });
    // The obstacle log is the frozen one: the late OBS-T-LATE never appears.
    expect(data.obstacleLog.map((row) => row.code).sort()).toEqual(
      [obstacleVendorACode, obstacleVendorBCode].sort(),
    );
    expect(data.exceptionNotes).toContain('ملاحظة لاحقة بعد الاعتماد');
    expect(data.approvedByNameAr).toBe('مدير التقارير');
  });

  it('exports the certificate workbook from the same frozen snapshot', async () => {
    const workbook = await downloadWorkbook(
      adminToken,
      `/api/reports/final-handover/excel?handoverPlanId=${planId}`,
    );
    const text = workbookText(workbook);
    expect(text).toContain('RP-T-001');
    expect(text).toContain(obstacleVendorACode);
    expect(text).not.toContain('OBS-T-LATE');
    expect(text).toContain('مبنى كلية الطب');
  });
});

describe('spaces, equipment & readiness reports (T064)', () => {
  it('serves the spaces survey with building totals and a building filter', async () => {
    const data = await getReport<SpacesSurveyReportData>(adminToken, '/api/reports/spaces-survey/data');
    expect(data.totals.spacesCount).toBe(1);
    expect(data.rows[0]).toMatchObject({ code: 'G101', buildingCode: 'G', studentCapacity: 40 });
    expect(data.rows[0]!.attributeTexts.wifi).toContain('متوفر ويعمل');
    expect(data.buildingTotals).toEqual([
      { buildingCode: 'G', buildingNameAr: 'مبنى كلية الطب', spacesCount: 1, studentCapacityTotal: 40, areaSqmTotal: 55 },
    ]);

    const filteredOut = await getReport<SpacesSurveyReportData>(
      adminToken,
      `/api/reports/spaces-survey/data?buildingId=${new mongoose.Types.ObjectId().toString()}`,
    );
    expect(filteredOut.rows).toHaveLength(0);
  });

  it('serves the MOHESR equipment report and narrows it by contractor', async () => {
    const all = await getReport<MohesrEquipmentReportData>(adminToken, '/api/reports/mohesr-equipment/data');
    expect(all.equipmentRows.map((row) => row.itemCode)).toEqual(['EQ-T-A1', 'EQ-T-B1']);
    expect(all.dcRows).toHaveLength(1);
    expect(all.summary.grandTotal).toBe(2);
    expect(all.universityProfile?.universityName).toBe('جامعة المنصورة الأهلية');

    const vendorA = await getReport<MohesrEquipmentReportData>(
      adminToken,
      `/api/reports/mohesr-equipment/data?vendorId=${vendorAId}`,
    );
    expect(vendorA.equipmentRows.map((row) => row.itemCode)).toEqual(['EQ-T-A1']);
    expect(vendorA.summary.grandTotal).toBe(1);
    expect(vendorA.dcRows).toHaveLength(1);
  });

  it('serves the MOHESR readiness report with scores over the seeded items', async () => {
    const data = await getReport<MohesrReadinessReportData>(adminToken, '/api/reports/mohesr-readiness/data');
    expect(data.items.map((row) => row.code)).toEqual(['T-01', 'T-02']);
    expect(data.totals).toMatchObject({ totalItems: 2, yesCount: 1, noCount: 1, scorePercentage: 50 });
    expect(data.universityInfo?.universityName).toBe('جامعة المنصورة الأهلية');
    expect(data.generalNotes?.strengths).toEqual(['بنية تحتية حديثة']);
  });

  it.each([
    'daily-handover',
    'obstacles',
    'spaces-survey',
    'mohesr-equipment',
    'mohesr-readiness',
  ])('exports the %s report as a valid .xlsx workbook', async (reportType) => {
    const workbook = await downloadWorkbook(adminToken, `/api/reports/${reportType}/excel`);
    expect(workbook.worksheets.length).toBeGreaterThan(0);
  });
});

describe('report audit entries (T065)', () => {
  it('writes a report AuditEntry for every data view and Excel export', async () => {
    const { AuditEntryModel } = await import('../src/models/audit-entry.model.js');
    const before = await AuditEntryModel.countDocuments({ entityType: 'report' });
    await getReport(adminToken, '/api/reports/obstacles/data');
    await downloadWorkbook(adminToken, '/api/reports/obstacles/excel');
    const entries = await AuditEntryModel.find({ entityType: 'report' })
      .sort({ createdAt: -1 })
      .limit(2)
      .lean();
    expect(await AuditEntryModel.countDocuments({ entityType: 'report' })).toBe(before + 2);
    const formats = entries.map((entry) => (entry.newState as { format?: string }).format).sort();
    expect(formats).toEqual(['data', 'excel']);
    expect(entries.every((entry) => entry.entityId === 'obstacles')).toBe(true);
  });
});
