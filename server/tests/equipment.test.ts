import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EQUIPMENT_STATUSES,
  MOHESR_EQUIPMENT_CATEGORIES,
  type EquipmentItem,
  type EquipmentSummary,
} from 'shared';

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let inspectorToken: string;
let executiveToken: string;
let expiredLicenseItemId: string;
let expiringLicenseItemId: string;
let cameraItemId: string;

const DAY_MS = 86_400_000;

async function login(username: string): Promise<string> {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ identifier: username, password: 'Equip@123' })
    .expect(200);
  return response.body.token as string;
}

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * DAY_MS);
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-equipment-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();

  const { UserModel } = await import('../src/models/user.model.js');
  const { BuildingModel } = await import('../src/models/building.model.js');
  const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
  const { VendorModel } = await import('../src/models/vendor.model.js');
  const { EquipmentItemModel } = await import('../src/models/equipment-item.model.js');
  const { DcReadinessItemModel } = await import('../src/models/dc-readiness-item.model.js');

  const passwordHash = await bcrypt.hash('Equip@123', 10);
  await UserModel.create([
    { username: 'eq-admin', email: 'eq-admin@mansnu.edu.eg', passwordHash, fullNameAr: 'مدير الأجهزة', titleAr: 'مدير النظام', role: 'admin', isActive: true },
    { username: 'eq-inspector', email: 'eq-inspector@mansnu.edu.eg', passwordHash, fullNameAr: 'مهندس الأجهزة', titleAr: 'مهندس فحص', role: 'inspector', isActive: true },
    { username: 'eq-executive', email: 'eq-executive@mansnu.edu.eg', passwordHash, fullNameAr: 'قيادة الأجهزة', titleAr: 'رئيس الجامعة', role: 'executive', isActive: true },
  ]);
  adminToken = await login('eq-admin');
  inspectorToken = await login('eq-inspector');
  executiveToken = await login('eq-executive');

  const [buildingDc, buildingB] = await BuildingModel.create([
    { code: 'DC', nameAr: 'مركز البيانات', nameEn: 'Data Center', facultyAr: '—', sortOrder: 0 },
    { code: 'B', nameAr: 'مبنى العلوم الإنسانية', nameEn: 'Humanities', facultyAr: 'العلوم الإنسانية', sortOrder: 2 },
  ]);
  const systems = await SystemCategoryModel.create([
    { code: 'CCTV', nameAr: 'كاميرات المراقبة', shortToken: 'CCTV', domainGroup: 'low_current', showInProgressMatrix: true },
    { code: 'RACKS', nameAr: 'الكبائن والراكات', shortToken: 'Racks', domainGroup: 'ict_infrastructure' },
    { code: 'SWITCHES', nameAr: 'المحولات', shortToken: 'Switches', domainGroup: 'ict_infrastructure' },
    { code: 'LICENSES', nameAr: 'التراخيص', shortToken: 'Licenses', domainGroup: 'digital_systems_licenses' },
    { code: 'END_USER_IT', nameAr: 'أجهزة المستخدمين', shortToken: 'End-User IT', domainGroup: 'ict_infrastructure' },
  ]);
  const systemByCode = new Map(systems.map((s) => [s.code, s]));
  const [vendor] = await VendorModel.create([
    { code: 'TELETECH', name: 'Teletech', assignedSystemCodes: ['CCTV'] },
  ]);

  const baseItem = {
    floorId: undefined,
    proposedDeliveryDate: null,
    currentExpectedDate: null,
    warrantyOrLicenseExpiry: null,
    responsibleVendorId: vendor._id,
    notes: '',
    seededFromSource: true,
  };
  await EquipmentItemModel.create([
    {
      ...baseItem,
      seedKey: 'DC:rack-42u:r16',
      itemCode: 'EQ-DC-001',
      mohesrCategory: 'passive_infrastructure',
      buildingId: buildingDc._id,
      systemId: systemByCode.get('RACKS')!._id,
      description: 'Rack 42U',
      quantity: 10,
      rackTotalU: 42,
      rackFreeU: 30,
      status: 'delivered_not_approved',
      rawSourceStatus: 'Delivered',
    },
    {
      ...baseItem,
      seedKey: 'B:dome-2mp-ip-qnv-6072r1:r38',
      itemCode: 'EQ-B-001',
      mohesrCategory: 'av_security',
      buildingId: buildingB._id,
      systemId: systemByCode.get('CCTV')!._id,
      description: 'Dome camera',
      quantity: 51,
      status: 'delivered_not_approved',
      rawSourceStatus: 'Delivered',
    },
    {
      ...baseItem,
      seedKey: 'DC:core-switch:r20',
      itemCode: 'EQ-DC-002',
      mohesrCategory: 'active_equipment',
      buildingId: buildingDc._id,
      systemId: systemByCode.get('SWITCHES')!._id,
      description: 'Core switch',
      quantity: 2,
      status: 'operating',
    },
    {
      ...baseItem,
      seedKey: 'DC:firewall-license:r90',
      itemCode: 'EQ-DC-090',
      mohesrCategory: 'licenses_certificates',
      buildingId: buildingDc._id,
      systemId: systemByCode.get('LICENSES')!._id,
      description: 'Firewall license (expired)',
      quantity: 1,
      status: 'operating',
      warrantyOrLicenseExpiry: daysFromNow(-1),
    },
    {
      ...baseItem,
      seedKey: 'DC:antivirus-license:r91',
      itemCode: 'EQ-DC-091',
      mohesrCategory: 'licenses_certificates',
      buildingId: buildingDc._id,
      systemId: systemByCode.get('LICENSES')!._id,
      description: 'Antivirus license (expiring)',
      quantity: 3,
      status: 'delivered_not_approved',
      warrantyOrLicenseExpiry: daysFromNow(10),
    },
    {
      ...baseItem,
      seedKey: 'B:archived-pc:r92',
      itemCode: 'EQ-B-092',
      mohesrCategory: 'it_devices',
      buildingId: buildingB._id,
      systemId: systemByCode.get('END_USER_IT')!._id,
      description: 'Archived PC batch',
      quantity: 5,
      status: 'not_delivered',
      isArchived: true,
    },
  ]);
  const allItems = await EquipmentItemModel.find().sort({ itemCode: 1 });
  expiredLicenseItemId = allItems.find((i) => i.itemCode === 'EQ-DC-090')!._id.toString();
  expiringLicenseItemId = allItems.find((i) => i.itemCode === 'EQ-DC-091')!._id.toString();
  cameraItemId = allItems.find((i) => i.itemCode === 'EQ-B-001')!._id.toString();

  const dcBase = {
    description: '',
    rawSourceStatus: undefined,
    responsibleVendorId: null,
    expectedDate: null,
    notes: '',
    seededFromSource: true,
  };
  await DcReadinessItemModel.create([
    { ...dcBase, systemKey: 'internet_connectivity', nameEn: 'Internet Connectivity', nameAr: 'الاتصال بالإنترنت', status: 'operating', notesFlagBlocker: false },
    { ...dcBase, systemKey: 'precision_cooling', nameEn: 'Precision Cooling', nameAr: 'التبريد الدقيق', status: 'partially_operating', notesFlagBlocker: false },
    { ...dcBase, systemKey: 'fire_suppression', nameEn: 'Fire Suppression', nameAr: 'إخماد الحريق', status: 'operating', notesFlagBlocker: true },
    { ...dcBase, systemKey: 'ups', nameEn: 'UPS', nameAr: 'الطاقة غير المنقطعة', status: 'not_delivered', notesFlagBlocker: false },
    { ...dcBase, systemKey: 'power_generator_ats', nameEn: 'Power', nameAr: 'الطاقة والمولد', status: 'delivered_not_approved', notesFlagBlocker: false },
    { ...dcBase, systemKey: 'raised_floor', nameEn: 'Raised Floor', nameAr: 'الأرضية المرتفعة', status: 'delivered_not_installed', notesFlagBlocker: false },
    { ...dcBase, systemKey: 'dc_access_control', nameEn: 'DC Access Control', nameAr: 'تحكم دخول المركز', status: 'operating', notesFlagBlocker: false },
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('Systems Registry (T051)', () => {
  it('lists the seeded systems across all 3 domain groups for any role', async () => {
    const response = await request(app)
      .get('/api/systems')
      .set('Authorization', `Bearer ${executiveToken}`)
      .expect(200);
    const groups = new Set(
      (response.body.systems as Array<{ domainGroup: string }>).map((s) => s.domainGroup),
    );
    expect(groups).toEqual(
      new Set(['low_current', 'ict_infrastructure', 'digital_systems_licenses']),
    );
  });

  it('forbids non-admin system creation and rejects duplicate codes', async () => {
    const payload = {
      code: 'PA_AV',
      nameAr: 'الصوتيات والمرئيات',
      shortToken: 'PA/AV',
      domainGroup: 'low_current',
    };
    await request(app)
      .post('/api/systems')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send(payload)
      .expect(403);
    await request(app)
      .post('/api/systems')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(payload)
      .expect(201);
    await request(app)
      .post('/api/systems')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(payload)
      .expect(409);
    const { AuditEntryModel } = await import('../src/models/audit-entry.model.js');
    const auditCount = await AuditEntryModel.countDocuments({
      entityType: 'system',
      entityCode: 'PA_AV',
    });
    expect(auditCount).toBe(1);
  });
});

describe('MOHESR Section A — DC readiness (T051)', () => {
  it('computes hasIssue by the verbatim rule and counts issues', async () => {
    const response = await request(app)
      .get('/api/dc-readiness')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .expect(200);
    const byKey = new Map(
      (response.body.items as Array<{ systemKey: string; hasIssue: boolean }>).map((item) => [
        item.systemKey,
        item.hasIssue,
      ]),
    );
    expect(byKey.size).toBe(7);
    expect(byKey.get('internet_connectivity')).toBe(false);
    expect(byKey.get('precision_cooling')).toBe(true);
    // operating + notes flag a blocker → still an issue.
    expect(byKey.get('fire_suppression')).toBe(true);
    expect(byKey.get('ups')).toBe(true);
    // delivered_not_approved without a blocker flag → no issue.
    expect(byKey.get('power_generator_ats')).toBe(false);
    expect(byKey.get('raised_floor')).toBe(true);
    expect(byKey.get('dc_access_control')).toBe(false);
    expect(response.body.issuesCount).toBe(4);
  });

  it('lets an inspector update a row (recomputing hasIssue) but forbids the executive', async () => {
    await request(app)
      .patch('/api/dc-readiness/ups')
      .set('Authorization', `Bearer ${executiveToken}`)
      .send({ status: 'operating' })
      .expect(403);
    const response = await request(app)
      .patch('/api/dc-readiness/ups')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({ status: 'operating' })
      .expect(200);
    expect(response.body.item.hasIssue).toBe(false);
    // userModifiedAt is DB provenance, no longer shipped in the DTO
    // (second-pass audit); assert it where it lives.
    const { DcReadinessItemModel } = await import('../src/models/dc-readiness-item.model.js');
    const storedDc = await DcReadinessItemModel.findOne({ key: 'ups' }).lean();
    expect(storedDc?.userModifiedAt).not.toBeNull();
  });
});

describe('Equipment inventory & derived licence overlay (T053)', () => {
  it('derives isLicenseExpired at read time without overwriting the stored status', async () => {
    const response = await request(app)
      .get('/api/equipment')
      .set('Authorization', `Bearer ${executiveToken}`)
      .expect(200);
    const items = response.body.items as EquipmentItem[];
    const expired = items.find((item) => item.id === expiredLicenseItemId);
    expect(expired?.isLicenseExpired).toBe(true);
    expect(expired?.status).toBe('operating');
    const expiring = items.find((item) => item.id === expiringLicenseItemId);
    expect(expiring?.isLicenseExpired).toBe(false);
    const { EquipmentItemModel } = await import('../src/models/equipment-item.model.js');
    const stored = await EquipmentItemModel.findById(expiredLicenseItemId).lean();
    expect(stored?.status).toBe('operating');
  });

  it('hides archived items by default and reveals them to an admin who asks', async () => {
    const fallback = await request(app)
      .get('/api/equipment')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(
      (fallback.body.items as EquipmentItem[]).some((item) => item.itemCode === 'EQ-B-092'),
    ).toBe(false);
    const withArchived = await request(app)
      .get('/api/equipment?includeArchived=true')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(
      (withArchived.body.items as EquipmentItem[]).some((item) => item.itemCode === 'EQ-B-092'),
    ).toBe(true);
  });

  it('filters licenseExpiredOnly and expiringSoon to exactly the matching items', async () => {
    const expiredOnly = await request(app)
      .get('/api/equipment?licenseExpiredOnly=true')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .expect(200);
    expect((expiredOnly.body.items as EquipmentItem[]).map((item) => item.id)).toEqual([
      expiredLicenseItemId,
    ]);
    const expiringSoon = await request(app)
      .get('/api/equipment?expiringSoon=true')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .expect(200);
    expect((expiringSoon.body.items as EquipmentItem[]).map((item) => item.id)).toEqual([
      expiringLicenseItemId,
    ]);
  });

  it('forbids inspector creation, allows inspector updates, forbids executive updates', async () => {
    const { BuildingModel } = await import('../src/models/building.model.js');
    const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
    const building = await BuildingModel.findOne({ code: 'DC' });
    const system = await SystemCategoryModel.findOne({ code: 'CCTV' });
    const payload = {
      itemCode: 'EQ-DC-777',
      mohesrCategory: 'av_security',
      buildingId: building!._id.toString(),
      systemId: system!._id.toString(),
      description: 'Test camera batch',
      quantity: 4,
      status: 'not_delivered',
    };
    await request(app)
      .post('/api/equipment')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send(payload)
      .expect(403);
    const created = await request(app)
      .post('/api/equipment')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(payload)
      .expect(201);
    const createdId = (created.body.item as EquipmentItem).id!;
    await request(app)
      .patch(`/api/equipment/${createdId}`)
      .set('Authorization', `Bearer ${executiveToken}`)
      .send({ status: 'operating' })
      .expect(403);
    const patched = await request(app)
      .patch(`/api/equipment/${createdId}`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({ status: 'operating' })
      .expect(200);
    expect(patched.body.item.status).toBe('operating');
    const { EquipmentItemModel: EquipmentModelForStamp } = await import(
      '../src/models/equipment-item.model.js'
    );
    const storedItem = await EquipmentModelForStamp.findById(createdId).lean();
    expect(storedItem?.userModifiedAt).not.toBeNull();
    // Clean up so the summary assertions below stay on the seeded fixture.
    const { EquipmentItemModel } = await import('../src/models/equipment-item.model.js');
    await EquipmentItemModel.deleteOne({ _id: createdId });
  });
});

describe('Category × Status Summary Matrix (T053)', () => {
  async function fetchSummary(mode: 'items' | 'units'): Promise<EquipmentSummary> {
    const response = await request(app)
      .get(`/api/equipment/summary?mode=${mode}`)
      .set('Authorization', `Bearer ${executiveToken}`)
      .expect(200);
    return response.body.summary as EquipmentSummary;
  }

  it('items mode reconciles with direct DB counts in every cell', async () => {
    const summary = await fetchSummary('items');
    const { EquipmentItemModel } = await import('../src/models/equipment-item.model.js');
    const dbItems = await EquipmentItemModel.find({ isArchived: false }).lean();
    for (const category of MOHESR_EQUIPMENT_CATEGORIES) {
      for (const status of EQUIPMENT_STATUSES) {
        const expected = dbItems.filter(
          (item) => item.mohesrCategory === category && item.status === status,
        ).length;
        expect(summary.matrix[category][status]).toBe(expected);
      }
    }
    expect(summary.grandTotal).toBe(dbItems.length);
    expect(summary.expiredLicensesOverlay).toBe(1);
    expect(summary.sectionA.totalSystems).toBe(7);
    // ups was moved to operating by the earlier inspector test: 4 - 1 = 3.
    expect(summary.sectionA.issuesCount).toBe(3);
  });

  it('units mode weights every cell by quantity', async () => {
    const summary = await fetchSummary('units');
    expect(summary.matrix.av_security.delivered_not_approved).toBe(51);
    expect(summary.matrix.passive_infrastructure.delivered_not_approved).toBe(10);
    expect(summary.matrix.active_equipment.operating).toBe(2);
    expect(summary.matrix.licenses_certificates.operating).toBe(1);
    expect(summary.matrix.licenses_certificates.delivered_not_approved).toBe(3);
    expect(summary.grandTotal).toBe(67);
    expect(summary.expiredLicensesOverlay).toBe(1);
  });

  it('surfaces the 30-day expiring licence in the summary alerts', async () => {
    const summary = await fetchSummary('items');
    expect(summary.expiringLicenses.map((alert) => alert.id)).toEqual([expiringLicenseItemId]);
    // Fixture expiry is now+10d; measured from start-of-today that ceils to
    // 10 or 11 depending on the time of day the suite runs.
    expect(summary.expiringLicenses[0]?.daysRemaining).toBeGreaterThanOrEqual(10);
    expect(summary.expiringLicenses[0]?.daysRemaining).toBeLessThanOrEqual(11);
  });

  it('archiving an item removes it from the matrix totals', async () => {
    const { BuildingModel } = await import('../src/models/building.model.js');
    const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
    const building = await BuildingModel.findOne({ code: 'B' });
    const system = await SystemCategoryModel.findOne({ code: 'END_USER_IT' });
    const created = await request(app)
      .post('/api/equipment')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        itemCode: 'EQ-B-555',
        mohesrCategory: 'it_devices',
        buildingId: building!._id.toString(),
        systemId: system!._id.toString(),
        description: 'Temporary PC batch',
        quantity: 7,
        status: 'not_delivered',
      })
      .expect(201);
    const itemId = (created.body.item as EquipmentItem).id!;
    const before = await fetchSummary('units');
    expect(before.matrix.it_devices.not_delivered).toBe(7);
    await request(app)
      .patch(`/api/equipment/${itemId}/archive`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isArchived: true })
      .expect(200);
    const after = await fetchSummary('units');
    expect(after.matrix.it_devices.not_delivered).toBe(0);
    expect(after.grandTotal).toBe(before.grandTotal - 7);
  });
});

