import { localDateTimeIn } from '@citizenrun/shared';

/** The local calendar day of an instant in the zone. */
export function localDay(iso: string, zone: string): string {
  return localDateTimeIn(zone, new Date(iso)).date;
}

/** The calendar day that many days before a `YYYY-MM-DD` day. */
export function daysBefore(date: string, days: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  // A day before the first of a month falls in the month before.
  return new Date(Date.UTC(year, month - 1, day - days)).toISOString().slice(0, 10);
}
