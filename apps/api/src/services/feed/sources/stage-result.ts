import { closestContestSql } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { soleRunOf } from '@citizenrun/shared';
import type { ResultView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// The newest stage result of an office: the one row the sleeper test of the office cards and the
// run-against card's last result both read. When offices.decided_in is 'primary', the newest
// primary result of the district's dominant party (L-decided-in: lean above 0 Democratic, else
// Republican); otherwise the newest general result. Newest by election_date, then certified
// first, then the closest contest of the day's seats, then id.

export type StageResult = {
  officeId: string;
  resultId: string;
  /** Null as well where the row says uncontested and names nobody who stood (soleRunOf). */
  contested: boolean | null;
  marginVotes: number | null;
  totalVotes: number | null;
};

/** One statement for the whole set; an office with no row of its stage is absent from the map. */
export async function newestStageResults(
  tx: Tx,
  officeIds: readonly string[],
): Promise<Map<string, StageResult>> {
  const found = new Map<string, StageResult>();
  const ids = [...new Set(officeIds)];
  if (ids.length === 0) {
    return found;
  }
  // index: results_contest_key (office_id prefix); offices_pkey; districts_pkey
  const rows = await tx.execute<{
    office_id: string;
    id: string;
    contested: boolean | null;
    candidates: ResultView['candidates'];
    winner_votes: number | null;
    margin_votes: number | null;
    total_votes: number | null;
  }>(
    sql`select distinct on (r.office_id) r.office_id, r.id, r.contested, r.margin_votes, r.total_votes,
               r.winner_votes, case when r.contested = false then r.candidates end as candidates
        from results r
        join offices o on o.id = r.office_id
        join districts d on d.id = o.district_id
        where r.office_id = any(${sql.param(ids)}::uuid[])
          and (
            (o.decided_in = 'primary' and r.kind = 'primary'
              and r.party = case when d.lean > 0 then 'democratic' else 'republican' end)
            or (o.decided_in is distinct from 'primary' and r.kind = 'general'))
        order by r.office_id, r.election_date desc, r.certified desc,
                 ${closestContestSql(sql`r`)}`,
    'objects',
  );
  for (const row of rows) {
    // A law on file changes the words alone: whoever it declared stands in the list as the winner.
    const sole = soleRunOf({
      contested: row.contested,
      candidates: row.candidates,
      totalVotes: row.total_votes,
      winnerVotes: row.winner_votes,
      noVote: null,
    });
    found.set(row.office_id, {
      officeId: row.office_id,
      resultId: row.id,
      contested: row.contested === false && sole === null ? null : row.contested,
      marginVotes: row.margin_votes,
      totalVotes: row.total_votes,
    });
  }
  return found;
}
