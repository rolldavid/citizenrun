import { electionStandsAloneSql } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { homeDistrictIds, NO_HOME } from './home-districts.ts';
import type { HomeDistricts } from './home-districts.ts';

// L-explore-mix's candidate stream for E-EXP-03: per person, the newest candidacy that is still
// running (not withdrawn, disqualified, won or lost) for an election on or after today in
// Pago Pago that its government will still hold (D-1111), of a non-retired office in the phase's
// scope and the issue set, by a person who is not roster-only, retired or merged, with no open
// `candidacy` report (D-356). Newest first, ties by id ascending. Writes nothing and logs nothing.

/** The keyset place of the candidate stream: the last candidacy's created_at, in full precision, and its id. */
export type CandidateStreamCursor = { k: string; id: string };

/** A candidacy of the stream, with its office's state and its body: the office type of the government. */
export type CandidateStreamRow = {
  id: string;
  officeId: string;
  k: string;
  state: string;
  body: string;
};

/** One phase of the stream, with the scope the office stream reads for it. */
export type CandidateStreamPhase = {
  scope: 'mine' | 'state' | 'nation';
  /** The `state` phase's state. */
  state: string | null;
  /** Whether the `state` phase leaves out the home districts (a phase after `mine`). */
  excludeViewerDistricts: boolean;
  /** The states the `nation` phase leaves out. */
  excludeStates: readonly string[];
  /** The issue set; empty matches every office. */
  issueIds: readonly string[];
};

/** The state code the office list reads with every state, for the President and the Vice President (D-943). */
const NATION_STATE = 'US';

/** Whether the office is of the home districts. */
function inHome(o: SQL, home: HomeDistricts): SQL {
  return sql`${o}.district_id in (${homeDistrictIds(home)})`;
}

/** The phase's scope on the office aliased `o`, as the office stream (L-office-list) reads it. */
function scopeOf(o: SQL, home: HomeDistricts, phase: CandidateStreamPhase): SQL {
  switch (phase.scope) {
    case 'mine':
      return inHome(o, home);
    case 'state': {
      if (phase.state === null) {
        return sql`false`;
      }
      const inState = sql`(${o}.state = ${phase.state} or ${o}.state = ${NATION_STATE})`;
      return phase.excludeViewerDistricts ? sql`${inState} and not ${inHome(o, home)}` : inState;
    }
    case 'nation': {
      const everyState = sql`${o}.state in (select sr.state from state_rules sr)`;
      return phase.excludeStates.length === 0
        ? everyState
        : sql`${everyState} and ${o}.state <> all(${sql.param([...phase.excludeStates])}::char(2)[])`;
    }
  }
}

/** The candidacy `c` may stand for its person: still running for an election to come. */
function isRunning(c: SQL, e: SQL, todayPagoPago: string): SQL {
  return sql`${c}.status not in ('withdrawn', 'disqualified', 'won', 'lost')
            and ${e}.election_date >= ${todayPagoPago}::date`;
}

/** Its office `o` is one of the phase and the issue set, and no report of the candidacy is open. */
function isShown(c: SQL, o: SQL, home: HomeDistricts, phase: CandidateStreamPhase): SQL {
  const issues =
    phase.issueIds.length === 0
      ? sql``
      : sql`and exists (select 1 from office_issues oi where oi.office_id = ${o}.id and oi.issue_id = any(${sql.param([...phase.issueIds])}::text[]))`;
  // index: reports_target
  return sql`${o}.retired_at is null
            and ${scopeOf(o, home, phase)}
            ${issues}
            and not exists (select 1 from reports r where r.target_type = 'candidacy' and r.target_id = ${c}.id and r.status = 'open')`;
}

/**
 * The next candidacies of one phase's stream, at most `take`, with each one's office id: the
 * candidacies from the newest on, each kept when its person has no newer one that qualifies.
 */
