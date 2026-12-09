import { localDateTimeIn } from './days-until.ts';

// L-business-days: due dates of the 5-business-day removal requests (D-354).

/** The zone business days are counted in. */
const BUSINESS_DAYS_ZONE = 'America/New_York';
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const SUNDAY = 0;
const SATURDAY = 6;

const LOCAL_PATTERN = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;

/** The zone's offset from UTC at the instant `ms`, in milliseconds (local wall clock minus UTC). */
function offsetAt(ms: number): number {
  const local = localDateTimeIn(BUSINESS_DAYS_ZONE, new Date(ms));
  const match = LOCAL_PATTERN.exec(`${local.date} ${local.time}`);
  if (match === null) {
    throw new RangeError('Unreadable local time.');
  }
  const wall = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
  );
  // The zone's offsets are whole minutes, so the minute the instant falls in gives it exactly.
  return wall - Math.floor(ms / MINUTE_MS) * MINUTE_MS;
}

/** The instant whose wall clock in the zone reads `wall` (a wall-clock time written as UTC milliseconds). */
function instantOf(wall: number): number {
  const first = wall - offsetAt(wall);
  return wall - offsetAt(first);
}

/**
 * The instant n business days after `instant`, stepping calendar days in America/New_York,
 * skipping Saturdays and Sundays, keeping the time of day. Public holidays are not skipped.
 */
export function addBusinessDays(instant: Date, n: number): Date {
  const start = instant.getTime();
  if (Number.isNaN(start)) {
    throw new RangeError('Not an instant.');
  }
  if (!Number.isInteger(n) || n < 0) {
    throw new RangeError('A count of business days is a whole number, 0 or more.');
  }
  if (n === 0) {
    return new Date(start);
  }
  let wall = start + offsetAt(start);
  let left = n;
  while (left > 0) {
    wall += DAY_MS;
    const weekday = new Date(wall).getUTCDay();
    if (weekday !== SUNDAY && weekday !== SATURDAY) {
      left -= 1;
    }
  }
  return new Date(instantOf(wall));
}
