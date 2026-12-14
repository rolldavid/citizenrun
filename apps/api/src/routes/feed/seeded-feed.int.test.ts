import { createEnqueue } from '@citizenrun/db';
import {
  SEED_STEPS,
  SEED_USER_IDS,
  createTestBoss,
  ensureSeedQueues,
  getTestBucket,
  getTestDb,
  resetStorage,
  restorePowersAfterEach,
  runSeed,
} from '@citizenrun/db/testing';
import {
  FEED_CONSTANTS,
  FeedPageSchema,
  SET_LOCATION_ITEM_KEY,
  createLogger,
} from '@citizenrun/shared';
import type { FeedPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';

// TEST-seed-runner `has content where screens need it`, the milestone 6 part: the seed runner run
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
});
