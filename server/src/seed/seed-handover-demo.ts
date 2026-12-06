import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { ulid } from 'ulid';
import { env } from '../config/env.js';
import type { BuildingDocument } from '../models/building.model.js';
import { EngineeringDocumentModel } from '../models/engineering-document.model.js';
import { FloorPlanModel } from '../models/floor-plan.model.js';
import { HandoverPlanModel } from '../models/handover-plan.model.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import { ObstacleModel } from '../models/obstacle.model.js';
import type { SpaceDocument } from '../models/space.model.js';
import { StoredFileModel } from '../models/stored-file.model.js';
import type { SystemCategoryDocument } from '../models/system-category.model.js';
import type { VendorDocument } from '../models/vendor.model.js';
import type { SeedCounts } from './seed-upsert.js';

// Representative handover seed (T032): plans + points for the two buildings
// whose source surveys document real snags (Building G inactive electronic
// doors, Building E manual locks), one floor plan and one As-Built document
// backed by real files written into UPLOAD_DIR so downloads work end-to-end.
export interface HandoverSeedContext {
  buildingsByCode: Map<string, BuildingDocument>;
  systemsByCode: Map<string, SystemCategoryDocument>;
  vendorsByCode: Map<string, VendorDocument>;
  spacesByBuildingCode: Map<string, SpaceDocument[]>;
  adminUserId: string | null;
  inspectorUserId: string | null;
}

const DAY_MS = 86_400_000;

interface PointSeedSpec {
  code: string;
  buildingCode: string;
  systemCode: string;
  space: SpaceDocument;
  titleAr: string;
  descriptionAr: string;
  status: 'passed' | 'blocked' | 'pending';
}

async function upsertPlan(
  context: HandoverSeedContext,
  buildingCode: string,
  systemCode: string,
  plannedPointCount: number,
  counts: SeedCounts,
): Promise<void> {
  const building = context.buildingsByCode.get(buildingCode);
  const system = context.systemsByCode.get(systemCode);
  if (building == null || system == null) return;
  const existing = await HandoverPlanModel.findOne({
    buildingId: building._id,
    systemId: system._id,
  });
  if (existing != null) {
    if (existing.userModifiedAt != null) counts.skippedUserModified += 1;
    return;
  }
  await HandoverPlanModel.create({
    buildingId: building._id,
    systemId: system._id,
    targetStartDate: new Date('2026-09-01T00:00:00.000Z'),
    targetEndDate: new Date('2026-12-31T00:00:00.000Z'),
    plannedPointCount,
    leadInspectorId: context.inspectorUserId,
    approvalStatus: 'in_progress',
    seededFromSource: true,
  });
  counts.created += 1;
}

async function upsertPoint(
  context: HandoverSeedContext,
  spec: PointSeedSpec,
  counts: SeedCounts,
): Promise<void> {
  const building = context.buildingsByCode.get(spec.buildingCode);
  const system = context.systemsByCode.get(spec.systemCode);
  if (building == null || system == null) return;
  const existing = await HandoverPointModel.findOne({ code: spec.code });
  if (existing != null) {
    if (existing.userModifiedAt != null) counts.skippedUserModified += 1;
    return;
  }
  await HandoverPointModel.create({
    code: spec.code,
    buildingId: building._id,
    floorId: spec.space.floorId,
    spaceId: spec.space._id,
    systemId: system._id,
    titleAr: spec.titleAr,
    descriptionAr: spec.descriptionAr,
    assignedInspectorId: context.inspectorUserId,
    responsibleVendorId: context.vendorsByCode.get('TELETECH')?._id ?? null,
    status: spec.status,
    revision: 1,
    lastInspectedAt: spec.status === 'pending' ? null : new Date(),
    lastInspectedById: spec.status === 'pending' ? null : context.inspectorUserId,
    seededFromSource: true,
  });
  counts.created += 1;
}

async function upsertObstacle(
  context: HandoverSeedContext,
  spec: {
    code: string;
    pointCode: string;
    categoryAr: string;
    descriptionAr: string;
    severity: 'high' | 'medium';
    deadlineDays: number;
  },
  counts: SeedCounts,
): Promise<void> {
  if (context.adminUserId == null) return;
  const existing = await ObstacleModel.findOne({ code: spec.code });
  if (existing != null) return;
  const point = await HandoverPointModel.findOne({ code: spec.pointCode });
  const vendor = context.vendorsByCode.get('TELETECH');
  if (point == null || vendor == null) return;
  const now = new Date();
  await ObstacleModel.create({
    code: spec.code,
    handoverPointId: point._id,
    buildingId: point.buildingId,
    floorId: point.floorId,
    spaceId: point.spaceId,
    systemId: point.systemId,
    categoryAr: spec.categoryAr,
    descriptionAr: spec.descriptionAr,
    severity: spec.severity,
    status: 'open',
    responsibleVendorId: vendor._id,
    reportedById: context.inspectorUserId ?? context.adminUserId,
    reportedAt: now,
    targetDeadline: new Date(now.getTime() + spec.deadlineDays * DAY_MS),
    evidenceFileIds: [],
    resolutionFileIds: [],
  });
  counts.created += 1;
}

