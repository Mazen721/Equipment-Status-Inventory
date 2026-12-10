import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import {
  EQUIPMENT_STATUS_BADGES,
  INSPECTION_STATUS_BADGES,
  MOHESR_EQUIPMENT_CATEGORY_LABELS_AR,
  MOHESR_EQUIPMENT_CATEGORY_LABELS_EN,
  OBSTACLE_SEVERITIES,
  OBSTACLE_SEVERITY_BADGES,
  OBSTACLE_STATUSES,
  OBSTACLE_STATUS_BADGES,
  POINT_HANDOVER_STATUS_LABELS_AR,
  POINT_OPERATION_STATUS_LABELS_AR,
  POINT_READINESS_STATUS_LABELS_AR,
  READINESS_LIVE_METRIC_LABELS_AR,
  READINESS_RESPONSE_BADGES,
  REPORT_TITLES_AR,
  ROOM_ATTRIBUTES,
  SPACE_TYPE_LABELS_AR,
  type AnyReportData,
  type DailyHandoverReportData,
  type FinalHandoverReportData,
  type MohesrEquipmentReportData,
  type MohesrReadinessReportData,
  type ObstacleReportRow,
  type ObstaclesReportData,
  type ObstacleSeverity,
  type ObstacleStatus,
  type ReadinessAssessment,
  type ReportExportQuery,
  type ReportMeta,
  type ReportType,
  type SpacesSurveyReportData,
} from 'shared';
import { AppError, notFoundError } from '../middleware/error-handler.js';
import { BuildingModel } from '../models/building.model.js';
import { computeIsLicenseExpired } from '../models/equipment-item.model.js';
import { HandoverApprovalSnapshotModel } from '../models/handover-approval-snapshot.model.js';
import { HandoverPlanModel } from '../models/handover-plan.model.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import { InspectionRecordModel } from '../models/inspection-record.model.js';
import {
  ObstacleModel,
  computeClosureDurationDays,
  computeObstacleIsOverdue,
  type ObstacleDocument,
} from '../models/obstacle.model.js';
import { ReadinessAssessmentModel } from '../models/readiness-assessment.model.js';
import { ReadinessItemModel } from '../models/readiness-item.model.js';
import { SystemCategoryModel } from '../models/system-category.model.js';
import { UserModel } from '../models/user.model.js';
import { VendorModel } from '../models/vendor.model.js';
import {
  EQUIPMENT_STATUS_LABELS_EN,
  buildMohesrEquipmentWorkbookBuffer,
  loadMohesrEquipmentExportData,
} from './excel-equipment.service.js';
import {
  buildSpacesSurveyWorkbookBuffer,
  loadSpaceSurveyExportRows,
  spaceAttributeCellText,
} from './excel-spaces.service.js';
import { backfillLeanPointStatusFields } from './point-status-backfill.js';
import { computeLiveMetrics, computeReadinessScores } from './readiness-metrics.service.js';

/** The point's three status dimensions as Arabic labels ('' when unset). */
function pointStatusLabels(point: {
  handoverStatus?: string | null;
  readinessStatus?: string | null;
  operationStatus?: string | null;
}): {
  pointHandoverStatusLabelAr: string;
  pointReadinessStatusLabelAr: string;
  pointOperationStatusLabelAr: string;
} {
  return {
    pointHandoverStatusLabelAr:
      point.handoverStatus != null
        ? (POINT_HANDOVER_STATUS_LABELS_AR[
            point.handoverStatus as keyof typeof POINT_HANDOVER_STATUS_LABELS_AR
          ] ?? '')
        : '',
    pointReadinessStatusLabelAr:
      point.readinessStatus != null
        ? (POINT_READINESS_STATUS_LABELS_AR[
            point.readinessStatus as keyof typeof POINT_READINESS_STATUS_LABELS_AR
          ] ?? '')
        : '',
    pointOperationStatusLabelAr:
      point.operationStatus != null
        ? (POINT_OPERATION_STATUS_LABELS_AR[
            point.operationStatus as keyof typeof POINT_OPERATION_STATUS_LABELS_AR
          ] ?? '')
        : '',
  };
}

// Unified 6-report aggregation + ExcelJS builders (FR-023, T064). Reports
// 1–4 are 100% Arabic RTL; reports 5–6 keep the bilingual MOHESR template
// structure with MNU styling (Clarification 4). Report #3 is serialized
// strictly from the frozen HandoverApprovalSnapshot — this module never
// reads live points/obstacles for it.

const DAY_MS = 86_400_000;

export interface ReportBuildContext {
  generatedByNameAr: string;
}

function reportMeta(reportType: ReportType, context: ReportBuildContext): ReportMeta {
  return {
    reportType,
    titleAr: REPORT_TITLES_AR[reportType],
    generatedAt: new Date().toISOString(),
    generatedByNameAr: context.generatedByNameAr,
  };
}

function isoOrNull(date: Date | null | undefined): string | null {
  return date == null ? null : date.toISOString();
}

interface NameMaps {
  buildingNameById: Map<string, string>;
  systemNameById: Map<string, string>;
  vendorNameById: Map<string, string>;
  userNameById: Map<string, string>;
}

async function loadNameMaps(): Promise<NameMaps> {
  const [buildings, systems, vendors, users] = await Promise.all([
    BuildingModel.find().select('nameAr').lean(),
    SystemCategoryModel.find().select('nameAr').lean(),
    VendorModel.find().select('name').lean(),
    UserModel.find().select('fullNameAr').lean(),
  ]);
  return {
    buildingNameById: new Map(buildings.map((b) => [b._id.toString(), b.nameAr])),
    systemNameById: new Map(systems.map((s) => [s._id.toString(), s.nameAr])),
    vendorNameById: new Map(vendors.map((v) => [v._id.toString(), v.name])),
    userNameById: new Map(users.map((u) => [u._id.toString(), u.fullNameAr])),
  };
}

