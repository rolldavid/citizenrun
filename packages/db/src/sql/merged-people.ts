import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

/** How many joins of records are followed from a person, in each direction. */
const MAX_MERGE_HOPS = 5; // L-person-resolve

/**
 * The ids each person is or was known by: the record that remains and every one joined to it. A follow
 * keeps the id it was made with, so the followers of a person are those of all of them. A pair that was
 * parted again does not count.
 */
export async function readMergedPeople(
  db: Db | Tx,
  personIds: readonly string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (personIds.length === 0) {
    return out;
  }
  // index: people_pkey, person_merges_to
  const rows = await db.execute<{ wanted: string; id: string }>(
    sql`with recursive up (wanted, id, merged_into, hops) as (
          select w.id, p.id, p.merged_into, 0
          from unnest(${sql.param([...new Set(personIds)])}::uuid[]) as w (id)
          join people p on p.id = w.id
          union all
          select u.wanted, p.id, p.merged_into, u.hops + 1
          from up u join people p on p.id = u.merged_into
          where u.hops < ${MAX_MERGE_HOPS}::int
        ), family (wanted, id, hops) as (
          select u.wanted, u.id, 0 from up u
          union
          select f.wanted, pm.from_person_id, f.hops + 1
          from family f
          join person_merges pm on pm.to_person_id = f.id and pm.kind = 'merge'
          join people joined on joined.id = pm.from_person_id and joined.merged_into = f.id
          where f.hops < ${MAX_MERGE_HOPS}::int
        )
        select distinct f.wanted, f.id from family f order by f.wanted, f.id`,
    'objects',
  );
  for (const row of rows) {
    out.set(row.wanted, [...(out.get(row.wanted) ?? []), row.id]);
  }
  return out;
}
