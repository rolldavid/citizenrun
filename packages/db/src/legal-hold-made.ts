import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/**
 * SQL: the legal hold asked for at `at` as `holdId`, on the target of this `type` and `id` (all texts but
 * the time), was made: that one, or one asked for again after it. One that has ended since counts too.
 */
export function legalHoldMade(asked: { holdId: SQL; type: SQL; id: SQL; at: SQL }): SQL {
  // index: legal_holds_pkey, legal_holds_target
  return sql`(exists (select 1 from legal_holds h where h.id::text = ${asked.holdId})
    or exists (select 1 from legal_holds h
      where h.target_type = ${asked.type} and h.target_id::text = ${asked.id}
        and h.created_at >= ${asked.at}))`;
}