async function ensureSeedStoredFile(spec: {
  storageFileName: string;
  originalName: string;
  mimeType: string;
  content: string;
  category: 'floor_plan' | 'engineering_doc';
  uploadedById: string;
}): Promise<{ fileId: string; sizeBytes: number }> {
  const existing = await StoredFileModel.findOne({ storageRelativePath: spec.storageFileName });
  if (existing != null) return { fileId: existing.fileId, sizeBytes: existing.sizeBytes };
  await fs.mkdir(env.uploadDir, { recursive: true });
  const buffer = Buffer.from(spec.content, 'utf8');
  await fs.writeFile(path.join(env.uploadDir, spec.storageFileName), buffer);
  const created = await StoredFileModel.create({
    fileId: ulid(),
    originalName: spec.originalName,
    storageRelativePath: spec.storageFileName,
    mimeType: spec.mimeType,
    sizeBytes: buffer.length,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    uploadedById: spec.uploadedById,
    category: spec.category,
    linkedEntityType: null,
    linkedEntityId: null,
    isOrphanCandidate: false,
  });
  return { fileId: created.fileId, sizeBytes: created.sizeBytes };
}

const G_GROUND_PLAN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
  <rect x="10" y="10" width="1180" height="780" fill="#f4f7fa" stroke="#04143b" stroke-width="6"/>
  <rect x="60" y="60" width="320" height="220" fill="#ffffff" stroke="#04143b" stroke-width="3"/>
  <rect x="420" y="60" width="320" height="220" fill="#ffffff" stroke="#04143b" stroke-width="3"/>
  <rect x="780" y="60" width="360" height="220" fill="#ffffff" stroke="#04143b" stroke-width="3"/>
  <rect x="60" y="340" width="500" height="380" fill="#ffffff" stroke="#04143b" stroke-width="3"/>
  <rect x="620" y="340" width="520" height="380" fill="#ffffff" stroke="#04143b" stroke-width="3"/>
  <text x="600" y="420" font-size="36" text-anchor="middle" fill="#04143b">مخطط الدور الأرضي — مبنى G (كلية الطب البشري)</text>
