import { electionStandsAloneSql, personTakenDown } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import type { CandidacyStatus, FieldMeta, OfficeDetail } from '@citizenrun/shared';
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
  checkedAt: string | null;
  total: number;
};

/** A candidacy `c` of a person `p` who stands on the ballot. */
const onBallot = sql`c.status = any(${sql.param([...RAN])}::text[])
  and not p.roster_only
  and not ${personTakenDown(sql`c.person_id`)}`;

/**
 * The elections of the office's newest past ballot day that somebody stood in and no result answers:
 * neither one of the day, for its party or for all, nor one of a later day. None where a later vote was
 * held of which nobody is on file.
 */
async function lastBallotElections(
  db: Db,
  input: { officeId: string; today: string },
): Promise<{ id: string; day: string }[]> {
  // index: elections_contest_key, candidacies_election, results_contest_key
  const rows = await db.execute<{ id: string; day: string }>(
    sql`with stood as (
          select e.id, e.election_date, max(e.election_date) over () as newest
          from elections e
          where e.office_id = ${input.officeId}::uuid
            and e.retired_at is null
            and e.election_date < ${input.today}::date
            and e.election_date >= ${input.today}::date - ${LAST_BALLOT_DAYS}::int
            and e.kind <> 'retention'
            and ${electionStandsAloneSql('e')}
            and exists (
              select 1 from candidacies c
              join people p on p.id = c.person_id
              where c.election_id = e.id and ${onBallot})
            and not exists (
              select 1 from results r
              where r.office_id = e.office_id
                and (r.election_date > e.election_date
                     or (r.election_date = e.election_date
                         and (r.party is null or e.party is null or r.party = e.party))))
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
        select stood.id, stood.election_date::text as day
        from stood
        where stood.election_date = stood.newest
          and not exists (select 1 from held where held.day > stood.election_date)`,
    'objects',
  );
  return [...rows];
}

/**
 * Everyone on the newest ballot of the last LAST_BALLOT_DAYS days that has no result. The parties'
 * primaries of one day are one ballot, and each of its elections counts only where a source states its
 * own day. Null for none.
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
  const elections = await lastBallotElections(db, input);
  const [ballot] = elections;
  if (ballot === undefined) {
    return null;
  }
  const electionViews = await loadElectionViews(db, {
    ids: elections.map(({ id }) => id),
    now: input.now,
    ctx: input.ctx,
  });
  // A day that was worked out is not said as the day people voted.
  const dayMetas = new Map(
    elections.flatMap(({ id }) => {
      const meta = electionViews.get(id)?.electionDateMeta ?? null;
      return meta === null || meta.derived !== undefined ? [] : [[id, meta] as const];
    }),
  );
  if (dayMetas.size === 0) {
    return null;
  }
  // Each person once, then the count of all of them, then those that are sent.
  // index: candidacies_election, candidacy_filings_candidacy
  const rows = await db.execute<BallotRow>(
    sql`with ran as (
          select distinct on (c.person_id) c.id, c.election_id, e.party, p.name
          from candidacies c
          join elections e on e.id = c.election_id
          join people p on p.id = c.person_id
          where c.election_id = any(${sql.param([...dayMetas.keys()])}::uuid[])
            and ${onBallot}
          order by c.person_id, c.filed_on nulls last, c.id
        )
        select ran.id,
               ran.election_id as "electionId",
               (select to_char(max(cf.last_seen_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                from candidacy_filings cf where cf.candidacy_id = ran.id) as "checkedAt",
               count(*) over ()::int as total
        from ran
        order by ran.party nulls first, ran.name, ran.id
        limit ${PEOPLE_MAX}`,
    'objects',
  );
  const views = await loadCandidacyViews(db, {
    ids: rows.map((row) => row.id),
    viewerId: input.viewerId,
    now: input.now,
    ctx: input.ctx,
  });
  const listed = rows.flatMap((row) => {
    const view = views.get(row.id);
    return view === undefined ? [] : [{ row, view }];
  });
  // The pages behind the day, in the order of the people, each once.
  const metas = new Map<string | null, FieldMeta>();
  for (const electionId of [...listed.map(({ row }) => row.electionId), ...dayMetas.keys()]) {
    const meta = dayMetas.get(electionId);
    if (meta !== undefined && !metas.has(meta.sourceUrl)) {
      metas.set(meta.sourceUrl, meta);
    }
  }
  const [electionDateMeta, ...otherDateMetas] = metas.values();
  const [first] = rows;
  if (first === undefined || listed.length === 0 || electionDateMeta === undefined) {
    return null;
  }
  return {
    electionDate: ballot.day,
    electionDateMeta,
    otherDateMetas,
    people: listed.map(({ row, view }) => ({
      candidacyId: view.id,
      person: view.person,
      party: view.party,
      partyLabel: view.partyLabel,
      electionParty: view.electionParty,
      status: view.status,
      sourceUrl: view.sourceUrl,
      checkedAt: row.checkedAt,
    })),
    peopleCount: first.total - (rows.length - listed.length),
  };
}
