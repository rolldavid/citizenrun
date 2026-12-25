import { hiddenAlertIds, listedNotificationSql } from '@citizenrun/db';
import type { AlertSwitches, Db, Tx } from '@citizenrun/db';
import { uuidFloor } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

// L-notification-groups: a group is the rows of one user that share
// coalesce(group_key, 'id:' || id) and one UTC day of their id's time. A row Activity does not list
// (listedNotificationSql; a vote or a total that is not shown now) is left out of the group, so the
// head of a group is always a row it can show. Days come from the id, never from created_at: the id
// carries the application's clock, created_at the database's.

export const NOTIFICATIONS_WINDOW_DAYS = 7; // L-notification-groups
export const NOTIFICATIONS_MAX_WINDOWS = 26; // L-notification-groups: 182 days, past the 180-day retention
export const PINNED_MAX = 5; // NotificationsPage.pinned

/**
 * The cursor of the Activity list: the head id and the UTC day of the last group returned. A day
 * whose window would start before 1970, which no version 7 id can name, is not a cursor.
 */
export const NotificationsCursorSchema = z
  .object({
    h: z.uuid(),
    d: z.iso
      .date()
      .refine((day) => midnightOf(day) >= (NOTIFICATIONS_WINDOW_DAYS - 1) * DAY_MS, 'too early'),
  })
  .strict();

export type GroupDescriptor = {
  groupKey: string;
  day: string;
  headId: string;
  count: number;
  read: boolean;
};

const DAY_MS = 86_400_000;
// The first 48 bits of a version 7 uuid: 12 hex digits.
const TIME_HEX_DIGITS = 12;

/** The version 7 uuid's millisecond time. */
export function uuidV7Time(id: string): Date {
  return new Date(Number.parseInt(id.replaceAll('-', '').slice(0, TIME_HEX_DIGITS), 16));
}

/** The UTC date, `YYYY-MM-DD`, of an instant. */
function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

function midnightOf(day: string): number {
  return Date.parse(`${day}T00:00:00.000Z`);
}

/** The UTC day of a row by its id's time. */
export function utcDayOfId(id: string): string {
  return utcDate(uuidV7Time(id));
}

/** The uuid floors of a UTC day's midnight and of the next midnight. */
export function dayFloors(day: string): { lo: string; hi: string } {
  const start = midnightOf(day);
  return { lo: uuidFloor(new Date(start)), hi: uuidFloor(new Date(start + DAY_MS)) };
}

type GroupDbRow = { gk: string; dayIdx: number; headId: string; n: number; read: boolean };

/** The viewer's vote and money rows from `lo` to `hi` that show nothing now. */
async function hiddenAlertsBetween(
  db: Db | Tx,
  viewerId: string,
  range: { lo: string | undefined; hi: string | undefined },
  switches: AlertSwitches,
): Promise<string[]> {
  // index: notifications_user
  const rows = await db.execute<{ id: string; type: string; target: unknown }>(
    sql`select id, type, target from notifications
        where user_id = ${viewerId}::uuid and id >= ${range.lo}::uuid and id < ${range.hi}::uuid
          and type in ('new_vote', 'new_money')`,
    'objects',
  );
  return hiddenAlertIds(db, rows, switches);
}

