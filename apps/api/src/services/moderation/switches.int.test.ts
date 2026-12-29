import { withFeedOpen } from '@citizenrun/db/testing';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { requireSwitch } from './switches.ts';
import type { GatedSwitch } from './switches.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

const PAIRS = [
  ['signups_open', 'signups_closed'],
  ['posting_open', 'posting_paused'],
  ['uploads_open', 'uploads_paused'],
  ['web_video_open', 'web_video_paused'],
] as const satisfies readonly (readonly [GatedSwitch, string])[];

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function turnOff(key: GatedSwitch): Promise<void> {
  await testApp.deps.db.execute(sql`update app_flags set enabled = false where key = ${key}`);
}

describe('requireSwitch', () => {
  it('an open switch passes', async () => {
    for (const [key, code] of PAIRS) {
      await expect(requireSwitch(testApp.deps, key, code)).resolves.toBeUndefined();
    }
  });

  it('a closed switch throws its code', async () => {
    for (const [key, code] of PAIRS) {
      await turnOff(key);
      flagsOf(testApp.deps).invalidate();
      const refused = requireSwitch(testApp.deps, key, code);
      await expect(refused).rejects.toBeInstanceOf(ApiError);
      await expect(refused).rejects.toMatchObject({ code, status: 403 });
    }
  });

  it('the cache holds for 30 seconds', async () => {
    const clock = testApp.deps.clock;
    await requireSwitch(testApp.deps, 'posting_open', 'posting_paused');
    await turnOff('posting_open');
    clock.advance(29_000);
    await expect(
      requireSwitch(testApp.deps, 'posting_open', 'posting_paused'),
    ).resolves.toBeUndefined();
    clock.advance(1_000);
    await expect(
      requireSwitch(testApp.deps, 'posting_open', 'posting_paused'),
    ).rejects.toMatchObject({ code: 'posting_paused' });
  });
});
