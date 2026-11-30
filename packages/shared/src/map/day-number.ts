// MAP-today: tiles carry dates as day numbers and the client subtracts today (D-204).
import { localDateTimeIn } from '../time/days-until.ts';
import { REGIONS } from './regions.ts';
import type { MapArea } from './regions.ts';

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** Days from 1970-01-01 to a 'YYYY-MM-DD' date; RangeError for any other string or an impossible date. */
export function dayNumber(date: string): number {
  const match = DATE_PATTERN.exec(date);
  if (match === null) throw new RangeError('Not a calendar date.');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const instant = new Date(Date.UTC(year, month - 1, day));
  // Date.UTC rolls an impossible day over into the next month; a real date reads back unchanged.
  if (
    instant.getUTCFullYear() !== year ||
    instant.getUTCMonth() !== month - 1 ||
    instant.getUTCDate() !== day
  ) {
    throw new RangeError('Not a calendar date.');
  }
  return instant.getTime() / DAY_MS;
}

/** Today's day number at `now` in the area's time zone, the zone of the area that reaches midnight first (PC7B-15). */
export function mapToday(area: MapArea, now: Date): number {
  return dayNumber(localDateTimeIn(REGIONS[area].timeZone, now).date);
}
