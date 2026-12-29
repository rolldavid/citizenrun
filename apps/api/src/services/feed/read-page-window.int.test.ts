import {
  getTestDb,
  insertBlock,
  insertFeedHide,
  insertFeedSnapshot,
  insertOffice,
  insertUser,
  makePost,
} from '@citizenrun/db/testing';
import { offices, posts } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { officeItemKey, parseFeedCursor, postItemKey } from '@citizenrun/shared';
import type { FeedPage, FeedSnapshotItem } from '@citizenrun/shared';
import { inArray, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type * as CivicLoaders from '../civic/loaders.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import type * as PostViews from '../posts/post-view.ts';
import { recordContextReader } from '../records/context.ts';
import { loadSnapshot } from './build-snapshot.ts';
import type { FeedSnapshotRow } from './build-snapshot.ts';
import { readFeedPage } from './read-page.ts';

// What a page reads: the facts of the items it can show, and of the rest of its window at most once
// more. What it answers does not change with it: the items, their positions and the cursor.

const LIMIT = 12;
const LONG_TIMEOUT_MS = 120_000;

/** The ids each call of the two dear loaders was asked for. */
const asked = vi.hoisted(() => ({ posts: [] as string[][], offices: [] as string[][] }));

vi.mock('../posts/post-view.ts', async (original) => {
  const real = await original<typeof PostViews>();
  return {
    ...real,
    loadPostViews: (...args: Parameters<typeof real.loadPostViews>) => {
      asked.posts.push([...args[2]]);
      return real.loadPostViews(...args);
    },
  };
});

vi.mock('../civic/loaders.ts', async (original) => {
  const real = await original<typeof CivicLoaders>();
  return {
    ...real,
    loadOfficeSummaries: (...args: Parameters<typeof real.loadOfficeSummaries>) => {
      asked.offices.push([...args[1].ids]);
      return real.loadOfficeSummaries(...args);
    },
  };
});

let app: TestApp;
let db: Db;

beforeAll(async () => {
  await getTestDb().execute(sql`select os_ensure_month_partitions('feed_features', 2)`);
});

beforeEach(async () => {
  app = await createTestApp();
  db = app.deps.db;
  asked.posts.length = 0;
  asked.offices.length = 0;
});

const BASE = {
  reason: 'popular',
  reason_ref: null,
  explore: false,
  issue_id: null,
  office_type_id: null,
  score: 1,
  features: { term_r: 0.5 },
} as const;

function postItem(postId: string): FeedSnapshotItem {
  return { ...BASE, key: postItemKey(postId), type: 'post', ref: { post_id: postId } };
}

function officeItem(officeId: string): FeedSnapshotItem {
  return {
    ...BASE,
    key: officeItemKey(officeId),
    type: 'run_against',
    ref: { office_id: officeId, person_id: null },
  };
}

/** `count` live posts of one author, written in one statement. */
async function bulkPosts(count: number, authorId?: string): Promise<string[]> {
  const author = authorId ?? (await insertUser(db)).id;
  const rows = Array.from({ length: count }, () => makePost({ authorId: author }));
  if (rows.length > 0) {
    await db.insert(posts).values(rows);
  }
  return rows.map((row) => row.id);
}

async function store(viewerId: string, items: FeedSnapshotItem[]): Promise<FeedSnapshotRow> {
  const row = await insertFeedSnapshot(db, {
    userId: viewerId,
    items,
    logFeatures: true,
    arm: 'rules',
    modelVersion: null,
  });
  const snapshot = await loadSnapshot(db, viewerId, row.id);
  if (snapshot === null) {
    throw new Error('The stored snapshot was not found.');
  }
  return snapshot;
}

async function readPage(snapshot: FeedSnapshotRow, offset: number): Promise<FeedPage> {
  const now = new Date();
  const record = await recordContextReader(app.deps, now);
  return db.transaction((tx) =>
    readFeedPage(
      tx,
      { id: snapshot.userId },
      snapshot,
      offset,
      LIMIT,
      now,
      { modelCache: app.deps.modelCache, isFlagOn: () => Promise.resolve(true) },
      { ...civicReadContextOf(app.deps), record },
    ),
  );
}

function offsetOf(page: FeedPage): number {
  if (page.nextCursor === null) {
    throw new Error('The page has no next cursor.');
  }
  return parseFeedCursor(page.nextCursor).o;
}

/** The page the rule asks for: in order, at most twelve, out of at most three times as many. */
function expected(
  items: readonly FeedSnapshotItem[],
  gone: ReadonlySet<number>,
  offset: number,
): { shown: [number, string][]; next: number } {
  const shown: [number, string][] = [];
  let next = offset;
  while (next < Math.min(items.length, offset + 3 * LIMIT) && shown.length < LIMIT) {
    const item = items[next];
    if (item !== undefined && !gone.has(next)) {
      shown.push([next, item.key]);
    }
    next += 1;
  }
  return { shown, next };
}

/** Reads the whole snapshot page by page and compares each page, and what was logged, with the rule. */
async function walk(snapshot: FeedSnapshotRow, gone: ReadonlySet<number>): Promise<void> {
  const returned: string[] = [];
  let offset = 0;
  while (offset < snapshot.items.length) {
    const page = await readPage(snapshot, offset);
    const rule = expected(snapshot.items, gone, offset);
    expect(page.items.map((item) => [item.position, item.key])).toStrictEqual(rule.shown);
    expect(page.items.map((item) => item.id)).toStrictEqual(
      rule.shown.map(([position]) => `${snapshot.id}:${String(position)}`),
    );
    expect(offsetOf(page)).toBe(rule.next);
    returned.push(...page.items.map((item) => item.key));
    offset = rule.next;
  }
  expect(new Set(returned).size).toBe(returned.length);
  const logged = await db.execute<{ item_key: string }>(
    sql`select item_key from feed_features where snapshot_id = ${snapshot.id}::uuid`,
    'objects',
  );
  expect(logged.map((row) => row.item_key).sort()).toStrictEqual([...returned].sort());
}

describe('the window of a feed page', () => {
  it(
    'reads twelve posts for twelve items when all of them show',
    async () => {
      const viewer = await insertUser(db);
      const ids = await bulkPosts(40);
      const snapshot = await store(viewer.id, ids.map(postItem));

      const page = await readPage(snapshot, 0);
      expect(page.items).toHaveLength(LIMIT);
      expect(asked.posts.map((list) => [...list].sort())).toStrictEqual([
        ids.slice(0, LIMIT).sort(),
      ]);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'reads no post that is hidden or blocked, and still only once',
    async () => {
      const viewer = await insertUser(db);
      const blocked = await insertUser(db);
      await insertBlock(db, { blockerId: viewer.id, blockedId: blocked.id });
      const seen = await bulkPosts(24);
      const unseen = await bulkPosts(8, blocked.id);
      const ids = seen.flatMap((id, i) => (i % 3 === 0 ? [unseen[i / 3] ?? id, id] : [id]));
      const hidden = seen[1] ?? '';
      await insertFeedHide(db, { userId: viewer.id, itemKey: postItemKey(hidden) });
      const snapshot = await store(viewer.id, ids.map(postItem));

      const page = await readPage(snapshot, 0);
      expect(page.items).toHaveLength(LIMIT);
      const shown = seen.filter((id) => id !== hidden).slice(0, LIMIT);
      expect(asked.posts.map((list) => [...list].sort())).toStrictEqual([shown.sort()]);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'reads the rest of its window once more when an office left the record',
    async () => {
      const viewer = await insertUser(db);
      const made = [];
      for (let i = 0; i < 6; i += 1) {
        made.push((await insertOffice(db)).id);
      }
      const ids = await bulkPosts(40);
      const items = [...made.map(officeItem), ...ids.map(postItem)];
      await db
        .update(offices)
        .set({ retiredAt: new Date() })
        .where(inArray(offices.id, made.slice(0, 4)));
      const snapshot = await store(viewer.id, items);

      const page = await readPage(snapshot, 0);
      expect(page.items.map((item) => item.position)).toStrictEqual([
        4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
      ]);
      expect(offsetOf(page)).toBe(16);
      // Six posts with the first twelve items, then the rest of the window, and no third time.
      expect(asked.posts.map((list) => list.length)).toStrictEqual([6, 24]);
    },
    LONG_TIMEOUT_MS,
  );

  it.each([
    ['none', 0],
    ['one in ten', 10],
    ['every second one', 2],
    ['all', 1],
  ])(
    'answers the same pages when %s may no longer show',
    async (_name, every) => {
      const viewer = await insertUser(db);
      const ids = await bulkPosts(80);
      const gone = new Set(
        ids.flatMap((_id, i) => (every !== 0 && i % every === every - 1 ? [i] : [])),
      );
      const goneIds = [...gone].flatMap((i) => ids[i] ?? []);
      if (goneIds.length > 0) {
        await db.update(posts).set({ status: 'removed' }).where(inArray(posts.id, goneIds));
      }
      await walk(await store(viewer.id, ids.map(postItem)), gone);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'answers the same pages when what is gone lies together at the end of a page',
    async () => {
      const viewer = await insertUser(db);
      const made: string[] = [];
      for (let i = 0; i < 8; i += 1) {
        made.push((await insertOffice(db)).id);
      }
      const ids = await bulkPosts(45);
      // Posts 0 to 7, offices 8 to 15 across the end of the first page, posts to the end.
      const items = [
        ...ids.slice(0, 8).map(postItem),
        ...made.map(officeItem),
        ...ids.slice(8).map(postItem),
      ];
      await db.update(offices).set({ retiredAt: new Date() }).where(inArray(offices.id, made));
      await insertFeedHide(db, { userId: viewer.id, itemKey: items[17]?.key ?? '' });
      await walk(await store(viewer.id, items), new Set([8, 9, 10, 11, 12, 13, 14, 15, 17]));
    },
    LONG_TIMEOUT_MS,
  );
});
