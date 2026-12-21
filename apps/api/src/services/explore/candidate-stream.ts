import type { Db, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// L-explore-mix's candidate stream for E-EXP-03: per person, the newest candidacy that is still
// running (not withdrawn, disqualified, won or lost) for an election on or after today in
// Pago Pago, of a non-retired office in the phase's scope and the issue set, by a person who is
// not roster-only, retired or merged, with no open `candidacy` report (D-356). Newest first, ties
// by id ascending. Writes nothing and logs nothing.

/** The keyset place of the candidate stream: the last candidacy's created_at, in full precision, and its id. */
export type CandidateStreamCursor = { k: string; id: string };

/** One phase of the stream, with the scope the office stream reads for it. */
export type CandidateStreamPhase = {
  scope: 'mine' | 'state' | 'nation';
  /** The `state` phase's state. */
  state: string | null;
  /** Whether the `state` phase leaves out the viewer's districts (a phase after `mine`). */
  excludeViewerDistricts: boolean;
  /** The states the `nation` phase leaves out. */
  excludeStates: readonly string[];
  /** The issue set; empty matches every office. */
  issueIds: readonly string[];
};

/** The state code the office list reads with every state, for the President and the Vice President (D-943). */
const NATION_STATE = 'US';

/** The offices of the viewer's districts. */
function inViewerDistricts(viewerId: string): SQL {
  return sql`o.district_id in (select ud.district_id from user_districts ud where ud.user_id = ${viewerId}::uuid)`;
}

/** The phase's scope on the office alias `o`, as the office stream (L-office-list) reads it. */
function scopeOf(viewerId: string, phase: CandidateStreamPhase): SQL {
  switch (phase.scope) {
    case 'mine':
      return inViewerDistricts(viewerId);
    case 'state': {
      if (phase.state === null) {
        return sql`false`;
      }
      const inState = sql`(o.state = ${phase.state} or o.state = ${NATION_STATE})`;
      return phase.excludeViewerDistricts
        ? sql`${inState} and not ${inViewerDistricts(viewerId)}`
        : inState;
    }
    case 'nation': {
      const everyState = sql`o.state in (select sr.state from state_rules sr)`;
      return phase.excludeStates.length === 0
        ? everyState
        : sql`${everyState} and o.state <> all(${sql.param([...phase.excludeStates])}::char(2)[])`;
    }
  }
}

/** The next candidacies of one phase's stream, at most `take`, with each one's office id. */
export async function candidateStreamPage(
  db: Db | Tx,
  viewerId: string,
  phase: CandidateStreamPhase,
  cursor: CandidateStreamCursor | null,
  take: number,
  todayPagoPago: string,
): Promise<Array<{ id: string; officeId: string; k: string }>> {
  const issues =
    phase.issueIds.length === 0
      ? sql``
      : sql`and exists (select 1 from office_issues oi where oi.office_id = o.id and oi.issue_id = any(${sql.param([...phase.issueIds])}::text[]))`;
  const k = cursor?.k ?? null;
  const after = cursor?.id ?? null;
  // The full-precision created_at keeps the keyset exact: a millisecond Date would cut it.
  const rows = await db.execute<{ id: string; office_id: string; k: string }>(
    sql`select x.id, x.office_id,
               to_char(x.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as k
        from (
          select distinct on (c.person_id) c.id, e.office_id, c.created_at
          from candidacies c                                         -- index: candidacies_created; candidacies_election
          join elections e on e.id = c.election_id
          join offices o on o.id = e.office_id
          join people p on p.id = c.person_id
          where c.status not in ('withdrawn', 'disqualified', 'won', 'lost')
            and e.election_date >= ${todayPagoPago}::date
            and o.retired_at is null
            and ${scopeOf(viewerId, phase)}
            ${issues}
            and p.retired_at is null and p.merged_into is null and not p.roster_only
            and not exists (select 1 from reports r where r.target_type = 'candidacy' and r.target_id = c.id and r.status = 'open')   -- index: reports_target
          order by c.person_id, c.created_at desc, c.id
        ) x
        where ${k}::timestamptz is null or x.created_at < ${k}::timestamptz
              or (x.created_at = ${k}::timestamptz and x.id > ${after}::uuid)
        order by x.created_at desc, x.id
        limit ${take}`,
    'objects',
  );
  return rows.map((row) => ({ id: row.id, officeId: row.office_id, k: row.k }));
}