function startOfUtcDay(date: Date): Date {
  const start = new Date(date);
  start.setUTCHours(0, 0, 0, 0);
  return start;
}

// ---------------------------------------------------------------------------
// Report #1 — Daily Handover (FR-023 #1): inspections committed on the
// selected day (retries recorded as duplicate_noop are not new inspections)
// plus the obstacles first logged that day.
// ---------------------------------------------------------------------------

async function buildDailyHandoverReport(
  query: ReportExportQuery,
  context: ReportBuildContext,
): Promise<DailyHandoverReportData> {
  const dayStart = startOfUtcDay(query.date ?? new Date());
  const dayEnd = new Date(dayStart.getTime() + DAY_MS);
  const inDay = { $gte: dayStart, $lt: dayEnd };

  const records = await InspectionRecordModel.find({
    syncedAt: inDay,
    syncOutcome: { $ne: 'duplicate_noop' },
  }).sort({ syncedAt: 1 });
  const pointIds = [...new Set(records.map((record) => record.handoverPointId.toString()))];
  const points = await HandoverPointModel.find({ _id: { $in: pointIds } }).lean();
  for (const point of points) await backfillLeanPointStatusFields(point);
  const pointById = new Map(points.map((point) => [point._id.toString(), point]));
  const visibleRecords = records.filter((record) => {
    const point = pointById.get(record.handoverPointId.toString());
    if (point == null) return false;
    if (query.buildingId != null && point.buildingId.toString() !== query.buildingId) return false;
    if (query.systemId != null && point.systemId.toString() !== query.systemId) return false;
    return true;
  });

  const obstacleFilter: Record<string, unknown> = { reportedAt: inDay };
  if (query.buildingId != null) obstacleFilter.buildingId = query.buildingId;
  if (query.systemId != null) obstacleFilter.systemId = query.systemId;
  if (query.vendorId != null) obstacleFilter.responsibleVendorId = query.vendorId;
  const newObstacles = await ObstacleModel.find(obstacleFilter).sort({ reportedAt: 1 });
  const names = await loadNameMaps();
  const pointCodeById = new Map(points.map((point) => [point._id.toString(), point.code]));
  const obstaclePointIds = newObstacles
    .map((obstacle) => obstacle.handoverPointId.toString())
    .filter((id) => !pointCodeById.has(id));
  if (obstaclePointIds.length > 0) {
    const obstaclePoints = await HandoverPointModel.find({ _id: { $in: obstaclePointIds } })
      .select('code')
      .lean();
    for (const point of obstaclePoints) pointCodeById.set(point._id.toString(), point.code);
  }

  const summary = { inspectedCount: 0, passedCount: 0, blockedCount: 0, notTestableCount: 0 };
  for (const record of visibleRecords) {
    summary.inspectedCount += 1;
    if (record.result === 'passed') summary.passedCount += 1;
    else if (record.result === 'blocked') summary.blockedCount += 1;
    else summary.notTestableCount += 1;
  }

  return {
    meta: reportMeta('daily-handover', context),
    date: dayStart.toISOString().slice(0, 10),
    summary: { ...summary, newObstaclesCount: newObstacles.length },
    inspections: visibleRecords.map((record) => {
      const point = pointById.get(record.handoverPointId.toString())!;
      return {
        pointCode: point.code,
        pointTitleAr: point.titleAr,
        ...pointStatusLabels(point),
        buildingNameAr: names.buildingNameById.get(point.buildingId.toString()) ?? '',
        systemNameAr: names.systemNameById.get(point.systemId.toString()) ?? '',
        inspectorNameAr: names.userNameById.get(record.inspectorId.toString()) ?? '',
        result: record.result,
        resultLabelAr: INSPECTION_STATUS_BADGES[record.result].labelAr,
        capturedAt: record.capturedAt.toISOString(),
        syncedAt: record.syncedAt.toISOString(),
        notes: record.notes,
      };
    }),
    newObstacles: newObstacles.map((obstacle) => ({
      code: obstacle.code,
      pointCode: pointCodeById.get(obstacle.handoverPointId.toString()) ?? '',
      categoryAr: obstacle.categoryAr,
      descriptionAr: obstacle.descriptionAr,
      severity: obstacle.severity,
      severityLabelAr: OBSTACLE_SEVERITY_BADGES[obstacle.severity].labelAr,
      vendorName: names.vendorNameById.get(obstacle.responsibleVendorId.toString()) ?? '',
      targetDeadline: obstacle.targetDeadline.toISOString(),
    })),
  };
}

// ---------------------------------------------------------------------------
// Report #2 — Filtered Obstacles (FR-023 #2): building/system/severity/
// status/contractor filters + reported-date range, with closure duration.
// ---------------------------------------------------------------------------

