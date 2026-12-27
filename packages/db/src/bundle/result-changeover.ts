import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { seatOfResultKeySql } from '../sql/result-seat.ts';

// PIPE-loader, the change-over of a contest's key (T-results). A contest on file under a key of four
// parts can come back under keys that name its seats. The two are one contest told twice, and the row
// without a seat gives way. But a board can also vote on its full terms in a contest without a name
// beside one for a short term, and then both rows are true. The candidates tell the two apart: the row
// without a seat gives way only where each of its candidates stands in a contest of a named seat. One
// person can stand for a full and a short term on one day, so for a short term the votes must be the
// same too. A certified row gives way only to certified ones. What cannot be told stays, and is counted.

/** The contests of the bundle that name a seat, each with the key of four parts it would have without. */
function seatedContests(bundleId: string): SQL {
  // index: bundle_rows_key
  return sql`seated as materialized (
    select array_to_string((string_to_array(s.source_key, '|'))[1:4], '|') as contest,
           ${seatOfResultKeySql(sql`s.source_key`)} ~ '(^|-)short-term$' as short_term,
           (s.data ->> 'certified')::boolean as certified,
           s.data
    from staging.bundle_rows s
    where s.bundle_id = ${bundleId}::uuid and s.file = 'results'
      and ${seatOfResultKeySql(sql`s.source_key`)} is not null)`;
}

/** Whether the row of the key `key`, with its values as JSON, is told by the contests of `seated`. */
function toldBySeats(key: SQL, data: SQL): SQL {
  const list = (of: SQL): SQL =>
    sql`case when jsonb_typeof(${of} -> 'candidates') = 'array' then ${of} -> 'candidates' else '[]' end`;
  const stands = sql`seat_row.contest = ${key} and (seat_row.certified or not (${data} ->> 'certified')::boolean)`;
  return sql`(case when jsonb_array_length(${list(data)}) > 0
    then not exists (
      select 1 from jsonb_array_elements(${list(data)}) c
      where not exists (
        select 1 from seated seat_row cross join lateral jsonb_array_elements(${list(sql`seat_row.data`)}) e
        where ${stands}
          and os_name_key(e ->> 'name', null) = os_name_key(c ->> 'name', null)
          and (not seat_row.short_term or e -> 'votes' = c -> 'votes')))
    else ${data} ->> 'total_votes' is not null and exists (
      select 1 from seated seat_row
      where ${stands}
        and (seat_row.data ->> 'total_votes', seat_row.data ->> 'yes_votes', seat_row.data ->> 'no_votes')
            is not distinct from (${data} ->> 'total_votes', ${data} ->> 'yes_votes', ${data} ->> 'no_votes'))
    end)`;
}

/** Leaves out of the staged results every row without a seat that rows of the same bundle tell by seat. */
export async function dropStagedSeatless(db: Db | Tx, bundleId: string): Promise<void> {
  // index: bundle_rows_key
  await db.execute(
    sql`with ${seatedContests(bundleId)}
        delete from staging.bundle_rows o
        where o.bundle_id = ${bundleId}::uuid and o.file = 'results'
          and o.source_key in (select t.contest from seated t)
          and ${toldBySeats(sql`o.source_key`, sql`o.data`)}`,
  );
}

/** The CTEs and the condition by which a live result `t` without a seat gives way to the bundle's rows. */
export function seatlessGivesWay(bundleId: string): { ctes: SQL; where: SQL } {
  // index: results_source_key_key; bundle_rows_key
  return {
    ctes: seatedContests(bundleId),
    where: sql`t.source_key in (select s.contest from seated s) and t.seat is null
      and not exists (select 1 from staging.bundle_rows o
                      where o.bundle_id = ${bundleId}::uuid and o.file = 'results'
                        and o.source_key = t.source_key)
      and ${toldBySeats(sql`t.source_key`, sql`to_jsonb(t)`)}`,
  };
}

/** The contests whose row without a seat stays beside a named seat other than a short term. */
export async function countSeatlessKept(tx: Tx, bundleId: string): Promise<number> {
  // index: results_source_key_key
  const [row] = await tx.execute<{ n: number }>(
    sql`with ${seatedContests(bundleId)}
        select count(*)::int as n from results r
        where r.source_key in (select t.contest from seated t where not t.short_term)`,
    'objects',
  );
  return row?.n ?? 0;
}
