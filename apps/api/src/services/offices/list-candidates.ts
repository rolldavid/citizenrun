import { electionStandsAloneSql, personTakenDown } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import {
  ApiError,
  IsoDateSchema,
  localDateTimeIn,
  NOT_KNOWN_TRACK_RECORD,
} from '@citizenrun/shared';
import type { OfficeCandidateView, Page } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { isCalendarDate } from '../../lib/calendar-date.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { civicReadContextOf, loadCandidacyViews } from '../civic/loaders.ts';
import { personNames } from '../civic/person-summary.ts';
import type { RaceRunner } from '../funding/race-outside.ts';
import { officeRowPositions } from '../people/positions.ts';
import { resolveRecordContext } from '../records/context.ts';
import { recordStandingsOf } from '../records/section-gate.ts';
import { loadTrackRecords } from '../records/track-record.ts';
import { officeMoneyScopeOf } from '../funding/office-scope.ts';
import { officeFundingPointer, officeRecordPointers } from './record-pointers.ts';
import { resolveOfficeById } from './resolve-office.ts';

// E-OFF-02: an office's candidacies, by election date, status, name and id (PB-32). People on a
// board roster only never appear (D-316), nor one taken down (D-1124).

/** The order of candidacy statuses within an election (PB-32). */
export const CANDIDACY_STATUS_ORDER = [
  'on_ballot',
  'qualified',
  'advanced',
  'filed',
  'committee_registered',
  'won',
  'lost',
  'withdrawn',
  'disqualified',
] as const; // PB-32

/** The statuses of someone who is on the list and no longer runs (D-1147). */
const ENDED_STATUSES: ReadonlyArray<(typeof CANDIDACY_STATUS_ORDER)[number]> = [
  'lost',
  'withdrawn',
  'disqualified',
];

/** The cursor of E-OFF-02: the last row's election date, status rank and name, and its id (L-cursor). */
export const CandidacyCursorSchema = z.object({
  // Each part is one the query's comparison can take: a real date, a rank of the status order and
  // a name with no NUL, which PostgreSQL text refuses.
  s: z.tuple([
    IsoDateSchema.refine(isCalendarDate),
    z.number().int().min(1).max(CANDIDACY_STATUS_ORDER.length),
    z.string().refine((name) => !name.includes('\u0000')),
  ]),
  i: z.uuid(),
});

type CandidacyKey = [string, number, string];

type CandidacyIdRow = { id: string; electionDate: string; rank: number; name: string };

function statusOrder(): SQL {
  return sql`${sql.param([...CANDIDACY_STATUS_ORDER])}::text[]`;
}

/**
 * The elections, as `e`, whose candidacies an office lists when none is asked for: none after the
 * last day of its government.
 */
function upcoming(today: string): SQL {
  return sql`e.retired_at is null and e.election_date >= ${today}::date
             and ${electionStandsAloneSql('e')}`;
}

/**
 * The ids of an office's candidacies in E-OFF-02's order, at most `limit + 1`: those of
 * `electionId` when given, else those of the office's non-retired elections on or after `today`.
 */
export async function listCandidacyIds(
  db: Db | Tx,
  input: {
    officeId: string;
    electionId: string | null;
    today: string;
    after: { s: CandidacyKey; i: string } | null;
    limit: number;
  },
): Promise<Array<{ id: string; key: CandidacyKey }>> {
  const order = statusOrder();
  const which =
    input.electionId === null
      ? upcoming(input.today)
      : sql`e.id = ${input.electionId}::uuid and ${electionStandsAloneSql('e')}`;
  const after =
    input.after === null
      ? sql``
      : sql`and (e.election_date, array_position(${order}, c.status), p.name, c.id)
              > (${input.after.s[0]}::date, ${input.after.s[1]}::int, ${input.after.s[2]}::text,
                 ${input.after.i}::uuid)`;
  // index: elections_contest_key, candidacies_election
  const rows = await db.execute<CandidacyIdRow>(
    sql`select c.id,
               e.election_date::text as "electionDate",
               array_position(${order}, c.status) as rank,
               p.name
        from candidacies c
        join elections e on e.id = c.election_id
        join people p on p.id = c.person_id
        where e.office_id = ${input.officeId}::uuid
          and ${which}
          and not p.roster_only
          and not ${personTakenDown(sql`c.person_id`)}
          ${after}
        order by e.election_date, array_position(${order}, c.status), p.name, c.id
        limit ${input.limit + 1}`,
    'objects',
  );
  return rows.map((row) => ({ id: row.id, key: [row.electionDate, row.rank, row.name] }));
}