function toObstacleReportRow(
  obstacle: ObstacleDocument,
  pointCodeById: Map<string, string>,
  names: NameMaps,
  now: number,
  pointLabelsById: Map<string, ReturnType<typeof pointStatusLabels>> = new Map(),
): ObstacleReportRow {
  return {
    code: obstacle.code,
    pointCode: pointCodeById.get(obstacle.handoverPointId.toString()) ?? '',
    ...(pointLabelsById.get(obstacle.handoverPointId.toString()) ?? {
      pointHandoverStatusLabelAr: '',
      pointReadinessStatusLabelAr: '',
      pointOperationStatusLabelAr: '',
    }),
    buildingNameAr: names.buildingNameById.get(obstacle.buildingId.toString()) ?? '',
    systemNameAr: names.systemNameById.get(obstacle.systemId.toString()) ?? '',
    categoryAr: obstacle.categoryAr,
    descriptionAr: obstacle.descriptionAr,
    severity: obstacle.severity,
    severityLabelAr: OBSTACLE_SEVERITY_BADGES[obstacle.severity].labelAr,
    status: obstacle.status,
    statusLabelAr: OBSTACLE_STATUS_BADGES[obstacle.status].labelAr,
    vendorName: names.vendorNameById.get(obstacle.responsibleVendorId.toString()) ?? '',
    reportedAt: obstacle.reportedAt.toISOString(),
    targetDeadline: obstacle.targetDeadline.toISOString(),
    closedAt: isoOrNull(obstacle.closedAt),
    closureDurationDays: computeClosureDurationDays(obstacle.reportedAt, obstacle.closedAt),
    ageDays: Math.max(0, Math.floor((now - obstacle.reportedAt.getTime()) / DAY_MS)),
    isOverdue: computeObstacleIsOverdue(obstacle.status, obstacle.targetDeadline),
    resolutionNotes: obstacle.resolutionNotes ?? '',
  };
}

async function buildObstaclesReport(
  query: ReportExportQuery,
  context: ReportBuildContext,
): Promise<ObstaclesReportData> {
  const filter: Record<string, unknown> = {};
  if (query.buildingId != null) filter.buildingId = query.buildingId;
  if (query.systemId != null) filter.systemId = query.systemId;
  if (query.vendorId != null) filter.responsibleVendorId = query.vendorId;
  if (query.severity != null) filter.severity = query.severity;
  if (query.status != null) filter.status = query.status;
  // Date-range bounds are whole UTC days: dateTo covers its full day.
  const reportedAt: Record<string, Date> = {};
  if (query.dateFrom != null) reportedAt.$gte = startOfUtcDay(query.dateFrom);
  if (query.dateTo != null) reportedAt.$lt = new Date(startOfUtcDay(query.dateTo).getTime() + DAY_MS);
  if (Object.keys(reportedAt).length > 0) filter.reportedAt = reportedAt;

  const obstacles = await ObstacleModel.find(filter).sort({ reportedAt: -1 });
  const pointIds = [...new Set(obstacles.map((o) => o.handoverPointId.toString()))];
  const points = await HandoverPointModel.find({ _id: { $in: pointIds } })
    .select('code descriptionAr handoverStatus readinessStatus operationStatus')
    .lean();
  for (const point of points) await backfillLeanPointStatusFields(point);
  const pointCodeById = new Map(points.map((point) => [point._id.toString(), point.code]));
  const pointLabelsById = new Map(
    points.map((point) => [point._id.toString(), pointStatusLabels(point)]),
  );
  const names = await loadNameMaps();
  const now = Date.now();
  const rows = obstacles.map((obstacle) =>
    toObstacleReportRow(obstacle, pointCodeById, names, now, pointLabelsById),
  );

  const byStatus = Object.fromEntries(OBSTACLE_STATUSES.map((s) => [s, 0])) as Record<
    ObstacleStatus,
    number
  >;
  const bySeverity = Object.fromEntries(OBSTACLE_SEVERITIES.map((s) => [s, 0])) as Record<
    ObstacleSeverity,
    number
  >;
  let closedCount = 0;
  let overdueCount = 0;
  let closureDaysTotal = 0;
  let closureDaysCount = 0;
  for (const row of rows) {
    byStatus[row.status] += 1;
    bySeverity[row.severity] += 1;
    if (row.status === 'closed') closedCount += 1;
    if (row.isOverdue) overdueCount += 1;
    if (row.closureDurationDays != null) {
      closureDaysTotal += row.closureDurationDays;
      closureDaysCount += 1;
    }
  }

  return {
    meta: reportMeta('obstacles', context),
    summary: {
      total: rows.length,
      closedCount,
      overdueCount,
      byStatus,
      bySeverity,
      averageClosureDays:
        closureDaysCount === 0 ? null : Math.round((closureDaysTotal / closureDaysCount) * 10) / 10,
    },
    rows,
  };
}

// ---------------------------------------------------------------------------
// Report #3 — Final Handover Certificate (FR-023 #3): strictly the frozen
// snapshot. Live HandoverPoint/Obstacle collections are never consulted.
// ---------------------------------------------------------------------------

