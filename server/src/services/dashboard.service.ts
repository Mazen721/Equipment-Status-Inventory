import {
  OBSTACLE_SEVERITIES,
  OBSTACLE_STATUSES,
  ROOM_ATTRIBUTES,
  type DashboardOverview,
  type InspectionStatus,
} from 'shared';
import { BuildingModel, type BuildingDocument } from '../models/building.model.js';
import { EquipmentItemModel } from '../models/equipment-item.model.js';
import { HandoverPlanModel, type HandoverPlanDocument } from '../models/handover-plan.model.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import {
  computeObstacleIsOverdue,
  ObstacleModel,
  type ObstacleDocument,
} from '../models/obstacle.model.js';
import { ReadinessItemModel, type ReadinessItemDocument } from '../models/readiness-item.model.js';
import { SpaceModel, type SpaceDocument } from '../models/space.model.js';
import { SystemCategoryModel, type SystemCategoryDocument } from '../models/system-category.model.js';
import { VendorModel, type VendorDocument } from '../models/vendor.model.js';
import { computePlanDelay } from './plan-delay.js';
import { SPACE_ROLLUP_SELECT } from './spaces-rollup.service.js';

const DAY_MS = 86_400_000;
const ALERT_WINDOW_DAYS = 30;
const ALERT_LIMIT = 50;

// DESIGN.md §10.2 column order for the Building × System matrix.
const MATRIX_SYSTEM_ORDER = [
  'CCTV',
  'ACS',
  'FAS',
  'PA_AV',
  'WIFI',
  'UPS',
  'BMS',
  'IP_TELEPHONY',
  'NETWORK_DC',
] as const;

type DashboardAlert = DashboardOverview['alerts'][number];
type VendorObstacleRow = DashboardOverview['obstaclesByVendor'][number];

function completionPercentage(passed: number, total: number): number | null {
  if (total === 0) return null;
  return Math.round((passed / total) * 100);
}

function daysRemainingUntil(date: Date, now: Date): number {
  return Math.round((date.getTime() - now.getTime()) / DAY_MS);
}

interface PointStatusCounts {
  total: number;
  passed: number;
  blocked: number;
  notTestable: number;
  pending: number;
}

function emptyPointCounts(): PointStatusCounts {
  return { total: 0, passed: 0, blocked: 0, notTestable: 0, pending: 0 };
}

function addPointStatus(counts: PointStatusCounts, status: InspectionStatus, amount: number): void {
  counts.total += amount;
  if (status === 'passed') counts.passed += amount;
  else if (status === 'blocked') counts.blocked += amount;
  else if (status === 'not_testable') counts.notTestable += amount;
  else counts.pending += amount;
}

type MatrixBuildingRow = Pick<BuildingDocument, '_id' | 'code' | 'nameAr'>;
type MatrixSystemRow = Pick<SystemCategoryDocument, '_id' | 'code' | 'nameAr' | 'shortToken'>;
// Superset rows shared by the matrix and plan alerts (one fetch each).
type DashboardBuildingRow = MatrixBuildingRow & Pick<BuildingDocument, 'isOutdoorZone'>;
type DashboardSystemRow = MatrixSystemRow &
  Pick<SystemCategoryDocument, 'isActive' | 'showInProgressMatrix'>;
type DashboardObstacleRow = Pick<
  ObstacleDocument,
  '_id' | 'code' | 'descriptionAr' | 'severity' | 'status' | 'responsibleVendorId' | 'targetDeadline'
>;
type DashboardVendorRow = Pick<VendorDocument, '_id' | 'code' | 'name' | 'isActive'>;
type DashboardSpaceRow = Pick<SpaceDocument, 'attributes' | 'peripheralsSummary'>;

interface MatrixData {
  buildings: MatrixBuildingRow[];
  systems: MatrixSystemRow[];
  countsByCell: Map<string, PointStatusCounts>;
  grandTotals: PointStatusCounts;
}

