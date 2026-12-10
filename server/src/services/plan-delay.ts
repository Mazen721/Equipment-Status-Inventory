import { env } from '../config/env.js';

// R2-014/R2-015: one shared definition of "this handover plan is delayed".
// Delayed means: not approved yet, still has at least one non-passed point,
// and the calendar day after its target end date has begun in the configured
// business timezone. Comparing calendar dates (not instants) is deliberate:
// a plan due at 10:00 is not late at 18:00 on the same day, but becomes late
// at 00:01 the next day.
export interface PlanDelayInput {
  approvalStatus: 'in_progress' | 'approved';
  targetEndDate: Date;
  /** Live non-archived point count for the plan's (building, system) pair. */
  totalPoints: number;
  /** Of those points, how many are `passed`. */
  passedPoints: number;
  /** Injectable for deterministic tests/scheduler runs. */
  now?: Date;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function calendarDateInTimeZone(date: Date, timeZone: string): string {
  let formatter = formatterCache.get(timeZone);
  if (formatter == null) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatterCache.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(date);
  const value = (type: 'year' | 'month' | 'day'): string =>
    parts.find((part) => part.type === type)?.value ?? '';
  // ISO-like fixed-width key: lexical comparison is chronological comparison.
  return `${value('year')}-${value('month')}-${value('day')}`;
}

/**
 * Returns true only when a plan is past its target end DATE (in the configured
 * timezone) and still has unfinished points. Raw counts are used instead of
 * a rounded percentage: 199/200 must count as incomplete even though
 * Math.round(99.5) === 100.
 */
export function computePlanDelay(input: PlanDelayInput): boolean {
  if (input.approvalStatus === 'approved') return false;
  if (input.passedPoints >= input.totalPoints) return false;
  const now = input.now ?? new Date();
  const timeZone = env.planDeadlineTimeZone;
  return (
    calendarDateInTimeZone(now, timeZone) >
    calendarDateInTimeZone(input.targetEndDate, timeZone)
  );
}
