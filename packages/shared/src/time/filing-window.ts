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

/** Default lookback window in days when statute sets a deadline but no first filing day. */
export const NOT_SET_POLLING_LOOKBACK_DAYS = 120;

/**
 * True when a filing track's opening status is known: either a valid `opens_on` date (not after
 * `closes_on`) or an explicit statutory `opening_basis: 'not_set_by_law'`.
 */
export function openingKnown(track: {
  readonly opens_on: string | null;
  readonly closes_on: string | null;
  readonly opening_basis?: OpeningBasis | null | undefined;
}): boolean {
  if (track.opening_basis === 'not_set_by_law') {
    return true;
  }
  if (track.opens_on === null) {
    return false;
  }
  return track.closes_on === null || track.opens_on <= track.closes_on;
}

function subtractCalendarDays(isoDate: string, days: number): string {
  const [y = 0, m = 1, d = 1] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - days));
  const year = String(dt.getUTCFullYear()).padStart(4, '0');
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Internal polling opening date for window/freshness scheduling (never shown to users as a
 * statutory opening date). Returns `opens_on` when set; when `opening_basis === 'not_set_by_law'`
 * and `closes_on` is set, returns `petition_opens` (when not after `closes_on`) else
 * `closes_on - fallbackDays`.
 */
export function effectiveOpeningDate(
  track: {
    readonly opens_on: string | null;
    readonly closes_on: string | null;
    readonly petition_opens?: string | null | undefined;
    readonly opening_basis?: OpeningBasis | null | undefined;
  },
  fallbackDays: number = NOT_SET_POLLING_LOOKBACK_DAYS,
): string | null {
  if (track.opens_on !== null) {
    return track.opens_on;
  }
  if (track.opening_basis !== 'not_set_by_law' || track.closes_on === null) {
    return null;
  }
  if (
    track.petition_opens !== undefined &&
    track.petition_opens !== null &&
    track.petition_opens <= track.closes_on
  ) {
    return track.petition_opens;
  }
  return subtractCalendarDays(track.closes_on, fallbackDays);
}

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