async function loadMatrixData(
  allBuildings: DashboardBuildingRow[],
  allSystems: DashboardSystemRow[],
): Promise<MatrixData> {
  // Matrix population is a subset of the superset rows the overview already
  // fetched for plan alerts — filtering here instead of querying buildings
  // and systems a second time (2026-12-10 second-pass perf audit).
  const buildings = allBuildings.filter((building) => !building.isOutdoorZone);
  const systems = allSystems.filter((system) => system.isActive && system.showInProgressMatrix);
  // The KPI point totals headline the matrix, so the aggregation is scoped
  // to exactly the matrix population (matrix buildings × matrix systems,
  // non-archived): a point in a non-matrix system can never make the KPI
  // totals disagree with the sum of the rendered cells (SC-004).
  const groupedPoints = await HandoverPointModel.aggregate<{
    _id: { buildingId: unknown; systemId: unknown; status: InspectionStatus };
    count: number;
  }>([
    {
      $match: {
        isArchived: false,
        buildingId: { $in: buildings.map((building) => building._id) },
        systemId: { $in: systems.map((system) => system._id) },
      },
    },
    {
      $group: {
        _id: { buildingId: '$buildingId', systemId: '$systemId', status: '$status' },
        count: { $sum: 1 },
      },
    },
  ]);
  const orderedSystems = [...systems].sort((a, b) => matrixSystemRank(a.code) - matrixSystemRank(b.code));
  const countsByCell = new Map<string, PointStatusCounts>();
  const grandTotals = emptyPointCounts();
  for (const group of groupedPoints) {
    const key = `${String(group._id.buildingId)}:${String(group._id.systemId)}`;
    const cell = countsByCell.get(key) ?? emptyPointCounts();
    addPointStatus(cell, group._id.status, group.count);
    countsByCell.set(key, cell);
    addPointStatus(grandTotals, group._id.status, group.count);
  }
  return { buildings, systems: orderedSystems, countsByCell, grandTotals };
}

function matrixSystemRank(code: string): number {
  const rank = MATRIX_SYSTEM_ORDER.indexOf(code as (typeof MATRIX_SYSTEM_ORDER)[number]);
  return rank === -1 ? MATRIX_SYSTEM_ORDER.length : rank;
}

function emptyOverview(): DashboardOverview {
  return {
    kpis: {
      buildingsCount: 0,
      spacesCount: 0,
      equipmentCount: 0,
      totalPoints: 0,
      passedPoints: 0,
      blockedPoints: 0,
      pendingPoints: 0,
      notTestablePoints: 0,
      overallCompletionPercentage: null,
      openObstaclesCount: 0,
      overdueObstaclesCount: 0,
      conflictReviewObstaclesCount: 0,
      awaitingRetestObstaclesCount: 0,
      licensesExpiringWithin30DaysCount: 0,
      activeVendorsCount: 0,
    },
    matrixBuildings: [],
    matrixSystems: [],
    buildingSystemMatrix: [],
    obstaclesBySeverity: Object.fromEntries(
      OBSTACLE_SEVERITIES.map((severity) => [severity, 0]),
    ) as DashboardOverview['obstaclesBySeverity'],
    obstaclesByStatus: Object.fromEntries(
      OBSTACLE_STATUSES.map((status) => [status, 0]),
    ) as DashboardOverview['obstaclesByStatus'],
    obstaclesByVendor: [],
    roomTotals: {
      totalSpaces: 0,
      smartClassroomsCount: 0,
      roomsWithInactiveElectronicDoors: 0,
      roomsLackingWifi: 0,
      labPcTotal: 0,
      officePcTotal: 0,
      zeroThinClientTotal: 0,
    },
    roomReadinessSummary: [],
    alerts: [],
    readinessSectionScores: [],
  };
}

function applyMatrix(overview: DashboardOverview, matrix: MatrixData): void {
  overview.matrixBuildings = matrix.buildings.map((building) => ({
    buildingId: building._id.toString(),
    buildingCode: building.code,
    buildingNameAr: building.nameAr,
  }));
  overview.matrixSystems = matrix.systems.map((system) => ({
    systemId: system._id.toString(),
    systemCode: system.code,
    systemNameAr: system.nameAr,
    systemShortToken: system.shortToken,
  }));
  for (const building of matrix.buildings) {
    for (const system of matrix.systems) {
      const counts =
        matrix.countsByCell.get(`${building._id.toString()}:${system._id.toString()}`) ??
        emptyPointCounts();
      overview.buildingSystemMatrix.push({
        buildingId: building._id.toString(),
        buildingCode: building.code,
        systemId: system._id.toString(),
        systemCode: system.code,
        totalCount: counts.total,
        passedCount: counts.passed,
        blockedCount: counts.blocked,
        notTestableCount: counts.notTestable,
        pendingCount: counts.pending,
        completionPercentage: completionPercentage(counts.passed, counts.total),
      });
    }
  }
  // KPI point totals are sums of the very same grouped counts the matrix
  // cells render, so dashboard and matrix reconcile exactly (SC-004).
  overview.kpis.buildingsCount = matrix.buildings.length;
  overview.kpis.totalPoints = matrix.grandTotals.total;
  overview.kpis.passedPoints = matrix.grandTotals.passed;
  overview.kpis.blockedPoints = matrix.grandTotals.blocked;
  overview.kpis.pendingPoints = matrix.grandTotals.pending;
  overview.kpis.notTestablePoints = matrix.grandTotals.notTestable;
  overview.kpis.overallCompletionPercentage = completionPercentage(
    matrix.grandTotals.passed,
    matrix.grandTotals.total,
  );
}

