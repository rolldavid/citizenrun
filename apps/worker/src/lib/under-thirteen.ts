import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The one test of an under-13 finding on an account (D-492), whose deletion keeps nothing for an
// open report. J-reports.sla reads it to restart a lost deletion and OPS-restore-reconcile to
// queue one, so neither depends on the queue's own rows.

/**
 * True when the user row `u` was found to be under 13: by a store signal, on the row itself, or by
 * an admin, in the target of the suspension's audit row. The suspension reason `under_18` alone is
 * not enough: a 13 to 17 year old has it too, and their reported content is kept.
 */
export function isUnderThirteen(): SQL {
  // index: admin_actions_target
  return sql`(u.under_13
    or (u.suspended_reason is not distinct from 'under_18'
      and exists (select 1 from admin_actions a
        where a.target ->> 'type' = 'user' and a.target ->> 'id' = u.id::text
          and a.action = 'user.suspend'
          and a.target ->> 'under_13' = 'true')))`;
}
