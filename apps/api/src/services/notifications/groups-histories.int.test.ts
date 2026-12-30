import { feedOpen, notifications } from '@citizenrun/db';
import type { AlertSwitches, Db } from '@citizenrun/db';
import {
  idAt,
  insertBlock,
  insertUser,
  insertVoteLoads,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { seededRandom } from '@citizenrun/shared/testing';
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordedDb } from '../../testing/recorded-db.ts';
import type { RecordedDb } from '../../testing/recorded-db.ts';

import { dayFloors, selectGroupPage } from './groups.ts';
import type { GroupDescriptor } from './groups.ts';

// L-notification-groups over whole histories: the pages hold the groups a plain reading of the rows
// gives, however the days are filled, and empty weeks cost no statement.

const ON: AlertSwitches = { isOn: () => Promise.resolve(true) };
const NOW = new Date('2027-06-25T12:00:00.000Z');
const TODAY = Date.parse('2027-06-25T00:00:00.000Z');
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const DAYS_KEPT = 182;

let recorded: RecordedDb;

beforeEach(() => {
  recorded = recordedDb();
});

afterEach(async () => {
  await recorded.close();
});

/** What a row is to the list: shown in a group, or left out for one of its reasons. */
type Sort = 'shown' | 'like' | 'held vote' | 'blocked actor' | 'admin alert' | 'unread pinned';
type Made = { at: number; sort: Sort; groupKey: string | null; read: boolean };
type Stored = Made & { id: string };

type World = {
  viewerId: string;
  actorId: string;
  blockedId: string;
  held: Record<string, unknown>;
};

/** A viewer who has blocked one user, with no row yet; the held vote is the same for all of them. */
async function viewerWith(db: Db, held: World['held']): Promise<World> {
  const viewer = await insertUser(db);
  const actor = await insertUser(db);
  const blocked = await insertUser(db);
  await insertBlock(db, { blockerId: viewer.id, blockedId: blocked.id });
  return { viewerId: viewer.id, actorId: actor.id, blockedId: blocked.id, held };
}

async function world(db: Db): Promise<World> {
  const donor = await insertUser(db);
  await insertVoteLoads(db, { userId: donor.id, now: NOW, counts: [] });
  const rows = await db
    .select({ target: notifications.target })
    .from(notifications)
    .where(eq(notifications.userId, donor.id))
    .orderBy(asc(notifications.id));
  // The last vote of the loads is held.
  const held = rows.at(-1)?.target;
  if (held == null) {
    throw new Error('The vote loads wrote no alert.');
  }
  return viewerWith(db, held);
}

function columnsOf(row: Made, on: World) {
  const follow = { type: 'follow', target: null, actorId: on.actorId, pinned: false };
  switch (row.sort) {
    case 'shown':
      return follow;
    case 'like':
      return { ...follow, type: 'like' };
    case 'held vote':
      return { ...follow, type: 'new_vote', target: on.held, actorId: null };
    case 'blocked actor':
      return { ...follow, actorId: on.blockedId };
    case 'admin alert':
      return { ...follow, type: 'admin_alert', actorId: null };
    case 'unread pinned':
      return { ...follow, type: 'account_notice', actorId: null, pinned: true };
  }
}

async function store(db: Db, on: World, history: readonly Made[]): Promise<Stored[]> {
  const stored = history.map((row) => ({ ...row, id: idAt(new Date(row.at)) }));
  const values = stored.map((row) => ({
    ...columnsOf(row, on),
    id: row.id,
    userId: on.viewerId,
    groupKey: row.groupKey,
    readAt: row.read ? NOW : null,
    createdAt: new Date(row.at),
  }));
  for (let start = 0; start < values.length; start += 500) {
    await db.insert(notifications).values(values.slice(start, start + 500));
  }
  return stored;
}

function byHead(a: GroupDescriptor, b: GroupDescriptor): number {
  return a.headId < b.headId ? 1 : -1;
}

/** The page a plain reading of the rows gives: no windows, no statement. */
function pageOf(
  rows: readonly Stored[],
  cursor: { h: string; d: string } | null,
  limit: number,
): { groups: GroupDescriptor[]; hasMore: boolean } {
  const lastDay = cursor === null ? TODAY : Date.parse(`${cursor.d}T00:00:00.000Z`);
  const groups = new Map<string, GroupDescriptor>();
  for (const row of rows) {
    const inRange = row.at >= lastDay - (DAYS_KEPT - 1) * DAY_MS && row.at < lastDay + DAY_MS;
    const isShown = row.sort === 'shown' || (row.sort === 'like' && feedOpen());
    if (!isShown || !inRange) {
      continue;
    }
    const day = new Date(row.at).toISOString().slice(0, 10);
    const groupKey = row.groupKey ?? `id:${row.id}`;
    const key = `${groupKey}|${day}`;
    const group = groups.get(key);
    groups.set(key, {
      groupKey,
      day,
      headId: group === undefined || row.id > group.headId ? row.id : group.headId,
      count: (group?.count ?? 0) + 1,
      read: (group?.read ?? true) && row.read,
    });
  }
  const older = [...groups.values()]
    .filter((group) => cursor === null || group.headId < cursor.h)
    .sort(byHead);
  return { groups: older.slice(0, limit), hasMore: older.length > limit };
}

