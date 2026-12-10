import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROOM_ATTRIBUTE_KEYS, type DashboardOverview, type RoomAttributeKey } from 'shared';

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let executiveToken: string;
let mustChangeToken: string;

const DAY_MS = 86_400_000;

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * DAY_MS);
}

async function login(username: string, password: string): Promise<string> {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ identifier: username, password })
    .expect(200);
  return response.body.token as string;
}

function fullAttributes(
  overrides: Partial<Record<RoomAttributeKey, string>>,
): Record<string, { state: string }> {
  const attributes: Record<string, { state: string }> = {};
  for (const key of ROOM_ATTRIBUTE_KEYS) attributes[key] = { state: 'unknown' };
  for (const [key, state] of Object.entries(overrides)) attributes[key] = { state };
  return attributes;
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-dashboard-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();

  const { UserModel } = await import('../src/models/user.model.js');
  const { BuildingModel } = await import('../src/models/building.model.js');
  const { FloorModel } = await import('../src/models/floor.model.js');
  const { SpaceModel } = await import('../src/models/space.model.js');
  const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
  const { VendorModel } = await import('../src/models/vendor.model.js');
  const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
  const { HandoverPlanModel } = await import('../src/models/handover-plan.model.js');
  const { ObstacleModel } = await import('../src/models/obstacle.model.js');
  const { EquipmentItemModel } = await import('../src/models/equipment-item.model.js');
  const { ReadinessItemModel } = await import('../src/models/readiness-item.model.js');

  const passwordHash = await bcrypt.hash('Dashboard@123', 10);
  const [admin, inspector] = await UserModel.create([
    {
      username: 'dash-admin',
      email: 'dash-admin@mansnu.edu.eg',
      passwordHash,
      fullNameAr: 'مدير لوحة التحكم',
      titleAr: 'مدير النظام',
      role: 'admin',
      isActive: true,
    },
    {
      username: 'dash-inspector',
      email: 'dash-inspector@mansnu.edu.eg',
      passwordHash,
      fullNameAr: 'مهندس لوحة التحكم',
      titleAr: 'مهندس فحص',
      role: 'inspector',
      isActive: true,
    },
    {
      username: 'dash-executive',
      email: 'dash-executive@mansnu.edu.eg',
      passwordHash,
      fullNameAr: 'قيادة لوحة التحكم',
      titleAr: 'رئيس الجامعة',
      role: 'executive',
      isActive: true,
    },
    {
      username: 'dash-fresh',
      email: 'dash-fresh@mansnu.edu.eg',
      passwordHash,
      fullNameAr: 'مستخدم جديد',
      titleAr: 'مهندس فحص',
      role: 'inspector',
      isActive: true,
      mustChangePassword: true,
    },
  ]);

  const [buildingA, buildingG] = await BuildingModel.create([
    { code: 'A', nameAr: 'مبنى A', nameEn: 'Building A', facultyAr: 'كلية الصيدلة', sortOrder: 1 },
    { code: 'G', nameAr: 'مبنى G', nameEn: 'Building G', facultyAr: 'كلية الطب البشري', sortOrder: 7 },
  ]);
  const floorA = await FloorModel.create({
    buildingId: buildingA!._id,
    level: 'ground',
    labelAr: 'الأرضي',
    sortOrder: 0,
  });
  const [cctv, acs, cabling] = await SystemCategoryModel.create([
    { code: 'CCTV', nameAr: 'كاميرات المراقبة', shortToken: 'CCTV', domainGroup: 'low_current', showInProgressMatrix: true },
    { code: 'ACS', nameAr: 'التحكم في الدخول', shortToken: 'ACS', domainGroup: 'low_current', showInProgressMatrix: true },
    { code: 'CABLING_DUCTS', nameAr: 'الكابلات والمسارات', shortToken: 'Cabling', domainGroup: 'ict_infrastructure', showInProgressMatrix: false },
  ]);
  const [teletech, we] = await VendorModel.create([
    { code: 'TELETECH', name: 'Teletech', assignedSystemCodes: ['CCTV', 'ACS'] },
    { code: 'WE', name: 'WE', assignedSystemCodes: ['NETWORK_DC'] },
  ]);

  const pointSpecs = [
    { code: 'P-A-CCTV-1', buildingId: buildingA!._id, systemId: cctv!._id, status: 'passed' },
    { code: 'P-A-CCTV-2', buildingId: buildingA!._id, systemId: cctv!._id, status: 'passed' },
    { code: 'P-A-CCTV-3', buildingId: buildingA!._id, systemId: cctv!._id, status: 'blocked' },
    { code: 'P-A-ACS-1', buildingId: buildingA!._id, systemId: acs!._id, status: 'pending' },
    { code: 'P-G-CCTV-1', buildingId: buildingG!._id, systemId: cctv!._id, status: 'not_testable' },
    { code: 'P-G-CCTV-2', buildingId: buildingG!._id, systemId: cctv!._id, status: 'pending' },
    // Archived points must vanish from every dashboard number (FR-002).
    { code: 'P-A-CCTV-ARCHIVED', buildingId: buildingA!._id, systemId: cctv!._id, status: 'passed', isArchived: true },
    // Points in non-matrix systems never enter the matrix or the KPI totals.
    { code: 'P-A-CABLING-1', buildingId: buildingA!._id, systemId: cabling!._id, status: 'passed' },
  ];
  const points = await HandoverPointModel.create(
    pointSpecs.map((spec) => ({
      code: spec.code,
      buildingId: spec.buildingId,
      systemId: spec.systemId,
      titleAr: `نقطة ${spec.code}`,
      descriptionAr: '',
      assignedInspectorId: inspector!._id,
      responsibleVendorId: teletech!._id,
      status: spec.status,
      isArchived: spec.isArchived ?? false,
    })),
  );
  const pointByCode = new Map(points.map((point) => [point.code, point]));

  await ObstacleModel.create([
    {
      code: 'OBS-T-1', handoverPointId: pointByCode.get('P-A-CCTV-3')!._id, buildingId: buildingA!._id,
      systemId: cctv!._id, categoryAr: 'تجهيزات', descriptionAr: 'معوق أول', severity: 'high',
      status: 'open', responsibleVendorId: teletech!._id, reportedById: inspector!._id,
      reportedAt: daysFromNow(-2), targetDeadline: daysFromNow(5),
    },
    {
      code: 'OBS-T-2', handoverPointId: pointByCode.get('P-A-CCTV-3')!._id, buildingId: buildingA!._id,
      systemId: cctv!._id, categoryAr: 'تجهيزات', descriptionAr: 'معوق متجاوز', severity: 'medium',
      status: 'in_progress', responsibleVendorId: teletech!._id, reportedById: inspector!._id,
      reportedAt: daysFromNow(-20), targetDeadline: daysFromNow(-3),
    },
    {
      code: 'OBS-T-3', handoverPointId: pointByCode.get('P-G-CCTV-1')!._id, buildingId: buildingG!._id,
      systemId: cctv!._id, categoryAr: 'تعارض', descriptionAr: 'معوق قيد مراجعة التعارض', severity: 'critical',
      status: 'conflict_review', responsibleVendorId: we!._id, reportedById: inspector!._id,
      reportedAt: daysFromNow(-1), targetDeadline: daysFromNow(2),
    },
    {
      code: 'OBS-T-4', handoverPointId: pointByCode.get('P-A-CCTV-1')!._id, buildingId: buildingA!._id,
      systemId: cctv!._id, categoryAr: 'تجهيزات', descriptionAr: 'معوق مغلق', severity: 'low',
      status: 'closed', responsibleVendorId: teletech!._id, reportedById: inspector!._id,
      reportedAt: daysFromNow(-30), targetDeadline: daysFromNow(-10), closedAt: daysFromNow(-9),
    },
    {
      code: 'OBS-T-5', handoverPointId: pointByCode.get('P-G-CCTV-2')!._id, buildingId: buildingG!._id,
      systemId: cctv!._id, categoryAr: 'تجهيزات', descriptionAr: 'معوق بانتظار إعادة الفحص', severity: 'high',
      status: 'awaiting_retest', responsibleVendorId: we!._id, reportedById: inspector!._id,
      reportedAt: daysFromNow(-4), targetDeadline: daysFromNow(40),
    },
  ]);

  await SpaceModel.create([
    {
      buildingId: buildingA!._id, floorId: floorA._id, code: 'A101', rawCode: 'A101',
      nameAr: 'قاعة A101', spaceType: 'classroom',
      attributes: fullAttributes({ wifi: 'not_installed', electronicDoors: 'installed_inactive', interactiveScreen: 'operating' }),
      peripheralsSummary: { labPcCount: 10, officePcCount: 2, zeroThinClientCount: 3, printerBwCount: 0, printerColorCount: 0, copierCount: 0, scannerCount: 0 },
    },
    {
      buildingId: buildingA!._id, floorId: floorA._id, code: 'A102', rawCode: 'A102',
      nameAr: 'قاعة A102', spaceType: 'classroom',
      attributes: fullAttributes({ wifi: 'unknown', electronicDoors: 'operating', interactiveScreen: 'not_installed' }),
      peripheralsSummary: { labPcCount: 5, officePcCount: 0, zeroThinClientCount: 0, printerBwCount: 0, printerColorCount: 0, copierCount: 0, scannerCount: 0 },
    },
    {
      buildingId: buildingA!._id, floorId: floorA._id, code: 'A103', rawCode: 'A103',
      nameAr: 'قاعة A103', spaceType: 'classroom',
      attributes: fullAttributes({ wifi: 'operating', electronicDoors: 'installed_inactive', interactiveScreen: 'operating' }),
      peripheralsSummary: { labPcCount: 0, officePcCount: 0, zeroThinClientCount: 0, printerBwCount: 0, printerColorCount: 0, copierCount: 0, scannerCount: 0 },
    },
    {
      buildingId: buildingA!._id, floorId: floorA._id, code: 'A104', rawCode: 'A104',
      nameAr: 'قاعة مؤرشفة', spaceType: 'classroom', isArchived: true,
      attributes: fullAttributes({ wifi: 'not_installed', electronicDoors: 'installed_inactive' }),
      peripheralsSummary: { labPcCount: 99, officePcCount: 0, zeroThinClientCount: 0, printerBwCount: 0, printerColorCount: 0, copierCount: 0, scannerCount: 0 },
    },
  ]);

  const equipmentSpecs = [
    { seedKey: 'eq-expiring', itemCode: 'EQ-EXPIRING', expiry: daysFromNow(10) },
    { seedKey: 'eq-expired', itemCode: 'EQ-EXPIRED', expiry: daysFromNow(-5) },
    { seedKey: 'eq-later', itemCode: 'EQ-LATER', expiry: daysFromNow(90) },
    { seedKey: 'eq-archived', itemCode: 'EQ-ARCHIVED', expiry: daysFromNow(1), isArchived: true },
    { seedKey: 'eq-none', itemCode: 'EQ-NONE', expiry: null },
  ];
  await EquipmentItemModel.create(
    equipmentSpecs.map((spec) => ({
      seedKey: spec.seedKey,
      itemCode: spec.itemCode,
      mohesrCategory: 'active_equipment',
      buildingId: buildingA!._id,
      systemId: cctv!._id,
      description: `جهاز ${spec.itemCode}`,
      quantity: 1,
      status: 'operating',
      warrantyOrLicenseExpiry: spec.expiry,
      responsibleVendorId: teletech!._id,
      isArchived: spec.isArchived ?? false,
    })),
  );

  await HandoverPlanModel.create([
    {
      buildingId: buildingA!._id, systemId: cctv!._id, targetStartDate: daysFromNow(-30),
      targetEndDate: daysFromNow(15), plannedPointCount: 3, approvalStatus: 'in_progress',
    },
    {
      buildingId: buildingA!._id, systemId: acs!._id, targetStartDate: daysFromNow(-30),
      targetEndDate: daysFromNow(60), plannedPointCount: 1, approvalStatus: 'in_progress',
    },
    {
      buildingId: buildingG!._id, systemId: cctv!._id, targetStartDate: daysFromNow(-60),
      targetEndDate: daysFromNow(3), plannedPointCount: 2, approvalStatus: 'approved',
    },
  ]);

  const readinessSpecs = [
    { code: 'CV-01', sectionNumber: 1, response: 'yes' },
    { code: 'CV-02', sectionNumber: 1, response: 'partially' },
    { code: 'CV-03', sectionNumber: 1, response: 'no' },
    { code: 'CV-04', sectionNumber: 1, response: 'na' },
    { code: 'CB-01', sectionNumber: 2, response: 'yes' },
    { code: 'CB-02', sectionNumber: 2, response: 'yes' },
    { code: 'NS-01', sectionNumber: 3, response: 'na' },
    { code: 'NS-02', sectionNumber: 3, response: 'na' },
    { code: 'I-01', sectionNumber: 4, response: 'unanswered' },
  ];
  await ReadinessItemModel.create(
    readinessSpecs.map((spec, index) => ({
      code: spec.code,
      sectionNumber: spec.sectionNumber,
      sectionTitleEn: `Section ${spec.sectionNumber}`,
      sectionTitleAr: `القسم ${spec.sectionNumber}`,
      subTableIndex: 1,
      subTableCode: '1.A',
      subTableTitle: 'جدول فرعي',
      sortOrder: index + 1,
      promptEn: `Prompt ${spec.code}`,
      promptAr: `بند ${spec.code}`,
      response: spec.response,
    })),
  );

  adminToken = await login('dash-admin', 'Dashboard@123');
  executiveToken = await login('dash-executive', 'Dashboard@123');
  mustChangeToken = await login('dash-fresh', 'Dashboard@123');
  void admin;
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

async function fetchOverview(token: string): Promise<DashboardOverview> {
  const response = await request(app)
    .get('/api/dashboard/overview')
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  return response.body as DashboardOverview;
}

describe('executive dashboard overview (T038)', () => {
  it('rejects anonymous callers and users who still owe a password change', async () => {
    await request(app).get('/api/dashboard/overview').expect(401);
    const blocked = await request(app)
      .get('/api/dashboard/overview')
      .set('Authorization', `Bearer ${mustChangeToken}`)
      .expect(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });

  it('serves the read-only overview to an executive', async () => {
    const overview = await fetchOverview(executiveToken);
    expect(overview.kpis.buildingsCount).toBe(2);
  });

  it('reconciles matrix cells with KPI totals exactly (SC-004)', async () => {
    const overview = await fetchOverview(adminToken);
    const cellTotal = overview.buildingSystemMatrix.reduce((sum, cell) => sum + cell.totalCount, 0);
    const cellPassed = overview.buildingSystemMatrix.reduce((sum, cell) => sum + cell.passedCount, 0);
    const cellBlocked = overview.buildingSystemMatrix.reduce((sum, cell) => sum + cell.blockedCount, 0);
    // The cabling point (non-matrix system) and the archived point are excluded.
    expect(overview.kpis.totalPoints).toBe(6);
    expect(cellTotal).toBe(overview.kpis.totalPoints);
    expect(cellPassed).toBe(overview.kpis.passedPoints);
    expect(cellBlocked).toBe(overview.kpis.blockedPoints);
    expect(overview.kpis.passedPoints).toBe(2);
    expect(overview.kpis.blockedPoints).toBe(1);
    expect(overview.kpis.pendingPoints).toBe(2);
    expect(overview.kpis.notTestablePoints).toBe(1);
    expect(overview.kpis.overallCompletionPercentage).toBe(33);
  });

  it('computes per-cell percentages and nulls empty cells', async () => {
    const overview = await fetchOverview(adminToken);
    const cellFor = (buildingCode: string, systemCode: string) =>
      overview.buildingSystemMatrix.find(
        (cell) => cell.buildingCode === buildingCode && cell.systemCode === systemCode,
      );
    expect(cellFor('A', 'CCTV')).toMatchObject({ totalCount: 3, passedCount: 2, blockedCount: 1, completionPercentage: 67 });
    expect(cellFor('A', 'ACS')).toMatchObject({ totalCount: 1, pendingCount: 1, completionPercentage: 0 });
    expect(cellFor('G', 'CCTV')).toMatchObject({ totalCount: 2, notTestableCount: 1, pendingCount: 1, completionPercentage: 0 });
    expect(cellFor('G', 'ACS')).toMatchObject({ totalCount: 0, completionPercentage: null });
    // The non-matrix cabling system never becomes a matrix column.
    expect(overview.matrixSystems.map((system) => system.systemCode)).toEqual(['CCTV', 'ACS']);
    expect(overview.matrixBuildings.map((building) => building.buildingCode)).toEqual(['A', 'G']);
  });

  it('breaks obstacles down by severity, status, and vendor over active records', async () => {
    const overview = await fetchOverview(adminToken);
    expect(overview.kpis.openObstaclesCount).toBe(4);
    expect(overview.kpis.overdueObstaclesCount).toBe(1);
    expect(overview.kpis.conflictReviewObstaclesCount).toBe(1);
    expect(overview.kpis.awaitingRetestObstaclesCount).toBe(1);
    expect(overview.obstaclesBySeverity).toEqual({ critical: 1, high: 2, medium: 1, low: 0 });
    expect(overview.obstaclesByStatus).toEqual({
      open: 1,
      conflict_review: 1,
      in_progress: 1,
      awaiting_retest: 1,
      closed: 1,
    });
    const teletech = overview.obstaclesByVendor.find((row) => row.vendorCode === 'TELETECH');
    const we = overview.obstaclesByVendor.find((row) => row.vendorCode === 'WE');
    expect(teletech).toMatchObject({ openCount: 2, overdueCount: 1, conflictReviewCount: 0, closedCount: 1 });
    expect(we).toMatchObject({ openCount: 2, overdueCount: 0, conflictReviewCount: 1, closedCount: 0 });
  });

  it('summarizes room readiness without counting unknown cells as gaps', async () => {
    const overview = await fetchOverview(adminToken);
    expect(overview.roomTotals).toEqual({
      totalSpaces: 3,
      smartClassroomsCount: 2,
      roomsWithInactiveElectronicDoors: 2,
      // A102 recorded wifi as unknown — it must NOT count as lacking Wi-Fi,
      // and the archived A104 must not count at all.
      roomsLackingWifi: 1,
      labPcTotal: 15,
      officePcTotal: 2,
      zeroThinClientTotal: 3,
    });
    const gapFor = (key: string) =>
      overview.roomReadinessSummary.find((gap) => gap.attributeKey === key);
    expect(gapFor('wifi')).toEqual({ attributeKey: 'wifi', missingCount: 1, inactiveCount: 0 });
    expect(gapFor('electronicDoors')).toEqual({
      attributeKey: 'electronicDoors',
      missingCount: 0,
      inactiveCount: 2,
    });
    expect(overview.roomReadinessSummary).toHaveLength(ROOM_ATTRIBUTE_KEYS.length);
  });

  it('raises 30-day license, obstacle, and plan alerts sorted by urgency', async () => {
    const overview = await fetchOverview(adminToken);
    expect(overview.kpis.equipmentCount).toBe(4);
    expect(overview.kpis.licensesExpiringWithin30DaysCount).toBe(2);
    const kinds = overview.alerts.map((alert) => alert.kind);
    expect(kinds).toEqual([
      'license_expired',
      'obstacle_overdue',
      'obstacle_deadline',
      'obstacle_deadline',
      'license_expiring',
      'plan_deadline',
    ]);
    expect(overview.alerts.map((alert) => alert.daysRemaining)).toEqual([-5, -3, 2, 5, 10, 15]);
  });

  it('agrees with the plans list on which past-due plans are delayed (R2-024)', async () => {
    const { BuildingModel } = await import('../src/models/building.model.js');
    const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
    const { HandoverPlanModel } = await import('../src/models/handover-plan.model.js');
    const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
    const [buildingA, buildingG, cabling] = await Promise.all([
      BuildingModel.findOne({ code: 'A' }),
      BuildingModel.findOne({ code: 'G' }),
      SystemCategoryModel.findOne({ code: 'CABLING_DUCTS' }),
    ]);

    // Past due but 100% complete: the list says not delayed, so the dashboard
    // must not raise an overdue plan alert for it.
    const completePlan = await HandoverPlanModel.create({
      buildingId: buildingA!._id,
      systemId: cabling!._id,
      targetStartDate: daysFromNow(-30),
      targetEndDate: daysFromNow(-5),
      plannedPointCount: 1,
      approvalStatus: 'in_progress',
    });
    // Past due with an unfinished point: delayed on both surfaces.
    await HandoverPointModel.create({
      code: 'P-G-CABLING-DELAYED',
      buildingId: buildingG!._id,
      systemId: cabling!._id,
      titleAr: 'نقطة متأخرة',
      status: 'pending',
    });
    const delayedPlan = await HandoverPlanModel.create({
      buildingId: buildingG!._id,
      systemId: cabling!._id,
      targetStartDate: daysFromNow(-30),
      targetEndDate: daysFromNow(-5),
      plannedPointCount: 1,
      approvalStatus: 'in_progress',
    });

    const overview = await fetchOverview(adminToken);
    const alertsFor = (planId: { toString(): string }) =>
      overview.alerts.filter((alert) => alert.relatedEntityId === planId.toString());
    expect(alertsFor(completePlan._id)).toHaveLength(0);
    const delayedAlerts = alertsFor(delayedPlan._id);
    expect(delayedAlerts).toHaveLength(1);
    expect(delayedAlerts[0]!.detailAr).toContain('تجاوزت');

    const list = await request(app)
      .get('/api/handover-plans')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const byId = new Map(
      (list.body.plans as Array<{ id: string; isDelayed: boolean; completionPct: number }>).map(
        (plan) => [plan.id, plan],
      ),
    );
    expect(byId.get(completePlan._id.toString())).toMatchObject({
      isDelayed: false,
      completionPct: 100,
    });
    expect(byId.get(delayedPlan._id.toString())).toMatchObject({ isDelayed: true });
  });

  it('scores readiness sections with na items outside the denominator', async () => {
    const overview = await fetchOverview(adminToken);
    const section = (number: number) =>
      overview.readinessSectionScores.find((score) => score.sectionNumber === number);
    // Section 1: yes + partially + no over 3 applicable items (na excluded)
    // → (1 + 0.5) / 3 = 50%.
    expect(section(1)).toMatchObject({ totalItems: 4, yesCount: 1, partiallyCount: 1, noCount: 1, naCount: 1, scorePercentage: 50 });
    expect(section(2)).toMatchObject({ totalItems: 2, scorePercentage: 100 });
    // Section 3 is entirely `na` — no applicable items, so no fake score.
    expect(section(3)).toMatchObject({ totalItems: 2, scorePercentage: null });
    expect(section(4)).toMatchObject({ totalItems: 1, unansweredCount: 1, scorePercentage: 0 });
  });
});