/** The number of candidacies listCandidacyIds would list for the office's upcoming elections. */
export async function countUpcomingCandidacies(
  db: Db | Tx,
  input: { officeId: string; today: string },
): Promise<number> {
  // index: elections_contest_key, candidacies_election
  const rows = await db.execute<{ n: number }>(
    sql`select count(*)::int as n
        from candidacies c
        join elections e on e.id = c.election_id
        join people p on p.id = c.person_id
        where e.office_id = ${input.officeId}::uuid
          and ${upcoming(input.today)}
          and not p.roster_only
          and not ${personTakenDown(sql`c.person_id`)}`,
    'objects',
  );
  return rows[0]?.n ?? 0;
}

type RacePersonRow = {
  personId: string;
  electionId: string;
  electionDate: string;
  /** False where every candidacy of theirs in the race has ended. */
  running: boolean;
  total: number;
};

/**
 * The race an office's candidates are in, and everyone in it: the soonest upcoming election with a
 * candidate, and every person E-OFF-02 shows for the office in that calendar year, as for a primary
 * and its general election, each once at their first place in its order. The next election that can
 * still be filed for may be another race, so it does not decide. `unread` counts the people past
 * `limit`.
 */
export async function listRaceCandidates(
  db: Db | Tx,
  input: { officeId: string; today: string; limit: number },
): Promise<{
  election: { id: string; date: string } | null;
  candidates: RaceRunner[];
  unread: number;
}> {
  const order = statusOrder();
  // index: elections_contest_key, candidacies_election
  const rows = await db.execute<RacePersonRow>(
    sql`with shown as (
          select c.person_id, e.id as election_id, e.election_date, c.status,
                 row_number() over (
                   order by e.election_date, array_position(${order}, c.status), p.name, c.id
                 ) as place
          from candidacies c
          join elections e on e.id = c.election_id
          join people p on p.id = c.person_id
          where e.office_id = ${input.officeId}::uuid
            and ${upcoming(input.today)}
            and not p.roster_only
            and not ${personTakenDown(sql`c.person_id`)}
        ),
        first as (select election_id, election_date from shown where place = 1)
        select s.person_id as "personId",
               f.election_id as "electionId",
               f.election_date::text as "electionDate",
               bool_or(s.status <> all(${sql.param([...ENDED_STATUSES])}::text[])) as running,
               count(*) over ()::int as total
        from shown s
        cross join first f
        where extract(year from s.election_date) = extract(year from f.election_date)
        group by s.person_id, f.election_id, f.election_date
        order by min(s.place)
        limit ${input.limit}`,
    'objects',
  );
  const [first] = rows;
  if (first === undefined) {
    return { election: null, candidates: [], unread: 0 };
  }
  const names = await personNames(
    db,
    rows.map((row) => row.personId),
  );
  // A merged person is the one they were merged into, who may be filed too.
  const candidates = new Map<string, RaceRunner>();
  for (const { personId, running } of rows) {
    const person = names.get(personId);
    if (person !== undefined) {
      const listed = candidates.get(person.id);
      candidates.set(person.id, {
        personId: person.id,
        name: person.name,
        slug: person.slug,
        running: running || listed?.running === true,
      });
    }
  }
  return {
    election: { id: first.electionId, date: first.electionDate },
    candidates: [...candidates.values()],
    unread: first.total - rows.length,
  };
}