/** Reads every page and compares each with the plain reading; returns the groups of all. */
async function expectPages(
  on: World,
  rows: readonly Stored[],
  limit: number,
): Promise<GroupDescriptor[]> {
  const all: GroupDescriptor[] = [];
  let cursor: { h: string; d: string } | null = null;
  for (;;) {
    const page = await selectGroupPage(recorded.db, on.viewerId, cursor, limit, NOW, ON);
    expect(page).toEqual(pageOf(rows, cursor, limit));
    all.push(...page.groups);
    const last = page.groups.at(-1);
    if (!page.hasMore || last === undefined) {
      return all;
    }
    cursor = { h: last.headId, d: last.day };
  }
}

const SORTS: readonly Sort[] = [
  'shown',
  'shown',
  'shown',
  'shown',
  'like',
  'held vote',
  'blocked actor',
  'admin alert',
  'unread pinned',
];

type Shape = { seed: number; rows: number; days: number; keys: number };

/** Rows at random times of the last `days` days, some on a midnight, over `keys` group keys. */
function historyOf({ seed, rows, days, keys }: Shape): Made[] {
  const random = seededRandom(seed);
  const pick = (below: number): number => Math.floor(random() * below);
  return Array.from({ length: rows }, () => {
    const sort = SORTS[pick(SORTS.length)] ?? 'shown';
    const midnight = TODAY - pick(days) * DAY_MS;
    const offset = [0, DAY_MS - 1, pick(DAY_MS), pick(DAY_MS)][pick(4)] ?? 0;
    const key = pick(keys + 1);
    return {
      at: Math.min(midnight + offset, NOW.getTime()),
      sort,
      groupKey: key === keys ? null : `follow:${String(seed)}:${String(key)}`,
      read: sort !== 'unread pinned' && pick(2) === 0,
    };
  });
}

function shown(at: number, groupKey: string | null = null, read = false): Made {
  return { at, sort: 'shown', groupKey, read };
}

function daysAgo(days: number, hour = 10): number {
  return TODAY - days * DAY_MS + hour * HOUR_MS;
}

describe('the pages of a whole history', () => {
  const SHAPES: Record<string, Shape> = {
    'a few rows in half a year': { seed: 1, rows: 14, days: 182, keys: 3 },
    'a row every few days': { seed: 2, rows: 60, days: 182, keys: 6 },
    'several rows a day for half a year': { seed: 3, rows: 900, days: 182, keys: 9 },
    'a crowded week': { seed: 4, rows: 700, days: 7, keys: 25 },
    'one crowded day': { seed: 5, rows: 450, days: 1, keys: 30 },
    'rows past the days that are kept': { seed: 6, rows: 80, days: 230, keys: 4 },
  };

  it.each(Object.entries(SHAPES))('%s', { timeout: 60_000 }, async (_, shape) => {
    const on = await world(recorded.db);
    const rows = await store(recorded.db, on, historyOf(shape));
    for (const limit of [1, 7, 20, 50]) {
      if (limit === 1 && shape.rows > 100) {
        continue;
      }
      const all = await expectPages(on, rows, limit);
      expect(new Set(all.map((group) => group.headId)).size).toBe(all.length);
    }
  });

  describe('with the feed open', () => {
    withFeedOpen();

    it.each(['a row every few days', 'a crowded week'])('%s', { timeout: 60_000 }, async (name) => {
      const shape = SHAPES[name];
      if (shape === undefined) {
        throw new Error('No such shape.');
      }
      const on = await world(recorded.db);
      const rows = await store(recorded.db, on, historyOf(shape));
      const all = await expectPages(on, rows, 20);
      const likes = new Set(rows.filter((row) => row.sort === 'like').map((row) => row.id));
      expect(all.some((group) => likes.has(group.headId))).toBe(true);
    });
  });

  it('a crowded month and then one row half a year ago', async () => {
    const on = await world(recorded.db);
    const rows = await store(recorded.db, on, [
      ...historyOf({ seed: 7, rows: 400, days: 30, keys: 12 }),
      shown(daysAgo(181)),
    ]);
    const all = await expectPages(on, rows, 20);
    expect(all.at(-1)?.headId).toBe(rows.at(-1)?.id);
  });

  it('the first and the last instant of a day are of that day, and the last day kept is read', async () => {
    const on = await world(recorded.db);
    const key = `follow:${newId()}`;
    const rows = await store(recorded.db, on, [
      shown(TODAY, key),
      shown(TODAY - 1, key),
      shown(TODAY - DAY_MS, key),
      shown(TODAY - DAY_MS - 1, key),
      shown(TODAY - 181 * DAY_MS, key),
      shown(TODAY - 181 * DAY_MS - 1, key),
    ]);
    const all = await expectPages(on, rows, 20);
    expect(all.map((group) => [group.day, group.count])).toEqual([
      ['2027-06-25', 1],
      ['2027-06-24', 2],
      ['2027-06-23', 1],
      ['2026-12-26', 1],
    ]);
  });

  it('a cursor inside a busy day brings no older row of a group already read', async () => {
    const on = await world(recorded.db);
    // Three groups whose rows lie between one another, all of one day.
    const rows = await store(
      recorded.db,
      on,
      Array.from({ length: 300 }, (_, index) =>
        shown(daysAgo(3, 1) + index * 60_000, `follow:day:${String(index % 3)}`),
      ),
    );
    const all = await expectPages(on, rows, 1);
    expect(all.map((group) => group.count)).toEqual([100, 100, 100]);
  });

  it('exactly one group beyond the page says there is more', async () => {
    const on = await world(recorded.db);
    const rows = await store(
      recorded.db,
      on,
      Array.from({ length: 21 }, (_, index) => shown(daysAgo(index * 8))),
    );
    const { groups, hasMore } = await selectGroupPage(recorded.db, on.viewerId, null, 20, NOW, ON);
    expect([groups.length, hasMore]).toEqual([20, true]);
    await expectPages(on, rows, 20);
    await expectPages(on, rows, 21);
  });
});

