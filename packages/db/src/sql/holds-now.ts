import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { governmentEndedOnSql } from './ended-government.ts';
import { endedTermSql, officeTodaySql } from './ended-term.ts';

/**
 * Whether the last day of the term of an `officeholders` alias has not passed on `today`. A last day
 * before the holder took the seat is another term's, as `termEndOf` of `@citizenrun/shared` has it.
 */
export function termNotRunSql(holding: string, today: SQL): SQL {
  const end = sql`${sql.identifier(holding)}.term_end`;
  return sql`(${end} is null or ${end} >= ${today}
              or coalesce(${end} < ${sql.identifier(holding)}.since, false))`;
}

/**
 * Whether the person of the holding is said to hold its office at `now`, of the aliases of the
 * holding, its office and the office's jurisdiction: the holding has no end, its term has neither
 * ended nor run out, the office is not retired and its government has not ended.
 */
export function holdsNowSql(holding: string, office: string, jurisdiction: string, now: Date): SQL {
  const today = officeTodaySql(sql`${sql.identifier(jurisdiction)}.timezone`, now);
  return sql`(${sql.identifier(holding)}.until is null and ${endedTermSql(holding, today).inTerm}
              and ${termNotRunSql(holding, today)} and ${sql.identifier(office)}.retired_at is null
              and (${governmentEndedOnSql(jurisdiction, today)}) is null)`;
}
