import type { Db, Tx } from '@citizenrun/db';
import { UNREAD_NOTIFICATIONS_CAP } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// E-ME-01 step 4 and E-NOTIF-02 step 3 (D-435). An admin_alert row is never listed in Activity, so
// it is never counted (D-801).

/** Rows of the user with read_at null, counted up to UNREAD_NOTIFICATIONS_CAP. */
export async function countUnreadNotifications(db: Db | Tx, userId: string): Promise<number> {
  // index: notifications_unread
  const rows = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from (
          select 1 from notifications
          where user_id = ${userId}::uuid and read_at is null and type <> 'admin_alert'
          limit ${UNREAD_NOTIFICATIONS_CAP}
        ) t`,
    'objects',
  );
  return rows[0]?.n ?? 0;
}
