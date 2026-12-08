import { insertUser } from '@citizenrun/db/testing';
import { ApiError } from '@citizenrun/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { FIXTURE_THREAT } from './__fixtures__/keyword-lists.fixtures.ts';
import { gateText } from './text-gate.ts';
import type { TextGateInput } from './text-gate.ts';

vi.mock('./keyword-lists/index.ts', async () => {
  const fixtures = await import('./__fixtures__/keyword-lists.fixtures.ts');
  return { KEYWORD_LISTS: fixtures.FIXTURE_KEYWORD_LISTS };
});

// L-text-gate with the fixture keyword lists.
const SECOND_MS = 1000;
const HOUR_MS = 60 * 60 * SECOND_MS;
const DAY_MS = 24 * HOUR_MS;

let testApp: TestApp;
let now: Date;

beforeEach(async () => {
  testApp = await createTestApp();
  now = testApp.deps.clock.now();
});

/** An author whose account is `ageMs` old at the test's now. */
async function author(ageMs: number): Promise<TextGateInput['author']> {
  const createdAt = new Date(now.getTime() - ageMs);
  const user = await insertUser(testApp.deps.db, { createdAt, onboardedAt: createdAt });
  return { id: user.id, createdAt };
}

function input(
  who: TextGateInput['author'],
  text: string | null,
  kind: TextGateInput['kind'] = 'caption',
): TextGateInput {
  return { kind, text, author: who, now };
}

describe('gateText', () => {
  it('no consent row passes', async () => {
    const established = await author(30 * DAY_MS);
    expect(await gateText(testApp.deps.db, input(established, 'A plain caption'))).toEqual({
      keywordList: null,
      needsScreen: false,
    });
    expect(await gateText(testApp.deps.db, input(established, null, 'note'))).toEqual({
      keywordList: null,
      needsScreen: false,
    });
  });

  it("a new account's link is refused", async () => {
    const young = await author(6 * DAY_MS + 23 * HOUR_MS);
    const refused = gateText(testApp.deps.db, input(young, 'see example.com', 'comment'));
    await expect(refused).rejects.toBeInstanceOf(ApiError);
    await expect(refused).rejects.toMatchObject({ code: 'links_not_allowed', status: 422 });
    const week = await author(7 * DAY_MS);
    expect(await gateText(testApp.deps.db, input(week, 'see example.com', 'comment'))).toEqual({
      keywordList: null,
      needsScreen: false,
    });
  });

  it('an email address counts as a link for a new account', async () => {
    const young = await author(2 * DAY_MS);
    await expect(
      gateText(testApp.deps.db, input(young, 'mail me at a@example.test', 'note')),
    ).rejects.toMatchObject({ code: 'links_not_allowed', status: 422 });
  });

  it('a keyword hit needs screening', async () => {
    const established = await author(30 * DAY_MS);
    expect(await gateText(testApp.deps.db, input(established, FIXTURE_THREAT))).toEqual({
      keywordList: 'threats',
      needsScreen: true,
    });
  });

  it("a new account's text needs screening", async () => {
    const young = await author(2 * DAY_MS);
    expect(await gateText(testApp.deps.db, input(young, 'Hello neighbours', 'comment'))).toEqual({
      keywordList: null,
      needsScreen: true,
    });
  });

  it('no text needs no screening', async () => {
    const young = await author(2 * DAY_MS);
    expect(await gateText(testApp.deps.db, input(young, null, 'note'))).toEqual({
      keywordList: null,
      needsScreen: false,
    });
  });
});
