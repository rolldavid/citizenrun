import type { OpeningBasis } from './filing-window.ts';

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
 * statutory opening date): returns `opens_on` when set, else `petition_opens` or `closes_on -
 * fallbackDays` when `opening_basis === 'not_set_by_law'`.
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
