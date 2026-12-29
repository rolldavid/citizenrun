import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/**
 * How long somebody an election chose, or may have, stands for the office they do not hold yet: after the
 * first day in it, or after the election with none known (L-incoming-winners, T-person_facts).
 */
export const INCOMING_WINNER_DAYS = 100;

/**
 * SQL: true while the facts about the person `<personId>` are kept and shown (T-person_facts): they hold
 * an office on `<today>`, or stand for one. Somebody who lost, withdrew or was struck off stands no more.
 * Once the election is over the one who won it stands on, or who goes on to the next round, counted from
 * the first day in office where the certified result knows it; so does everybody whose race has no
 * certified result yet.
 */
export function factsStandSql(personId: SQL, today: SQL): SQL {
  // The results of the race: of a primary, those of the candidate's own party.
  const certified = sql`from results fr
    where fr.office_id = fe.office_id and fr.election_date = fe.election_date and fr.kind = fe.kind
      and fr.certified and (fr.party is null or coalesce(fc.party, fe.party, fr.party) = fr.party)`;
  const since = sql`case
    when fc.status in ('won', 'advanced')
      then coalesce((select max(fr.takes_office_on) ${certified}), fe.election_date)
    when not exists (select 1 ${certified}) then fe.election_date end`;
  // index: officeholders_person; candidacies_person_election_key (prefix); elections_pkey;
  // results_contest_key (prefix)
  return sql`(exists (select 1 from officeholders fh
                      where fh.person_id = ${personId} and (fh.until is null or fh.until >= ${today}))
    or exists (select 1 from candidacies fc join elections fe on fe.id = fc.election_id
               where fc.person_id = ${personId}
                 and fc.status not in ('withdrawn', 'disqualified', 'lost')
                 and (fe.election_date >= ${today} or ${since} >= ${today} - ${INCOMING_WINNER_DAYS}::int)))`;
}
