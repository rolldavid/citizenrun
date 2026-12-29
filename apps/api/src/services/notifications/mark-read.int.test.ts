import { notifications } from '@citizenrun/db';
import type { AlertSwitches, Db } from '@citizenrun/db';
import { captureOsEvents, idAt, insertUser } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordedDb } from '../../testing/recorded-db.ts';
import type { RecordedDb } from '../../testing/recorded-db.ts';
import { selectGroupPage } from './groups.ts';
import { markNotificationsRead } from './mark-read.ts';

// E-NOTIF-02 `ids`: the whole group of each named row on that row's UTC day, in one statement.

const SWITCHES: AlertSwitches = { isOn: () => Promise.resolve(false) };
const NOW = new Date('2027-03-10T12:00:00.000Z');
const TODAY = Date.parse('2027-03-10T00:00:00.000Z');
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

let recorded: RecordedDb;

beforeEach(() => {
  recorded = recordedDb();
});

afterEach(async () => {
  await recorded.close();
});

type Made = { at: number; groupKey?: string | null };

async function write(db: Db, userId: string, rows: readonly Made[]): Promise<string[]> {
  const values = rows.map((row) => ({
    id: idAt(new Date(row.at)),
    userId,
    type: 'like',
    target: null,
    groupKey: row.groupKey ?? null,
    createdAt: new Date(row.at),
  }));
  await db.insert(notifications).values(values);
  return values.map((value) => value.id);
}

async function unreadOf(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
    .orderBy(asc(notifications.id));
  return rows.map((row) => row.id);
}

async function mark(userId: string, ids: string[]): Promise<{ unread: number }> {
  recorded.clear();
  return markNotificationsRead(recorded.db, userId, { ids }, NOW, SWITCHES);
}

function updates(): number {
  return recorded.statements().filter(({ query }) => /^\s*update notifications\b/.test(query))
    .length;
}

describe('marking groups read', () => {
  it.each([1, 20, 50])('%i groups are marked by one statement', async (count) => {
    const { db } = recorded;
    const user = await insertUser(db);
    const ids = await write(
      db,
      user.id,
      Array.from({ length: count }, (_, index) => ({
        at: TODAY - (index % 9) * DAY_MS + index * MINUTE_MS,
      })),
    );
    const [kept] = await write(db, user.id, [{ at: TODAY - 20 * DAY_MS }]);
    expect(await mark(user.id, ids)).toEqual({ unread: 1 });
    expect(updates()).toBe(1);
    // The named rows, the update, the event and the count.
    expect(recorded.statements()).toHaveLength(4);
    expect(await unreadOf(db, user.id)).toEqual([kept]);
  });

  it('marks each group on the day of its named row, to the instant, and nothing else', async () => {
    const { db } = recorded;
    const user = await insertUser(db);
    const other = await insertUser(db);
    const [a, b] = [`like:${newId()}`, `like:${newId()}`];
    const midnight = TODAY - 2 * DAY_MS;
    const [beforeA, firstA, lastA, afterA, sameDayB, single, singleToo] = await write(db, user.id, [
      { at: midnight - 1, groupKey: a },
      { at: midnight, groupKey: a },
      { at: midnight + DAY_MS - 1, groupKey: a },
      { at: midnight + DAY_MS, groupKey: a },
      { at: midnight + MINUTE_MS, groupKey: b },
      { at: midnight + 2 * MINUTE_MS },
      { at: midnight + 3 * MINUTE_MS },
    ]);
    const theirs = await write(db, other.id, [
      { at: midnight + MINUTE_MS, groupKey: a },
      { at: midnight + MINUTE_MS },
    ]);
    // Two rows of one group, one of them twice, a row of its own, another user's rows, an id of none.
    const named = [lastA, firstA, lastA, single, ...theirs, newId()].map(String);
    await mark(user.id, named);
    expect(await unreadOf(db, user.id)).toEqual(
      [beforeA, sameDayB, singleToo, afterA].map(String).sort(),
    );
    expect(await unreadOf(db, other.id)).toEqual([...theirs].sort());

    // B on the day of its row, and A on the two other days it has rows on.
    await mark(user.id, [sameDayB, beforeA, afterA].map(String));
    expect(await unreadOf(db, user.id)).toEqual([String(singleToo)]);
  });

  it('ids that name no row of the viewer write nothing and still tell the other devices', async () => {
    const { db } = recorded;
    const user = await insertUser(db);
    const ids = await write(db, user.id, [{ at: TODAY }]);
    const capture = await captureOsEvents(db);
    try {
      expect(await mark(user.id, [newId(), newId()])).toEqual({ unread: 1 });
      expect(updates()).toBe(0);
      expect(await unreadOf(db, user.id)).toEqual(ids);
      await capture.flush();
      expect(capture.events).toStrictEqual([{ u: user.id, t: 'notification' }]);
    } finally {
      await capture.stop();
    }
  });

  it('a row that joins the group between the list and the call is marked with its group', async () => {
    const { db } = recorded;
    const user = await insertUser(db);
    const groupKey = `like:${newId()}`;
    const [seen] = await write(db, user.id, [{ at: TODAY + MINUTE_MS, groupKey }]);
    await write(db, user.id, [{ at: TODAY + 2 * MINUTE_MS, groupKey }]);
    expect(await mark(user.id, [String(seen)])).toEqual({ unread: 0 });
    const { groups } = await selectGroupPage(db, user.id, null, 20, NOW, SWITCHES);
    expect(groups.map((group) => [group.count, group.read])).toEqual([[2, true]]);
  });

  it('two devices that mark the same groups in opposite order both finish', async () => {
    const { db } = recorded;
    const user = await insertUser(db);
    const keys = Array.from({ length: 50 }, () => `like:${newId()}`);
    const ids = await write(
      db,
      user.id,
      Array.from({ length: 500 }, (_, index) => ({
        at: TODAY + index * MINUTE_MS,
        groupKey: keys[index % 50] ?? null,
      })),
    );
    const heads = ids.slice(-50);
    for (let round = 0; round < 5; round += 1) {
      await db.update(notifications).set({ readAt: null }).where(eq(notifications.userId, user.id));
      const [first, second] = await Promise.all([
        markNotificationsRead(db, user.id, { ids: heads }, NOW, SWITCHES),
        markNotificationsRead(db, user.id, { ids: [...heads].reverse() }, NOW, SWITCHES),
      ]);
      expect([first, second]).toEqual([{ unread: 0 }, { unread: 0 }]);
    }
  });

  it('a repeat keeps the time a row was first read', async () => {
    const { db } = recorded;
    const user = await insertUser(db);
    const ids = await write(db, user.id, [{ at: TODAY }, { at: TODAY + MINUTE_MS }]);
    await mark(user.id, ids);
    await markNotificationsRead(
      db,
      user.id,
      { ids },
      new Date(NOW.getTime() + MINUTE_MS),
      SWITCHES,
    );
    const rows = await db
      .select({ readAt: notifications.readAt })
      .from(notifications)
      .where(eq(notifications.userId, user.id));
    expect(rows.map((row) => row.readAt)).toEqual([NOW, NOW]);
  });
});
