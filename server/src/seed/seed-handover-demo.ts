import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Types } from 'mongoose';
import { ulid } from 'ulid';
import { env } from '../config/env.js';
import type { BuildingDocument } from '../models/building.model.js';
import { EngineeringDocumentModel } from '../models/engineering-document.model.js';
import { FloorModel } from '../models/floor.model.js';
import { FloorPlanModel } from '../models/floor-plan.model.js';
import {
  HandoverApprovalSnapshotModel,
  type SnapshotPointRosterEntry,
} from '../models/handover-approval-snapshot.model.js';
import { HandoverPlanModel } from '../models/handover-plan.model.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import { InspectionRecordModel } from '../models/inspection-record.model.js';
import { ObstacleModel } from '../models/obstacle.model.js';
import { ReadinessItemModel } from '../models/readiness-item.model.js';
import type { SpaceDocument } from '../models/space.model.js';
import { StoredFileModel } from '../models/stored-file.model.js';
import type { SystemCategoryDocument } from '../models/system-category.model.js';
import { UserModel } from '../models/user.model.js';
import type { VendorDocument } from '../models/vendor.model.js';
import { notify } from '../services/notification.service.js';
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
  inspectedDaysAgo?: number;
}

// Showcase timestamps are relative to the seed run so the demo always looks
// freshly worked-on: a few inspections land earlier TODAY (the daily report
// for the run date is populated), the rest spread over the previous days.
function startOfTodayUtc(): Date {
  const now = new Date();
  now.setUTCHours(0, 0, 0, 0);
  return now;
}

function todayAtUtc(hour: number, minute: number): Date {
  const start = startOfTodayUtc().getTime();
  const planned = start + (hour * 60 + minute) * 60_000;
  const latest = Date.now() - 60_000;
  return new Date(Math.max(Math.min(planned, latest), start + 60_000));
}

function daysAgoUtc(days: number, hour = 10, minute = 0): Date {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  date.setUTCHours(hour, minute, 0, 0);
  return date;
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
    lastInspectedAt:
      spec.status === 'pending'
        ? null
        : spec.inspectedDaysAgo != null
          ? daysAgoUtc(spec.inspectedDaysAgo, 10, 30)
          : new Date(),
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
    // Deadline offset from the REPORT date (not from now), so an obstacle
    // reported 12 days ago with deadlineDays 9 is already overdue.
    deadlineDays: number;
    status?: 'open' | 'in_progress' | 'awaiting_retest' | 'closed';
    reportedDaysAgo?: number;
    closedDaysAgo?: number;
    resolutionNotes?: string;
  },
  counts: SeedCounts,
): Promise<void> {
  if (context.adminUserId == null) return;
  const existing = await ObstacleModel.findOne({ code: spec.code });
  if (existing != null) return;
  const point = await HandoverPointModel.findOne({ code: spec.pointCode });
  const vendor = context.vendorsByCode.get('TELETECH');
  if (point == null || vendor == null) return;
  const reportedAt =
    spec.reportedDaysAgo != null ? daysAgoUtc(spec.reportedDaysAgo, 9, 15) : new Date();
  const status = spec.status ?? 'open';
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
    status,
    responsibleVendorId: vendor._id,
    reportedById: context.inspectorUserId ?? context.adminUserId,
    reportedAt,
    targetDeadline: new Date(reportedAt.getTime() + spec.deadlineDays * DAY_MS),
    evidenceFileIds: [],
    resolutionFileIds: [],
    resolutionNotes: spec.resolutionNotes,
    retestedById:
      status === 'closed' ? (context.inspectorUserId ?? null) : null,
    closedAt: status === 'closed' ? daysAgoUtc(spec.closedDaysAgo ?? 1, 12, 0) : null,
  });
  counts.created += 1;
}

interface InspectionSeedSpec {
  pointCode: string;
  result: 'passed' | 'blocked';
  capturedAt: Date;
  syncDelayMinutes: number;
  capturedOffline?: boolean;
  notes: string;
}

