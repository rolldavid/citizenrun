import { FALLBACK_TIME_ZONE } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The one rule for a holder whose term ended by law while no successor is on file (D-1111). The
// day is `officeholders.term_ended_on`, which the bundle states; it is never worked out from
// `term_end`, which a holder who was elected again also has. Every read that says who holds an office
// uses these expressions, so a page, a card and a preview agree on the same day.

/** How many days after a term ended its holder is still shown, with the mark; the day itself is 0. */
export const ENDED_TERM_SHOWN_DAYS = 90;

/** The calendar day of `now` in an office's zone (the fallback zone when null), as a SQL date. */
export function officeTodaySql(timezone: SQL, now: Date): SQL {
  return sql`(${now.toISOString()}::timestamptz at time zone coalesce(${timezone}, ${FALLBACK_TIME_ZONE}))::date`;
}

/**
 * The expressions of the rule on an `officeholders` alias, on the office's day `today`:
 *
 * - `endedOn`: the day the term ended, once it has come; null for a holder in their term.
 * - `shown`: whether the holder may still be named as the holder: in their term, or at most
 *   ENDED_TERM_SHOWN_DAYS after it. False: who holds the seat is not known.
 * - `inTerm`: whether no ended term is stated.
 *
 * None reads `until`: a caller says for itself that a holding has no end.
 */
export function endedTermSql(alias: string, today: SQL): { endedOn: SQL; shown: SQL; inTerm: SQL } {
  const day = sql`${sql.identifier(alias)}.term_ended_on`;
  return {
    endedOn: sql`case when ${day} <= ${today} then ${day} end`,
    shown: sql`(${day} is null or ${today} - ${day} <= ${ENDED_TERM_SHOWN_DAYS}::int)`,
    inTerm: sql`(${day} is null or ${day} > ${today})`,
  };
}
