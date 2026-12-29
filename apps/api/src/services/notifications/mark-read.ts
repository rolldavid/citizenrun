import { OLDER_APP, emitEvent } from '@citizenrun/db';
import type { AlertSwitches, Db, NoticeReader, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { dayFloors, utcDayOfId } from './groups.ts';
import { countUnreadNotifications } from './unread.ts';

// E-NOTIF-02: marks the viewer's rows read, by id or by group, and answers the unread count.

type GroupRowDb = { id: string; groupKey: string | null };

/** Marks read the unread rows `n` of the viewer that `where` names, locked oldest first. */
async function markRows(tx: Tx, viewerId: string, now: Date, from: SQL, where: SQL): Promise<void> {
  // Two devices that mark the same rows lock them in one order, so neither waits for the other in turn.
  // index: notifications_unread, notifications_pkey
  await tx.execute(
    sql`with named as materialized (
          select n.id from notifications n ${from}
          where n.user_id = ${viewerId}::uuid and n.read_at is null and ${where}
          order by n.id
          for update of n
        )
        update notifications set read_at = ${now} from named where notifications.id = named.id`,
  );
}

/**
 * In one transaction: `upTo` marks every unread row of the viewer with an id up to it; `ids` marks
 * the rows of each named row's group on that row's UTC day, up to the newest named row of the group
 * and day, all groups in one statement: a row that joined the group after the list was read stays
 * unread. Ids that are not the viewer's rows are ignored. Sends `notification` to the viewer's
 * sockets on commit, whether or not a row changed (E-14). Answers the unread count after the update
 * (D-435); `switches` is what `readAhead` read.
 */
export async function markNotificationsRead(
  db: Db,
  viewerId: string,
  body: { upTo: string } | { ids: string[] },
  now: Date,
  switches: AlertSwitches,
  reader: NoticeReader = OLDER_APP,
): Promise<{ unread: number }> {
  return db.transaction(async (tx) => {
    if ('upTo' in body) {
      await markRows(tx, viewerId, now, sql``, sql`n.id <= ${body.upTo}::uuid`);
    } else {
      // index: notifications_pkey
      const rows = await tx.execute<GroupRowDb>(
        sql`select id, group_key as "groupKey" from notifications
            where user_id = ${viewerId}::uuid and id = any(${sql.param(body.ids)}::uuid[])`,
        'objects',
      );
      // Each distinct group of a named row, from the start of that row's UTC day to the newest named.
      const groups = new Map<string, { gk: string; lo: string; upTo: string }>();
      for (const { id, groupKey } of rows) {
        const gk = groupKey ?? `id:${id}`;
        const { lo } = dayFloors(utcDayOfId(id));
        const known = groups.get(`${gk}|${lo}`);
        // The canonical text of a uuid sorts as the uuid does.
        groups.set(`${gk}|${lo}`, { gk, lo, upTo: known && known.upTo > id ? known.upTo : id });
      }
      if (groups.size > 0) {
        const named = [...groups.values()];
        await markRows(
          tx,
          viewerId,
          now,
          sql`join unnest(${sql.param(named.map((group) => group.gk))}::text[],
                          ${sql.param(named.map((group) => group.lo))}::uuid[],
                          ${sql.param(named.map((group) => group.upTo))}::uuid[]) as g(gk, lo, up_to)
                on coalesce(n.group_key, 'id:' || n.id::text) = g.gk`,
          sql`n.id >= g.lo and n.id <= g.up_to`,
        );
      }
    }
    await emitEvent(tx, { u: viewerId, t: 'notification' });
    return { unread: await countUnreadNotifications(tx, viewerId, switches, now, reader) };
  });
}
