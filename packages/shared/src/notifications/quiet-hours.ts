// Quiet hours: no non-urgent push from 21:00 to 08:00 in the device's zone (D-173, D-238).
import type { NotificationType } from '../schemas/notifications.ts';
import { localDateTimeIn } from '../time/days-until.ts';
import type { LocalDateTime } from '../time/days-until.ts';

/** The local hour quiet hours start, inclusive. */
export const QUIET_START_HOUR = 21;
/** The local hour quiet hours end, exclusive. */
export const QUIET_END_HOUR = 8;

const END_TIME = `${String(QUIET_END_HOUR).padStart(2, '0')}:00`;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{2}):(\d{2})$/;

function dateParts(date: string): { year: number; month: number; day: number } {
  const match = DATE_PATTERN.exec(date);
  if (match === null) {
    throw new RangeError('Not a calendar date.');
  }
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

// The local date and time read as if they were UTC, in milliseconds.
function wallClockMs(local: LocalDateTime): number {
  const { year, month, day } = dateParts(local.date);
  const time = TIME_PATTERN.exec(local.time);
  if (time === null) {
    throw new RangeError('Not a time of day.');
  }
  return Date.UTC(year, month - 1, day, Number(time[1]), Number(time[2]));
}

// The zone's offset from UTC at the instant, in milliseconds.
function offsetAt(tz: string | null, at: number): number {
  return wallClockMs(localDateTimeIn(tz, new Date(at))) - at;
}

/** True from 21:00 inclusive to 08:00 exclusive local time in tz; America/New_York when tz is null or unknown. */
export function isQuietHour(now: Date, tz: string | null): boolean {
  const hour = Number(localDateTimeIn(tz, now).time.slice(0, 2));
  return hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR;
}

/** The first instant after now whose local time in tz is 08:00; America/New_York when tz is null or unknown. */
export function nextQuietEnd(now: Date, tz: string | null): Date {
  const local = localDateTimeIn(tz, now);
  const { year, month, day } = dateParts(local.date);
  const targetDay = local.time < END_TIME ? day : day + 1;
  // Date.UTC rolls a day past the month's end into the next month.
  const naive = Date.UTC(year, month - 1, targetDay, QUIET_END_HOUR, 0, 0);
  const first = naive - offsetAt(tz, naive);
  // Read the offset again at the candidate: it differs when a clock change falls between the two.
  return new Date(naive - offsetAt(tz, first));
}

/** True for the types that ignore quiet hours: deadline_changed, government_ends and admin_alert. */
export function ignoresQuietHours(type: NotificationType | 'message'): boolean {
  return type === 'deadline_changed' || type === 'government_ends' || type === 'admin_alert';
}
