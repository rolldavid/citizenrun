import {
  electionStandsAloneSql,
  endedTermSql,
  governmentEndedOnSql,
  holdsNowSql,
  INCOMING_WINNER_DAYS,
  officeTodaySql,
  raceStoodInSql,
  termNotRunSql,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import type { CampaignPerson } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

/** What a person's row says of them: one office and what it is to them, and another they are on the way to. */
export type PersonStanding = Pick<CampaignPerson, 'status' | 'office' | 'also'>;

const NO_STANDING: PersonStanding = { status: null, office: null, also: null };

type StandingRow = {
  personId: string;
  kind: 'holds' | 'unsure' | 'elected' | 'runs' | 'held' | 'ran' | 'registered';
  officeId: string;
  slug: string;
  title: string;
  placeName: string;
  state: string;
};

/** The votes that give somebody the office: winning a primary does not. */
const ELECTING_KINDS = ['general', 'general_runoff', 'special'];

/**
 * For each person: the seat they hold now, the seat they won and do not hold yet, the race they stand
 * in now, and for one with none of these the seat they left last or the race they ran last. Who only
 * registered a committee ran in no race. One statement for the whole page.
 *
 * Whoever won is read from the stored outcome of a vote that elects, never from the look of a race, and
 * only for the days a winner may wait for the seat (L-incoming-winners).
 */
export async function personStandings(
  db: Db,
  personIds: readonly string[],
  now: Date,
): Promise<(personId: string) => PersonStanding> {
  if (personIds.length === 0) {
    return () => NO_STANDING;
  }
  const today = officeTodaySql(sql`hj.timezone`, now);
  const { shown, inTerm } = endedTermSql('oh', today);
  const governmentEnded = sql`(${governmentEndedOnSql('hj', today)})`;
  // index: officeholders_person, candidacies_person_election_key (person prefix), elections_pkey,
  // offices_pkey, jurisdictions_pkey, results_contest_key (office prefix)
  const rows = await db.execute<StandingRow>(
    sql`select pe.id as "personId", pick.kind, o.id as "officeId", o.slug, o.title,
               j.name as "placeName", o.state::text as state
        from unnest(${sql.param([...personIds])}::uuid[]) as pe(id)
        cross join lateral (
          (select case when ${holdsNowSql('oh', 'ho', 'hj', now)} then 'holds' else 'unsure' end as kind,
                  oh.office_id
           from officeholders oh
           join offices ho on ho.id = oh.office_id
           join jurisdictions hj on hj.id = ho.jurisdiction_id
           where oh.person_id = pe.id and oh.until is null and ${shown}
             and ${governmentEnded} is null and ho.retired_at is null
           order by ${inTerm} desc, ${termNotRunSql('oh', today)} desc, oh.since asc nulls last, oh.id
           limit 1)
          union all
          (select 'elected', e.office_id
           from candidacies c
           join elections e on e.id = c.election_id
           join offices ho on ho.id = e.office_id
           join jurisdictions hj on hj.id = ho.jurisdiction_id
           where c.person_id = pe.id and c.status = 'won'
             and e.kind = any(${sql.param(ELECTING_KINDS)}::text[])
             and e.election_date <= ${today} and ho.retired_at is null and ${governmentEnded} is null
             and ${today} <= ${INCOMING_WINNER_DAYS}::int + coalesce(
                   (select max(r.takes_office_on) from results r
                    where r.office_id = e.office_id and r.election_date = e.election_date
                      and r.kind = e.kind and r.certified), e.election_date)
             and not exists (select 1 from officeholders oh
                             where oh.person_id = pe.id and oh.office_id = e.office_id
                               and oh.until is null)
           order by e.election_date desc, c.id
           limit 1)
          union all
          (select 'runs', e.office_id
           from candidacies c
           join elections e on e.id = c.election_id
           where c.person_id = pe.id and ${electionStandsAloneSql('e')}
             and ${raceStoodInSql('c', 'e', now)}
           order by e.election_date, c.id
           limit 1)
          union all
          (select 'held', oh.office_id
           from officeholders oh
           join offices ho on ho.id = oh.office_id
           join jurisdictions hj on hj.id = ho.jurisdiction_id
           where oh.person_id = pe.id and (oh.until <= ${today} or ${governmentEnded} is not null)
           order by oh.until desc nulls last, oh.id
           limit 1)
          union all
          (select case when c.status = 'committee_registered' then 'registered' else 'ran' end,
                  e.office_id
           from candidacies c
           join elections e on e.id = c.election_id
           where c.person_id = pe.id and ${electionStandsAloneSql('e')}
           order by c.status = 'committee_registered', e.election_date desc, c.id
           limit 1)
        ) pick
        join offices o on o.id = pick.office_id
        join jurisdictions j on j.id = o.jurisdiction_id`,
    'objects',
  );
  const byPerson = new Map<string, StandingRow[]>();
  for (const row of rows) {
    byPerson.set(row.personId, [...(byPerson.get(row.personId) ?? []), row]);
  }
  return (personId) => standingOf(byPerson.get(personId) ?? []);
}

function standingOf(rows: readonly StandingRow[]): PersonStanding {
  const of = (kind: StandingRow['kind']): StandingRow | undefined =>
    rows.find((row) => row.kind === kind);
  const refOf = ({ slug, title, placeName, state }: StandingRow) => ({
    slug,
    title,
    placeName,
    state,
  });
  const race = of('runs');
  const now = of('holds');
  const elected = of('elected');
  if (now !== undefined) {
    // Running again for the seat they hold is no second office.
    const next = [elected, race].find((row) => row !== undefined && row.officeId !== now.officeId);
    const also =
      next === undefined
        ? null
        : {
            status: next.kind === 'elected' ? ('elected' as const) : ('runs' as const),
            office: refOf(next),
          };
    return { status: 'holds', office: refOf(now), also };
  }
  const first = elected ?? race ?? of('unsure') ?? of('held') ?? of('ran') ?? of('registered');
  if (first === undefined) {
    return NO_STANDING;
  }
  // Of a seat that is not certain, and of a committee alone, the row names the office and says no more.
  const { kind } = first;
  return {
    status: kind === 'unsure' || kind === 'registered' || kind === 'holds' ? null : kind,
    office: refOf(first),
    also: null,
  };
}
