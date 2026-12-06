import { describe, expect, it } from 'vitest';
import {
  EQUIPMENT_STATUSES,
  EQUIPMENT_STATUS_BADGES,
  INSPECTION_STATUSES,
  INSPECTION_STATUS_BADGES,
  LICENSE_EXPIRED_BADGE,
  OBSTACLE_SEVERITIES,
  OBSTACLE_SEVERITY_BADGES,
  OBSTACLE_STATUS_BADGES,
  OBSTACLE_STATUSES,
  READINESS_RESPONSE_BADGES,
  READINESS_RESPONSES,
  ROOM_ATTRIBUTE_STATE_BADGES,
  ROOM_ATTRIBUTE_STATES,
  type StatusBadgeSpec,
} from '../src/index.js';

function expectCompleteMatrix<T extends string>(
  values: readonly T[],
  badges: Record<T, StatusBadgeSpec>,
): void {
  expect(Object.keys(badges).sort()).toEqual([...values].sort());
  for (const value of values) {
    const spec = badges[value];
    expect(spec.labelAr.length).toBeGreaterThan(0);
    expect(spec.colors.background).toMatch(/^#[0-9a-f]{6}$/i);
    expect(spec.colors.text).toMatch(/^#[0-9a-f]{6}$/i);
    expect(spec.colors.border).toMatch(/^#[0-9a-f]{6}$/i);
    expect(spec.colors.dot).toMatch(/^#[0-9a-f]{6}$/i);
  }
}

describe('status badge matrices (DESIGN.md §9)', () => {
  it('covers every inspection status', () => {
    expectCompleteMatrix(INSPECTION_STATUSES, INSPECTION_STATUS_BADGES);
  });

  it('covers every room attribute state', () => {
    expectCompleteMatrix(ROOM_ATTRIBUTE_STATES, ROOM_ATTRIBUTE_STATE_BADGES);
  });

  it('covers every obstacle status and severity', () => {
    expectCompleteMatrix(OBSTACLE_STATUSES, OBSTACLE_STATUS_BADGES);
    expectCompleteMatrix(OBSTACLE_SEVERITIES, OBSTACLE_SEVERITY_BADGES);
  });

  it('covers every equipment status', () => {
    expectCompleteMatrix(EQUIPMENT_STATUSES, EQUIPMENT_STATUS_BADGES);
  });

  it('covers every readiness response', () => {
    expectCompleteMatrix(READINESS_RESPONSES, READINESS_RESPONSE_BADGES);
  });

  it('keeps the expired-license overlay out of the stored equipment statuses', () => {
    expect(EQUIPMENT_STATUSES).not.toContain('license_expired');
    expect(LICENSE_EXPIRED_BADGE.labelAr).toBe('ترخيص منتهٍ');
  });

  it('renders unanswered and unknown with a dashed border only', () => {
    expect(READINESS_RESPONSE_BADGES.unanswered.dashedBorder).toBe(true);
    expect(ROOM_ATTRIBUTE_STATE_BADGES.unknown.dashedBorder).toBe(true);
    expect(READINESS_RESPONSE_BADGES.yes.dashedBorder).toBeUndefined();
  });

  it('uses the exact DESIGN.md labels for the seeded equipment default', () => {
    expect(EQUIPMENT_STATUS_BADGES.delivered_not_approved.labelAr).toBe('سُلّم ولم يُعتمد');
    expect(INSPECTION_STATUS_BADGES.blocked.labelAr).toBe('معوق');
    expect(INSPECTION_STATUS_BADGES.pending.labelAr).toBe('لم يُفحص بعد');
    expect(READINESS_RESPONSE_BADGES.yes.labelAr).toBe('متحقق');
  });
});
