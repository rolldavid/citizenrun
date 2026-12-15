import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/** The month-partitioned tables (D-237). */
export type MonthPartitionParent = 'feed_events' | 'feed_features' | 'app_events';

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

/** The first day of the UTC month of `at`, as `YYYY-MM-01`, and of the month after it. */
function monthBounds(at: Date): { lo: string; hi: string; suffix: string } {
  const year = at.getUTCFullYear();
  const month = at.getUTCMonth();
  const nextYear = month === 11 ? year + 1 : year;
  const nextMonth = month === 11 ? 0 : month + 1;
  return {
    lo: `${pad(year, 4)}-${pad(month + 1, 2)}-01`,
    hi: `${pad(nextYear, 4)}-${pad(nextMonth + 1, 2)}-01`,
    suffix: `${pad(year, 4)}${pad(month + 1, 2)}`,
  };
}

/** The name `os_ensure_month_partitions` gives the partition of `parent` holding `at`: `<parent>_YYYYMM`, UTC. */
export function monthPartitionName(parent: MonthPartitionParent, at: Date): string {
  return `${parent}_${monthBounds(at).suffix}`;
}

/**
 * The statement that creates the partition of `parent` for the UTC month of `at`, with the bounds
 * `os_ensure_month_partitions` writes: from the first instant of the month to the first instant of
 * the next, both UTC. DDL takes no bind parameters, so the two bounds are literals built only from
 * the date's digits, and the names are identifiers built only from the fixed parent union.
 */
export function monthPartitionStatement(parent: MonthPartitionParent, at: Date): SQL {
  const { lo, hi } = monthBounds(at);
  return sql`create table ${sql.identifier(monthPartitionName(parent, at))} partition of ${sql.identifier(parent)} for values from (${sql.raw(`'${lo} 00:00:00+00'`)}) to (${sql.raw(`'${hi} 00:00:00+00'`)})`;
}