async function upsertInspection(
  context: HandoverSeedContext,
  spec: InspectionSeedSpec,
  counts: SeedCounts,
): Promise<void> {
  if (context.inspectorUserId == null) return;
  const clientOperationId = `seed-demo-insp-${spec.pointCode}`;
  const existing = await InspectionRecordModel.findOne({ clientOperationId });
  if (existing != null) return;
  const point = await HandoverPointModel.findOne({ code: spec.pointCode });
  if (point == null) return;
  await InspectionRecordModel.create({
    clientOperationId,
    handoverPointId: point._id,
    targetObstacleId: null,
    baseRevision: point.revision,
    inspectorId: context.inspectorUserId,
    inspectionType: 'initial_or_followup',
    result: spec.result,
    notes: spec.notes,
    photoFileIds: [],
    capturedOffline: spec.capturedOffline ?? false,
    capturedAt: spec.capturedAt,
    syncedAt: new Date(spec.capturedAt.getTime() + spec.syncDelayMinutes * 60_000),
    syncOutcome: 'applied',
  });
  counts.created += 1;
}

// Final approval for the small Building E CCTV demo plan: freezes the same
// snapshot shape the approve endpoint produces (routes/handover-plans) so
// the Final Handover Certificate renders real frozen content in the demo.
async function approveDemoPlan(
  context: HandoverSeedContext,
  buildingCode: string,
  systemCode: string,
  counts: SeedCounts,
): Promise<void> {
  const building = context.buildingsByCode.get(buildingCode);
  const system = context.systemsByCode.get(systemCode);
  if (building == null || system == null || context.adminUserId == null) return;
  const plan = await HandoverPlanModel.findOne({
    buildingId: building._id,
    systemId: system._id,
  });
  if (plan == null || plan.approvalStatus === 'approved') return;
  if (plan.userModifiedAt != null) {
    counts.skippedUserModified += 1;
    return;
  }
  const existingSnapshot = await HandoverApprovalSnapshotModel.findOne({
    handoverPlanId: plan._id,
  });
  if (existingSnapshot != null) return;
  const points = await HandoverPointModel.find({
    buildingId: building._id,
    systemId: system._id,
    isArchived: false,
  }).sort({ code: 1 });
  if (points.length === 0 || !points.every((point) => point.status === 'passed')) return;

  const [admin, inspector, floors] = await Promise.all([
    UserModel.findById(context.adminUserId).select('fullNameAr').lean(),
    context.inspectorUserId != null
      ? UserModel.findById(context.inspectorUserId).select('fullNameAr').lean()
      : null,
    FloorModel.find({ buildingId: building._id }).lean(),
  ]);
  if (admin == null) return;
  const floorLabelById = new Map(floors.map((floor) => [floor._id.toString(), floor.labelAr]));
  const spaceCodeById = new Map(
    (context.spacesByBuildingCode.get(buildingCode) ?? []).map((space) => [
      space._id.toString(),
      space.code,
    ]),
  );
  const roster: SnapshotPointRosterEntry[] = points.map((point) => ({
    handoverPointId: point._id,
    code: point.code,
    titleAr: point.titleAr,
    floorLabelAr: point.floorId ? floorLabelById.get(point.floorId.toString()) : undefined,
    spaceCode: point.spaceId ? spaceCodeById.get(point.spaceId.toString()) : undefined,
    status: point.status,
    revision: point.revision,
    lastInspectedAt: point.lastInspectedAt ?? undefined,
    lastInspectedByNameAr: inspector?.fullNameAr,
  }));
  const approvedAt = daysAgoUtc(2, 11, 0);
  const snapshot = await HandoverApprovalSnapshotModel.create({
    handoverPlanId: plan._id,
    buildingId: building._id,
    buildingCode: building.code,
    buildingNameAr: building.nameAr,
    systemId: system._id,
    systemCode: system.code,
    systemNameAr: system.nameAr,
    approvedById: new Types.ObjectId(context.adminUserId),
    approvedByNameAr: admin.fullNameAr,
    approvedAt,
    summaryMetrics: {
      plannedPointCount: plan.plannedPointCount,
      totalPoints: points.length,
      passedPoints: points.length,
      blockedPoints: 0,
      notTestablePoints: 0,
      closedObstacles: 0,
      openExceptionObstacles: 0,
    },
    pointRosterSnapshot: roster,
    obstacleLogSnapshot: [],
  });
  plan.approvalStatus = 'approved';
  plan.approvedById = new Types.ObjectId(context.adminUserId);
  plan.approvedAt = approvedAt;
  plan.approvalSnapshotId = snapshot._id;
  await plan.save();
  counts.created += 1;
}

