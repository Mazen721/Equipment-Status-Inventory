import {
  READINESS_LIVE_METRIC_KEYS,
  type ReadinessLiveMetrics,
  type ReadinessResponse,
  type ReadinessScoreBucket,
  type ReadinessSectionScore,
  type ReadinessSubTableScore,
} from 'shared';
import { BuildingModel } from '../models/building.model.js';
import {
  EquipmentItemModel,
  computeIsLicenseExpired,
} from '../models/equipment-item.model.js';
import { SpaceModel } from '../models/space.model.js';
import { SystemCategoryModel } from '../models/system-category.model.js';
import {
  SPACE_ROLLUP_SELECT,
  computeSpaceRollupTotals,
  type SpaceRollupSource,
} from './spaces-rollup.service.js';

// Live inventory metrics + compliance scoring for the MOHESR Digital
// Readiness module (FR-021, data-model.md §2.10). Live values are computed
// at read time across NON-ARCHIVED records only and are never written back
// to a ReadinessItem — the assessor's `observedValueText` stays untouched.

export function emptyScoreBucket(): ReadinessScoreBucket {
  return {
    totalItems: 0,
    yesCount: 0,
    partiallyCount: 0,
    noCount: 0,
    naCount: 0,
    unansweredCount: 0,
    scorePercentage: null,
    gapCount: 0,
  };
}

function accumulateScore(bucket: ReadinessScoreBucket, response: ReadinessResponse): void {
  bucket.totalItems += 1;
  if (response === 'yes') bucket.yesCount += 1;
  else if (response === 'partially') {
    bucket.partiallyCount += 1;
    bucket.gapCount += 1;
  } else if (response === 'no') {
    bucket.noCount += 1;
    bucket.gapCount += 1;
  } else if (response === 'na') bucket.naCount += 1;
  else bucket.unansweredCount += 1;
}

function finalizeScore(bucket: ReadinessScoreBucket): void {
  // Same formula as the executive dashboard (dashboard.service.ts): `na`
  // items leave the denominator, `unanswered` items stay in it.
  const applicable = bucket.totalItems - bucket.naCount;
  bucket.scorePercentage =
    applicable === 0
      ? null
      : Math.round(((bucket.yesCount + 0.5 * bucket.partiallyCount) / applicable) * 100);
}

export interface ReadinessScoreSource {
  sectionNumber: number;
  sectionTitleAr: string;
  sectionTitleEn: string;
  subTableIndex: number;
  subTableCode: ReadinessSubTableScore['subTableCode'];
  subTableTitle: string;
  response: ReadinessResponse;
}

export function computeReadinessScores(items: readonly ReadinessScoreSource[]): {
  sectionScores: ReadinessSectionScore[];
  subTableScores: ReadinessSubTableScore[];
  totals: ReadinessScoreBucket;
} {
  const totals = emptyScoreBucket();
  const sections = new Map<number, ReadinessSectionScore>();
  const subTables = new Map<number, ReadinessSubTableScore>();
  for (const item of items) {
    accumulateScore(totals, item.response);
    let section = sections.get(item.sectionNumber);
    if (section == null) {
      section = {
        ...emptyScoreBucket(),
        sectionNumber: item.sectionNumber,
        sectionTitleAr: item.sectionTitleAr,
        sectionTitleEn: item.sectionTitleEn,
      };
      sections.set(item.sectionNumber, section);
    }
    accumulateScore(section, item.response);
    let subTable = subTables.get(item.subTableIndex);
    if (subTable == null) {
      subTable = {
        ...emptyScoreBucket(),
        sectionNumber: item.sectionNumber,
        subTableIndex: item.subTableIndex,
        subTableCode: item.subTableCode,
        subTableTitle: item.subTableTitle,
      };
      subTables.set(item.subTableIndex, subTable);
    }
    accumulateScore(subTable, item.response);
  }
  const sectionScores = [...sections.values()].sort((a, b) => a.sectionNumber - b.sectionNumber);
  const subTableScores = [...subTables.values()].sort((a, b) => a.subTableIndex - b.subTableIndex);
  for (const bucket of [totals, ...sectionScores, ...subTableScores]) finalizeScore(bucket);
  return { sectionScores, subTableScores, totals };
}

const CORE_SWITCH_PATTERN = /core|spine/i;
const SERVER_PATTERN = /server/i;

export async function computeLiveMetrics(): Promise<ReadinessLiveMetrics> {
  const metrics = Object.fromEntries(
    READINESS_LIVE_METRIC_KEYS.map((key) => [key, null]),
  ) as ReadinessLiveMetrics;

  const [buildingCount, spaces, equipment, systems] = await Promise.all([
    BuildingModel.countDocuments({ isArchived: false, isOutdoorZone: { $ne: true } }),
    // Lean+select: full hydration of 241 spaces + all equipment on every
    // readiness read was ~90ms locally (2026-12-10 perf audit).
    SpaceModel.find({ isArchived: false })
      .select(SPACE_ROLLUP_SELECT)
      .lean() as unknown as Promise<SpaceRollupSource[]>,
    EquipmentItemModel.find({ isArchived: false })
      .select('systemId seedKey description quantity warrantyOrLicenseExpiry')
      .lean(),
    SystemCategoryModel.find().select('code').lean(),
  ]);
  metrics.campus_buildings_count = buildingCount;

  const spaceTotals = computeSpaceRollupTotals(spaces);
  metrics.smart_classrooms_count = spaceTotals.smartClassroomsCount;
  metrics.interactive_screens_count = spaceTotals.interactiveScreensTotal;
  metrics.lab_pcs_count = spaceTotals.labPcTotal;
  metrics.printers_copiers_scanners = spaces.reduce(
    (sum, space) =>
      sum +
      (space.peripheralsSummary?.printerBwCount ?? 0) +
      (space.peripheralsSummary?.printerColorCount ?? 0) +
      (space.peripheralsSummary?.copierCount ?? 0) +
      (space.peripheralsSummary?.scannerCount ?? 0),
    0,
  );

  const systemCodeById = new Map(systems.map((system) => [system._id.toString(), system.code]));
  let accessSwitches = 0;
  let coreSwitches = 0;
  let wifiAps = 0;
  let ipCameras = 0;
  let physicalServers = 0;
  let datedServers = 0;
  let inWarrantyServers = 0;
  for (const item of equipment) {
    const systemCode = systemCodeById.get(item.systemId.toString());
    if (systemCode == null) continue;
    const identity = `${item.seedKey} ${item.description}`;
    if (systemCode === 'SWITCHES') {
      if (CORE_SWITCH_PATTERN.test(identity)) coreSwitches += item.quantity;
      else accessSwitches += item.quantity;
    } else if (systemCode === 'WIFI') {
      wifiAps += item.quantity;
    } else if (systemCode === 'CCTV') {
      ipCameras += item.quantity;
    } else if (systemCode === 'SERVERS_STORAGE' && SERVER_PATTERN.test(identity)) {
      physicalServers += item.quantity;
      if (item.warrantyOrLicenseExpiry != null) {
        datedServers += item.quantity;
        if (!computeIsLicenseExpired(item.warrantyOrLicenseExpiry)) {
          inWarrantyServers += item.quantity;
        }
      }
    }
  }
  metrics.access_switches_count = accessSwitches;
  metrics.core_switches_count = coreSwitches;
  metrics.wifi_aps_count = wifiAps;
  metrics.ip_cameras_count = ipCameras;
  metrics.physical_servers_count = physicalServers;
  metrics.servers_warranty_pct =
    datedServers === 0 ? null : Math.round((inWarrantyServers / datedServers) * 100);
  return metrics;
}
