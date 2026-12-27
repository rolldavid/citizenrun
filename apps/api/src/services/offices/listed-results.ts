import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/** PB-38: the most results an office's page lists. */
const RESULTS_MAX = 10;

/**
 * The results an office's page lists, the newest first and the seats of one day in their order, with
 * the key of the contest each is of. One
 * place says it, so whatever leads to a result there asks whether the page lists it.
 */
export function listedResultsSql(officeId: SQL): SQL {
  // index: results_contest_key (backward)
  return sql`select r.id, r.election_date, r.kind, r.party
             from results r
             where r.office_id = ${officeId}
             order by r.election_date desc, r.kind desc, r.party desc nulls first,
                      length(r.seat) nulls first, r.seat
             limit ${RESULTS_MAX}`;
}