describe('Licence-expiry scheduler job (T054 alerts population)', () => {
  it('alerts for expired, today and +10d licences daily, and ignores +40d (R2-007)', async () => {
    const { EquipmentItemModel } = await import('../src/models/equipment-item.model.js');
    const template = await EquipmentItemModel.findById(expiredLicenseItemId).lean();
    if (template == null) throw new Error('licence fixture missing');

    const todayExpiry = new Date(Date.now() + 2 * 60 * 60 * 1000);
    await EquipmentItemModel.create([
      {
        seedKey: 'R2:licence:today',
        itemCode: 'EQ-DC-092',
        mohesrCategory: template.mohesrCategory,
        buildingId: template.buildingId,
        systemId: template.systemId,
        description: 'Backup license (today)',
        quantity: 1,
        status: 'operating',
        isArchived: false,
        seededFromSource: true,
        warrantyOrLicenseExpiry: todayExpiry,
      },
      {
        seedKey: 'R2:licence:plus40',
        itemCode: 'EQ-DC-093',
        mohesrCategory: template.mohesrCategory,
        buildingId: template.buildingId,
        systemId: template.systemId,
        description: 'Backup license (+40d)',
        quantity: 1,
        status: 'operating',
        isArchived: false,
        seededFromSource: true,
        warrantyOrLicenseExpiry: daysFromNow(40),
      },
    ]);

    const { NotificationModel } = await import('../src/models/notification.model.js');
    await NotificationModel.deleteMany({ kind: 'license_expiring' });

    const { runLicenseExpiryJob } = await import('../src/jobs/scheduler.js');
    const created = await runLicenseExpiryJob(new Date());
    // One active admin × three due items (expired, today, +10d).
    expect(created).toBe(3);

    const notifications = await NotificationModel.find({ kind: 'license_expiring' });
    const forItem = (code: string) =>
      notifications.filter((notification) => notification.bodyAr.includes(code));

    // An already-expired licence is included and uses the distinct
    // "منتهية" wording rather than the 30-day reminder.
    const expired = forItem('EQ-DC-090');
    expect(expired).toHaveLength(1);
    expect(expired[0]!.titleAr).toContain('منتهية');
    expect(expired[0]!.bodyAr).toContain('منتهية');

    // A licence expiring today and one in +10 days still get the reminder.
    expect(forItem('EQ-DC-092')).toHaveLength(1);
    expect(forItem('EQ-DC-092')[0]!.titleAr).not.toContain('منتهية');
    expect(forItem('EQ-DC-091')).toHaveLength(1);

    // +40 days is outside the horizon and must not alert.
    expect(forItem('EQ-DC-093')).toHaveLength(0);

    // Expired alerts are deduped per day, not sent again on the next sweep.
    expect(await runLicenseExpiryJob(new Date())).toBe(0);
  });
});

