import type {
  BuildingListItem,
  Floor,
  SystemCategory,
  UserDirectoryItemDTO,
  VendorListItem,
} from 'shared';
import { apiGet } from './api-client.js';

// Session-level cache for reference data (buildings / systems / vendors /
// user directory). These lists change rarely but were refetched by every
// page on every visit — on the live deployment (Egypt → Railway) each
// refetch costs real seconds, so pages now share one fetch per session.
// Mutations that change a list must call invalidateReferenceData() so the
// next read refetches; logout clears everything (see auth-context).

export type ReferenceDataKey = 'buildings' | 'systems' | 'vendors' | 'directory';

const cache = new Map<ReferenceDataKey, Promise<unknown>>();
const floorsCache = new Map<string, Promise<Floor[]>>();

function cached<T>(key: ReferenceDataKey, load: () => Promise<T>): Promise<T> {
  const existing = cache.get(key);
  if (existing != null) return existing as Promise<T>;
  const promise = load().catch((error: unknown) => {
    // A failed fetch must not poison the session: evict so the next
    // caller retries against the network.
    if (cache.get(key) === promise) cache.delete(key);
    throw error;
  });
  cache.set(key, promise);
  return promise;
}

export function getBuildings(): Promise<BuildingListItem[]> {
  return cached('buildings', async () => {
    const response = await apiGet<{ buildings: BuildingListItem[] }>('/buildings');
    return response.buildings;
  });
}

export function getSystems(): Promise<SystemCategory[]> {
  return cached('systems', async () => {
    const response = await apiGet<{ systems: SystemCategory[] }>('/systems');
    return response.systems;
  });
}

export function getVendors(): Promise<VendorListItem[]> {
  return cached('vendors', async () => {
    const response = await apiGet<{ vendors: VendorListItem[] }>('/vendors');
    return response.vendors;
  });
}

export function getUserDirectory(): Promise<UserDirectoryItemDTO[]> {
  return cached('directory', async () => {
    const response = await apiGet<{ directory: UserDirectoryItemDTO[] }>('/users/directory');
    return response.directory;
  });
}

/** Floors of one building, cached per building for the session. */
export function getFloors(buildingId: string): Promise<Floor[]> {
  const existing = floorsCache.get(buildingId);
  if (existing != null) return existing;
  const promise = apiGet<{ floors: Floor[] }>(`/buildings/${buildingId}/floors`)
    .then((response) => response.floors)
    .catch((error: unknown) => {
      if (floorsCache.get(buildingId) === promise) floorsCache.delete(buildingId);
      throw error;
    });
  floorsCache.set(buildingId, promise);
  return promise;
}

/** Drop cached lists after a mutation that changed them. */
export function invalidateReferenceData(...keys: ReferenceDataKey[]): void {
  for (const key of keys) cache.delete(key);
  if (keys.includes('buildings')) floorsCache.clear();
}

/** Drop everything (logout / session loss — never leak across users). */
export function clearReferenceData(): void {
  cache.clear();
  floorsCache.clear();
}
