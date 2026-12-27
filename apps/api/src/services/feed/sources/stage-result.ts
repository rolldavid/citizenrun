import { closestContestSql } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The newest stage result of an office: the one row the sleeper test of the office cards and the
// run-against card's last result both read. When offices.decided_in is 'primary', the newest
// primary result of the district's dominant party (L-decided-in: lean above 0 Democratic, else
// Republican); otherwise the newest general result. Newest by election_date, then certified
// first, then the closest contest of the day's seats, then id.

export type StageResult = {
  officeId: string;
  resultId: string;
  contested: boolean | null;
  marginVotes: number | null;
  totalVotes: number | null;
};

/**
 * Whether a result is the primary that decides its office: that of the district's dominant party, for
 * an office decided in the primary. The names are the statement's aliases of results, offices, districts.
 */
export function primaryDecidesSql(result: string, office: string, district: string): SQL {
  const [r, o, d] = [result, office, district].map((name) => sql.identifier(name));
  return sql`(${o}.decided_in = 'primary' and ${r}.kind = 'primary'
              and ${r}.party = case when ${d}.lean > 0 then 'democratic' else 'republican' end)`;
}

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
    margin_votes: number | null;
    total_votes: number | null;
  }>(
    sql`select distinct on (r.office_id) r.office_id, r.id, r.contested, r.margin_votes, r.total_votes
        from results r
        join offices o on o.id = r.office_id
        join districts d on d.id = o.district_id
        where r.office_id = any(${sql.param(ids)}::uuid[])
          and (
            ${primaryDecidesSql('r', 'o', 'd')}
            or (o.decided_in is distinct from 'primary' and r.kind = 'general'))
        order by r.office_id, r.election_date desc, r.certified desc,
                 ${closestContestSql(sql`r`)}`,
    'objects',
  );
  for (const row of rows) {
    found.set(row.office_id, {
      officeId: row.office_id,
      resultId: row.id,
      contested: row.contested,
      marginVotes: row.margin_votes,
      totalVotes: row.total_votes,
    });
  }
  return found;
}
