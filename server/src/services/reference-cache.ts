import { BuildingModel } from '../models/building.model.js';
import { FloorModel } from '../models/floor.model.js';
import { SystemCategoryModel } from '../models/system-category.model.js';
import { UserModel } from '../models/user.model.js';
import { VendorModel } from '../models/vendor.model.js';

// Server-side cache for reference-data label maps (2026-12-10 second-pass
// perf audit). Reports and the spaces list were fetching whole collections
// (buildings/systems/vendors/users/floors) on every request only to map
// ids to labels — 4 Atlas round trips per report, 2 per spaces page.
// These collections change rarely; the cache lives 60s and is invalidated
// explicitly by every reference-data write route, so staleness is bounded
// by whichever comes first. Same order of freshness the API already
// promises via Cache-Control: private, max-age=30 on reference lists.

const TTL_MS = 60_000;

export interface ReferenceNameMaps {
  buildingNameById: Map<string, string>;
  buildingCodeById: Map<string, string>;
  systemNameById: Map<string, string>;
  vendorNameById: Map<string, string>;
  userNameById: Map<string, string>;
  floorLabelById: Map<string, string>;
}

let cached: { value: Promise<ReferenceNameMaps>; expiresAt: number } | null = null;

async function loadReferenceNameMaps(): Promise<ReferenceNameMaps> {
  const [buildings, systems, vendors, users, floors] = await Promise.all([
    BuildingModel.find().select('code nameAr').lean(),
    SystemCategoryModel.find().select('nameAr').lean(),
    VendorModel.find().select('name').lean(),
    UserModel.find().select('fullNameAr').lean(),
    FloorModel.find().select('labelAr').lean(),
  ]);
  return {
    buildingNameById: new Map(buildings.map((b) => [b._id.toString(), b.nameAr])),
    buildingCodeById: new Map(buildings.map((b) => [b._id.toString(), b.code])),
    systemNameById: new Map(systems.map((s) => [s._id.toString(), s.nameAr])),
    vendorNameById: new Map(vendors.map((v) => [v._id.toString(), v.name])),
    userNameById: new Map(users.map((u) => [u._id.toString(), u.fullNameAr])),
    floorLabelById: new Map(floors.map((f) => [f._id.toString(), f.labelAr])),
  };
}

export function getReferenceNameMaps(): Promise<ReferenceNameMaps> {
  const now = Date.now();
  if (cached == null || cached.expiresAt <= now) {
    const value = loadReferenceNameMaps();
    cached = { value, expiresAt: now + TTL_MS };
    // A failed load must not poison the cache for the whole TTL.
    value.catch(() => {
      if (cached?.value === value) cached = null;
    });
  }
  return cached.value;
}

/** Call after any building/floor/system/vendor/user write. */
export function invalidateReferenceNameMaps(): void {
  cached = null;
}
