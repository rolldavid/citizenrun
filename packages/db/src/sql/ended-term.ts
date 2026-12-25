import { FALLBACK_TIME_ZONE } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The one rule for a holder whose term ended by law while no successor is on file (D-1111). The
// day is `officeholders.term_ended_on`, the last day of the term as the source states it, so the
// mark starts the day after it (D-1114); it is never worked out from
// `term_end`, which a holder who was elected again also has. Every read that says who holds an office
// uses these expressions, so a page, a card and a preview agree on the same day.

/** How many days after the last day of a term its holder is still shown, with the mark (D-1114). */
export const ENDED_TERM_SHOWN_DAYS = 90;

/** The calendar day of `now` in an office's zone (the fallback zone when null), as a SQL date. */
export function officeTodaySql(timezone: SQL, now: Date): SQL {
  return sql`(${now.toISOString()}::timestamptz at time zone coalesce(${timezone}, ${FALLBACK_TIME_ZONE}))::date`;
}

/**
 * The expressions of the rule on an `officeholders` alias, on the office's day `today`:
 *
 * - `endedOn`: the last day of the term, once it has passed; null for a holder in their term, who
 *   may serve through that day.
 * - `shown`: whether the holder may still be named as the holder: in their term, or at most
 *   ENDED_TERM_SHOWN_DAYS after it. False: who holds the seat is not known.
 * - `inTerm`: whether the term has not ended: true exactly where `endedOn` is null.
 *
 * None reads `until`: a caller says for itself that a holding has no end. A read that names one of
 * several holders, or one of a person's seats, takes the ones with `inTerm` first (D-1114).
 */
export function endedTermSql(alias: string, today: SQL): { endedOn: SQL; shown: SQL; inTerm: SQL } {
  const day = sql`${sql.identifier(alias)}.term_ended_on`;
  return {
    endedOn: sql`case when ${day} < ${today} then ${day} end`,
    shown: sql`(${day} is null or ${today} - ${day} <= ${ENDED_TERM_SHOWN_DAYS}::int)`,
    inTerm: sql`(${day} is null or ${day} >= ${today})`,
  };
}
