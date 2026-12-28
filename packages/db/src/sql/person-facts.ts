import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/**
 * SQL: true while the facts about the person `<personId>` are kept and shown (T-person_facts): they hold
 * an office on `<today>`, or stand for one. With the filing, or a withdrawal, a candidate's facts go.
 */
export function factsStandSql(personId: SQL, today: SQL): SQL {
  // index: officeholders_person; candidacies_person_election_key (prefix)
  return sql`(exists (select 1 from officeholders fh
                      where fh.person_id = ${personId} and (fh.until is null or fh.until >= ${today}))
    or exists (select 1 from candidacies fc
               where fc.person_id = ${personId} and fc.status not in ('withdrawn', 'disqualified')))`;
}