</svg>`;

const MINIMAL_PDF = `%PDF-1.4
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
`;

export async function seedHandoverDemo(
  context: HandoverSeedContext,
  counts: SeedCounts,
): Promise<void> {
  const gSpaces = (context.spacesByBuildingCode.get('G') ?? []).slice(0, 6);
  const eSpaces = (context.spacesByBuildingCode.get('E') ?? []).slice(0, 4);

  await upsertPlan(context, 'G', 'ACS', 6, counts);
  await upsertPlan(context, 'G', 'CCTV', 4, counts);
  await upsertPlan(context, 'E', 'ACS', 4, counts);

  const gAcsStatuses: PointSeedSpec['status'][] = ['passed', 'passed', 'blocked', 'blocked', 'pending', 'pending'];
  for (const [index, space] of gSpaces.entries()) {
    await upsertPoint(
      context,
      {
        code: `HP-G-ACS-${String(index + 1).padStart(3, '0')}`,
        buildingCode: 'G',
        systemCode: 'ACS',
        space,
        titleAr: `نقطة استلام تحكم بالدخول — ${space.code}`,
        descriptionAr: 'فحص قارئ البطاقات والقفل المغناطيسي وحساس الباب وزر الخروج',
        status: gAcsStatuses[index] ?? 'pending',
      },
      counts,
    );
  }
  const gCctvStatuses: PointSeedSpec['status'][] = ['passed', 'pending', 'pending', 'pending'];
  for (const [index, space] of gSpaces.slice(0, 4).entries()) {
    await upsertPoint(
      context,
      {
        code: `HP-G-CCTV-${String(index + 1).padStart(3, '0')}`,
        buildingCode: 'G',
        systemCode: 'CCTV',
        space,
        titleAr: `نقطة استلام كاميرات مراقبة — ${space.code}`,
        descriptionAr: 'فحص جودة الصورة وزاوية التغطية والتسجيل على VMS',
        status: gCctvStatuses[index] ?? 'pending',
      },
      counts,
    );
  }
  const eAcsStatuses: PointSeedSpec['status'][] = ['passed', 'blocked', 'pending', 'pending'];
  for (const [index, space] of eSpaces.entries()) {
    await upsertPoint(
      context,
      {
        code: `HP-E-ACS-${String(index + 1).padStart(3, '0')}`,
        buildingCode: 'E',
        systemCode: 'ACS',
        space,
        titleAr: `نقطة استلام تحكم بالدخول — ${space.code}`,
        descriptionAr: 'فحص قارئ البطاقات والقفل المغناطيسي وحساس الباب وزر الخروج',
        status: eAcsStatuses[index] ?? 'pending',
      },
      counts,
    );
  }

  // The documented Building G snag: every electronic door is installed but
  // not activated (research §4.3 row 7 / building survey G column L).
  await upsertObstacle(
    context,
    {
      code: 'OBS-2026-0001',
      pointCode: 'HP-G-ACS-003',
      categoryAr: 'أبواب إلكترونية غير مفعلة',
      descriptionAr: 'الأبواب الإلكترونية مركبة في مبنى G لكنها غير مفعلة — يلزم استكمال البرمجة والربط بوحدة التحكم الرئيسية',
      severity: 'high',
      deadlineDays: 21,
    },
    counts,
  );
  await upsertObstacle(
    context,
    {
      code: 'OBS-2026-0002',
      pointCode: 'HP-G-ACS-004',
      categoryAr: 'أبواب إلكترونية غير مفعلة',
      descriptionAr: 'قارئ البطاقات مركب ولا يستجيب — الباب يعمل بالقفل العادي فقط حتى التفعيل',
      severity: 'medium',
      deadlineDays: 21,
    },
    counts,
  );
  await upsertObstacle(
    context,
    {
      code: 'OBS-2026-0003',
      pointCode: 'HP-E-ACS-002',
      categoryAr: 'أقفال يدوية غير إلكترونية',
      descriptionAr: 'الباب مقفل بقفل عادي يدوي ولم يتم تركيب القفل المغناطيسي وقارئ البطاقات بعد',
      severity: 'medium',
      deadlineDays: 30,
    },
    counts,
  );

  if (context.adminUserId == null) return;
  const gBuilding = context.buildingsByCode.get('G');
  const acsSystem = context.systemsByCode.get('ACS');
  if (gBuilding == null || acsSystem == null) return;

  const planFile = await ensureSeedStoredFile({
    storageFileName: 'seed-g-ground-plan.svg',
    originalName: 'مخطط الدور الأرضي — مبنى G.svg',
    mimeType: 'image/svg+xml',
    content: G_GROUND_PLAN_SVG,
    category: 'floor_plan',
    uploadedById: context.adminUserId,
  });
  const existingPlan = await FloorPlanModel.findOne({
    buildingId: gBuilding._id,
    titleAr: 'مخطط الدور الأرضي — مبنى G',
  });
  if (existingPlan == null) {
    const plan = await FloorPlanModel.create({
      scope: 'floor',
      buildingId: gBuilding._id,
      titleAr: 'مخطط الدور الأرضي — مبنى G',
      currentVersion: 1,
      fileId: planFile.fileId,
      fileKind: 'image',
      pageCount: 1,
      pageDimensions: [{ pageNumber: 1, widthPx: 1200, heightPx: 800, rotationDeg: 0 }],
      versions: [
        {
          version: 1,
          fileId: planFile.fileId,
          uploadedById: context.adminUserId,
          uploadedAt: new Date(),
        },
      ],
      customMarkers: [],
      seededFromSource: true,
    });
    await StoredFileModel.updateOne(
      { fileId: planFile.fileId },
      { linkedEntityType: 'floor_plan', linkedEntityId: plan._id.toString() },
    );
    counts.created += 1;
  }

  const documentFile = await ensureSeedStoredFile({
    storageFileName: 'seed-g-acs-asbuilt.pdf',
    originalName: 'مخططات As-Built — تحكم بالدخول مبنى G.pdf',
    mimeType: 'application/pdf',
    content: MINIMAL_PDF,
    category: 'engineering_doc',
    uploadedById: context.adminUserId,
  });
  const existingDocument = await EngineeringDocumentModel.findOne({ code: 'DOC-G-ACS-ASBUILT-001' });
  if (existingDocument == null) {
    const document = await EngineeringDocumentModel.create({
      code: 'DOC-G-ACS-ASBUILT-001',
      titleAr: 'مخططات As-Built — نظام التحكم بالدخول، مبنى G',
      docType: 'as_built',
      fileBadge: 'PDF',
      buildingId: gBuilding._id,
      systemId: acsSystem._id,
      vendorId: context.vendorsByCode.get('TELETECH')?._id,
      currentVersion: 1,
      currentFileId: documentFile.fileId,
      versions: [
        {
          version: 1,
          fileId: documentFile.fileId,
          sizeBytes: documentFile.sizeBytes,
          uploadedById: context.adminUserId,
          uploadedAt: new Date(),
        },
      ],
      seededFromSource: true,
    });
    await StoredFileModel.updateOne(
      { fileId: documentFile.fileId },
      { linkedEntityType: 'engineering_doc', linkedEntityId: document._id.toString() },
    );
    counts.created += 1;
  }
}
