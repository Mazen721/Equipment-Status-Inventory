import type { UserRole } from 'shared';

// R2-002: dashboard matrix cells link to `/handover?buildingId=…&systemId=…`.
// These helpers keep the URL → tab/filter translation pure so it can be
// unit-tested without mounting the whole offline-heavy page.

export type HandoverTabKey = 'plans' | 'points' | 'inspect';

export interface HandoverScopeFilters {
  buildingId: string;
  systemId: string;
}

export function scopeFiltersFromSearchParams(params: URLSearchParams): HandoverScopeFilters {
  return {
    buildingId: params.get('buildingId')?.trim() ?? '',
    systemId: params.get('systemId')?.trim() ?? '',
  };
}

export function hasScopeFilters(filters: HandoverScopeFilters): boolean {
  return filters.buildingId !== '' || filters.systemId !== '';
}

export function resolveInitialHandoverTab(
  role: UserRole | undefined,
  filters: HandoverScopeFilters,
): HandoverTabKey {
  if (hasScopeFilters(filters)) return 'points';
  return role === 'inspector' ? 'inspect' : 'plans';
}
