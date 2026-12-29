import { notifications } from '@citizenrun/db';
import type { Db, NotificationRow, Tx } from '@citizenrun/db';
import {
  getTestDb,
  insertBlock,
  insertNotification,
  insertUser,
  itWithFeedOpen,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  NOTIFICATIONS_MAX_WINDOWS,
  PINNED_MAX,
  selectGroupPage,
  selectPinned,
  uuidV7Time,
} from './groups.ts';
import type { GroupDescriptor } from './groups.ts';
import { countUnreadNotifications } from './unread.ts';

// L-notification-groups at the query level (TEST-notify-grouping). The grouped rows are factory
// rows of type `follow` sharing a group_key: a type that is listed with the feed closed.
// No row here is a vote's or a total's, so no switch is asked.
const SWITCHES = { isOn: () => Promise.resolve(false) };
const NOW = new Date('2027-03-10T12:00:00.000Z');
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function at(daysAgo: number, hour = 10, minute = 0): Date {
  const midnight = Date.parse('2027-03-10T00:00:00.000Z') - daysAgo * DAY_MS;
  return new Date(midnight + hour * HOUR_MS + minute * MINUTE_MS);
}

async function notice(
  db: Db,
  userId: string,
  createdAt: Date,
  options: { groupKey?: string | null; actorId?: string | null; type?: 'follow' | 'like' } = {},
): Promise<NotificationRow> {
  return insertNotification(db, {
    userId,
    type: options.type ?? 'follow',
    target: null,
    groupKey: options.groupKey ?? null,
    actorId: options.actorId ?? null,
    createdAt,
  });
}

/** Pages through every group with `limit`, returning each page's groups. */
async function allPages(db: Db, userId: string, limit: number): Promise<GroupDescriptor[][]> {
  const pages: GroupDescriptor[][] = [];
  let cursor: { h: string; d: string } | null = null;
  for (;;) {
    const { groups, hasMore } = await selectGroupPage(db, userId, cursor, limit, NOW, SWITCHES);
    pages.push(groups);
    const last = groups.at(-1);
    if (!hasMore || last === undefined) {
      return pages;
    }
    cursor = { h: last.headId, d: last.day };
  }
}