/** The groups of one 7-day window whose first day starts at `firstDayMs`, newest head first. */
async function windowGroups(
  db: Db | Tx,
  viewerId: string,
  firstDayMs: number,
  cursorHead: string | null,
  take: number,
  switches: AlertSwitches,
): Promise<GroupDescriptor[]> {
  const f = Array.from({ length: NOTIFICATIONS_WINDOW_DAYS + 1 }, (_, index) =>
    uuidFloor(new Date(firstDayMs + index * DAY_MS)),
  );
  const at = (index: number) => sql`${f[index]}::uuid`;
  // uuid has no max(); the canonical text form under the C collation sorts as the uuid does.
  const head = sql`max(n.id::text collate "C")::uuid`;
  const hidden = await hiddenAlertsBetween(
    db,
    viewerId,
    { lo: f[0], hi: f[NOTIFICATIONS_WINDOW_DAYS] },
    switches,
  );
  // index: notifications_user
  const rows = await db.execute<GroupDbRow>(
    sql`select coalesce(n.group_key, 'id:' || n.id::text) as gk,
               case when n.id >= ${at(6)} then 6 when n.id >= ${at(5)} then 5
                    when n.id >= ${at(4)} then 4 when n.id >= ${at(3)} then 3
                    when n.id >= ${at(2)} then 2 when n.id >= ${at(1)} then 1 else 0 end as "dayIdx",
               ${head} as "headId",
               count(*)::int as n,
               bool_and(n.read_at is not null) as read
        from notifications n
        where n.user_id = ${viewerId}::uuid
          and n.id >= ${at(0)} and n.id < ${at(7)}
          and not (n.pinned and n.read_at is null)
          and n.id <> all(${sql.param(hidden)}::uuid[])
          and ${listedNotificationSql(viewerId)}
        group by 1, 2
        ${cursorHead === null ? sql`` : sql`having ${head} < ${cursorHead}::uuid`}
        order by "headId" desc
        limit ${take}`,
    'objects',
  );
  return rows.map((row) => ({
    groupKey: row.gk,
    day: utcDate(new Date(firstDayMs + row.dayIdx * DAY_MS)),
    headId: row.headId,
    count: row.n,
    read: row.read,
  }));
}

/** Whether the viewer has a listed row older than the uuid floor `floor`. */
async function hasOlderRow(db: Db | Tx, viewerId: string, floor: string): Promise<boolean> {
  // index: notifications_user
  const rows = await db.execute<{ one: number }>(
    sql`select 1 as one from notifications
        where user_id = ${viewerId}::uuid and id < ${floor}::uuid and type <> 'admin_alert'
        limit 1`,
    'objects',
  );
  return rows.length > 0;
}

/** One page of groups, newest head first, and whether more exist. */
export async function selectGroupPage(
  db: Db | Tx,
  viewerId: string,
  cursor: { h: string; d: string } | null,
  limit: number,
  now: Date,
  switches: AlertSwitches,
): Promise<{ groups: GroupDescriptor[]; hasMore: boolean }> {
  const found: GroupDescriptor[] = [];
  // The window is the 7 UTC days ending at the cursor's day (first page: today).
  let lastDayMs = midnightOf(cursor?.d ?? utcDate(now));
  for (let window = 0; window < NOTIFICATIONS_MAX_WINDOWS; window += 1) {
    const firstDayMs = lastDayMs - (NOTIFICATIONS_WINDOW_DAYS - 1) * DAY_MS;
    found.push(
      ...(await windowGroups(
        db,
        viewerId,
        firstDayMs,
        cursor?.h ?? null,
        limit + 1 - found.length,
        switches,
      )),
    );
    if (found.length > limit) {
      break;
    }
    if (!(await hasOlderRow(db, viewerId, uuidFloor(new Date(firstDayMs))))) {
      break;
    }
    lastDayMs = firstDayMs - DAY_MS;
  }
  return { groups: found.slice(0, limit), hasMore: found.length > limit };
}

/**
 * The unread pinned rows, those of a changed deadline and of the end of a government first and then
 * the others, newest first within each, at most PINNED_MAX, each its own group.
 */
export async function selectPinned(db: Db | Tx, viewerId: string): Promise<GroupDescriptor[]> {
  // index: notifications_unread
  const rows = await db.execute<{ id: string }>(
    sql`select n.id from notifications n
        where n.user_id = ${viewerId}::uuid and n.pinned and n.read_at is null
          and ${listedNotificationSql(viewerId)}
        order by (n.type in ('deadline_changed', 'government_ends')) desc, n.id desc
        limit ${PINNED_MAX}`,
    'objects',
  );
  return rows.map((row) => ({
    groupKey: `id:${row.id}`,
    day: utcDayOfId(row.id),
    headId: row.id,
    count: 1,
    read: false,
  }));
}
