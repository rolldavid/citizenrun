import {
  OLDER_APP,
  REMINDER_MAY_HIDE,
  hiddenAlertIds,
  hiddenReminderIds,
  listedNotificationSql,
  listedTypeSql,
} from '@citizenrun/db';
import type { AlertSwitches, Db, NoticeReader, Tx } from '@citizenrun/db';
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
/** A window holds more days than NOTIFICATIONS_WINDOW_DAYS while they hold fewer rows than this. */
const WINDOW_ROWS = 200;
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

/** Whole UTC days, by the midnights in milliseconds of the first and of the last. */
type DayRange = { firstMs: number; lastMs: number };

/** The uuid floors of the midnights of `days` and of the midnight after them, oldest first. */
function floorsOf(days: DayRange): string[] {
  const count = (days.lastMs - days.firstMs) / DAY_MS + 1;
  return Array.from({ length: count + 1 }, (_, index) =>
    uuidFloor(new Date(days.firstMs + index * DAY_MS)),
  );
}

/** The viewer's vote and money rows and reminders from `lo` to `hi` that show nothing now. */
async function hiddenBetween(
  db: Db | Tx,
  viewerId: string,
  range: { lo: string | undefined; hi: string | undefined },
  switches: AlertSwitches,
  reminders: () => Promise<readonly string[]>,
): Promise<string[]> {
  // index: notifications_user
  const rows = await db.execute<{ id: string; type: string; target: unknown }>(
    sql`select n.id, n.type, n.target from notifications n
        where n.user_id = ${viewerId}::uuid and n.id >= ${range.lo}::uuid and n.id < ${range.hi}::uuid
          and (n.type in ('new_vote', 'new_money') or (${REMINDER_MAY_HIDE}))`,
    'objects',
  );
  const alerts = rows.filter(({ type }) => type !== 'deadline_reminder');
  const hidden = await hiddenAlertIds(db, alerts, switches);
  return alerts.length === rows.length ? hidden : [...hidden, ...(await reminders())];
}

/** The groups of the days of `window`, newest head first. */
async function windowGroups(
  db: Db | Tx,
  viewerId: string,
  window: DayRange,
  cursorHead: string | null,
  take: number,
  switches: AlertSwitches,
  reader: NoticeReader,
  /** The viewer's reminders that show nothing now; read where the window holds one that may. */
  reminders: () => Promise<readonly string[]>,
): Promise<GroupDescriptor[]> {
  const floors = floorsOf(window);
  const lo = floors[0];
  const hi = floors.at(-1);
  // uuid has no max(); the canonical text form under the C collation sorts as the uuid does.
  const head = sql`max(n.id::text collate "C")::uuid`;
  const hidden = await hiddenBetween(db, viewerId, { lo, hi }, switches, reminders);
  // index: notifications_user. width_bucket answers 1 from the first floor on, 2 from the second.
  const rows = await db.execute<GroupDbRow>(
    sql`select coalesce(n.group_key, 'id:' || n.id::text) as gk,
               width_bucket(n.id, ${sql.param(floors)}::uuid[]) - 1 as "dayIdx",
               ${head} as "headId",
               count(*)::int as n,
               bool_and(n.read_at is not null) as read
        from notifications n
        where n.user_id = ${viewerId}::uuid
          and n.id >= ${lo}::uuid and n.id < ${hi}::uuid
          and not (n.pinned and n.read_at is null)
          and n.id <> all(${sql.param(hidden)}::uuid[])
          and ${listedNotificationSql(viewerId, reader)}
        group by 1, 2
        ${cursorHead === null ? sql`` : sql`having ${head} < ${cursorHead}::uuid`}
        order by "headId" desc
        limit ${take}`,
    'objects',
  );
  return rows.map((row) => ({
    groupKey: row.gk,
    day: utcDate(new Date(window.firstMs + row.dayIdx * DAY_MS)),
    headId: row.headId,
    count: row.n,
    read: row.read,
  }));
}

