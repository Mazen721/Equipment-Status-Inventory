import { describe, expect, it } from 'vitest';
import { canManageGovernance, canMutateRecords } from '../src/lib/permissions.js';

// FR-002 role guards mirrored on the client: executive is strictly
// read-only, and only admin manages users/vendors.
describe('role-aware action guards (T039)', () => {
  it('keeps the executive role strictly read-only', () => {
    expect(canMutateRecords('executive')).toBe(false);
    expect(canManageGovernance('executive')).toBe(false);
  });

  it('lets inspectors mutate operational records but not governance', () => {
    expect(canMutateRecords('inspector')).toBe(true);
    expect(canManageGovernance('inspector')).toBe(false);
  });

  it('reserves governance for admin', () => {
    expect(canMutateRecords('admin')).toBe(true);
    expect(canManageGovernance('admin')).toBe(true);
  });
});