async function buildFinalHandoverReport(
  query: ReportExportQuery,
  context: ReportBuildContext,
): Promise<FinalHandoverReportData> {
  if (query.handoverPlanId == null) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      'اختر خطة استلام معتمدة لإصدار محضر الاستلام النهائي',
    );
  }
  if (!mongoose.Types.ObjectId.isValid(query.handoverPlanId)) {
    throw notFoundError('خطة الاستلام المطلوبة غير موجودة');
  }
  const plan = await HandoverPlanModel.findById(query.handoverPlanId).lean();
  if (plan == null) throw notFoundError('خطة الاستلام المطلوبة غير موجودة');
  const snapshot = await HandoverApprovalSnapshotModel.findOne({
    handoverPlanId: plan._id,
  }).lean();
  if (snapshot == null) {
    throw new AppError(
      422,
      'BUSINESS_RULE_VIOLATION',
      'الخطة غير معتمدة بعد — لا يوجد محضر استلام نهائي مجمّد لها',
    );
  }
  return {
    meta: reportMeta('final-handover', context),
    planId: plan._id.toString(),
    buildingCode: snapshot.buildingCode,
    buildingNameAr: snapshot.buildingNameAr,
    systemCode: snapshot.systemCode,
    systemNameAr: snapshot.systemNameAr,
    approvedByNameAr: snapshot.approvedByNameAr,
    approvedAt: snapshot.approvedAt.toISOString(),
    exceptionNotes: snapshot.exceptionNotes ?? null,
    summaryMetrics: snapshot.summaryMetrics,
    pointRoster: snapshot.pointRosterSnapshot.map((entry) => ({
      code: entry.code,
      titleAr: entry.titleAr,
      floorLabelAr: entry.floorLabelAr ?? null,
      spaceCode: entry.spaceCode ?? null,
      status: entry.status,
      statusLabelAr: INSPECTION_STATUS_BADGES[entry.status].labelAr,
      lastInspectedAt: isoOrNull(entry.lastInspectedAt),
      lastInspectedByNameAr: entry.lastInspectedByNameAr ?? null,
    })),
    obstacleLog: snapshot.obstacleLogSnapshot.map((entry) => ({
      code: entry.code,
      handoverPointCode: entry.handoverPointCode,
      categoryAr: entry.categoryAr,
      descriptionAr: entry.descriptionAr,
      severity: entry.severity,
      severityLabelAr: OBSTACLE_SEVERITY_BADGES[entry.severity].labelAr,
      status: entry.status,
      statusLabelAr: OBSTACLE_STATUS_BADGES[entry.status].labelAr,
      vendorName: entry.vendorName,
      reportedAt: entry.reportedAt.toISOString(),
      closedAt: isoOrNull(entry.closedAt),
      closureDurationDays: entry.closureDurationDays ?? null,
      resolutionNotes: entry.resolutionNotes ?? null,
    })),
  };
}

// ---------------------------------------------------------------------------
// Report #4 — Spaces & Smart-Equipment Survey (FR-023 #4): the same rows the
// spaces-survey Excel alias exports, plus per-building totals.
// ---------------------------------------------------------------------------

async function buildSpacesSurveyReport(
  query: ReportExportQuery,
  context: ReportBuildContext,
): Promise<SpacesSurveyReportData> {
  const exportRows = await loadSpaceSurveyExportRows(query.buildingId);
  const buildings = await BuildingModel.find().select('code nameAr').lean();
  const buildingNameByCode = new Map(buildings.map((b) => [b.code, b.nameAr]));

  const totalsByBuilding = new Map<string, SpacesSurveyReportData['buildingTotals'][number]>();
  const rows: SpacesSurveyReportData['rows'] = exportRows.map((row) => {
    const buildingNameAr = buildingNameByCode.get(row.buildingCode) ?? '';
    let total = totalsByBuilding.get(row.buildingCode);
    if (total == null) {
      total = {
        buildingCode: row.buildingCode,
        buildingNameAr,
        spacesCount: 0,
        studentCapacityTotal: 0,
        areaSqmTotal: 0,
      };
      totalsByBuilding.set(row.buildingCode, total);
    }
    total.spacesCount += 1;
    total.studentCapacityTotal += row.studentCapacity ?? 0;
    total.areaSqmTotal += row.areaSqm ?? 0;
    return {
      buildingCode: row.buildingCode,
      buildingNameAr,
      floorLabelAr: row.floorLabelAr,
      code: row.code,
      nameAr: row.nameAr,
      spaceTypeLabelAr: SPACE_TYPE_LABELS_AR[row.spaceType],
      studentCapacity: row.studentCapacity,
      areaSqm: row.areaSqm,
      attributeTexts: Object.fromEntries(
        ROOM_ATTRIBUTES.map((attribute) => [
          attribute.key,
          spaceAttributeCellText(attribute.key, row.attributes[attribute.key]),
        ]),
      ) as SpacesSurveyReportData['rows'][number]['attributeTexts'],
    };
  });
  const buildingTotals = [...totalsByBuilding.values()].sort((a, b) =>
    a.buildingCode.localeCompare(b.buildingCode),
  );
  return {
    meta: reportMeta('spaces-survey', context),
    rows,
    buildingTotals,
    totals: {
      spacesCount: buildingTotals.reduce((sum, b) => sum + b.spacesCount, 0),
      studentCapacityTotal: buildingTotals.reduce((sum, b) => sum + b.studentCapacityTotal, 0),
      areaSqmTotal: buildingTotals.reduce((sum, b) => sum + b.areaSqmTotal, 0),
    },
  };
}

// ---------------------------------------------------------------------------
// Report #5 — MOHESR Equipment Status Inventory (FR-023 #5): the bilingual
// export assembly serialized for the print sheet.
// ---------------------------------------------------------------------------

