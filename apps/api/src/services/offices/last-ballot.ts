import { electionStandsAloneSql, personTakenDown } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import type { CandidacyStatus, OfficeDetail } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { loadCandidacyViews, loadElectionViews } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';

// The people of the office's last ballot, from the day after the election until a result replaces
// them or the days below have passed: nothing here says who won.

/** How many days after the vote they stay while no result is on file (03b, E-OFF-01). */
export const LAST_BALLOT_DAYS = 60;

/** The most people sent; the count is of all of them. */
const PEOPLE_MAX = 60;

/** Who filed and did not lose the place on the ballot; a registered committee is no filing. */
const RAN: readonly CandidacyStatus[] = [
  'filed',
  'qualified',
  'on_ballot',
  'advanced',
  'won',
  'lost',
];

type BallotRow = {
  id: string;
  electionId: string;
  electionDate: string;
  checkedAt: string | null;
  total: number;
};

/**
 * Everyone on the newest ballot of the last LAST_BALLOT_DAYS days that has no result: neither one of its own day,
 * for its party or for all, nor one of a later day. The parties' primaries of one day are one ballot.
 * Null for none, where a later vote was held of which nobody is on file, and where no source states
 * the day.
 */
export async function loadLastBallot(
  db: Db,
  input: {
    officeId: string;
    /** The office's own calendar day. */
    today: string;
    viewerId: string | null;
    now: Date;
    ctx: CivicReadContext;
  },
): Promise<OfficeDetail['lastBallot']> {
  // index: elections_contest_key, candidacies_election, results_contest_key, candidacy_filings_candidacy
  const rows = await db.execute<BallotRow>(
    sql`with ran as (
          select distinct on (e.election_date, c.person_id)
                 c.id, c.person_id, e.id as election_id, e.election_date, e.party, p.name,
                 dense_rank() over (order by e.election_date desc) as ballot
          from elections e
          join candidacies c on c.election_id = e.id
          join people p on p.id = c.person_id
          where e.office_id = ${input.officeId}::uuid
            and e.retired_at is null
            and e.election_date < ${input.today}::date
            and e.election_date >= ${input.today}::date - ${LAST_BALLOT_DAYS}::int
            and e.kind <> 'retention'
            and ${electionStandsAloneSql('e')}
            and c.status = any(${sql.param([...RAN])}::text[])
            and not p.roster_only
            and not ${personTakenDown(sql`c.person_id`)}
            and not exists (
              select 1 from results r
              where r.office_id = e.office_id
                and (r.election_date > e.election_date
                     or (r.election_date = e.election_date
                         and (r.party is null or e.party is null or r.party = e.party))))
          order by e.election_date desc, c.person_id, c.filed_on nulls last, c.id
        ),
        -- The last vote held on who holds the office. A runoff is held only where one is needed, and
        -- a date dropped before its day was never held.
        held as (
          select max(e.election_date) as day
          from elections e
          where e.office_id = ${input.officeId}::uuid
            and e.election_date < ${input.today}::date
            and e.kind not in ('retention', 'primary_runoff', 'general_runoff')
            and ${electionStandsAloneSql('e')}
            and (e.retired_at is null or e.retired_at >= e.election_date + 1)
        )
        select ran.id,
               ran.election_id as "electionId",
               ran.election_date::text as "electionDate",
               (select to_char(max(cf.last_seen_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                from candidacy_filings cf where cf.candidacy_id = ran.id) as "checkedAt",
               count(*) over ()::int as total
        from ran
        where ran.ballot = 1
          and not exists (select 1 from held where held.day > ran.election_date)
        order by ran.party nulls first, ran.name, ran.id
        limit ${PEOPLE_MAX}`,
    'objects',
  );
  const [first] = rows;
  if (first === undefined) {
    return null;
  }
  const [views, elections] = await Promise.all([
    loadCandidacyViews(db, {
      ids: rows.map((row) => row.id),
      viewerId: input.viewerId,
      now: input.now,
      ctx: input.ctx,
    }),
    loadElectionViews(db, { ids: [first.electionId], now: input.now, ctx: input.ctx }),
  ]);
  const electionDateMeta = elections.get(first.electionId)?.electionDateMeta ?? null;
  // A day that was worked out is not said as the day people voted.
  if (electionDateMeta === null || electionDateMeta.derived !== undefined) {
    return null;
  }
  const people = rows.flatMap((row) => {
    const view = views.get(row.id);
    return view === undefined
      ? []
      : [
          {
            candidacyId: view.id,
            person: view.person,
            party: view.party,
            partyLabel: view.partyLabel,
            electionParty: view.electionParty,
            status: view.status,
            sourceUrl: view.sourceUrl,
            checkedAt: row.checkedAt,
          },
        ];
  });
  return people.length === 0
    ? null
    : { electionDate: first.electionDate, electionDateMeta, people, peopleCount: first.total };
}
