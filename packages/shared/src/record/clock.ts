// L-record-clock: the due instant of a dispute, fixed when the report is made.
import { FALLBACK_TIME_ZONE, daysUntil, localDateTimeIn } from '../time/days-until.ts';

export const DISPUTE_BUSINESS_DAYS = 5; // L-record-clock
export const DISPUTE_ELECTION_BUSINESS_DAYS = 2; // L-record-clock
export const ELECTION_WINDOW_DAYS = 60; // L-record-clock

// L-business-days: calendar days stepped in America/New_York, Saturdays and Sundays skipped,
// holidays not skipped, the time of day kept.
const BUSINESS_DAYS_ZONE = 'America/New_York';
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_TIME = /^(\d{2}):(\d{2})$/;

/** The wall-clock minute at `ms` in New York, as the milliseconds of a UTC instant with those fields. */
function wallMinute(ms: number): number {
  const local = localDateTimeIn(BUSINESS_DAYS_ZONE, new Date(ms));
  const date = LOCAL_DATE.exec(local.date);
  const time = LOCAL_TIME.exec(local.time);
  if (date === null || time === null) {
    throw new RangeError('The local date or time did not parse.');
  }
  return Date.UTC(
    Number(date[1]),
    Number(date[2]) - 1,
    Number(date[3]),
    Number(time[1]),
    Number(time[2]),
  );
}

/** The instant `n` business days after `at` in New York, at the same local time of day. */
function addBusinessDays(at: Date, n: number): Date {
  const start = at.getTime();
  const seconds = ((start % MINUTE_MS) + MINUTE_MS) % MINUTE_MS;
  const wall = wallMinute(start);
  const timeOfDay = ((wall % DAY_MS) + DAY_MS) % DAY_MS;
  let day = wall - timeOfDay;
  for (let left = n; left > 0;) {
    day += DAY_MS;
    const weekday = new Date(day).getUTCDay();
    if (weekday !== 0 && weekday !== 6) {
      left -= 1;
    }
  }
  const target = day + timeOfDay;
  // The zone's offset at the target wall time: guess, then correct once across a DST change.
  let instant = target - (wallMinute(target) - target);
  instant = target - (wallMinute(instant) - instant);
  return new Date(instant + seconds);
}

/** The report's due instant and whether an election within the window shortens it. */
export function disputeDue(
  createdAt: Date,
  elections: ReadonlyArray<{ date: string; zone: string | null }>,
): { dueAt: Date; electionWindow: boolean } {
  const electionWindow = elections.some((election) => {
    const days = daysUntil(election.date, election.zone ?? FALLBACK_TIME_ZONE, createdAt);
    return days >= 0 && days <= ELECTION_WINDOW_DAYS;
  });
  const dueAt = addBusinessDays(
    createdAt,
    electionWindow ? DISPUTE_ELECTION_BUSINESS_DAYS : DISPUTE_BUSINESS_DAYS,
  );
  return { dueAt, electionWindow };
}