function applyObstacles(
  overview: DashboardOverview,
  obstacles: DashboardObstacleRow[],
  vendors: DashboardVendorRow[],
): void {
  const rowsByVendorId = new Map<string, VendorObstacleRow>(
    vendors.map((vendor) => [
      vendor._id.toString(),
      {
        vendorId: vendor._id.toString(),
        vendorCode: vendor.code,
        vendorName: vendor.name,
        openCount: 0,
        overdueCount: 0,
        conflictReviewCount: 0,
        closedCount: 0,
      },
    ]),
  );
  for (const obstacle of obstacles) {
    const row = rowsByVendorId.get(obstacle.responsibleVendorId.toString());
    overview.obstaclesByStatus[obstacle.status] += 1;
    if (obstacle.status === 'closed') {
      if (row) row.closedCount += 1;
      continue;
    }
    overview.kpis.openObstaclesCount += 1;
    overview.obstaclesBySeverity[obstacle.severity] += 1;
    const isOverdue = computeObstacleIsOverdue(obstacle.status, obstacle.targetDeadline);
    if (isOverdue) overview.kpis.overdueObstaclesCount += 1;
    if (row) {
      row.openCount += 1;
      if (isOverdue) row.overdueCount += 1;
      if (obstacle.status === 'conflict_review') row.conflictReviewCount += 1;
    }
  }
  overview.kpis.conflictReviewObstaclesCount = overview.obstaclesByStatus.conflict_review;
  overview.kpis.awaitingRetestObstaclesCount = overview.obstaclesByStatus.awaiting_retest;
  overview.kpis.activeVendorsCount = vendors.filter((vendor) => vendor.isActive).length;
  overview.obstaclesByVendor = [...rowsByVendorId.values()];
}

function applyRooms(overview: DashboardOverview, spaces: DashboardSpaceRow[]): void {
  const gaps = ROOM_ATTRIBUTES.map((attribute) => ({
    attributeKey: attribute.key,
    missingCount: 0,
    inactiveCount: 0,
  }));
  for (const space of spaces) {
    const totals = overview.roomTotals;
    if (space.attributes.interactiveScreen?.state === 'operating') totals.smartClassroomsCount += 1;
    if (space.attributes.electronicDoors?.state === 'installed_inactive') {
      totals.roomsWithInactiveElectronicDoors += 1;
    }
    // `unknown` is not a gap: only an explicitly recorded `not_installed`
    // state counts a room as lacking Wi-Fi (FR-008).
    if (space.attributes.wifi?.state === 'not_installed') totals.roomsLackingWifi += 1;
    totals.labPcTotal += space.peripheralsSummary?.labPcCount ?? 0;
    totals.officePcTotal += space.peripheralsSummary?.officePcCount ?? 0;
    totals.zeroThinClientTotal += space.peripheralsSummary?.zeroThinClientCount ?? 0;
    for (const gap of gaps) {
      const state = space.attributes[gap.attributeKey]?.state;
      if (state === 'not_installed') gap.missingCount += 1;
      else if (state === 'installed_inactive') gap.inactiveCount += 1;
    }
  }
  overview.kpis.spacesCount = spaces.length;
  overview.roomTotals.totalSpaces = spaces.length;
  overview.roomReadinessSummary = gaps;
}

async function licenseAlerts(windowEnd: Date, now: Date): Promise<DashboardAlert[]> {
  const expiring = await EquipmentItemModel.find({
    isArchived: false,
    warrantyOrLicenseExpiry: { $ne: null, $lte: windowEnd },
  })
    .sort({ warrantyOrLicenseExpiry: 1 })
    .select('itemCode description warrantyOrLicenseExpiry')
    .lean();
  const alerts: DashboardAlert[] = [];
  for (const item of expiring) {
    if (item.warrantyOrLicenseExpiry == null) continue;
    const daysRemaining = daysRemainingUntil(item.warrantyOrLicenseExpiry, now);
    alerts.push({
      kind: daysRemaining < 0 ? 'license_expired' : 'license_expiring',
      labelAr:
        daysRemaining < 0
          ? `ترخيص/ضمان منتهٍ — ${item.itemCode}`
          : `ترخيص/ضمان يقترب من الانتهاء — ${item.itemCode}`,
      detailAr: item.description,
      dueDate: item.warrantyOrLicenseExpiry,
      daysRemaining,
      relatedEntityId: item._id.toString(),
      linkPath: '/equipment',
    });
  }
  return alerts;
}