// Two remediation actions on REAL canonical gap items (never a status
// change): one owned by a vendor, one by an internal user, so the readiness
// remediation tracker is alive in the showcase.
async function seedDemoReadinessRemediation(
  context: HandoverSeedContext,
  counts: SeedCounts,
): Promise<void> {
  const picks: {
    codes: string[];
    apply: (itemCode: string) => {
      description: string;
      ownerType: 'user' | 'vendor';
      ownerUserId?: Types.ObjectId;
      ownerVendorId?: Types.ObjectId;
      targetDate: Date;
      status: 'open' | 'in_progress';
    };
  }[] = [
    {
      // N-09 (response: no) — remote-campus LAN/Wi-Fi below main-campus
      // standards; Orange is the directory's Wi-Fi vendor.
      codes: ['N-09', 'N-12'],
      apply: () => ({
        description:
          'استكمال توحيد معايير الشبكة اللاسلكية والكابلات بالمواقع الخارجية مع معايير الحرم الرئيسي (Wi-Fi 6) واعتماد قياسات التغطية',
        ownerType: 'vendor',
        ownerVendorId: context.vendorsByCode.get('ORANGE')?._id,
        targetDate: daysAgoUtc(-45, 9, 0),
        status: 'in_progress',
      }),
    },
    {
      // CV-07 (response: no) — NOC/SOC display wall & operator workstations.
      codes: ['CV-07', 'CB-06'],
      apply: () => ({
        description:
          'تجهيز جدار العرض ومحطات المشغلين بغرفة العمليات المركزية (NOC/SOC) لعرض المراقبة بالكاميرات والإنذار وحالة الطاقة غير المنقطعة',
        ownerType: 'user',
        ownerUserId:
          context.adminUserId != null ? new Types.ObjectId(context.adminUserId) : undefined,
        targetDate: daysAgoUtc(-30, 9, 0),
        status: 'open',
      }),
    },
  ];
  for (const pick of picks) {
    let item = null;
    for (const code of pick.codes) {
      const candidate = await ReadinessItemModel.findOne({ code, isArchived: false });
      if (candidate != null && (candidate.response === 'no' || candidate.response === 'partially')) {
        item = candidate;
        break;
      }
    }
    if (item == null) continue;
    if (item.userModifiedAt != null) {
      counts.skippedUserModified += 1;
      continue;
    }
    if (item.remediationAction?.description != null && item.remediationAction.description !== '') {
      continue;
    }
    item.remediationAction = pick.apply(item.code);
    await item.save();
    counts.updated += 1;
  }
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
  const eCctvSpaces = (context.spacesByBuildingCode.get('E') ?? []).slice(4, 7);

  await upsertPlan(context, 'G', 'ACS', 6, counts);
  await upsertPlan(context, 'G', 'CCTV', 4, counts);
  await upsertPlan(context, 'E', 'ACS', 4, counts);
  // Small all-passed plan, carried to final approval below so the demo has
  // a real frozen certificate (kept separate from the 14-point story above).
  await upsertPlan(context, 'E', 'CCTV', 3, counts);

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
  for (const [index, space] of eCctvSpaces.entries()) {
    await upsertPoint(
      context,
      {
        code: `HP-E-CCTV-${String(index + 1).padStart(3, '0')}`,
        buildingCode: 'E',
        systemCode: 'CCTV',
        space,
        titleAr: `نقطة استلام كاميرات مراقبة — ${space.code}`,
        descriptionAr: 'فحص جودة الصورة وزاوية التغطية والتسجيل على VMS',
        status: 'passed',
        inspectedDaysAgo: 3,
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
  // Lifecycle variety for the showcase: one obstacle already fixed, retested
  // and closed (its point passed); one fixed by the vendor and awaiting the
  // inspector's re-test; one in progress past its deadline (overdue).
  await upsertObstacle(
    context,
    {
      code: 'OBS-2026-0004',
      pointCode: 'HP-G-ACS-001',
      categoryAr: 'قارئ بطاقات تالف',
      descriptionAr: 'قارئ البطاقات عند مدخل القاعة لا يقرأ البطاقات بصورة متقطعة',
      severity: 'medium',
      deadlineDays: 14,
      status: 'closed',
      reportedDaysAgo: 10,
      closedDaysAgo: 6,
      resolutionNotes: 'استُبدل قارئ البطاقات وأُعيدت برمجته على وحدة التحكم واختُبر بنجاح',
    },
    counts,
  );
  await upsertObstacle(
    context,
    {
      code: 'OBS-2026-0005',
      pointCode: 'HP-G-ACS-003',
      categoryAr: 'برمجة وحدة التحكم',
      descriptionAr: 'وحدة التحكم الرئيسية تحتاج تحديث البرنامج الثابت قبل ربط الأبواب — المقاول أكد اكتمال الإصلاح وبانتظار إعادة الفحص',
      severity: 'medium',
      deadlineDays: 10,
      status: 'awaiting_retest',
      reportedDaysAgo: 5,
      resolutionNotes: 'أكد المقاول تحديث البرنامج الثابت وربط الأبواب بوحدة التحكم',
    },
    counts,
  );
  await upsertObstacle(
    context,
    {
      code: 'OBS-2026-0006',
      pointCode: 'HP-E-ACS-002',
      categoryAr: 'تأخر توريد أقفال مغناطيسية',
      descriptionAr: 'الأقفال المغناطيسية وقارئات البطاقات لم تُورّد بعد رغم تجاوز الموعد المستهدف — تأخير من جهة المقاول',
      severity: 'high',
      deadlineDays: 9,
      status: 'in_progress',
      reportedDaysAgo: 12,
    },
    counts,
  );

  // Inspection history behind the seeded point statuses: without these
  // records the daily handover report is empty on every date. A few land
  // earlier today so today's report is populated whenever the demo is run.
  const inspectionSpecs: InspectionSeedSpec[] = [
    { pointCode: 'HP-G-ACS-001', result: 'passed', capturedAt: todayAtUtc(8, 40), syncDelayMinutes: 6, notes: 'القارئ والقفل المغناطيسي وحساس الباب تعمل بصورة سليمة' },
    { pointCode: 'HP-G-ACS-002', result: 'passed', capturedAt: todayAtUtc(9, 25), syncDelayMinutes: 4, notes: 'تم اختبار الدخول والخروج بالبطاقة وزر الخروج بنجاح' },
    { pointCode: 'HP-G-CCTV-001', result: 'passed', capturedAt: daysAgoUtc(1, 11, 10), syncDelayMinutes: 9, notes: 'جودة الصورة والتسجيل على VMS مطابقة للمواصفات' },
    { pointCode: 'HP-E-ACS-001', result: 'passed', capturedAt: todayAtUtc(10, 5), syncDelayMinutes: 5, notes: 'النقطة مطابقة — قارئ وقفل وحساس باب تعمل' },
    { pointCode: 'HP-G-ACS-003', result: 'blocked', capturedAt: todayAtUtc(9, 50), syncDelayMinutes: 38, capturedOffline: true, notes: 'سُجّل معوق: الأبواب مركبة وغير مفعلة (OBS-2026-0001)' },
    { pointCode: 'HP-G-ACS-004', result: 'blocked', capturedAt: daysAgoUtc(1, 12, 30), syncDelayMinutes: 12, notes: 'سُجّل معوق: قارئ البطاقات لا يستجيب (OBS-2026-0002)' },
    { pointCode: 'HP-E-ACS-002', result: 'blocked', capturedAt: todayAtUtc(10, 40), syncDelayMinutes: 7, notes: 'سُجّل معوق: القفل ما زال يدوياً ولم تُركّب الأقفال المغناطيسية (OBS-2026-0003)' },
    { pointCode: 'HP-E-CCTV-001', result: 'passed', capturedAt: daysAgoUtc(3, 9, 20), syncDelayMinutes: 6, notes: 'الكاميرا والتسجيل مطابقة' },
    { pointCode: 'HP-E-CCTV-002', result: 'passed', capturedAt: daysAgoUtc(3, 10, 15), syncDelayMinutes: 6, notes: 'زاوية التغطية مطابقة للمخطط' },
    { pointCode: 'HP-E-CCTV-003', result: 'passed', capturedAt: daysAgoUtc(3, 11, 5), syncDelayMinutes: 6, notes: 'الكاميرا والتسجيل مطابقة' },
  ];
  for (const spec of inspectionSpecs) {
    await upsertInspection(context, spec, counts);
  }
  // The re-test that closed OBS-2026-0004 (its point is `passed` today
  // because this re-test succeeded).
  if (context.inspectorUserId != null) {
    const retestOperationId = 'seed-demo-retest-OBS-2026-0004';
    const existingRetest = await InspectionRecordModel.findOne({
      clientOperationId: retestOperationId,
    });
    if (existingRetest == null) {
      const closedObstacle = await ObstacleModel.findOne({ code: 'OBS-2026-0004' });
      if (closedObstacle != null) {
        const capturedAt = daysAgoUtc(6, 12, 15);
        await InspectionRecordModel.create({
          clientOperationId: retestOperationId,
          handoverPointId: closedObstacle.handoverPointId,
          targetObstacleId: closedObstacle._id,
          baseRevision: 1,
          inspectorId: context.inspectorUserId,
          inspectionType: 'obstacle_retest',
          result: 'passed',
          notes: 'إعادة فحص بعد استبدال قارئ البطاقات — يعمل بصورة سليمة',
          photoFileIds: [],
          capturedOffline: false,
          capturedAt,
          syncedAt: new Date(capturedAt.getTime() + 8 * 60_000),
          syncOutcome: 'applied',
        });
        counts.created += 1;
      }
    }
  }

  await approveDemoPlan(context, 'E', 'CCTV', counts);
  await seedDemoReadinessRemediation(context, counts);

  // Bell notifications the showcase would naturally have produced: the
  // overdue obstacle for the admin, the awaiting-retest one for the
  // assigned inspector (notify() dedupes by key, so re-runs stay clean).
  if (context.adminUserId != null) {
    const created = await notify({
      recipientUserId: context.adminUserId,
      kind: 'obstacle_overdue',
      titleAr: 'معوق متجاوز للموعد المستهدف',
      bodyAr: 'المعوق OBS-2026-0006 (تأخر توريد أقفال مغناطيسية — مبنى E) تجاوز موعده المستهدف وما زال قيد التنفيذ',
      linkPath: '/obstacles',
      dedupeKey: 'seed-demo:overdue:OBS-2026-0006',
    });
    if (created) counts.created += 1;
  }
  if (context.inspectorUserId != null) {
    const created = await notify({
      recipientUserId: context.inspectorUserId,
      kind: 'awaiting_retest',
      titleAr: 'معوق بانتظار إعادة الفحص',
      bodyAr: 'المعوق OBS-2026-0005 (برمجة وحدة التحكم — مبنى G) أكد المقاول إصلاحه وبانتظار إعادة فحصك',
      linkPath: '/obstacles',
      dedupeKey: 'seed-demo:awaiting-retest:OBS-2026-0005',
    });
    if (created) counts.created += 1;
  }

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
