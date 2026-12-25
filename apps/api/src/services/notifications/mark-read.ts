import { emitEvent } from '@citizenrun/db';
import type { AlertSwitches, Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { dayFloors, utcDayOfId } from './groups.ts';
import { countUnreadNotifications } from './unread.ts';

// E-NOTIF-02: marks the viewer's rows read, by id or by group, and answers the unread count.

type GroupRowDb = { id: string; groupKey: string | null };

/**
 * In one transaction: `upTo` marks every unread row of the viewer with an id up to it; `ids` marks
 * every row of each named row's group on that row's UTC day. Ids that are not the viewer's rows are
 * ignored. Sends `notification` to the viewer's sockets on commit, whether or not a row changed
 * (E-14). Answers the unread count after the update (D-435); `switches` is what `readAhead` read.
 */
export async function markNotificationsRead(
  db: Db,
  viewerId: string,
  body: { upTo: string } | { ids: string[] },
  now: Date,
  switches: AlertSwitches,
): Promise<{ unread: number }> {
  return db.transaction(async (tx) => {
    if ('upTo' in body) {
      // index: notifications_unread
      await tx.execute(
        sql`update notifications set read_at = ${now}
            where user_id = ${viewerId}::uuid and read_at is null and id <= ${body.upTo}::uuid`,
      );
    } else {
      // index: notifications_pkey
      const rows = await tx.execute<GroupRowDb>(
        sql`select id, group_key as "groupKey" from notifications
            where user_id = ${viewerId}::uuid and id = any(${sql.param(body.ids)}::uuid[])`,
        'objects',
      );
      // Each distinct group of a named row, on that row's UTC day.
      const groups = new Map<string, { gk: string; lo: string; hi: string }>();
      for (const row of rows) {
        const gk = row.groupKey ?? `id:${row.id}`;
        const { lo, hi } = dayFloors(utcDayOfId(row.id));
        groups.set(`${gk}|${lo}`, { gk, lo, hi });
      }
      for (const group of groups.values()) {
        // index: notifications_unread
        await tx.execute(
          sql`update notifications set read_at = ${now}
              where user_id = ${viewerId}::uuid and read_at is null
                and coalesce(group_key, 'id:' || id::text) = ${group.gk}
                and id >= ${group.lo}::uuid and id < ${group.hi}::uuid`,
        );
      }
    }
    await emitEvent(tx, { u: viewerId, t: 'notification' });
    return { unread: await countUnreadNotifications(tx, viewerId, switches) };
  });
}