async function isElectionOf(db: Db | Tx, electionId: string, officeId: string): Promise<boolean> {
  // index: elections_pkey
  const rows = await db.execute<{ found: number }>(
    sql`select 1 as found from elections
        where id = ${electionId}::uuid and office_id = ${officeId}::uuid`,
    'objects',
  );
  return rows.length > 0;
}

/**
 * E-OFF-02: one page of an office's candidacies with the viewer's flags, the office's one Funding
 * pointer, and each person's track record and positions on the viewer's issues (D-949 item 4), each
 * in one batch.
 */
export async function listOfficeCandidates(
  deps: Deps,
  input: {
    officeId: string;
    electionId: string | null;
    cursor: string | null;
    limit: number;
    viewerId: string | null;
    now: Date;
  },
): Promise<Page<OfficeCandidateView>> {
  const after = input.cursor === null ? null : decodeCursor(CandidacyCursorSchema, input.cursor);
  const office = await resolveOfficeById(deps.db, input.officeId);
  if (office === null) {
    throw new ApiError('not_found');
  }
  if (input.electionId !== null && !(await isElectionOf(deps.db, input.electionId, office.id))) {
    throw new ApiError('not_found');
  }
  const today = localDateTimeIn(office.timezone, input.now).date;
  const rows = await listCandidacyIds(deps.db, {
    officeId: office.id,
    electionId: input.electionId,
    today,
    after,
    limit: input.limit,
  });
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > input.limit && last !== undefined
      ? encodeCursor(CandidacyCursorSchema, { s: last.key, i: last.id })
      : null;
  // The record context is resolved once for the request; both pointers read it.
  const recordCtx = resolveRecordContext(deps, input.now);
  const views = loadCandidacyViews(deps.db, {
    ids: page.map((row) => row.id),
    viewerId: input.viewerId,
    now: input.now,
    ctx: civicReadContextOf(deps),
  });
  // Every person's Record section, read once for the pointers, the positions and the track records.
  const people = Promise.all([views, recordCtx]).then(async ([loadedViews, context]) => {
    const listed = [...loadedViews.values()].map((view) => ({
      personId: view.person.id,
      slug: view.person.slug,
      rosterOnly: view.person.rosterOnly,
    }));
    const personIds = [...new Set(listed.map((person) => person.personId))];
    const standings = await recordStandingsOf(deps.db, context, personIds);
    return { context, listed, personIds, standings, sections: standings.sections };
  });
  const [loaded, recordPointers, trackRecords, fundingPointer, positions] = await Promise.all([
    views,
    // Every person on the page gets a record pointer, in one batch.
    people.then(({ context, personIds, sections }) =>
      officeRecordPointers(deps.db, context, { personIds, viewerId: input.viewerId, sections }),
    ),
    people.then(({ context, listed, standings }) =>
      loadTrackRecords(deps.db, context, { people: listed, standings }),
    ),
    recordCtx.then(async (context) =>
      officeFundingPointer(deps.db, context, {
        id: office.id,
        moneyScope: await officeMoneyScopeOf(deps.db, context, office),
        today,
      }),
    ),
    // Every person on the page gets positions, in one batch.
    people.then(({ listed, sections }) =>
      officeRowPositions(deps, {
        officeId: office.id,
        people: listed,
        viewerId: input.viewerId,
        publicPage: false,
        now: input.now,
        sections,
      }),
    ),
  ]);
  const items = page.flatMap((row) => {
    const view = loaded.get(row.id);
    return view === undefined
      ? []
      : [
          {
            ...view,
            recordPointer: recordPointers.get(view.person.id) ?? null,
            fundingPointer,
            positions: positions.get(view.person.id) ?? null,
            trackRecord: trackRecords.get(view.person.id) ?? NOT_KNOWN_TRACK_RECORD,
          },
        ];
  });
  return { items, nextCursor };
}
