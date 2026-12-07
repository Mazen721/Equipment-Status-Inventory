import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { FLOOR_LEVEL_SORT_ORDER, type SystemDomainGroup } from 'shared';

// Load server/.env when present (local dev convenience, same as index.ts).
const serverEnvFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.env');
if (existsSync(serverEnvFile)) {
  process.loadEnvFile(serverEnvFile);
}

const { env } = await import('../config/env.js');
const { BuildingModel } = await import('../models/building.model.js');
const { DcReadinessItemModel } = await import('../models/dc-readiness-item.model.js');
const { EquipmentItemModel } = await import('../models/equipment-item.model.js');
const { FloorModel } = await import('../models/floor.model.js');
const { ReadinessAssessmentModel } = await import('../models/readiness-assessment.model.js');
const { ReadinessItemModel } = await import('../models/readiness-item.model.js');
const { SpaceModel } = await import('../models/space.model.js');
const { SystemCategoryModel } = await import('../models/system-category.model.js');
const { UserModel } = await import('../models/user.model.js');
const { VendorModel } = await import('../models/vendor.model.js');
const { parseBuildingsWorkbooks } = await import('./parse-buildings-xlsx.js');
const { parseEquipmentWorkbook } = await import('./parse-equipment-xlsx.js');
const { parseReadinessDocx } = await import('./parse-readiness-docx.js');
const { seedHandoverDemo } = await import('./seed-handover-demo.js');
import type { SeedCounts } from './seed-upsert.js';

const { emptySeedCounts, upsertSeededDocument } = await import('./seed-upsert.js');

const REPO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REFERENCE_DATA_DIR = path.join(REPO_ROOT, 'reference-data');

const VENDOR_SEEDS = [
  {
    code: 'TELETECH',
    name: 'Teletech',
    assignedSystemCodes: ['CCTV', 'ACS', 'NETWORK_DC', 'SWITCHES', 'SERVERS_STORAGE', 'RACKS', 'WIFI', 'SECURITY_APPLIANCES', 'CABLING_DUCTS'],
    contactEngineerName: '',
    phone: '',
    email: '',
    contractReference: 'مقاول توريد وتركيب أجهزة مركز البيانات ومبنى العلوم الإنسانية (جرد MOHESR)',
    isActive: true,
  },
  {
    code: 'WE',
    name: 'WE — المصرية للاتصالات',
    assignedSystemCodes: ['NETWORK_DC', 'IP_TELEPHONY'],
    contactEngineerName: '',
    phone: '',
    email: '',
    contractReference: 'مزود خدمة الإنترنت والاتصال بمركز البيانات',
    isActive: true,
  },
  {
    code: 'ORANGE',
    name: 'Orange',
    assignedSystemCodes: ['WIFI'],
    contactEngineerName: '',
    phone: '',
    email: '',
    contractReference: 'مزود تغطية الواي فاي داخل مباني الجامعة',
    isActive: true,
  },
] as const;