function obstacleAlerts(
  obstacles: DashboardObstacleRow[],
  windowEnd: Date,
  now: Date,
): DashboardAlert[] {
  const alerts: DashboardAlert[] = [];
  for (const obstacle of obstacles) {
    if (obstacle.status === 'closed') continue;
    if (obstacle.targetDeadline.getTime() > windowEnd.getTime()) continue;
    const daysRemaining = daysRemainingUntil(obstacle.targetDeadline, now);
    alerts.push({
      kind: daysRemaining < 0 ? 'obstacle_overdue' : 'obstacle_deadline',
      labelAr:
        daysRemaining < 0
          ? `معوق متجاوز للموعد — ${obstacle.code}`
          : `موعد إصلاح معوق يقترب — ${obstacle.code}`,
      detailAr: obstacle.descriptionAr,
      dueDate: obstacle.targetDeadline,
      daysRemaining,
      relatedEntityId: obstacle._id.toString(),
      linkPath: '/obstacles',
    });
  }
  return alerts;
}

async function planAlerts(
  plans: Array<Pick<HandoverPlanDocument, '_id' | 'buildingId' | 'systemId' | 'targetEndDate' | 'approvalStatus'>>,
  buildingCodeById: Map<string, string>,
  systemCodeById: Map<string, string>,
  now: Date,
): Promise<DashboardAlert[]> {
  if (plans.length === 0) return [];
  // R2-024: derive the dashboard's delay flag from the same shared rule the
  // Handover Plans list uses (raw counts + calendar-day boundary). Without
  // this, a plan that is past its target date but has actually finished every
  // point is still advertised here as "overdue", contradicting the list.
  const scopeCounts = await HandoverPointModel.aggregate<{
    _id: { buildingId: unknown; systemId: unknown };
    total: number;
    passed: number;
  }>([
    {
      $match: {
        isArchived: false,
        $or: plans.map((plan) => ({
          buildingId: plan.buildingId,
          systemId: plan.systemId,
        })),
      },
    },
    {
      $group: {
        _id: { buildingId: '$buildingId', systemId: '$systemId' },
        total: { $sum: 1 },
        passed: { $sum: { $cond: [{ $eq: ['$status', 'passed'] }, 1, 0] } },
      },
    },
  ]);
  const countsByScope = new Map(
    scopeCounts.map((group) => [
      `${String(group._id.buildingId)}:${String(group._id.systemId)}`,
      { total: group.total, passed: group.passed },
    ]),
  );
  const alerts: DashboardAlert[] = [];
  for (const plan of plans) {
    const counts = countsByScope.get(
      `${plan.buildingId.toString()}:${plan.systemId.toString()}`,
    ) ?? { total: 0, passed: 0 };
    // Fully-passed plans need no deadline alert at all, even past their target
    // date: the list reports them as not delayed, so the dashboard stays silent.
    if (counts.total > 0 && counts.passed >= counts.total) continue;
    const daysRemaining = daysRemainingUntil(plan.targetEndDate, now);
    const isDelayed = computePlanDelay({
      approvalStatus: plan.approvalStatus,
      targetEndDate: plan.targetEndDate,
      totalPoints: counts.total,
      passedPoints: counts.passed,
      now,
    });
    // Only a plan the shared rule calls delayed may use overdue wording.
    const isOverdue = isDelayed && daysRemaining < 0;
    alerts.push({
      kind: 'plan_deadline',
      labelAr: `موعد استلام يقترب — مبنى ${buildingCodeById.get(plan.buildingId.toString()) ?? ''} / ${systemCodeById.get(plan.systemId.toString()) ?? ''}`,
      detailAr: isOverdue
        ? 'تجاوزت خطة الاستلام تاريخ الانتهاء المستهدف دون اعتماد نهائي'
        : 'خطة الاستلام لم تُعتمد نهائياً بعد وموعد انتهائها المستهدف يقترب',
      dueDate: plan.targetEndDate,
      daysRemaining,
      relatedEntityId: plan._id.toString(),
      linkPath: '/handover',
    });
  }
  return alerts;
}

