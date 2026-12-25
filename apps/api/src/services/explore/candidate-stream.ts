import { electionStandsAloneSql } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { homeDistrictIds } from './home-districts.ts';
import type { HomeDistricts } from './home-districts.ts';

// L-explore-mix's candidate stream for E-EXP-03: per person, the newest candidacy that is still
// running (not withdrawn, disqualified, won or lost) for an election on or after today in
// Pago Pago that its government will still hold (D-1111), of a non-retired office in the phase's
// scope and the issue set, by a person who is not roster-only, retired or merged, with no open
// `candidacy` report (D-356). Newest first, ties by id ascending. Writes nothing and logs nothing.

/** The keyset place of the candidate stream: the last candidacy's created_at, in full precision, and its id. */
export type CandidateStreamCursor = { k: string; id: string };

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
): Promise<Array<{ id: string; officeId: string; k: string }>> {
  const [c, e, o, n, ne, no] = [sql`c`, sql`e`, sql`o`, sql`n`, sql`ne`, sql`no`];
  // The full-precision created_at keeps the keyset exact: a millisecond Date would cut it.
  const after =
    cursor === null
      ? sql``
      : sql`and (c.created_at < ${cursor.k}::timestamptz
                 or (c.created_at = ${cursor.k}::timestamptz and c.id > ${cursor.id}::uuid))`;
  // Most running candidacies are of elections already held, so a wide phase looks at the date of each,
  // newest first, before it reads a person or an office, and stops at a full page. The home districts
  // hold few offices, and the planner starts from those.
  const newestFirst =
    phase.scope === 'mine' ? sql`` : sql`order by c.created_at desc, c.id offset 0`;
  // index: candidacies_created, elections_pkey, offices_pkey, people_pkey, office_issues_pkey,
  // candidacies_person_election_key; for the home districts offices_district, candidacies_election
  const rows = await db.execute<{ id: string; office_id: string; k: string }>(
    sql`select c.id, c.office_id,
               to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as k
        from (
          select c.id, c.person_id, c.created_at, e.office_id, e.election_date
          from candidacies c
          join elections e on e.id = c.election_id
          where ${isRunning(c, e, todayPagoPago)} ${after}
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
  return rows.map((row) => ({ id: row.id, officeId: row.office_id, k: row.k }));
}
