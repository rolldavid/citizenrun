import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/**
 * SQL: true when a whole-row takedown keeps the person `<personId>` out (T-suppressions, D-1124).
 * Unlike one retired for another reason they have no page, and no list, count or name shows them. A
 * claimed page stays until its claim is settled. The few takedowns are read once per statement.
 */
export function personTakenDown(personId: SQL): SQL {
  // index: suppressions_target_key; people_source_key_key
  return sql`(${personId} in (
    select td.id from suppressions sx join people td on td.source_key = sx.target_key
    where sx.target_table = 'people' and sx.field = '*' and td.claimed_by is null))`;
}

/**
 * SQL: the id of the person whose page stands for `<personId>`: the same one, or the last of those it was
 * joined to. Null when the chain has no end within ten steps (T-people).
 */
export function standingPerson(personId: SQL): SQL {
  // index: people_pkey
  return sql`(with recursive st (id, merged_into, hops) as (
      select sp.id, sp.merged_into, 0 from people sp where sp.id = ${personId}
      union all
      select sp.id, sp.merged_into, st.hops + 1 from st join people sp on sp.id = st.merged_into
      where st.hops < 10)
    select st.id from st where st.merged_into is null)`;
}