async function buildMohesrEquipmentReport(
  query: ReportExportQuery,
  context: ReportBuildContext,
): Promise<MohesrEquipmentReportData> {
  const exportData = await loadMohesrEquipmentExportData(query.vendorId);
  return {
    meta: reportMeta('mohesr-equipment', context),
    universityProfile: exportData.universityProfile,
    dcRows: exportData.dcRows.map((row) => ({
      nameEn: row.nameEn,
      nameAr: row.nameAr,
      description: row.description,
      status: row.status,
      statusLabelEn: EQUIPMENT_STATUS_LABELS_EN[row.status],
      statusLabelAr: EQUIPMENT_STATUS_BADGES[row.status].labelAr,
      vendorName: row.vendorName,
      expectedDate: isoOrNull(row.expectedDate),
      notes: row.notes,
    })),
    equipmentRows: exportData.equipmentRows.map((row) => ({
      itemCode: row.itemCode,
      category: row.category,
      categoryLabelAr: MOHESR_EQUIPMENT_CATEGORY_LABELS_AR[row.category],
      categoryLabelEn: MOHESR_EQUIPMENT_CATEGORY_LABELS_EN[row.category],
      buildingLabel: row.buildingLabel,
      description: row.description,
      proposedDeliveryDate: isoOrNull(row.proposedDeliveryDate),
      quantity: row.quantity,
      status: row.status,
      statusLabelEn: EQUIPMENT_STATUS_LABELS_EN[row.status],
      statusLabelAr: EQUIPMENT_STATUS_BADGES[row.status].labelAr,
      vendorName: row.vendorName,
      currentExpectedDate: isoOrNull(row.currentExpectedDate),
      warrantyOrLicenseExpiry: isoOrNull(row.warrantyOrLicenseExpiry),
      licenseExpired: computeIsLicenseExpired(row.warrantyOrLicenseExpiry),
      notes: row.notes,
    })),
    summary: exportData.summary,
  };
}

// ---------------------------------------------------------------------------
// Report #6 — MOHESR Digital Readiness Assessment (FR-023 #6): assessment
// header + all non-archived items with live inventory values + scores.
// ---------------------------------------------------------------------------

async function buildMohesrReadinessReport(
  context: ReportBuildContext,
): Promise<MohesrReadinessReportData> {
  const [assessment, items, liveMetrics] = await Promise.all([
    ReadinessAssessmentModel.findOne().lean(),
    ReadinessItemModel.find({ isArchived: false }).sort({ sortOrder: 1 }),
    computeLiveMetrics(),
  ]);
  const { sectionScores, subTableScores, totals } = computeReadinessScores(items);
  return {
    meta: reportMeta('mohesr-readiness', context),
    universityInfo: assessment?.universityInfo ?? null,
    generalNotes: assessment?.generalNotes ?? null,
    signOff: assessment?.signOff ?? null,
    sectionScores,
    subTableScores,
    totals,
    items: items.map((item) => ({
      code: item.code,
      sectionNumber: item.sectionNumber,
      sectionTitleAr: item.sectionTitleAr,
      sectionTitleEn: item.sectionTitleEn,
      subTableIndex: item.subTableIndex,
      subTableCode: item.subTableCode,
      subTableTitle: item.subTableTitle,
      promptAr: item.promptAr,
      promptEn: item.promptEn,
      referenceBenchmarkAr: item.referenceBenchmarkAr,
      referenceBenchmarkEn: item.referenceBenchmarkEn,
      response: item.response,
      responseLabelAr: READINESS_RESPONSE_BADGES[item.response].labelAr,
      observedValueText: item.observedValueText,
      liveValue: item.liveMetricKey != null ? liveMetrics[item.liveMetricKey] : null,
      liveMetricLabelAr:
        item.liveMetricKey != null ? READINESS_LIVE_METRIC_LABELS_AR[item.liveMetricKey] : null,
      notes: item.notes,
    })),
  };
}

export interface ReportDataResult {
  data: AnyReportData;
  rowCount: number;
}

export async function buildReportData(
  reportType: ReportType,
  query: ReportExportQuery,
  context: ReportBuildContext,
): Promise<ReportDataResult> {
  switch (reportType) {
    case 'daily-handover': {
      const data = await buildDailyHandoverReport(query, context);
      return { data, rowCount: data.inspections.length + data.newObstacles.length };
    }
    case 'obstacles': {
      const data = await buildObstaclesReport(query, context);
      return { data, rowCount: data.rows.length };
    }
    case 'final-handover': {
      const data = await buildFinalHandoverReport(query, context);
      return { data, rowCount: data.pointRoster.length };
    }
    case 'spaces-survey': {
      const data = await buildSpacesSurveyReport(query, context);
      return { data, rowCount: data.rows.length };
    }
    case 'mohesr-equipment': {
      const data = await buildMohesrEquipmentReport(query, context);
      return { data, rowCount: data.equipmentRows.length };
    }
    case 'mohesr-readiness': {
      const data = await buildMohesrReadinessReport(context);
      return { data, rowCount: data.items.length };
    }
  }
}

// ---------------------------------------------------------------------------
// ExcelJS workbook builders. Spaces/equipment delegate to the SAME builders
// behind the §2/§3 export aliases; the other four are built here from the
// report payloads so print and Excel can never drift apart.
// ---------------------------------------------------------------------------

const NAVY_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF04143B' } } as const;
const NAVY_HEADER_FONT = { name: 'Cairo', bold: true, color: { argb: 'FFFFFFFF' } } as const;
const TITLE_FONT = { name: 'Cairo', bold: true, size: 14, color: { argb: 'FF04143B' } } as const;
const SECTION_FONT = { name: 'Cairo', bold: true, size: 12, color: { argb: 'FF04143B' } } as const;

function styleHeaderRow(row: ExcelJS.Row): void {
  row.eachCell((cell) => {
    cell.fill = { ...NAVY_FILL };
    cell.font = { ...NAVY_HEADER_FONT };
  });
}

function addTitleRow(sheet: ExcelJS.Worksheet, titleAr: string): void {
  const row = sheet.addRow([titleAr]);
  row.font = { ...TITLE_FONT };
}