/**
 * The next days to read of `range`, null when none of them holds a row a group could have: from the
 * day of the newest such row back over NOTIFICATIONS_WINDOW_DAYS, or further while the days hold
 * fewer than WINDOW_ROWS. Only the cheap tests are made here; what else hides a row is the window's.
 */
async function nextWindow(
  db: Db | Tx,
  viewerId: string,
  range: DayRange,
  cursorHead: string | null,
  reader: NoticeReader,
): Promise<DayRange | null> {
  // index: notifications_user
  const rows = await db.execute<{ id: string }>(
    sql`select id from notifications
        where user_id = ${viewerId}::uuid
          and id >= ${uuidFloor(new Date(range.firstMs))}::uuid
          and id < ${uuidFloor(new Date(range.lastMs + DAY_MS))}::uuid
          ${cursorHead === null ? sql`` : sql`and id < ${cursorHead}::uuid`}
          and ${listedTypeSql(sql`type`, reader)} and not (pinned and read_at is null)
        order by id desc
        limit ${WINDOW_ROWS}`,
    'objects',
  );
  const newest = rows[0];
  const oldest = rows.at(-1);
  if (newest === undefined || oldest === undefined) {
    return null;
  }
  const lastMs = midnightOf(utcDayOfId(newest.id));
  const firstMs =
    rows.length < WINDOW_ROWS
      ? range.firstMs
      : Math.min(
          // The day the read stopped in may hold any number more: it is left to the next window.
          midnightOf(utcDayOfId(oldest.id)) + DAY_MS,
          lastMs - (NOTIFICATIONS_WINDOW_DAYS - 1) * DAY_MS,
        );
  return { firstMs: Math.max(firstMs, range.firstMs), lastMs };
}

/** One page of the groups `reader` can draw, newest head first, and whether more exist. */
export async function selectGroupPage(
  db: Db | Tx,
  viewerId: string,
  cursor: { h: string; d: string } | null,
  limit: number,
  now: Date,
  switches: AlertSwitches,
  reader: NoticeReader = OLDER_APP,
): Promise<{ groups: GroupDescriptor[]; hasMore: boolean }> {
  const found: GroupDescriptor[] = [];
  const cursorHead = cursor?.h ?? null;
  let hiddenReminders: Promise<readonly string[]> | null = null;
  const reminders = (): Promise<readonly string[]> =>
    (hiddenReminders ??= hiddenReminderIds(db, viewerId, reader, now));
  // The days of the page end at the cursor's day (first page: today).
  const lastMs = midnightOf(cursor?.d ?? utcDate(now));
  const daysBack = NOTIFICATIONS_MAX_WINDOWS * NOTIFICATIONS_WINDOW_DAYS - 1;
  // No version 7 id is of a day before 1970.
  let left: DayRange = { firstMs: Math.max(lastMs - daysBack * DAY_MS, 0), lastMs };
  while (found.length <= limit && left.firstMs <= left.lastMs) {
    const window = await nextWindow(db, viewerId, left, cursorHead, reader);
    if (window === null) {
      break;
    }
    found.push(
      ...(await windowGroups(
        db,
        viewerId,
        window,
        cursorHead,
        limit + 1 - found.length,
        switches,
        reader,
        reminders,
      )),
    );
    left = { firstMs: left.firstMs, lastMs: window.firstMs - DAY_MS };
  }
  return { groups: found.slice(0, limit), hasMore: found.length > limit };
}

/**
 * The unread pinned rows, those of a changed deadline and of the end of a government first and then
 * the others, newest first within each, at most PINNED_MAX, each its own group.
 */
export async function selectPinned(
  db: Db | Tx,
  viewerId: string,
  reader: NoticeReader = OLDER_APP,
): Promise<GroupDescriptor[]> {
  // index: notifications_unread
  const rows = await db.execute<{ id: string }>(
    sql`select n.id from notifications n
        where n.user_id = ${viewerId}::uuid and n.pinned and n.read_at is null
          and ${listedNotificationSql(viewerId, reader)}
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
