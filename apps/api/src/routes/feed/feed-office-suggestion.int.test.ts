import { offices, posts } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  getTestDb,
  insertFollow,
  insertOffice,
  insertSuggestion,
  insertUser,
  makePost,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { FeedPageSchema, ListSuggestionsResponseSchema } from '@citizenrun/shared';
import type { FeedPage, FeedSnapshotItem, SuggestionView } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadSnapshot } from '../../services/feed/build-snapshot.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// TEST-api-FEED: the suggested-follows module through GET /v1/feed with office targets. The
// module is stored with its targets in score order and hydrated at page time, so an office
// retired after the snapshot leaves the module on the next read of its page.

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const LONG_TIMEOUT_MS = 120_000;
// Enough followed posts for the mix to reach the module's position.
const POSTS = 30;
const MAX_PAGES = 10;

let testApp: TestApp;
let db: Db;

beforeAll(async () => {
  // The template's partitions are from the day it was built; feed_features has no default one.
  const harness = getTestDb();
  await harness.execute(sql`select os_ensure_month_partitions('feed_events', 2)`);
  await harness.execute(sql`select os_ensure_month_partitions('feed_features', 2)`);
});

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
});

type World = { viewerId: string; auth: TestAuth; o1: string; o2: string; user: string };

/**
 * An onboarded viewer with no districts who follows an author of POSTS posts, with two office
 * suggestions (0.55 and 0.30) and a visible co-followed user (0.4).
 */
async function world(): Promise<World> {
  const viewer = await insertUser(db);
  const author = await insertUser(db);
  await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: author.id });
  const now = Date.now();
  await db
    .insert(posts)
    .values(
      Array.from({ length: POSTS }, (_, i) =>
        makePost({ authorId: author.id, createdAt: new Date(now - HOUR_MS - i * MINUTE_MS) }),
      ),
    );
  const o1 = await insertOffice(db);
  const o2 = await insertOffice(db);
  const user = await insertUser(db);
  await insertSuggestion(db, {
    userId: viewer.id,
    targetType: 'office',
    targetId: o1.id,
    score: 0.55,
    reason: 'similar_office',
  });
  await insertSuggestion(db, {
    userId: viewer.id,
    targetType: 'office',
    targetId: o2.id,
    score: 0.3,
    reason: 'similar_office',
  });
  await insertSuggestion(db, {
    userId: viewer.id,
    targetType: 'user',
    targetId: user.id,
    score: 0.4,
    reason: 'co_follow',
  });
  return {
    viewerId: viewer.id,
    auth: await signIn(db, viewer, 'bearer'),
    o1: o1.id,
    o2: o2.id,
    user: user.id,
  };
}

async function page(auth: TestAuth, query: Record<string, string> = {}): Promise<FeedPage> {
  const response = await testApp.request.get('/v1/feed', { auth, query });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return FeedPageSchema.parse(JSON.parse(text));
}

async function storedItems(userId: string, snapshotId: string): Promise<FeedSnapshotItem[]> {
  const snapshot = await loadSnapshot(db, userId, snapshotId);
  if (snapshot === null) {
    throw new Error('The snapshot is not stored.');
  }
  return snapshot.items;
}

/** The suggestions E-FEED-04 serves the viewer now: the same views the module is hydrated with. */
async function servedSuggestions(auth: TestAuth): Promise<SuggestionView[]> {
  const response = await testApp.request.get('/v1/suggestions', { auth, query: { limit: '3' } });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return ListSuggestionsResponseSchema.parse(JSON.parse(text)).items;
}

type ModulePage = { cursor: string | null; module: FeedPage['items'][number] };

/** Reads pages from the first, by cursor, until one holds the item at `position`. */
async function pageHolding(auth: TestAuth, position: number): Promise<ModulePage> {
  let cursor: string | null = null;
  for (let n = 0; n < MAX_PAGES; n += 1) {
    const current = await page(auth, cursor === null ? {} : { cursor });
    const module = current.items.find((item) => item.position === position);
    if (module !== undefined) {
      return { cursor, module };
    }
    if (current.nextCursor === null) {
      break;
    }
    cursor = current.nextCursor;
  }
  throw new Error(`No page of the first ${String(MAX_PAGES)} holds position ${String(position)}.`);
}

/** The stored suggested_follows item and its position; fails naming the stored types when there is none. */
async function storedModule(
  w: World,
): Promise<{ item: FeedSnapshotItem; position: number; first: FeedPage }> {
  const first = await page(w.auth);
  const items = await storedItems(w.viewerId, first.snapshotId);
  const modules = items.filter((item) => item.type === 'suggested_follows');
  expect(modules, `stored item types: ${items.map((item) => item.type).join(', ')}`).toHaveLength(
    1,
  );
  const [item] = modules;
  if (item === undefined) {
    throw new Error('No suggested_follows item is stored.');
  }
  return { item, position: items.indexOf(item), first };
}

describe('the feed module with office suggestions', () => {
  it(
    'the feed module carries an office suggestion',
    async () => {
      const w = await world();
      const { item, position } = await storedModule(w);
      expect(item.reason).toBe('popular');
      expect(item.ref).toStrictEqual({
        targets: [
          { type: 'office', id: w.o1 },
          { type: 'user', id: w.user },
          { type: 'office', id: w.o2 },
        ],
      });

      const { module } = await pageHolding(w.auth, position);
      if (module.type !== 'suggested_follows') {
        throw new Error(`The item at the module's position is a ${module.type}.`);
      }
      const expected = await servedSuggestions(w.auth);
      expect(
        expected.map((view) => [view.targetType, view.reason, view.reasonLabelKey]),
      ).toStrictEqual([
        ['office', 'similar_office', 'feed:suggestion.similarOffice'],
        ['user', 'co_follow', 'feed:suggestion.coFollow'],
        ['office', 'similar_office', 'feed:suggestion.similarOffice'],
      ]);
      expect(module.suggestions).toStrictEqual(expected);
      expect(module.suggestions.map((view) => idOf(view))).toStrictEqual([w.o1, w.user, w.o2]);
      expect(module.reason).toStrictEqual({
        code: 'popular',
        labelKey: 'feed:why.suggestions',
        params: { name: null, office: null, place: null, state: null, issue: null },
      });
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'a retired office leaves the module on the next page read',
    async () => {
      const w = await world();
      const { position } = await storedModule(w);
      const before = await pageHolding(w.auth, position);
      if (before.module.type !== 'suggested_follows') {
        throw new Error(`The item at the module's position is a ${before.module.type}.`);
      }
      expect(before.module.suggestions.map(idOf)).toStrictEqual([w.o1, w.user, w.o2]);

      await db.update(offices).set({ retiredAt: new Date() }).where(eq(offices.id, w.o1));
      const again = await page(w.auth, before.cursor === null ? {} : { cursor: before.cursor });
      const module = again.items.find((item) => item.position === position);
      if (module?.type !== 'suggested_follows') {
        throw new Error('The module is no longer on its page.');
      }
      expect(module.suggestions.map((view) => [view.targetType, idOf(view)])).toStrictEqual([
        ['user', w.user],
        ['office', w.o2],
      ]);
    },
    LONG_TIMEOUT_MS,
  );
});

function idOf(view: SuggestionView): string {
  switch (view.targetType) {
    case 'user':
      return view.user.id;
    case 'person':
      return view.person.id;
    case 'office':
      return view.office.id;
  }
}
