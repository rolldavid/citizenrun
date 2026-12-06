// The age label of a post, comment or message (L-relative-age, C-55).
import { formatDate } from './date.ts';
import type { TFunction } from './t-function.ts';

export const RELATIVE_AGE_LIMITS = {
  nowSeconds: 60,
  minutes: 60,
  hours: 24,
  days: 7,
  weeksUntilDays: 35,
} as const; // L-relative-age

const SECOND_MS = 1000;
const MINUTE_SECONDS = 60;
const HOUR_MINUTES = 60;
const DAY_HOURS = 24;
const WEEK_DAYS = 7;

/** The age label of a post, comment or message: now, 5m, 3h, 2d, 4w, else a short date; iso is an ISO instant. */
export function relativeAge(iso: string, now: Date, locale: string, t: TFunction): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) {
    throw new RangeError('Not an instant.');
  }
  const seconds = Math.floor((now.getTime() - at) / SECOND_MS);
  // A time ahead of now, from a device clock ahead of the server, reads "now".
  if (seconds < RELATIVE_AGE_LIMITS.nowSeconds) {
    return t('common:age.now');
  }
  const minutes = Math.floor(seconds / MINUTE_SECONDS);
  if (minutes < RELATIVE_AGE_LIMITS.minutes) {
    return t('common:age.minutes', { count: minutes });
  }
  const hours = Math.floor(minutes / HOUR_MINUTES);
  if (hours < RELATIVE_AGE_LIMITS.hours) {
    return t('common:age.hours', { count: hours });
  }
  const days = Math.floor(hours / DAY_HOURS);
  if (days < RELATIVE_AGE_LIMITS.days) {
    return t('common:age.days', { count: days });
  }
  if (days < RELATIVE_AGE_LIMITS.weeksUntilDays) {
    return t('common:age.weeks', { count: Math.floor(days / WEEK_DAYS) });
  }
  // The UTC date and year, never the device's.
  const instant = new Date(at);
  const style = instant.getUTCFullYear() === now.getUTCFullYear() ? 'short' : 'medium';
  return formatDate(instant.toISOString().slice(0, 10), locale, style);
}
