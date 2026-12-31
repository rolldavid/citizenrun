import { formatDate, localDateTimeIn, relativeAge } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

const DAY_MS = 86_400_000;
const YEAR_LENGTH = 4;

/** "now", "12m" or "5h" for a day; then the day it came: "Mar 4", or "Dec 30, 2026" of another year. */
export function rowAge(
  createdAt: string,
  zone: string,
  now: Date,
  locale: string,
  t: TFunction,
): string {
  const at = new Date(createdAt);
  if (now.getTime() - at.getTime() < DAY_MS) {
    return relativeAge(createdAt, now, locale, t);
  }
  const { date } = localDateTimeIn(zone, at);
  const thisYear = localDateTimeIn(zone, now).date.slice(0, YEAR_LENGTH);
  return formatDate(date, locale, date.startsWith(thisYear) ? 'short' : 'medium');
}
