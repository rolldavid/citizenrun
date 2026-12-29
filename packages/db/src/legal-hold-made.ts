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

/**
 * SQL: a query of the id, as text, of each target of a legal hold that is asked for and not made. The
 * job of one may be waiting, running or failed for good; the queue forgets a failed one after a day,
 * and the request of the admin stays.
 */
export function unmadeLegalHoldTargets(): SQL {
  // The queue holds a few of these jobs and the log a few of these requests; the log is read whole, by
  // jobs alone. index: none
  return sql`select j.data ->> 'targetId' as id from pgboss.job j
      where j.name = 'legal.hold' and j.state <> 'completed'
        and (j.state in ('created', 'retry', 'active') or not ${legalHoldMade({
          holdId: sql`j.data ->> 'holdId'`,
          type: sql`j.data ->> 'targetType'`,
          id: sql`j.data ->> 'targetId'`,
          at: sql`j.created_on`,
        })})
    union
    select a.target ->> 'id' from admin_actions a
      where a.action = 'legal_hold.request' and not ${legalHoldMade({
        holdId: sql`a.target ->> 'hold_id'`,
        type: sql`a.target ->> 'type'`,
        id: sql`a.target ->> 'id'`,
        at: sql`a.created_at`,
      })}`;
}
