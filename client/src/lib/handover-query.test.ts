import { describe, expect, it } from 'vitest';
import {
  hasScopeFilters,
  resolveInitialHandoverTab,
  scopeFiltersFromSearchParams,
} from './handover-query.js';

// R2-002 regression: a dashboard matrix cell opens
// `/handover?buildingId=…&systemId=…`; the page must switch to the points tab
// and seed both filters instead of opening the default tab with empty filters.
describe('handover URL scope parameters (R2-002)', () => {
  it('reads and trims buildingId/systemId from the query string', () => {
    const params = new URLSearchParams('buildingId=%20b1%20&systemId=s1');
    expect(scopeFiltersFromSearchParams(params)).toEqual({
      buildingId: 'b1',
      systemId: 's1',
    });
  });

  it('returns empty filters when the query has no scope parameters', () => {
    const filters = scopeFiltersFromSearchParams(new URLSearchParams(''));
    expect(filters).toEqual({ buildingId: '', systemId: '' });
    expect(hasScopeFilters(filters)).toBe(false);
  });

  it('switches to the points tab whenever either scope parameter is present', () => {
    expect(
      resolveInitialHandoverTab('admin', { buildingId: 'b1', systemId: '' }),
    ).toBe('points');
    expect(
      resolveInitialHandoverTab('executive', { buildingId: '', systemId: 's1' }),
    ).toBe('points');
    expect(
      resolveInitialHandoverTab('inspector', { buildingId: 'b1', systemId: 's1' }),
    ).toBe('points');
  });

  it('keeps the role defaults when the query has no scope parameters', () => {
    expect(resolveInitialHandoverTab('inspector', { buildingId: '', systemId: '' })).toBe(
      'inspect',
    );
    expect(resolveInitialHandoverTab('admin', { buildingId: '', systemId: '' })).toBe('plans');
    expect(resolveInitialHandoverTab('executive', { buildingId: '', systemId: '' })).toBe(
      'plans',
    );
  });
});