export async function candidateStreamPage(
  db: Db | Tx,
  home: HomeDistricts,
  phase: CandidateStreamPhase,
  cursor: CandidateStreamCursor | null,
  take: number,
  todayPagoPago: string,
  /** Read none made after this instant. */
  from: string | null = null,
): Promise<CandidateStreamRow[]> {
  const [c, e, o, n, ne, no] = [sql`c`, sql`e`, sql`o`, sql`n`, sql`ne`, sql`no`];
  // The full-precision created_at keeps the keyset exact: a millisecond Date would cut it.
  const after =
    cursor === null
      ? sql``
      : sql`and (c.created_at < ${cursor.k}::timestamptz
                 or (c.created_at = ${cursor.k}::timestamptz and c.id > ${cursor.id}::uuid))`;
  const since = from === null ? sql`` : sql`and c.created_at <= ${from}::timestamptz`;
  // Most running candidacies are of elections already held, so a wide phase looks at the date of each,
  // newest first, before it reads a person or an office, and stops at a full page. The home districts
  // hold few offices, and the planner starts from those.
  const newestFirst =
    phase.scope === 'mine' ? sql`` : sql`order by c.created_at desc, c.id offset 0`;
  // index: candidacies_created, elections_pkey, offices_pkey, people_pkey, office_issues_pkey,
  // candidacies_person_election_key; for the home districts offices_district, candidacies_election
  const rows = await db.execute<{
    id: string;
    office_id: string;
    k: string;
    state: string;
    body: string;
  }>(
    sql`select c.id, c.office_id, o.state::text as state,
               concat_ws(':', o.jurisdiction_id, o.office_type_id) as body,
               to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as k
        from (
          select c.id, c.person_id, c.created_at, e.office_id, e.election_date
          from candidacies c
          join elections e on e.id = c.election_id
          where ${isRunning(c, e, todayPagoPago)} ${after} ${since}
          ${newestFirst}
        ) c
        join offices o on o.id = c.office_id
        join people p on p.id = c.person_id
        where p.retired_at is null and p.merged_into is null and not p.roster_only
          and ${isShown(c, o, home, phase)} and ${electionStandsAloneSql('c')}
          and not exists (
            select 1 from candidacies n
            join elections ne on ne.id = n.election_id
            join offices no on no.id = ne.office_id
            where n.person_id = c.person_id
              and (n.created_at > c.created_at or (n.created_at = c.created_at and n.id < c.id))
              and ${isRunning(n, ne, todayPagoPago)}
              and ${isShown(n, no, home, phase)} and ${electionStandsAloneSql('ne')})
        order by c.created_at desc, c.id
        limit ${take}`,
    'objects',
  );
  return rows.map((row) => ({
    id: row.id,
    officeId: row.office_id,
    k: row.k,
    state: row.state,
    body: row.body,
  }));
}

/** The newest candidacies that are mixed: twice what a visitor's whole grid has places for. */
export const MIXED_CANDIDATES = 160;
/** The candidates of 24 cards, and the most of one state and of one body among them. */
const PLACES = 4;
const OF_ONE_STATE = 2;
const OF_ONE_BODY = 1;

/**
 * The candidacies, newest first, moved apart: at each place the newest left that keeps the mix with the
 * three before it, or the newest left when none does. None is lost.
 */
export function mixCandidates<T extends { state: string; body: string }>(rows: readonly T[]): T[] {
  const left = [...rows];
  const mixed: T[] = [];
  while (left.length > 0) {
    const before = mixed.slice(-(PLACES - 1));
    const at = left.findIndex(
      (row) =>
        before.filter((other) => other.state === row.state).length < OF_ONE_STATE &&
        before.filter((other) => other.body === row.body).length < OF_ONE_BODY,
    );
    mixed.push(...left.splice(Math.max(at, 0), 1));
  }
  return mixed;
}

/**
 * The place of a grid that began with mixed candidates: the last one placed, how many were, and the
 * newest instant the mix was made from, so a candidacy made since moves no place. After the mixed ones
 * it is a place of the stream, with neither.
 */
export type MixedCandidateCursor = CandidateStreamCursor & {
  n?: number | undefined;
  from?: string | undefined;
};

/**
 * The next candidacies of a grid that begins with the mixed ones: all of those left, else at most `take`
 * of the stream after them, each with the cursor that goes on after it.
 */
export async function mixedCandidatePage(
  db: Db | Tx,
  phase: CandidateStreamPhase,
  cursor: MixedCandidateCursor | null,
  take: number,
  todayPagoPago: string,
): Promise<{ rows: { id: string; officeId: string; at: MixedCandidateCursor }[]; more: boolean }> {
  if (cursor !== null && cursor.n === undefined) {
    const rows = await candidateStreamPage(db, NO_HOME, phase, cursor, take, todayPagoPago);
    return {
      rows: rows.map(({ id, officeId, k }) => ({ id, officeId, at: { k, id } })),
      more: rows.length === take,
    };
  }
  const newest = await candidateStreamPage(
    db,
    NO_HOME,
    phase,
    null,
    MIXED_CANDIDATES,
    todayPagoPago,
    cursor?.from ?? null,
  );
  const from = cursor?.from ?? newest[0]?.k;
  const last = newest.at(-1);
  const rows = mixCandidates(newest).map(({ id, officeId, k }, index) => ({
    id,
    officeId,
    at:
      index === newest.length - 1 && last !== undefined
        ? { k: last.k, id: last.id }
        : { k, id, n: index + 1, from },
  }));
  return { rows: rows.slice(cursor?.n ?? 0), more: newest.length === MIXED_CANDIDATES };
}
