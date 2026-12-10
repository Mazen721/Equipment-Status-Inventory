import { describe, expect, it } from 'vitest';
import { computePlanDelay } from '../src/services/plan-delay.js';

// R2-014/R2-015: delayed is derived from raw counts and compared on calendar
// dates in Africa/Cairo, not on rounded percentages or raw instants.
const DUE_10AM_CAIRO = new Date('2026-01-10T10:00:00+02:00');

function delay(overrides: {
  passedPoints?: number;
  totalPoints?: number;
  targetEndDate?: Date;
  now?: Date;
  approvalStatus?: 'in_progress' | 'approved';
}): boolean {
  return computePlanDelay({
    approvalStatus: overrides.approvalStatus ?? 'in_progress',
    targetEndDate: overrides.targetEndDate ?? DUE_10AM_CAIRO,
    totalPoints: overrides.totalPoints ?? 200,
    passedPoints: overrides.passedPoints ?? 200,
    now: overrides.now ?? new Date('2026-01-20T12:00:00+02:00'),
  });
}

describe('computePlanDelay (R2-014/R2-015)', () => {
  it('treats 199/200 past the deadline as delayed (no percentage rounding)', () => {
    expect(delay({ passedPoints: 199 })).toBe(true);
  });

  it('treats 200/200 past the deadline as on time', () => {
    expect(delay({ passedPoints: 200 })).toBe(false);
  });

  it('never marks an approved plan delayed', () => {
    expect(delay({ passedPoints: 199, approvalStatus: 'approved' })).toBe(false);
  });

  it('does not mark a plan late at 23:59 on its due calendar day', () => {
    expect(delay({ passedPoints: 199, now: new Date('2026-01-10T23:59:00+02:00') })).toBe(false);
  });

  it('marks a plan late at 00:01 the next calendar day in Cairo', () => {
    expect(delay({ passedPoints: 199, now: new Date('2026-01-11T00:01:00+02:00') })).toBe(true);
  });
});