function addSectionRow(sheet: ExcelJS.Worksheet, titleAr: string): void {
  const row = sheet.addRow([titleAr]);
  row.font = { ...SECTION_FONT };
}

function formatDateTime(iso: string | null): string {
  return iso == null ? '' : iso.slice(0, 16).replace('T', ' ');
}

function setColumnWidths(sheet: ExcelJS.Worksheet, width: number): void {
  sheet.columns.forEach((column) => {
    column.width = width;
  });
}

function buildDailyHandoverWorkbook(data: DailyHandoverReportData): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('تقرير الاستلام اليومي', {
    views: [{ rightToLeft: true }],
  });
  addTitleRow(sheet, data.meta.titleAr);
  sheet.addRow(['التاريخ', data.date]);
  sheet.addRow([
    'إجمالي الفحوصات',
    data.summary.inspectedCount,
    'ناجح',
    data.summary.passedCount,
    'معوق',
    data.summary.blockedCount,
    'غير قابل للفحص',
    data.summary.notTestableCount,
    'معوقات جديدة',
    data.summary.newObstaclesCount,
  ]);
  sheet.addRow([]);
  addSectionRow(sheet, 'فحوصات اليوم');
  styleHeaderRow(
    sheet.addRow([
      'كود النقطة',
      'النقطة',
      'حالة الاستلام',
      'الجاهزية',
      'حالة التشغيل',
      'المبنى',
      'النظام',
      'المفتش',
      'النتيجة',
      'وقت الالتقاط',
      'وقت المزامنة',
      'ملاحظات',
    ]),
  );
  for (const row of data.inspections) {
    sheet.addRow([
      row.pointCode,
      row.pointTitleAr,
      row.pointHandoverStatusLabelAr,
      row.pointReadinessStatusLabelAr,
      row.pointOperationStatusLabelAr,
      row.buildingNameAr,
      row.systemNameAr,
      row.inspectorNameAr,
      row.resultLabelAr,
      formatDateTime(row.capturedAt),
      formatDateTime(row.syncedAt),
      row.notes,
    ]);
  }
  sheet.addRow([]);
  addSectionRow(sheet, 'المعوقات الجديدة');
  styleHeaderRow(
    sheet.addRow([
      'الكود',
      'نقطة الفحص',
      'التصنيف',
      'الوصف',
      'الخطورة',
      'المقاول المسؤول',
      'الموعد المستهدف',
    ]),
  );
  for (const row of data.newObstacles) {
    sheet.addRow([
      row.code,
      row.pointCode,
      row.categoryAr,
      row.descriptionAr,
      row.severityLabelAr,
      row.vendorName,
      formatDateTime(row.targetDeadline),
    ]);
  }
  setColumnWidths(sheet, 20);
  return workbook.xlsx.writeBuffer().then((buffer) => Buffer.from(buffer as unknown as Uint8Array));
}

function buildObstaclesWorkbook(data: ObstaclesReportData): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('تقرير المعوقات', { views: [{ rightToLeft: true }] });
  addTitleRow(sheet, data.meta.titleAr);
  sheet.addRow([
    'إجمالي المعوقات',
    data.summary.total,
    'مغلقة',
    data.summary.closedCount,
    'متجاوزة للموعد',
    data.summary.overdueCount,
    'متوسط مدة الإغلاق (يوم)',
    data.summary.averageClosureDays ?? '',
  ]);
  sheet.addRow([]);
  styleHeaderRow(
    sheet.addRow([
      'الكود',
      'نقطة الفحص',
      'حالة الاستلام',
      'الجاهزية',
      'حالة التشغيل',
      'المبنى',
      'النظام',
      'التصنيف',
      'الوصف',
      'الخطورة',
      'الحالة',
      'المقاول المسؤول',
      'تاريخ البلاغ',
      'الموعد المستهدف',
      'تاريخ الإغلاق',
      'مدة الإغلاق (يوم)',
      'العمر (يوم)',
      'متجاوز للموعد',
      'ملاحظات الحل',
    ]),
  );
  for (const row of data.rows) {
    sheet.addRow([
      row.code,
      row.pointCode,
      row.pointHandoverStatusLabelAr,
      row.pointReadinessStatusLabelAr,
      row.pointOperationStatusLabelAr,
      row.buildingNameAr,
      row.systemNameAr,
      row.categoryAr,
      row.descriptionAr,
      row.severityLabelAr,
      row.statusLabelAr,
      row.vendorName,
      formatDateTime(row.reportedAt),
      formatDateTime(row.targetDeadline),
      formatDateTime(row.closedAt),
      row.closureDurationDays ?? '',
      row.ageDays,
      row.isOverdue ? 'نعم' : 'لا',
      row.resolutionNotes,
    ]);
  }
  setColumnWidths(sheet, 18);
  return workbook.xlsx.writeBuffer().then((buffer) => Buffer.from(buffer as unknown as Uint8Array));
}