describe('Excel import & export (T052/T053)', () => {
  async function buildImportWorkbook(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Equipment Data');
    const setRow = (
      rowNumber: number,
      cells: Partial<Record<'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I', string | number>>,
    ) => {
      const row = sheet.getRow(rowNumber);
      for (const [letter, value] of Object.entries(cells)) row.getCell(letter).value = value;
    };
    // Section A row 5: placeholder responsible party must import as null.
    setRow(5, { A: 'Internet Connectivity', C: 'WE', D: 'Connected', G: 'اسم الجهة او المقاول', H: '00-00-2026' });
    // Row 16: canonical rack row, quantity changed 10 → 99, raw "Delivered".
    setRow(16, { B: 'Data Center', C: 'Rack 42U', D: '15-06-2022', E: 99, F: 'Delivered', G: 'Teletech', H: '00-00-2026' });
    // Row 17: quantity 0 violates the loud row-shape validation.
    setRow(17, { B: 'Data Center', C: 'Router AR6280', E: 0, F: 'Delivered', G: 'Teletech' });
    // Row 18: unknown status vocabulary violates the loud row-shape validation.
    setRow(18, { B: 'Data Center', C: 'DMZ S5731-S24T4X', E: 2, F: 'Bogus Status', G: 'Teletech' });
    // Row 38: the camera row — its record was user-edited via the API below,
    // so the import must skip it and keep quantity 51.
    setRow(38, { B: 'مبنى علوم انسانيه', C: 'Dome camera', E: 1, F: 'Delivered', G: 'Teletech' });
    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer as unknown as Uint8Array);
  }

  it('forbids import for non-admin roles', async () => {
    const buffer = await buildImportWorkbook();
    await request(app)
      .post('/api/equipment/import-excel')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .attach('file', buffer, 'equipment.xlsx')
      .expect(403);
  });

  it('maps raw "Delivered" to delivered_not_approved, reports bad rows loudly, and preserves user edits', async () => {
    // Stamp the camera record as user-modified BEFORE importing.
    await request(app)
      .patch(`/api/equipment/${cameraItemId}`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({ notes: 'تم التحقق ميدانياً' })
      .expect(200);

    const buffer = await buildImportWorkbook();
    const response = await request(app)
      .post('/api/equipment/import-excel')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', buffer, 'equipment.xlsx')
      .expect(200);

    expect(response.body.updatedCount).toBeGreaterThanOrEqual(1);
    expect(response.body.dcUpdatedCount).toBeGreaterThanOrEqual(1);
    expect(response.body.skippedUserModifiedCount).toBeGreaterThanOrEqual(1);
    const errorRows = (response.body.rowErrors as Array<{ rowNumber: number }>).map(
      (error) => error.rowNumber,
    );
    expect(errorRows).toContain(17);
    expect(errorRows).toContain(18);

    // BUG-012: import writes + audit entry are committed through runAudited.
    const audit = await request(app)
      .get('/api/audit?entityType=equipment')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(
      (audit.body.entries as Array<{ actionAr: string }>).map((entry) => entry.actionAr),
    ).toContain('استيراد جرد الأجهزة والمعدات من ملف Excel');

    const { EquipmentItemModel } = await import('../src/models/equipment-item.model.js');
    const rack = await EquipmentItemModel.findOne({ seedKey: 'DC:rack-42u:r16' }).lean();
    expect(rack?.quantity).toBe(99);
    expect(rack?.status).toBe('delivered_not_approved');
    expect(rack?.rawSourceStatus).toBe('Delivered');
    // R2-022: importer writes carry the importedAt provenance marker.
    expect(rack?.importedAt).toBeInstanceOf(Date);
    const camera = await EquipmentItemModel.findById(cameraItemId).lean();
    expect(camera?.quantity).toBe(51);

    const { DcReadinessItemModel } = await import('../src/models/dc-readiness-item.model.js');
    const internet = await DcReadinessItemModel.findOne({
      systemKey: 'internet_connectivity',
    }).lean();
    expect(internet?.responsibleVendorId).toBeNull();
    expect(internet?.status).toBe('operating');
    expect(internet?.importedAt).toBeInstanceOf(Date);

    // R2-022: a later seed run must skip imported (not just user-edited) rows.
    // This rack has no userModifiedAt, so importedAt is what protects it.
    const { emptySeedCounts, upsertSeededDocument } = await import('../src/seed/seed-upsert.js');
    const counts = emptySeedCounts();
    await upsertSeededDocument(
      EquipmentItemModel,
      { seedKey: 'DC:rack-42u:r16' },
      { quantity: 1 },
      counts,
    );
    expect(counts.skippedUserModified).toBe(1);
    expect(
      (await EquipmentItemModel.findOne({ seedKey: 'DC:rack-42u:r16' }))?.quantity,
    ).toBe(99);
  });

  it('exports the bilingual MOHESR workbook and records a report audit entry', async () => {
    const response = await request(app)
      .get('/api/equipment/export-excel')
      .set('Authorization', `Bearer ${executiveToken}`)
      .expect(200);
    expect(response.headers['content-type']).toContain('spreadsheetml');
    const { AuditEntryModel } = await import('../src/models/audit-entry.model.js');
    const reportAudits = await AuditEntryModel.countDocuments({
      entityType: 'report',
      'newState.reportType': 'mohesr-equipment',
    });
    expect(reportAudits).toBeGreaterThanOrEqual(1);
  });
});
