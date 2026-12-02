import { daysUntil, formatDate, localDateTimeIn } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

const YEAR_LENGTH = 4;

/** "Today", "Yesterday", "Fri, Mar 5", or "Mar 5, 2027" when the year is not this year. */
export function dayLabel(
  date: string,
  zone: string,
  now: Date,
  locale: string,
  t: TFunction,
): string {
  const days = daysUntil(date, zone, now);
  if (days === 0) {
    return t('activity:day.today');
  }
  if (days === -1) {
    return t('activity:day.yesterday');
  }
  // The year is read from the two calendar dates as written; no date is built from either.
  const thisYear = localDateTimeIn(zone, now).date.slice(0, YEAR_LENGTH);
  return formatDate(
    date,
    locale,
    date.slice(0, YEAR_LENGTH) === thisYear ? 'weekdayShort' : 'medium',
  );
}
