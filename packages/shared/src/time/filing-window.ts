import { daysUntil, localDateTimeIn } from './days-until.ts';

/** How a filing track's opening date is established. */
export type OpeningBasis = 'date' | 'not_set_by_law';

/** One filing window: a track's dates and closing time, or an election's headline ones. */
export type FilingWindowInput = {
  opensOn: string | null;
  closesOn: string | null;
  closesTime: string | null;
  zone: string | null;
  openingBasis?: OpeningBasis | null | undefined;
};

/** Where a filing window stands. */
export type FilingWindowState =
  | { state: 'unknown' }
  | { state: 'not_open'; opensInDays: number; closesInDays: number }
  | { state: 'open'; daysLeft: number; closesTime: string | null }
  | { state: 'closed'; closedDaysAgo: number };

/** A closing time as 'HH:MM' on the 24-hour clock, the only form compared as text below. */
const CLOSING_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;

/**
 * Where a filing window stands at `now`, counted in the jurisdiction's zone; `unknown` when the
 * closing date is null. RangeError for a closing time that is not 'HH:MM'.
 */
export function filingWindowState(input: FilingWindowInput, now: Date): FilingWindowState {
  const { opensOn, closesOn, closesTime, zone } = input;
  if (closesTime !== null && !CLOSING_TIME.test(closesTime)) {
    throw new RangeError('A closing time is written HH:MM.');
  }
  if (closesOn === null) {
    return { state: 'unknown' };
  }
  const d = daysUntil(closesOn, zone, now);
  if (d < 0) {
    return { state: 'closed', closedDaysAgo: -d };
  }
  // A null closing time keeps the window open all of its last day: no closing hour is assumed (D-081).
  if (d === 0 && closesTime !== null && localDateTimeIn(zone, now).time >= closesTime) {
    return { state: 'closed', closedDaysAgo: 0 };
  }
  if (opensOn !== null) {
    const opensInDays = daysUntil(opensOn, zone, now);
    if (opensInDays > 0) {
      return { state: 'not_open', opensInDays, closesInDays: d };
    }
  }
  return { state: 'open', daysLeft: d, closesTime };
}
