import {
  ROOM_ATTRIBUTES,
  type BuildingReadinessRollup,
  type SpaceRollupTotals,
  type SpacesRollupsResponse,
} from 'shared';
import { BuildingModel } from '../models/building.model.js';
import { SpaceModel, type SpaceDocument } from '../models/space.model.js';

// Smart-readiness rollup math for the spatial hierarchy (FR-008/FR-009).
// One accumulation pass over non-archived spaces feeds both the building
// list (T042) and GET /api/spaces/rollups (T044), so the two endpoints can
// never disagree. Negative gaps count explicit `not_installed` states only:
// `unknown` (a blank survey cell) is reported separately and never treated
// as a gap.

export function emptySpaceRollupTotals(): SpaceRollupTotals {
  return {
    totalSpaces: 0,
    smartClassroomsCount: 0,
    interactiveScreensTotal: 0,
    labPcTotal: 0,
    officePcTotal: 0,
    zeroThinClientTotal: 0,
    subRackCount: 0,
    inactiveElectronicDoorsCount: 0,
    wifiMissingCount: 0,
    wifiUnknownCount: 0,
    attributeGaps: ROOM_ATTRIBUTES.map((attribute) => ({
      attributeKey: attribute.key,
      missingCount: 0,
      inactiveCount: 0,
    })),
  };
}

export function accumulateSpaceRollup(totals: SpaceRollupTotals, space: SpaceDocument): void {
  totals.totalSpaces += 1;
  const screen = space.attributes.interactiveScreen;
  if (screen?.state === 'operating') {
    totals.smartClassroomsCount += 1;
    totals.interactiveScreensTotal += screen.quantity ?? 1;
  }
  if (space.attributes.electronicDoors?.state === 'installed_inactive') {
    totals.inactiveElectronicDoorsCount += 1;
  }
  const wifiState = space.attributes.wifi?.state;
  if (wifiState === 'not_installed') totals.wifiMissingCount += 1;
  else if (wifiState === 'unknown') totals.wifiUnknownCount += 1;
  if (space.attributes.rackUnit?.state === 'operating') totals.subRackCount += 1;
  totals.labPcTotal += space.peripheralsSummary?.labPcCount ?? 0;
  totals.officePcTotal += space.peripheralsSummary?.officePcCount ?? 0;
  totals.zeroThinClientTotal += space.peripheralsSummary?.zeroThinClientCount ?? 0;
  for (const gap of totals.attributeGaps) {
    const state = space.attributes[gap.attributeKey]?.state;
    if (state === 'not_installed') gap.missingCount += 1;
    else if (state === 'installed_inactive') gap.inactiveCount += 1;
  }
}

export function computeSpaceRollupTotals(spaces: readonly SpaceDocument[]): SpaceRollupTotals {
  const totals = emptySpaceRollupTotals();
  for (const space of spaces) accumulateSpaceRollup(totals, space);
  return totals;
}

export function toBuildingReadinessRollup(totals: SpaceRollupTotals): BuildingReadinessRollup {
  return {
    totalSpaces: totals.totalSpaces,
    smartClassroomsCount: totals.smartClassroomsCount,
    roomsWithInactiveElectronicDoors: totals.inactiveElectronicDoorsCount,
    roomsLackingWifi: totals.wifiMissingCount,
    labPcTotal: totals.labPcTotal,
    officePcTotal: totals.officePcTotal,
    zeroThinClientTotal: totals.zeroThinClientTotal,
  };
}

/** Per-building rollups + campus totals across non-archived spaces. */
export async function loadSpacesRollups(): Promise<SpacesRollupsResponse> {
  const [buildings, spaces] = await Promise.all([
    BuildingModel.find({ isArchived: false }).sort({ sortOrder: 1 }),
    SpaceModel.find({ isArchived: false }),
  ]);
  const totalsByBuildingId = new Map<string, SpaceRollupTotals>();
  const campus = emptySpaceRollupTotals();
  for (const space of spaces) {
    accumulateSpaceRollup(campus, space);
    const buildingId = space.buildingId.toString();
    const buildingTotals = totalsByBuildingId.get(buildingId) ?? emptySpaceRollupTotals();
    accumulateSpaceRollup(buildingTotals, space);
    totalsByBuildingId.set(buildingId, buildingTotals);
  }
  return {
    buildings: buildings.map((building) => ({
      buildingId: building._id.toString(),
      buildingCode: building.code,
      buildingNameAr: building.nameAr,
      ...(totalsByBuildingId.get(building._id.toString()) ?? emptySpaceRollupTotals()),
    })),
    campus,
  };
}