function applyAlerts(
  overview: DashboardOverview,
  obstacles: DashboardObstacleRow[],
  licenses: DashboardAlert[],
  plans: DashboardAlert[],
  equipmentCount: number,
  now: Date,
): void {
  const windowEnd = new Date(now.getTime() + ALERT_WINDOW_DAYS * DAY_MS);
  overview.kpis.licensesExpiringWithin30DaysCount = licenses.length;
  overview.kpis.equipmentCount = equipmentCount;
  const all = [...licenses, ...obstacleAlerts(obstacles, windowEnd, now), ...plans];
  all.sort((a, b) => a.daysRemaining - b.daysRemaining);
  overview.alerts = all.slice(0, ALERT_LIMIT);
}

function applyReadinessScores(
  overview: DashboardOverview,
  items: Array<
    Pick<ReadinessItemDocument, 'sectionNumber' | 'sectionTitleAr' | 'sectionTitleEn' | 'response'>
  >,
): void {
  const sections = new Map<number, DashboardOverview['readinessSectionScores'][number]>();
  for (const item of items) {
    let section = sections.get(item.sectionNumber);
    if (section == null) {
      section = {
        sectionNumber: item.sectionNumber,
        sectionTitleAr: item.sectionTitleAr,
        sectionTitleEn: item.sectionTitleEn,
        totalItems: 0,
        yesCount: 0,
        partiallyCount: 0,
        noCount: 0,
        naCount: 0,
        unansweredCount: 0,
        scorePercentage: null,
      };
      sections.set(item.sectionNumber, section);
    }
    section.totalItems += 1;
    if (item.response === 'yes') section.yesCount += 1;
    else if (item.response === 'partially') section.partiallyCount += 1;
    else if (item.response === 'no') section.noCount += 1;
    else if (item.response === 'na') section.naCount += 1;
    else section.unansweredCount += 1;
  }
  for (const section of sections.values()) {
    const applicable = section.totalItems - section.naCount;
    section.scorePercentage =
      applicable === 0
        ? null
        : Math.round(((section.yesCount + 0.5 * section.partiallyCount) / applicable) * 100);
  }
  overview.readinessSectionScores = [...sections.values()].sort(
    (a, b) => a.sectionNumber - b.sectionNumber,
  );
}

export async function buildDashboardOverview(): Promise<DashboardOverview> {
  const overview = emptyOverview();
  const now = new Date();
  const windowEnd = new Date(now.getTime() + ALERT_WINDOW_DAYS * DAY_MS);
  // Lean+select rows only: hydrating every space/obstacle document was the
  // dashboard's dominant cost (~110ms locally before this change). Every
  // independent query now starts in ONE parallel batch (second-pass audit:
  // the old two-phase assembly serialized 5 Atlas round trips; buildings
  // and systems were also fetched twice). Only the two aggregations that
  // depend on fetched ids (matrix cells, plan scope counts) wait.
  const [
    buildings,
    systems,
    obstacles,
    vendors,
    spaces,
    licenses,
    duePlans,
    equipmentCount,
    readinessItems,
  ] = await Promise.all([
    BuildingModel.find({ isArchived: false })
      .sort({ sortOrder: 1 })
      .select('code nameAr isOutdoorZone')
      .lean(),
    SystemCategoryModel.find()
      .select('code nameAr shortToken isActive showInProgressMatrix')
      .lean(),
    ObstacleModel.find()
      .select('code descriptionAr severity status responsibleVendorId targetDeadline')
      .lean(),
    VendorModel.find().select('code name isActive').lean(),
    SpaceModel.find({ isArchived: false })
      .select(SPACE_ROLLUP_SELECT)
      .lean() as unknown as Promise<DashboardSpaceRow[]>,
    licenseAlerts(windowEnd, now),
    HandoverPlanModel.find({ approvalStatus: 'in_progress', targetEndDate: { $lte: windowEnd } })
      .sort({ targetEndDate: 1 })
      .select('buildingId systemId targetEndDate approvalStatus')
      .lean(),
    EquipmentItemModel.countDocuments({ isArchived: false }),
    ReadinessItemModel.find({ isArchived: false })
      .select('sectionNumber sectionTitleAr sectionTitleEn response')
      .lean(),
  ]);
  const buildingCodeById = new Map(buildings.map((b) => [b._id.toString(), b.code]));
  const systemCodeById = new Map(systems.map((s) => [s._id.toString(), s.code]));
  const [matrix, planAlertRows] = await Promise.all([
    loadMatrixData(buildings, systems),
    planAlerts(duePlans, buildingCodeById, systemCodeById, now),
  ]);
  applyMatrix(overview, matrix);
  applyObstacles(overview, obstacles, vendors);
  applyRooms(overview, spaces);
  applyAlerts(overview, obstacles, licenses, planAlertRows, equipmentCount, now);
  applyReadinessScores(overview, readinessItems);
  return overview;
}