const SYSTEM_SEEDS: readonly {
  code: string;
  nameAr: string;
  shortToken: string;
  domainGroup: SystemDomainGroup;
  showInProgressMatrix: boolean;
}[] = [
  { code: 'CCTV', nameAr: 'كاميرات المراقبة', shortToken: 'CCTV', domainGroup: 'low_current', showInProgressMatrix: true },
  { code: 'ACS', nameAr: 'التحكم في الدخول', shortToken: 'ACS', domainGroup: 'low_current', showInProgressMatrix: true },
  { code: 'PA_AV', nameAr: 'الصوتيات والمرئيات', shortToken: 'PA/AV', domainGroup: 'low_current', showInProgressMatrix: true },
  { code: 'FAS', nameAr: 'إنذار الحريق', shortToken: 'FAS', domainGroup: 'low_current', showInProgressMatrix: true },
  { code: 'UPS', nameAr: 'وحدات الطاقة غير المنقطعة', shortToken: 'UPS', domainGroup: 'ict_infrastructure', showInProgressMatrix: true },
  { code: 'BMS', nameAr: 'نظام إدارة المباني', shortToken: 'BMS', domainGroup: 'low_current', showInProgressMatrix: true },
  { code: 'IP_TELEPHONY', nameAr: 'الهواتف الشبكية', shortToken: 'IP Telephony', domainGroup: 'ict_infrastructure', showInProgressMatrix: true },
  { code: 'NETWORK_DC', nameAr: 'الشبكة ومركز البيانات', shortToken: 'Network/DC', domainGroup: 'ict_infrastructure', showInProgressMatrix: true },
  { code: 'CABLING_DUCTS', nameAr: 'الكابلات والمسارات', shortToken: 'Cabling', domainGroup: 'ict_infrastructure', showInProgressMatrix: false },
  { code: 'RACKS', nameAr: 'الكبائن والراكات', shortToken: 'Racks', domainGroup: 'ict_infrastructure', showInProgressMatrix: false },
  { code: 'SWITCHES', nameAr: 'المحولات', shortToken: 'Switches', domainGroup: 'ict_infrastructure', showInProgressMatrix: false },
  { code: 'WIFI', nameAr: 'الشبكة اللاسلكية', shortToken: 'WiFi', domainGroup: 'ict_infrastructure', showInProgressMatrix: false },
  { code: 'SECURITY_APPLIANCES', nameAr: 'أجهزة الحماية', shortToken: 'Security', domainGroup: 'ict_infrastructure', showInProgressMatrix: false },
  { code: 'SERVERS_STORAGE', nameAr: 'الخوادم والتخزين', shortToken: 'Servers', domainGroup: 'ict_infrastructure', showInProgressMatrix: false },
  { code: 'END_USER_IT', nameAr: 'أجهزة المستخدمين', shortToken: 'End-User IT', domainGroup: 'ict_infrastructure', showInProgressMatrix: false },
  { code: 'ERP', nameAr: 'نظام تخطيط موارد المؤسسة', shortToken: 'ERP', domainGroup: 'digital_systems_licenses', showInProgressMatrix: false },
  { code: 'SIS', nameAr: 'نظام معلومات الطلاب', shortToken: 'SIS', domainGroup: 'digital_systems_licenses', showInProgressMatrix: false },
  { code: 'LMS', nameAr: 'نظام إدارة التعلم', shortToken: 'LMS', domainGroup: 'digital_systems_licenses', showInProgressMatrix: false },
  { code: 'OFFICIAL_EMAIL', nameAr: 'البريد الرسمي', shortToken: 'Email', domainGroup: 'digital_systems_licenses', showInProgressMatrix: false },
  { code: 'SSO', nameAr: 'الدخول الموحد', shortToken: 'SSO', domainGroup: 'digital_systems_licenses', showInProgressMatrix: false },
  { code: 'LICENSES', nameAr: 'التراخيص', shortToken: 'Licenses', domainGroup: 'digital_systems_licenses', showInProgressMatrix: false },
];

const DEMO_USER_SEEDS = [
  { username: 'admin', email: 'admin@mansnu.edu.eg', fullNameAr: 'مدير النظام', titleAr: 'مدير المشروع والتحول الرقمي', role: 'admin' as const },
  { username: 'inspector', email: 'inspector@mansnu.edu.eg', fullNameAr: 'مهندس الفحص والاستلام', titleAr: 'مهندس فحص واستلام ميداني', role: 'inspector' as const },
  { username: 'executive', email: 'executive@mansnu.edu.eg', fullNameAr: 'القيادة الجامعية', titleAr: 'رئيس الجامعة', role: 'executive' as const },
];
export const DEMO_USER_PASSWORD = 'Mnu@Demo2026';

async function seedDemoUsers(counts: SeedCounts): Promise<void> {
  if (!env.seedDemoUsers) {
    console.log('[seed] SEED_DEMO_USERS=false — demo accounts skipped');
    return;
  }
  const passwordHash = await bcrypt.hash(DEMO_USER_PASSWORD, 10);
  for (const seedUser of DEMO_USER_SEEDS) {
    const existing = await UserModel.findOne({ username: seedUser.username });
    if (existing != null) continue;
    await UserModel.create({ ...seedUser, passwordHash, isActive: true, mustChangePassword: true });
    counts.created += 1;
  }
}

