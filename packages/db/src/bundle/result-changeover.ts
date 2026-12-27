import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { partOfBoardSeatSql, seatOfResultKeySql } from '../sql/result-seat.ts';

// PIPE-loader, the change-over of a contest's key (T-results). A contest on file under a key of four
// parts can come back under keys that name its seats. The two are one contest told twice, and the row
// without a seat gives way. But a board can also vote on its full terms in a contest without a name
// beside one for a short term, and then both rows are true. The candidates tell the two apart: the row
// without a seat gives way only where each of its candidates stands in a contest of a named seat. One
// person can stand for a full and a short term on one day, so the votes must be the same too, unless the
// name is plainly a part of the board: a term cut short has many names, and one nobody foresaw must not
// take a true row away. A certified row gives way only to certified ones. What cannot be told stays, and
// is counted.

/** The contests of the bundle that name a seat, each with the key of four parts it would have without. */
function seatedContests(bundleId: string): SQL {
  const seat = seatOfResultKeySql(sql`s.source_key`);
  // index: bundle_rows_key
  return sql`seated as materialized (
    select array_to_string((string_to_array(s.source_key, '|'))[1:4], '|') as contest,
           ${seat} ~ '(^|-)short-term$' as short_term,
           not ${partOfBoardSeatSql(seat)} as by_votes,
           (s.data ->> 'certified')::boolean as certified,
           s.data
    from staging.bundle_rows s
    where s.bundle_id = ${bundleId}::uuid and s.file = 'results' and ${seat} is not null)`;
}

/** The candidates in a result's values as JSON; none for a row that names nobody. */
function candidatesOf(data: SQL): SQL {
  return sql`case when jsonb_typeof(${data} -> 'candidates') = 'array' then ${data} -> 'candidates' else '[]' end`;
}

/**
 * The CTEs that end in `told`: the keys of the rows of `seatless` (key, data) that the contests of
 * `seated` tell. Both sides are joined on the contest, so a load of many is no slower for each of them.
 */
function toldBySeats(seatless: SQL): SQL {
  const ballot = (from: SQL): SQL =>
    sql`select r.*, os_name_key(c ->> 'name', null) as name, c -> 'votes' as votes
        from ${from} r cross join lateral jsonb_array_elements(${candidatesOf(sql`r.data`)}) c`;
  const counts = (data: SQL): SQL =>
    sql`(${data} ->> 'total_votes', ${data} ->> 'yes_votes', ${data} ->> 'no_votes')`;
  return sql`seatless as materialized (${seatless}),
    told as materialized (
      select r.key
      from (${ballot(sql`seatless`)}) r
      left join (${ballot(sql`seated`)}) e
        on e.contest = r.key and e.name = r.name
           and (e.certified or not (r.data ->> 'certified')::boolean)
           and (not e.by_votes or e.votes = r.votes)
      group by r.key
      having bool_and(e.contest is not null)
      union
      select r.key
      from seatless r
      join seated e on e.contest = r.key and (e.certified or not (r.data ->> 'certified')::boolean)
      where jsonb_array_length(${candidatesOf(sql`r.data`)}) = 0
        and r.data ->> 'total_votes' is not null
        and ${counts(sql`e.data`)} is not distinct from ${counts(sql`r.data`)})`;
}

/** Leaves out of the staged results every row without a seat that rows of the same bundle tell by seat. */
export async function dropStagedSeatless(db: Db | Tx, bundleId: string): Promise<void> {
  // index: bundle_rows_key
  const staged = sql`select o.source_key as key, o.data
    from staging.bundle_rows o
    where o.bundle_id = ${bundleId}::uuid and o.file = 'results'
      and o.source_key in (select s.contest from seated s)`;
  await db.execute(
    sql`with ${seatedContests(bundleId)}, ${toldBySeats(staged)}
        delete from staging.bundle_rows o
        where o.bundle_id = ${bundleId}::uuid and o.file = 'results'
          and o.source_key in (select t.key from told t)`,
  );
}

/** The CTEs and the condition by which a live result `t` without a seat gives way to the bundle's rows. */
export function seatlessGivesWay(bundleId: string): { ctes: SQL; where: SQL } {
  // index: results_source_key_key; bundle_rows_key
  const live = sql`select l.source_key as key, to_jsonb(l) as data
    from results l
    where l.source_key in (select s.contest from seated s) and l.seat is null
      and not exists (select 1 from staging.bundle_rows o
                      where o.bundle_id = ${bundleId}::uuid and o.file = 'results'
                        and o.source_key = l.source_key)`;
  return {
    ctes: sql`${seatedContests(bundleId)}, ${toldBySeats(live)}`,
    where: sql`t.source_key in (select d.key from told d)`,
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