function buildFinalHandoverWorkbook(data: FinalHandoverReportData): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('محضر الاستلام النهائي', {
    views: [{ rightToLeft: true }],
  });
  addTitleRow(sheet, data.meta.titleAr);
  sheet.addRow(['المبنى', `${data.buildingNameAr} (${data.buildingCode})`]);
  sheet.addRow(['النظام', `${data.systemNameAr} (${data.systemCode})`]);
  sheet.addRow(['اعتمد بواسطة', data.approvedByNameAr]);
  sheet.addRow(['تاريخ الاعتماد', formatDateTime(data.approvedAt)]);
  if (data.exceptionNotes != null) sheet.addRow(['ملاحظات الاستثناء', data.exceptionNotes]);
  sheet.addRow([]);
  addSectionRow(sheet, 'ملخص الاستلام');
  const metrics = data.summaryMetrics;
  sheet.addRow(['النقاط المخططة', metrics.plannedPointCount, 'إجمالي النقاط', metrics.totalPoints]);
  sheet.addRow([
    'ناجح',
    metrics.passedPoints,
    'معوق',
    metrics.blockedPoints,
    'غير قابل للفحص',
    metrics.notTestablePoints,
  ]);
  sheet.addRow([
    'معوقات مغلقة',
    metrics.closedObstacles,
    'معوقات مفتوحة (استثناء)',
    metrics.openExceptionObstacles,
  ]);
  sheet.addRow([]);
  addSectionRow(sheet, 'سجل نقاط الفحص');
  styleHeaderRow(
    sheet.addRow(['الكود', 'النقطة', 'الدور', 'الفراغ', 'الحالة', 'آخر فحص', 'المفتش']),
  );
  for (const row of data.pointRoster) {
    sheet.addRow([
      row.code,
      row.titleAr,
      row.floorLabelAr ?? '',
      row.spaceCode ?? '',
      row.statusLabelAr,
      formatDateTime(row.lastInspectedAt),
      row.lastInspectedByNameAr ?? '',
    ]);
  }
  sheet.addRow([]);
  addSectionRow(sheet, 'سجل المعوقات');
  styleHeaderRow(
    sheet.addRow([
      'الكود',
      'نقطة الفحص',
      'التصنيف',
      'الوصف',
      'الخطورة',
      'الحالة',
      'المقاول',
      'تاريخ البلاغ',
      'تاريخ الإغلاق',
      'مدة الإغلاق (يوم)',
      'ملاحظات الحل',
    ]),
  );
  for (const row of data.obstacleLog) {
    sheet.addRow([
      row.code,
      row.handoverPointCode,
      row.categoryAr,
      row.descriptionAr,
      row.severityLabelAr,
      row.statusLabelAr,
      row.vendorName,
      formatDateTime(row.reportedAt),
      formatDateTime(row.closedAt),
      row.closureDurationDays ?? '',
      row.resolutionNotes ?? '',
    ]);
  }
  sheet.addRow([]);
  sheet.addRow(['توقيع المُسلِّم', '', 'توقيع المستلم', '', 'اعتماد مدير المشروع', '']);
  setColumnWidths(sheet, 20);
  return workbook.xlsx.writeBuffer().then((buffer) => Buffer.from(buffer as unknown as Uint8Array));
}

// The 15 official University Information fields (MOHESR template order).
const UNIVERSITY_INFO_FIELDS: Array<{
  key: keyof ReadinessAssessment['universityInfo'];
  labelAr: string;
  labelEn: string;
}> = [
  { key: 'universityName', labelAr: 'اسم الجامعة', labelEn: 'University Name' },
  { key: 'universityType', labelAr: 'نوع الجامعة', labelEn: 'University Type' },
  { key: 'assessmentDate', labelAr: 'تاريخ التقييم', labelEn: 'Assessment Date' },
  { key: 'assessorNameTitle', labelAr: 'اسم المقيّم ولقبه', labelEn: 'Assessor Name & Title' },
  { key: 'facultiesOnCampus', labelAr: 'الكليات داخل الحرم الجامعي', labelEn: 'Faculties on Campus' },
  { key: 'facultiesOffCampus', labelAr: 'الكليات خارج الحرم الجامعي', labelEn: 'Faculties off Campus' },
  { key: 'totalDepartmentsUnits', labelAr: 'إجمالي الأقسام والوحدات', labelEn: 'Total Departments / Units' },
  { key: 'buildingsMainCampus', labelAr: 'مباني الحرم الرئيسي', labelEn: 'Buildings — Main Campus' },
  { key: 'buildingsOffCampus', labelAr: 'المباني خارج الحرم', labelEn: 'Buildings — Off Campus' },
  { key: 'enrolledStudents', labelAr: 'الطلاب المسجلون', labelEn: 'Enrolled Students' },
  { key: 'academicStaffCount', labelAr: 'أعضاء هيئة التدريس', labelEn: 'Academic Staff' },
  { key: 'administrativeStaffCount', labelAr: 'الموظفون الإداريون', labelEn: 'Administrative Staff' },
  { key: 'itContactNameTitle', labelAr: 'مسؤول اتصال تقنية المعلومات', labelEn: 'IT Contact Name & Title' },
  { key: 'itContactPhone', labelAr: 'هاتف مسؤول الاتصال', labelEn: 'IT Contact Phone' },
  { key: 'itContactEmail', labelAr: 'بريد مسؤول الاتصال', labelEn: 'IT Contact Email' },
];

const GENERAL_NOTES_FIELDS: Array<{
  key: 'strengths' | 'gapsRisks' | 'priorityActions' | 'additionalComments';
  labelAr: string;
  labelEn: string;
}> = [
  { key: 'strengths', labelAr: 'نقاط القوة الملحوظة', labelEn: 'Observed Strengths' },
  { key: 'gapsRisks', labelAr: 'الفجوات والمخاطر المحددة', labelEn: 'Identified Gaps & Risks' },
  { key: 'priorityActions', labelAr: 'إجراءات الأولوية الموصى بها', labelEn: 'Recommended Priority Actions' },
  { key: 'additionalComments', labelAr: 'ملاحظات إضافية', labelEn: 'Additional Comments' },
];

