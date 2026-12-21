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
import { UnreadMessageCountsSchema, createLogger } from '@citizenrun/shared';
import type { UnreadMessageCounts } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';

// TEST-seed-runner `has content where screens need it`, the message part: the seed runner run on
// the test database as packages/db/src/seed/index.int.test.ts runs it, then the message badges of
// two seed users.

// The full seed loads the sample bundle.
const SEED_TIMEOUT_MS = 300_000;

// The sample bundle holds power_phrases, which write the kept powers table.
restorePowersAfterEach();

beforeEach(async () => {
  await resetStorage();
});

async function seededApp(): Promise<TestApp> {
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
  return testApp;
}

async function badges(testApp: TestApp, userId: string): Promise<UnreadMessageCounts> {
  const auth = await signIn(testApp.deps.db, { id: userId }, 'bearer');
  const response = await testApp.request.get('/v1/messages/unread-count', { auth });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return UnreadMessageCountsSchema.parse(JSON.parse(text));
}

describe('the seeded messages', () => {
  it('seed_user_02 has an unread count above zero', { timeout: SEED_TIMEOUT_MS }, async () => {
    const testApp = await seededApp();
    // User 02 has read all but the last 2 messages of 01 to 02.
    expect((await badges(testApp, SEED_USER_IDS['02'])).messages).toBeGreaterThanOrEqual(1);
  });

  it('seed_user_20 has a request', { timeout: SEED_TIMEOUT_MS }, async () => {
    const testApp = await seededApp();
    expect((await badges(testApp, SEED_USER_IDS['20'])).requests).toBe(1);
  });
});