describe('L-notification-groups', () => {
  it('three rows of one group in one day form one group', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const [a, b, c] = [await insertUser(db), await insertUser(db), await insertUser(db)];
    const groupKey = `follow:${newId()}`;
    await notice(db, viewer.id, at(1, 9), { groupKey, actorId: a.id });
    await notice(db, viewer.id, at(1, 10), { groupKey, actorId: b.id });
    const newest = await notice(db, viewer.id, at(1, 11), { groupKey, actorId: c.id });
    const { groups, hasMore } = await selectGroupPage(db, viewer.id, null, 20, NOW, SWITCHES);
    expect(hasMore).toBe(false);
    expect(groups).toEqual([
      { groupKey, day: '2027-03-09', headId: newest.id, count: 3, read: false },
    ]);
  });

  itWithFeedOpen('likes of one post form one group a day beside the follows', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const [a, b] = [await insertUser(db), await insertUser(db)];
    const likes = `like:${newId()}`;
    const follows = `follow:${viewer.id}`;
    const like = (createdAt: Date, actorId: string) =>
      notice(db, viewer.id, createdAt, { type: 'like', groupKey: likes, actorId });
    const older = await like(at(2, 23), a.id);
    await like(at(1, 9), a.id);
    const followed = await notice(db, viewer.id, at(1, 10), { groupKey: follows, actorId: a.id });
    const newest = await like(at(1, 11), b.id);
    const { groups } = await selectGroupPage(db, viewer.id, null, 20, NOW, SWITCHES);
    expect(groups).toEqual([
      { groupKey: likes, day: '2027-03-09', headId: newest.id, count: 2, read: false },
      { groupKey: follows, day: '2027-03-09', headId: followed.id, count: 1, read: false },
      { groupKey: likes, day: '2027-03-08', headId: older.id, count: 1, read: false },
    ]);
    expect(await countUnreadNotifications(db, viewer.id, SWITCHES, NOW)).toBe(4);
  });

  it('likes among the follows take no place on a page and are not counted', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const actor = await insertUser(db);
    const heads: string[] = [];
    for (let index = 0; index < 25; index += 1) {
      const day = Math.floor(index / 3);
      const actorId = actor.id;
      const groupKey = `follow:${newId()}`;
      heads.push((await notice(db, viewer.id, at(day, 8 + (index % 3)), { groupKey, actorId })).id);
      for (const minute of [10, 20]) {
        await notice(db, viewer.id, at(day, 8 + (index % 3), minute), {
          type: 'like',
          groupKey: `like:${newId()}`,
          actorId,
        });
      }
    }
    const pages = await allPages(db, viewer.id, 10);
    expect(pages.map((page) => page.length)).toEqual([10, 10, 5]);
    expect(pages.flat().map((group) => group.headId)).toEqual([...heads].sort().reverse());
    expect(await countUnreadNotifications(db, viewer.id, SWITCHES, NOW)).toBe(25);
  });

  it('the same group on two UTC days forms two groups', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const actor = await insertUser(db);
    const groupKey = `follow:${newId()}`;
    const late = await notice(db, viewer.id, at(2, 23, 59), { groupKey, actorId: actor.id });
    const early = await notice(db, viewer.id, at(1, 0, 1), { groupKey, actorId: actor.id });
    const { groups } = await selectGroupPage(db, viewer.id, null, 20, NOW, SWITCHES);
    expect(groups.map((group) => [group.day, group.headId, group.count])).toEqual([
      ['2027-03-09', early.id, 1],
      ['2027-03-08', late.id, 1],
    ]);
  });

  it("a suspended actor's rows leave the count, and a group with none left is absent", async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const active = await insertUser(db);
    const suspended = await insertUser(db, {
      status: 'suspended',
      suspendedAt: NOW,
      suspendedReason: 'other',
    });
    const mixed = `follow:${newId()}`;
    const onlySuspended = `follow:${newId()}`;
    const kept = await notice(db, viewer.id, at(1, 9), { groupKey: mixed, actorId: active.id });
    await notice(db, viewer.id, at(1, 10), { groupKey: mixed, actorId: suspended.id });
    await notice(db, viewer.id, at(1, 11), { groupKey: onlySuspended, actorId: suspended.id });
    const { groups } = await selectGroupPage(db, viewer.id, null, 20, NOW, SWITCHES);
    expect(groups).toEqual([
      { groupKey: mixed, day: '2027-03-09', headId: kept.id, count: 1, read: false },
    ]);
  });

  it('pages over 45 groups return 20, 20 and 5 with no group twice', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    // 45 groups over 12 days: four a day on 11 days and one on the twelfth.
    const heads: string[] = [];
    for (let index = 0; index < 45; index += 1) {
      const day = Math.floor(index / 4);
      const row = await notice(db, viewer.id, at(day, 8 + (index % 4)), {
        groupKey: `follow:${newId()}`,
      });
      heads.push(row.id);
    }
    const pages = await allPages(db, viewer.id, 20);
    expect(pages.map((page) => page.length)).toEqual([20, 20, 5]);
    const listed = pages.flat().map((group) => group.headId);
    expect(new Set(listed).size).toBe(45);
    // Newest head first, across the page boundaries.
    expect(listed).toEqual([...heads].sort().reverse());
    for (const group of pages.flat()) {
      expect(group.day).toBe(uuidV7Time(group.headId).toISOString().slice(0, 10));
    }
  });

  it('paging is stable while new rows arrive', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const actor = await insertUser(db);
    const keys: string[] = [];
    for (let index = 0; index < 30; index += 1) {
      const groupKey = `follow:${newId()}`;
      keys.push(groupKey);
      await notice(db, viewer.id, at(1 + Math.floor(index / 5), 8 + (index % 5)), {
        groupKey,
        actorId: actor.id,
      });
    }
    const first = await selectGroupPage(db, viewer.id, null, 10, NOW, SWITCHES);
    const last = first.groups.at(-1);
    if (last === undefined) {
      throw new Error('The first page is empty.');
    }
    const cursor = { h: last.headId, d: last.day };
    const before = await selectGroupPage(db, viewer.id, cursor, 10, NOW, SWITCHES);
    // New rows arrive: new groups today, and a new row of a group already on page 1.
    const fresh = await notice(db, viewer.id, at(0, 11), { groupKey: `follow:${newId()}` });
    await notice(db, viewer.id, at(0, 11, 30), { groupKey: keys[29] ?? null, actorId: actor.id });
    const after = await selectGroupPage(db, viewer.id, cursor, 10, NOW, SWITCHES);
    expect(after).toEqual(before);
    expect(after.groups.map((group) => group.headId)).not.toContain(fresh.id);
    const firstIds = new Set(first.groups.map((group) => group.headId));
    expect(after.groups.filter((group) => firstIds.has(group.headId))).toEqual([]);
  });

  it('older windows are reached', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const old = await notice(db, viewer.id, at(20));
    const page = await selectGroupPage(db, viewer.id, null, 20, NOW, SWITCHES);
    expect(page.groups.map((group) => group.headId)).toEqual([old.id]);
    expect(page.hasMore).toBe(false);

    // The 26 windows reach back 182 days; a row 183 days old is beyond them.
    const reached = await insertUser(db);
    const edge = await notice(db, reached.id, at(NOTIFICATIONS_MAX_WINDOWS * 7 - 1));
    expect(
      (await selectGroupPage(db, reached.id, null, 20, NOW, SWITCHES)).groups.map((g) => g.headId),
    ).toEqual([edge.id]);
    const beyond = await insertUser(db);
    await notice(db, beyond.id, at(183));
    expect(await selectGroupPage(db, beyond.id, null, 20, NOW, SWITCHES)).toEqual({
      groups: [],
      hasMore: false,
    });
  });

  it('unread pinned rows are listed apart', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const pinned: NotificationRow[] = [];
    for (let index = 0; index < 6; index += 1) {
      pinned.push(
        await insertNotification(db, {
          userId: viewer.id,
          type: 'deadline_changed',
          target: null,
          createdAt: at(1, 8 + index),
        }),
      );
    }
    const newestFive = pinned
      .map((row) => row.id)
      .reverse()
      .slice(0, PINNED_MAX);
    const heads = await selectPinned(db, viewer.id);
    expect(heads.map((head) => head.headId)).toEqual(newestFive);
    for (const head of heads) {
      expect(head).toEqual({
        groupKey: `id:${head.headId}`,
        day: '2027-03-09',
        headId: head.headId,
        count: 1,
        read: false,
      });
    }
    expect((await selectGroupPage(db, viewer.id, null, 20, NOW, SWITCHES)).groups).toEqual([]);

    const read = pinned[2];
    if (read === undefined) {
      throw new Error('No pinned row was written.');
    }
    await db.update(notifications).set({ readAt: NOW }).where(eq(notifications.id, read.id));
    expect((await selectGroupPage(db, viewer.id, null, 20, NOW, SWITCHES)).groups).toEqual([
      { groupKey: `id:${read.id}`, day: '2027-03-09', headId: read.id, count: 1, read: true },
    ]);
    expect((await selectPinned(db, viewer.id)).map((head) => head.headId)).not.toContain(read.id);
  });

  it('deadline_changed first in pinned', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const changed = await insertNotification(db, {
      userId: viewer.id,
      type: 'deadline_changed',
      target: null,
      createdAt: at(3),
    });
    const others: NotificationRow[] = [];
    for (let index = 0; index < 6; index += 1) {
      others.push(
        await insertNotification(db, {
          userId: viewer.id,
          type: 'account_notice',
          target: null,
          pinned: true,
          createdAt: at(1, 8 + index),
        }),
      );
    }
    const newestFour = others
      .map((row) => row.id)
      .reverse()
      .slice(0, 4);
    const heads = await selectPinned(db, viewer.id);
    expect(heads.map((head) => head.headId)).toEqual([changed.id, ...newestFour]);
    const oldestTwo = others.slice(0, 2).map((row) => row.id);
    const listed = (await selectGroupPage(db, viewer.id, null, 20, NOW, SWITCHES)).groups.map(
      (group) => group.headId,
    );
    for (const id of oldestTwo) {
      expect(heads.map((head) => head.headId)).not.toContain(id);
      expect(listed).not.toContain(id);
    }
  });

  it("another user's rows never appear", async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const other = await insertUser(db);
    const groupKey = `follow:${newId()}`;
    const mine = await notice(db, viewer.id, at(1), { groupKey });
    await notice(db, other.id, at(1, 11), { groupKey });
    await notice(db, other.id, at(2));
    await insertNotification(db, {
      userId: other.id,
      type: 'deadline_changed',
      target: null,
      createdAt: at(1),
    });
    const { groups } = await selectGroupPage(db, viewer.id, null, 20, NOW, SWITCHES);
    expect(groups).toEqual([
      { groupKey, day: '2027-03-09', headId: mine.id, count: 1, read: false },
    ]);
    expect(await selectPinned(db, viewer.id)).toEqual([]);
  });

  it('an admin alert is never listed', async () => {
    const db = getTestDb();
    const admin = await insertUser(db, { role: 'admin' });
    await insertNotification(db, {
      userId: admin.id,
      type: 'admin_alert',
      target: null,
      createdAt: at(1),
    });
    await insertNotification(db, {
      userId: admin.id,
      type: 'admin_alert',
      target: null,
      pinned: true,
      createdAt: at(1, 11),
    });
    expect(await selectGroupPage(db, admin.id, null, 20, NOW, SWITCHES)).toEqual({
      groups: [],
      hasMore: false,
    });
    expect(await selectPinned(db, admin.id)).toEqual([]);
  });

  it('the page uses the user index', async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    await notice(db, viewer.id, at(1));
    const plans = await db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      const lines: string[] = [];
      // A database whose every statement is explained and then answered.
      const explaining = {
        execute: async (query: Parameters<Tx['execute']>[0]) => {
          const rows = await tx.execute<Record<string, string>>(sql`explain ${query}`, 'objects');
          lines.push(rows.map((row) => Object.values(row).join(' ')).join('\n'));
          return tx.execute(query, 'objects');
        },
      } as unknown as Tx; // only execute is called
      await selectGroupPage(explaining, viewer.id, null, 20, NOW, SWITCHES);
      return lines;
    });
    // The days to read, their vote and money rows, and their groups.
    expect(plans).toHaveLength(3);
    for (const plan of plans) {
      expect(plan).toContain('notifications_user');
    }
  });

  it("a blocked actor's rows are left out of the group count", async () => {
    const db = getTestDb();
    const viewer = await insertUser(db);
    const [a, b, c] = [await insertUser(db), await insertUser(db), await insertUser(db)];
    const groupKey = `follow:${newId()}`;
    await notice(db, viewer.id, at(1, 9), { groupKey, actorId: a.id });
    const newest = await notice(db, viewer.id, at(1, 10), { groupKey, actorId: b.id });
    // The viewer blocks c; d blocks the viewer: the block rule is symmetric.
    const d = await insertUser(db);
    await notice(db, viewer.id, at(1, 11), { groupKey, actorId: c.id });
    await notice(db, viewer.id, at(1, 12), { groupKey, actorId: d.id });
    await insertBlock(db, { blockerId: viewer.id, blockedId: c.id });
    await insertBlock(db, { blockerId: d.id, blockedId: viewer.id });
    const { groups } = await selectGroupPage(db, viewer.id, null, 20, NOW, SWITCHES);
    expect(groups).toEqual([
      { groupKey, day: '2027-03-09', headId: newest.id, count: 2, read: false },
    ]);
    // A group whose every actor is blocked is absent.
    const alone = `follow:${newId()}`;
    await notice(db, viewer.id, at(2, 9), { groupKey: alone, actorId: c.id });
    expect((await selectGroupPage(db, viewer.id, null, 20, NOW, SWITCHES)).groups).toHaveLength(1);
  });

  it('admin alerts are never listed or counted', async () => {
    const db = getTestDb();
    const admin = await insertUser(db, { role: 'admin' });
    const actor = await insertUser(db);
    await insertNotification(db, {
      userId: admin.id,
      type: 'admin_alert',
      target: { type: 'queue', id: newId(), alert: 'threat_report', subject_type: 'report' },
      createdAt: at(1, 9),
    });
    const followed = await notice(db, admin.id, at(1, 10), {
      groupKey: `follow:${newId()}`,
      actorId: actor.id,
    });
    const { groups } = await selectGroupPage(db, admin.id, null, 20, NOW, SWITCHES);
    expect(groups.map((group) => group.headId)).toEqual([followed.id]);
    expect(await selectPinned(db, admin.id)).toEqual([]);
    expect(await countUnreadNotifications(db, admin.id, SWITCHES, NOW)).toBe(1);
  });
});