describe('the statements of a page', () => {
  let first: World;

  beforeEach(async () => {
    first = await world(recorded.db);
  });

  async function statementsOf(history: readonly Made[], limit = 20): Promise<number> {
    const on = await viewerWith(recorded.db, first.held);
    const rows = await store(recorded.db, on, history);
    recorded.clear();
    const page = await selectGroupPage(recorded.db, on.viewerId, null, limit, NOW, ON);
    const asked = recorded.statements().length;
    expect(page).toEqual(pageOf(rows, null, limit));
    return asked;
  }

  it('a single notice costs the same whether it is of today or half a year old', async () => {
    const today = await statementsOf([shown(daysAgo(0))]);
    expect(today).toBeLessThanOrEqual(3);
    for (const age of [20, 100, 175, 181]) {
      expect(await statementsOf([shown(daysAgo(age))])).toBe(today);
    }
  });

  it('a notice every week costs no more than one notice', async () => {
    const weekly = Array.from({ length: 26 }, (_, index) => shown(daysAgo(index * 7)));
    expect(await statementsOf(weekly, 50)).toBeLessThanOrEqual(3);
  });

  it('an empty list costs one statement', async () => {
    expect(await statementsOf([])).toBe(1);
    // A row past the days that are kept is not read.
    expect(await statementsOf([shown(daysAgo(190))])).toBe(1);
  });

  it('unread pinned rows and admin alerts alone cost one statement', async () => {
    const history = Array.from({ length: 26 }, (_, index): Made[] => [
      { at: daysAgo(index * 7), sort: 'unread pinned', groupKey: null, read: false },
      { at: daysAgo(index * 7, 11), sort: 'admin alert', groupKey: null, read: false },
    ]).flat();
    expect(await statementsOf(history)).toBe(1);
  });

  it('weeks of hidden rows alone are passed over in few statements', async () => {
    const history = Array.from({ length: 26 }, (_, index): Made[] => [
      { at: daysAgo(index * 7), sort: 'held vote', groupKey: null, read: false },
      { at: daysAgo(index * 7, 11), sort: 'blocked actor', groupKey: null, read: false },
      { at: daysAgo(index * 7, 12), sort: 'like', groupKey: null, read: false },
    ]).flat();
    expect(await statementsOf([...history, shown(daysAgo(180, 5))])).toBeLessThanOrEqual(4);
  });

  it('a crowded history is read step by step and stops at the page', async () => {
    const crowded = Array.from({ length: 182 }, (_, day) =>
      Array.from({ length: 10 }, (_, hour) => shown(daysAgo(day, hour))),
    ).flat();
    expect(await statementsOf(crowded)).toBeLessThanOrEqual(3);
  });

  it('a very busy old day is left to the page that reaches it', async () => {
    const quiet = Array.from({ length: 25 }, (_, day) => shown(daysAgo(day)));
    const busy = Array.from({ length: 1000 }, (_, index) => ({
      ...shown(Date.parse('2027-05-31T01:00:00.000Z') + index * 1000),
      groupKey: 'follow:busy',
    }));
    const on = await viewerWith(recorded.db, first.held);
    const rows = await store(recorded.db, on, [...quiet, ...busy, shown(daysAgo(100))]);
    recorded.clear();
    const page = await selectGroupPage(recorded.db, on.viewerId, null, 20, NOW, ON);
    expect(page).toEqual(pageOf(rows, null, 20));
    const read = recorded.statements().filter(({ query }) => query.includes('width_bucket'));
    const from = read.map(({ params }) => (params[0] as string[])[0]);
    expect(from).toEqual([dayFloors('2027-06-01').lo]);
    await expectPages(on, rows, 20);
  });
});
