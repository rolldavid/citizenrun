import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The race a person stands in now, for the reads that name a person by one office or follow one race
// of theirs. It is `currentRace` of `@citizenrun/shared` as SQL, so a search, a page and a record
// follow the same race.

/**
 * Whether the person of the candidacy stands in its race on `now`: they filed and did not leave,
 * and the election is not over, which it is 36 hours after its day begins in UTC, the end of the day
 * in the last place that votes. A committee registration is no filing.
 */
export function raceStoodInSql(candidacy: string, election: string, now: Date): SQL {
  return sql`(${sql.identifier(candidacy)}.status in ('filed', 'qualified', 'on_ballot', 'advanced')
              and ${sql.identifier(election)}.election_date::timestamp + interval '36 hours'
                  > ${now.toISOString()}::timestamptz at time zone 'UTC')`;
}

/**
 * The order that puts first the race stood in on `now`, the next one of several, then the newest
 * race; with no moment, the newest alone.
 */
export function raceOrderSql(candidacy: string, election: string, now: Date | undefined): SQL {
  const day = sql`${sql.identifier(election)}.election_date`;
  if (now === undefined) {
    return sql`${day} desc, ${sql.identifier(candidacy)}.id`;
  }
  const stoodIn = raceStoodInSql(candidacy, election, now);
  return sql`${stoodIn} desc, case when ${stoodIn} then ${day} end asc, ${day} desc,
             ${sql.identifier(candidacy)}.id`;
}

/**
 * The state whose candidate-tools flag applies to a person (L-person-resolve rule 4): that of the
 * office of the race they stand in now, else of their newest race, else of their first current seat by
 * `since`; null for a person with neither.
 */
export function personToolsStateSql(person: SQL, now: Date | undefined): SQL {
  // index: candidacies_person_election_key (person prefix), elections_pkey, offices_pkey,
  // officeholders_person
  return sql`coalesce(
    (select o.state::text
     from candidacies c
     join elections e on e.id = c.election_id
     join offices o on o.id = e.office_id
     where c.person_id = ${person}
     order by ${raceOrderSql('c', 'e', now)}
     limit 1),
    (select o.state::text
     from officeholders oh
     join offices o on o.id = oh.office_id
     where oh.person_id = ${person} and oh.until is null
     order by oh.since nulls last, oh.id
     limit 1))`;
}
