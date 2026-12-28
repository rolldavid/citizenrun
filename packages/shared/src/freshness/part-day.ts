// A day a source may state in part: `2025`, `2025-10` or `2025-10-20`. How much of it is there is how
// exact the source is; nothing is filled in.

const PART_DAY = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

/** The first year a source of today is read for. */
const FIRST_YEAR = 1900;

/**
 * The last calendar day a part day may mean, `YYYY-MM-DD`; null when there is no such day, or none
 * from `firstYear` on.
 */
export function lastDayOf(partDay: string, firstYear = FIRST_YEAR): string | null {
  const match = PART_DAY.exec(partDay);
  if (match === null) {
    return null;
  }
  const [, year = '', month = '12', day] = match;
  // Day 0 of the next month is the last day of this one.
  const end = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  const exact = day === undefined ? end : Number(day);
  return Number(year) >= firstYear && Number(month) >= 1 && Number(month) <= 12 && exact >= 1
    ? exact <= end
      ? `${year}-${month}-${String(exact).padStart(2, '0')}`
      : null
    : null;
}

/** Whether no day the part day may mean is on or before `day`, a `YYYY-MM-DD` or an instant. */
export function startsAfter(partDay: string, day: string): boolean {
  return partDay > day.slice(0, partDay.length);
}

/** Whether every day `later` may mean is after every day `earlier` may mean, at the precision both have. */
export function clearlyAfter(later: string, earlier: string): boolean {
  const common = Math.min(later.length, earlier.length);
  return later.slice(0, common) > earlier.slice(0, common);
}
