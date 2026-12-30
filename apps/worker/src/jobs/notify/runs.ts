import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

/** A run of the recipient's for an office, open or ended. */
export type Run = {
  id: string;
  officeId: string;
  open: boolean;
  isPublic: boolean;
  nameInAlerts: boolean;
  ballotLine: string | null;
};

// The recipient's runs for the offices, open and ended, the newest first; index declarations_user.
export async function loadRuns(
  db: Db,
  recipientId: string,
  officeIds: readonly string[],
): Promise<Run[]> {
  if (officeIds.length === 0) {
    return [];
  }
  return db.execute<Run>(
    sql`select id, office_id as "officeId", ended_at is null as open, is_public as "isPublic",
               name_in_alerts as "nameInAlerts", ballot_line as "ballotLine"
        from declarations
        where user_id = ${recipientId}::uuid and office_id = any(${sql.param(officeIds)}::uuid[])
        order by created_at desc, id desc`,
    'objects',
  );
}

/**
 * The run that decides whether an office is named: the open one, else the newest ended one, whose privacy
 * outlasts it (D-1172). `runs` is in the order of loadRuns.
 */
export function rulingRun(runs: readonly Run[], officeId: string): Run | null {
  // At most one run for an office is open (declarations_one_open).
  const own = runs.filter((run) => run.officeId === officeId);
  return own.find((run) => run.open) ?? own[0] ?? null;
}