function buildMohesrReadinessWorkbook(data: MohesrReadinessReportData): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const infoSheet = workbook.addWorksheet('بيانات الجامعة — Univ. Info', {
    views: [{ rightToLeft: true }],
  });
  addTitleRow(infoSheet, 'بيانات الجامعة — University Information');
  styleHeaderRow(infoSheet.addRow(['Field / الحقل', 'Value / القيمة']));
  for (const field of UNIVERSITY_INFO_FIELDS) {
    infoSheet.addRow([
      `${field.labelEn} / ${field.labelAr}`,
      data.universityInfo?.[field.key] ?? '',
    ]);
  }
  infoSheet.addRow([]);
  addSectionRow(infoSheet, 'الملاحظات العامة — General Notes');
  for (const field of GENERAL_NOTES_FIELDS) {
    const entries = data.generalNotes?.[field.key] ?? [];
    infoSheet.addRow([`${field.labelEn} / ${field.labelAr}`, entries.join('؛ ')]);
  }
  if (data.signOff?.assessedByName != null) {
    infoSheet.addRow(['قيّم بواسطة — Assessed By', data.signOff.assessedByName]);
  }
  if (data.signOff?.assessedDate != null) {
    infoSheet.addRow(['تاريخ التقييم — Assessment Date', data.signOff.assessedDate]);
  }
  setColumnWidths(infoSheet, 34);

  const itemsSheet = workbook.addWorksheet('بنود التقييم — Assessment Items', {
    views: [{ rightToLeft: true }],
  });
  addTitleRow(itemsSheet, data.meta.titleAr);
  styleHeaderRow(
    itemsSheet.addRow([
      'Code / الكود',
      'Section / القسم',
      'Sub-Table / الجدول الفرعي',
      'Item (English)',
      'البند (عربي)',
      'Benchmark / المعيار المرجعي',
      'Status / الحالة',
      'Observed / القيمة المرصودة',
      'Live / القيمة الحية',
      'Notes / ملاحظات',
    ]),
  );
  for (const item of data.items) {
    itemsSheet.addRow([
      item.code,
      `${item.sectionTitleEn} / ${item.sectionTitleAr}`,
      `${item.subTableCode} — ${item.subTableTitle}`,
      item.promptEn,
      item.promptAr,
      item.referenceBenchmarkEn !== '' ? item.referenceBenchmarkEn : item.referenceBenchmarkAr,
      item.responseLabelAr,
      item.observedValueText,
      item.liveValue ?? '',
      item.notes,
    ]);
  }
  setColumnWidths(itemsSheet, 22);

  const summarySheet = workbook.addWorksheet('الملخص — Summary', {
    views: [{ rightToLeft: true }],
  });
  styleHeaderRow(
    summarySheet.addRow([
      'Section / القسم',
      'Total / الإجمالي',
      'Yes / متحقق',
      'Partially / جزئياً',
      'No / غير متحقق',
      'N/A / لا ينطبق',
      'Unanswered / بدون إجابة',
      'Score % / نسبة الامتثال',
    ]),
  );
  for (const section of data.sectionScores) {
    summarySheet.addRow([
      `${section.sectionTitleEn} / ${section.sectionTitleAr}`,
      section.totalItems,
      section.yesCount,
      section.partiallyCount,
      section.noCount,
      section.naCount,
      section.unansweredCount,
      section.scorePercentage ?? '',
    ]);
  }
  const totalsRow = summarySheet.addRow([
    'Total / الإجمالي العام',
    data.totals.totalItems,
    data.totals.yesCount,
    data.totals.partiallyCount,
    data.totals.noCount,
    data.totals.naCount,
    data.totals.unansweredCount,
    data.totals.scorePercentage ?? '',
  ]);
  totalsRow.font = { name: 'Cairo', bold: true };
  setColumnWidths(summarySheet, 24);

  return workbook.xlsx
    .writeBuffer()
    .then((buffer) => Buffer.from(buffer as unknown as Uint8Array));
}

export interface ReportExcelResult {
  buffer: Buffer;
  fileName: string;
  rowCount: number;
}

export async function buildReportExcel(
  reportType: ReportType,
  query: ReportExportQuery,
  context: ReportBuildContext,
): Promise<ReportExcelResult> {
  const fileName = `${reportType}.xlsx`;
  switch (reportType) {
    case 'spaces-survey': {
      const rows = await loadSpaceSurveyExportRows(query.buildingId);
      return { buffer: await buildSpacesSurveyWorkbookBuffer(rows), fileName, rowCount: rows.length };
    }
    case 'mohesr-equipment': {
      const exportData = await loadMohesrEquipmentExportData(query.vendorId);
      return {
        buffer: await buildMohesrEquipmentWorkbookBuffer(exportData),
        fileName,
        rowCount: exportData.equipmentRows.length,
      };
    }
    case 'daily-handover': {
      const data = await buildDailyHandoverReport(query, context);
      return {
        buffer: await buildDailyHandoverWorkbook(data),
        fileName,
        rowCount: data.inspections.length + data.newObstacles.length,
      };
    }
    case 'obstacles': {
      const data = await buildObstaclesReport(query, context);
      return { buffer: await buildObstaclesWorkbook(data), fileName, rowCount: data.rows.length };
    }
    case 'final-handover': {
      const data = await buildFinalHandoverReport(query, context);
      return { buffer: await buildFinalHandoverWorkbook(data), fileName, rowCount: data.pointRoster.length };
    }
    case 'mohesr-readiness': {
      const data = await buildMohesrReadinessReport(context);
      return { buffer: await buildMohesrReadinessWorkbook(data), fileName, rowCount: data.items.length };
    }
  }
}
