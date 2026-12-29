import { OLDER_APP, alertTypesOn, hiddenAlertIds, listedNotificationSql } from '@citizenrun/db';
import type { AlertSwitches, Db, NoticeReader, Tx } from '@citizenrun/db';
import { UNREAD_NOTIFICATIONS_CAP } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// E-ME-01 step 4 and E-NOTIF-02 step 3 (D-435). A row Activity never lists is never counted, as an
// admin_alert row is not (D-801): otherwise the badge would hold a row nobody can open to read.
// The row test is the list's own (listedNotificationSql); a vote's or a total's row is counted
// while the alert reads show it (hiddenAlertIds), as the list shows it.

type AlertDbRow = { id: string; type: string; target: unknown };

/** The vote and money rows one step reads. */
const ALERT_STEP = UNREAD_NOTIFICATIONS_CAP;

/**
 * Rows of the user with read_at null that Activity lists for `reader`, counted up to
 * UNREAD_NOTIFICATIONS_CAP. The vote and money rows are read newest first, ALERT_STEP at a time,
 * past those that are hidden, until the cap is reached or none is left; when the other rows reach
 * it, none of them is read. In a transaction, `switches` is what `readAhead` read before it opened.
 */
export async function countUnreadNotifications(
  db: Db | Tx,
  userId: string,
  switches: AlertSwitches,
  reader: NoticeReader = OLDER_APP,
): Promise<number> {
  const listed = listedNotificationSql(userId, reader);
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
  let shown = rows[0]?.n ?? 0;
  const types = await alertTypesOn(switches);
  let before: string | null = null;
  let more = types.length > 0;
  while (more && shown < UNREAD_NOTIFICATIONS_CAP) {
    // index: notifications_unread
    const alerts: AlertDbRow[] = await db.execute<AlertDbRow>(
      sql`select n.id, n.type, n.target from notifications n
          where n.user_id = ${userId}::uuid and n.read_at is null
            and n.type = any(${sql.param(types)}::text[])
            ${before === null ? sql`` : sql`and n.id < ${before}::uuid`} and ${listed}
          order by n.id desc
          limit ${ALERT_STEP}`,
      'objects',
    );
    shown += alerts.length - (await hiddenAlertIds(db, alerts, switches)).length;
    before = alerts.at(-1)?.id ?? null;
    more = alerts.length === ALERT_STEP;
  }
  return Math.min(shown, UNREAD_NOTIFICATIONS_CAP);
}
