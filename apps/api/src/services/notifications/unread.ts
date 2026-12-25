import { hiddenAlertIds, listedNotificationSql } from '@citizenrun/db';
import type { AlertSwitches, Db, Tx } from '@citizenrun/db';
import { UNREAD_NOTIFICATIONS_CAP } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// E-ME-01 step 4 and E-NOTIF-02 step 3 (D-435). A row Activity never lists is never counted, as an
// admin_alert row is not (D-801): otherwise the badge would hold a row nobody can open to read.
// The row test is the list's own (listedNotificationSql); a vote's or a total's row is counted
// while the alert reads show it (hiddenAlertIds), as the list shows it.

/**
 * Rows of the user with read_at null that Activity lists, counted up to UNREAD_NOTIFICATIONS_CAP.
 * In a transaction, `switches` is what `readAhead` read before it opened.
 */
export async function countUnreadNotifications(
  db: Db | Tx,
  userId: string,
  switches: AlertSwitches,
): Promise<number> {
  const listed = listedNotificationSql(userId);
  // index: notifications_unread
  const rows = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from (
          select 1 from notifications n
          where n.user_id = ${userId}::uuid and n.read_at is null
            and n.type not in ('new_vote', 'new_money') and ${listed}
          limit ${UNREAD_NOTIFICATIONS_CAP}
        ) t`,
    'objects',
  );
  // index: notifications_unread
  const alerts = await db.execute<{ id: string; type: string; target: unknown }>(
    sql`select n.id, n.type, n.target from notifications n
        where n.user_id = ${userId}::uuid and n.read_at is null
          and n.type in ('new_vote', 'new_money') and ${listed}
        limit ${UNREAD_NOTIFICATIONS_CAP}`,
    'objects',
  );
  const hidden = await hiddenAlertIds(db, alerts, switches);
  return Math.min((rows[0]?.n ?? 0) + alerts.length - hidden.length, UNREAD_NOTIFICATIONS_CAP);
}