async function main(): Promise<void> {
  await mongoose.connect(env.mongodbUri);
  console.log('[seed] connected to MongoDB');
  const countsByEntity = new Map<string, SeedCounts>();
  const countsFor = (entity: string): SeedCounts => {
    const counts = countsByEntity.get(entity) ?? emptySeedCounts();
    countsByEntity.set(entity, counts);
    return counts;
  };

  for (const vendor of VENDOR_SEEDS) {
    await upsertSeededDocument(VendorModel, { code: vendor.code }, { ...vendor }, countsFor('vendors'));
  }
  for (const system of SYSTEM_SEEDS) {
    await upsertSeededDocument(
      SystemCategoryModel,
      { code: system.code },
      { ...system, isActive: true },
      countsFor('systems'),
    );
  }

  const buildingsResult = await parseBuildingsWorkbooks(path.join(REFERENCE_DATA_DIR, 'buildings-survey'));
  for (const warning of buildingsResult.warnings) console.warn(`[seed] ${warning}`);
  const buildingsByCode = new Map<string, InstanceType<typeof BuildingModel>>();
  for (const building of buildingsResult.buildings) {
    await upsertSeededDocument(BuildingModel, { code: building.code }, { ...building }, countsFor('buildings'));
    const saved = await BuildingModel.findOne({ code: building.code });
    if (saved != null) buildingsByCode.set(building.code, saved);
  }

  const floorsByBuildingAndLevel = new Map<string, InstanceType<typeof FloorModel>>();
  const spacesByBuildingCode = new Map<string, InstanceType<typeof SpaceModel>[]>();
  for (const space of buildingsResult.spaces) {
    const building = buildingsByCode.get(space.buildingCode);
    if (building == null) continue;
    const floorKey = `${space.buildingCode}:${space.floorLevel}`;
    let floor = floorsByBuildingAndLevel.get(floorKey);
    if (floor == null) {
      await upsertSeededDocument(
        FloorModel,
        { buildingId: building._id, level: space.floorLevel },
        {
          buildingId: building._id,
          level: space.floorLevel,
          labelAr: space.floorLabelAr,
          sortOrder: FLOOR_LEVEL_SORT_ORDER[space.floorLevel],
          hasIdf: space.floorLevel !== 'ground',
        },
        countsFor('floors'),
      );
      const foundFloor = await FloorModel.findOne({ buildingId: building._id, level: space.floorLevel });
      if (foundFloor != null) {
        floorsByBuildingAndLevel.set(floorKey, foundFloor);
        floor = foundFloor;
      }
    }
    if (floor == null) continue;
    await upsertSeededDocument(
      SpaceModel,
      { buildingId: building._id, code: space.code },
      {
        buildingId: building._id,
        floorId: floor._id,
        code: space.code,
        rawCode: space.rawCode,
        nameAr: space.nameAr,
        spaceType: space.spaceType,
        studentCapacity: space.studentCapacity,
        areaSqm: space.areaSqm,
        attributes: space.attributes,
        peripheralsSummary: space.peripheralsSummary,
      },
      countsFor('spaces'),
    );
    const savedSpace = await SpaceModel.findOne({ buildingId: building._id, code: space.code });
    if (savedSpace != null) {
      const list = spacesByBuildingCode.get(space.buildingCode) ?? [];
      list.push(savedSpace);
      spacesByBuildingCode.set(space.buildingCode, list);
    }
  }

  const equipmentResult = await parseEquipmentWorkbook(
    path.join(REFERENCE_DATA_DIR, 'specs-and-checklists', 'equipment-status-inventory-v2.xlsx'),
  );
  for (const warning of equipmentResult.warnings) console.warn(`[seed] ${warning}`);
  const vendorsByCode = new Map<string, InstanceType<typeof VendorModel>>();
  for (const vendor of await VendorModel.find()) vendorsByCode.set(vendor.code, vendor);
  const systemsByCode = new Map<string, InstanceType<typeof SystemCategoryModel>>();
  for (const system of await SystemCategoryModel.find()) systemsByCode.set(system.code, system);

  for (const dcItem of equipmentResult.dcItems) {
    await upsertSeededDocument(
      DcReadinessItemModel,
      { systemKey: dcItem.systemKey },
      {
        systemKey: dcItem.systemKey,
        nameEn: dcItem.nameEn,
        nameAr: dcItem.nameAr,
        description: dcItem.description,
        status: dcItem.status,
        rawSourceStatus: dcItem.rawSourceStatus,
        hasIssue: dcItem.hasIssue,
        notesFlagBlocker: dcItem.notesFlagBlocker,
        responsibleVendorId:
          dcItem.responsibleVendorCode != null
            ? (vendorsByCode.get(dcItem.responsibleVendorCode)?._id ?? null)
            : null,
        expectedDate: dcItem.expectedDate,
        rawExpectedDateNote: dcItem.rawExpectedDateNote,
        notes: dcItem.notes,
      },
      countsFor('dcReadinessItems'),
    );
  }
  for (const item of equipmentResult.equipmentItems) {
    const building = buildingsByCode.get(item.buildingCode);
    const system = systemsByCode.get(item.systemCode);
    if (building == null || system == null) continue;
    await upsertSeededDocument(
      EquipmentItemModel,
      { seedKey: item.seedKey },
      {
        seedKey: item.seedKey,
        itemCode: item.itemCode,
        mohesrCategory: item.mohesrCategory,
        buildingId: building._id,
        systemId: system._id,
        description: item.description,
        quantity: item.quantity,
        rackTotalU: item.rackTotalU,
        proposedDeliveryDate: item.proposedDeliveryDate,
        currentExpectedDate: item.currentExpectedDate,
        warrantyOrLicenseExpiry: null,
        status: item.status,
        rawSourceStatus: item.rawSourceStatus,
        responsibleVendorId:
          item.responsibleVendorCode != null
            ? (vendorsByCode.get(item.responsibleVendorCode)?._id ?? null)
            : null,
        notes: item.notes,
      },
      countsFor('equipmentItems'),
    );
  }

  const readinessResult = await parseReadinessDocx(
    path.join(REFERENCE_DATA_DIR, 'specs-and-checklists', 'digital-readiness-checklist-v2.docx'),
  );
  for (const warning of readinessResult.warnings) console.warn(`[seed] ${warning}`);
  const existingAssessment = await ReadinessAssessmentModel.findOne();
  if (existingAssessment == null) {
    await ReadinessAssessmentModel.create({
      universityInfo: readinessResult.universityInfo,
      generalNotes: readinessResult.generalNotes,
      signOff: readinessResult.signOff,
      seededFromSource: true,
    });
    countsFor('readinessAssessment').created += 1;
  } else if (existingAssessment.userModifiedAt != null) {
    countsFor('readinessAssessment').skippedUserModified += 1;
  } else {
    existingAssessment.set({
      universityInfo: readinessResult.universityInfo,
      generalNotes: readinessResult.generalNotes,
      signOff: readinessResult.signOff,
      seededFromSource: true,
    });
    await existingAssessment.save();
    countsFor('readinessAssessment').updated += 1;
  }
  for (const item of readinessResult.items) {
    await upsertSeededDocument(
      ReadinessItemModel,
      { code: item.code },
      { ...item, evidenceDocumentIds: [], remediationAction: {} },
      countsFor('readinessItems'),
    );
  }

  await seedDemoUsers(countsFor('demoUsers'));
  const adminUser = await UserModel.findOne({ username: 'admin' });
  const inspectorUser = await UserModel.findOne({ username: 'inspector' });
  const typedSpacesByBuildingCode = new Map(
    [...spacesByBuildingCode.entries()].map(([code, spaces]) => [code, [...spaces]]),
  );
  // The handover demo (plans, points, obstacles, inspections, the approved
  // showcase plan, demo files) is showcase content, not canonical data: it
  // is planted ONLY together with the demo accounts (SEED_DEMO_USERS=true)
  // so a production seed stays exactly the verified canonical dataset.
  if (!env.seedDemoUsers) {
    console.log('[seed] SEED_DEMO_USERS=false — handover demo skipped');
  } else {
    await seedHandoverDemo(
      {
        buildingsByCode,
        systemsByCode,
        vendorsByCode,
        spacesByBuildingCode: typedSpacesByBuildingCode,
        adminUserId: adminUser?._id.toString() ?? null,
        inspectorUserId: inspectorUser?._id.toString() ?? null,
      },
      countsFor('handoverDemo'),
    );
  }

  const [spaceCount, equipmentCount, dcCount, readinessCount] = await Promise.all([
    SpaceModel.countDocuments(),
    EquipmentItemModel.countDocuments(),
    DcReadinessItemModel.countDocuments(),
    ReadinessItemModel.countDocuments(),
  ]);
  console.log('[seed] summary by entity:');
  for (const [entity, counts] of countsByEntity) {
    console.log(
      `  ${entity}: created=${counts.created} updated=${counts.updated} skipped_user_modified=${counts.skippedUserModified}`,
    );
  }
  console.log(
    `[seed] totals: spaces=${spaceCount} equipmentItems=${equipmentCount} dcReadinessItems=${dcCount} readinessItems=${readinessCount}`,
  );
  await mongoose.disconnect();
}

main().catch((err: unknown) => {
  console.error('[seed] failed:', err);
  process.exit(1);
});
