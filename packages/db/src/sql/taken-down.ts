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
