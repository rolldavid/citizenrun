import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/** The days after an election that somebody it chose still stands for the office they do not hold yet. */
const CHOSEN_DAYS = 100;

/**
 * SQL: true while the facts about the person `<personId>` are kept and shown (T-person_facts): they hold
 * an office on `<today>`, or stand for one. Somebody who lost, withdrew or was struck off stands no more,
 * nor does anybody whose election is over, but for the one who won it or goes on to the next round.
 */
export function factsStandSql(personId: SQL, today: SQL): SQL {
  // index: officeholders_person; candidacies_person_election_key (prefix); elections_pkey
  return sql`(exists (select 1 from officeholders fh
                      where fh.person_id = ${personId} and (fh.until is null or fh.until >= ${today}))
    or exists (select 1 from candidacies fc join elections fe on fe.id = fc.election_id
               where fc.person_id = ${personId}
                 and fc.status not in ('withdrawn', 'disqualified', 'lost')
                 and fe.election_date >= ${today}
                       - case when fc.status in ('won', 'advanced') then ${CHOSEN_DAYS}::int else 0 end))`;
}
