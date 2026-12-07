import type { UserRole } from 'shared';

// Role-aware action guards (FR-002): the server enforces these same rules;
// the client mirrors them so read-only roles never see controls that would
// only fail. `executive` is strictly read-only across the whole platform.
export function canMutateRecords(role: UserRole): boolean {
  return role !== 'executive';
}

export function canManageGovernance(role: UserRole): boolean {
  return role === 'admin';
}
