import { createEnqueue } from '@citizenrun/db';
import {
  createTestBoss,
  ensureSeedQueues,
  getTestBucket,
  getTestDb,
  resetStorage,
  restorePowersAfterEach,
  runSeed,
  SEED_STEPS,
  SEED_USER_IDS,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  FEED_CONSTANTS,
  FeedPageSchema,
  SET_LOCATION_ITEM_KEY,
  createLogger,
  parseFeedCursor,
} from '@citizenrun/shared';
import type { FeedPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// TEST-seed-runner `has content where screens need it`, the feed part: the seed runner run
// on the test database as packages/db/src/seed/index.int.test.ts runs it, then the feed of two
// seed users. It runs whatever seed steps exist.

// The full seed loads the sample bundle.
const SEED_TIMEOUT_MS = 300_000;

// The sample bundle holds power_phrases, which write the kept powers table.
restorePowersAfterEach();

beforeAll(async () => {
  const harness = getTestDb();
  await harness.execute(sql`select os_ensure_month_partitions('feed_events', 2)`);
  await harness.execute(sql`select os_ensure_month_partitions('feed_features', 2)`);
});

beforeEach(async () => {
  await resetStorage();
});

async function firstPage(testApp: TestApp, userId: string): Promise<FeedPage> {
  const auth = await signIn(testApp.deps.db, { id: userId }, 'bearer');
  const response = await testApp.request.get('/v1/feed', { auth });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return FeedPageSchema.parse(JSON.parse(text));
}

/** Every page of the viewer's snapshot built by a refresh. */
async function wholeRefreshedFeed(testApp: TestApp, userId: string): Promise<FeedPage[]> {
  const auth = await signIn(testApp.deps.db, { id: userId }, 'bearer');
  const pages: FeedPage[] = [];
  let query: Record<string, string> = { refresh: '1' };
  for (;;) {
    const response = await testApp.request.get('/v1/feed', { auth, query });
    const text = await response.text();
    expect(response.status, text).toBe(200);
    const current = FeedPageSchema.parse(JSON.parse(text));
    pages.push(current);
    const [row] = await testApp.deps.db.execute<{ n: number }>(
      sql`select jsonb_array_length(items)::int as n from feed_snapshots
          where id = ${current.snapshotId}::uuid`,
      'objects',
    );
    const cursor = current.nextCursor;
    if (cursor === null || parseFeedCursor(cursor).o >= (row?.n ?? 0)) {
      return pages;
    }
    query = { cursor };
  }
}

describe('the seeded feed', () => {
  it('the seeded feed has content', { timeout: SEED_TIMEOUT_MS }, async () => {
    const testApp = await createTestApp();
    const boss = await createTestBoss();
    await ensureSeedQueues(boss);
    const { ran } = await runSeed(getTestDb(), {
      appEnv: 'local',
      allowStaging: false,
      now: testApp.deps.clock.now(),
      media: await getTestBucket('media'),
      enqueue: createEnqueue(boss),
      log: createLogger({ service: 'api', level: 'error', sink: () => undefined }),
      steps: SEED_STEPS,
    });
    expect(ran).toEqual(SEED_STEPS.map((step) => step.name));

    // seed_user_01 follows posting users.
    const followed = await firstPage(testApp, SEED_USER_IDS['01']);
    expect(followed.items).toHaveLength(FEED_CONSTANTS.pageSize);
    expect(followed.items.some((item) => item.type === 'post')).toBe(true);

    // seed_user_41 has no location.
    const placeless = await firstPage(testApp, SEED_USER_IDS['41']);
    expect(placeless.items.map((item) => item.key)).toContain(SET_LOCATION_ITEM_KEY);
  });
  it(
    "seed_user_01's feed shows the collapsed repost of post 8",
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      const testApp = await createTestApp();
      const boss = await createTestBoss();
      await ensureSeedQueues(boss);
      await runSeed(getTestDb(), {
        appEnv: 'local',
        allowStaging: false,
        now: testApp.deps.clock.now(),
        media: await getTestBucket('media'),
        enqueue: createEnqueue(boss),
        log: createLogger({ service: 'api', level: 'error', sink: () => undefined }),
        steps: SEED_STEPS,
      });
      const [post8] = await getTestDb().execute<{ id: string }>(
        sql`select id::text as id from posts
            where kind = 'post' and caption = 'Seed post 8.' and author_id = ${SEED_USER_IDS['08']}::uuid`,
        'objects',
      );
      expect(post8).toBeDefined();

      const pages = await wholeRefreshedFeed(testApp, SEED_USER_IDS['01']);
      const items = pages
        .flatMap((page) => page.items)
        .filter((item) => item.type === 'repost' && item.original.id === post8?.id);
      expect(items).toHaveLength(1);
      const [item] = items;
      if (item?.type !== 'repost') {
        throw new Error('post 8 is not served as a repost item');
      }
      // The newest of the three followed reposters first.
      expect(item.reposts[0]?.author.id).toBe(SEED_USER_IDS['02']);
      expect(item.repostCount).toBe(3);
    },
  );
});
