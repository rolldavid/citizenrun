import { sessions } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  insertFollow,
  insertOffice,
  insertPerson,
  insertRateCounter,
  insertSuggestion,
  insertUser,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  ListSuggestionsResponseSchema,
  SUGGESTIONS_LIMIT_DEFAULT,
  SUGGESTIONS_LIMIT_MAX,
} from '@citizenrun/shared';
import type { ErrorCode, SuggestionReason, SuggestionView } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-FEED-04 (TEST-api-FEED): the nightly suggestions, best first, leaving out what the viewer
// follows and what is no longer visible. The endpoint never computes a suggestion (R-117).

const PATH = '/v1/suggestions';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// social.list: 60 a minute per user.
const LISTS_PER_MINUTE = 60;

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Member = { id: string; auth: TestAuth };

async function member(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Member> {
  const row = await insertUser(db, overrides);
  return { id: row.id, auth: await signIn(db, row, 'bearer') };
}

function list(auth: TestAuth | null, query: Record<string, string> = {}): Promise<TestResponse> {
  return testApp.request.get(PATH, { auth, query });
}

async function views(
  auth: TestAuth,
  query: Record<string, string> = {},
): Promise<SuggestionView[]> {
  const response = await list(auth, query);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const page = ListSuggestionsResponseSchema.parse(JSON.parse(text));
  expect(page.nextCursor).toBeNull();
  return page.items;
}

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

async function ids(auth: TestAuth, query: Record<string, string> = {}): Promise<string[]> {
  return (await views(auth, query)).map(idOf);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<unknown> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return body;
}

async function suggestUser(
  viewerId: string,
  score: number,
  reason: SuggestionReason = 'co_follow',
  overrides: Parameters<typeof insertUser>[1] = {},
): Promise<string> {
  const target = await insertUser(db, overrides);
  await insertSuggestion(db, {
    userId: viewerId,
    targetType: 'user',
    targetId: target.id,
    score,
    reason,
  });
  return target.id;
}

async function suggestPerson(
  viewerId: string,
  score: number,
  reason: SuggestionReason = 'candidate_in_district',
  overrides: Parameters<typeof insertPerson>[1] = {},
): Promise<string> {
  const person = await insertPerson(db, overrides);
  await insertSuggestion(db, {
    userId: viewerId,
    targetType: 'person',
    targetId: person.id,
    score,
    reason,
  });
  return person.id;
}

describe('GET /v1/suggestions', () => {
  it('returns the top 3 by score', async () => {
    const v = await member();
    const best = await suggestUser(v.id, 5);
    // Ties by target type, then target id.
    const tiedUser = await suggestUser(v.id, 4);
    const tiedPerson = await suggestPerson(v.id, 4);
    const lowA = await suggestUser(v.id, 2);
    const lowB = await suggestUser(v.id, 2);
    const [first, second] = [lowA, lowB].sort();
    expect(SUGGESTIONS_LIMIT_DEFAULT).toBe(3);
    expect(await ids(v.auth)).toStrictEqual([best, tiedPerson, tiedUser]);
    expect(await ids(v.auth, { limit: String(SUGGESTIONS_LIMIT_MAX) })).toStrictEqual([
      best,
      tiedPerson,
      tiedUser,
      first,
      second,
    ]);
    expect(await ids(v.auth, { limit: '1' })).toStrictEqual([best]);
  });

  it('a target followed since the nightly build is left out', async () => {
    const v = await member();
    const shown = await suggestUser(v.id, 1);
    const followedUser = await suggestUser(v.id, 9);
    await insertFollow(db, { followerId: v.id, targetType: 'user', targetId: followedUser });
    const followedPerson = await suggestPerson(v.id, 8);
    await insertFollow(db, { followerId: v.id, targetType: 'person', targetId: followedPerson });
    // A user who owns a person the viewer follows.
    const owner = await suggestUser(v.id, 7);
    const owned = await insertPerson(db, { claimedBy: owner });
    await insertFollow(db, { followerId: v.id, targetType: 'person', targetId: owned.id });
    expect(await ids(v.auth, { limit: '30' })).toStrictEqual([shown]);
  });

  it('a suspended user is left out', async () => {
    const v = await member();
    const shown = await suggestUser(v.id, 1);
    await suggestUser(v.id, 9, 'co_follow', {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'spam',
    });
    expect(await ids(v.auth, { limit: '30' })).toStrictEqual([shown]);
  });

  it('a retired person, a merged person and a retired office are left out', async () => {
    const v = await member();
    const now = testApp.deps.clock.now();
    const survivor = await suggestPerson(v.id, 1);
    await suggestPerson(v.id, 9, 'candidate_on_issue', { retiredAt: now });
    await suggestPerson(v.id, 8, 'candidate_in_district', { mergedInto: survivor });
    const retiredOffice = await insertOffice(db, { retiredAt: now });
    await insertSuggestion(db, {
      userId: v.id,
      targetType: 'office',
      targetId: retiredOffice.id,
      score: 7,
      reason: 'similar_office',
    });
    // An office row that is still active is served as an office target.
    const office = await insertOffice(db);
    await insertSuggestion(db, {
      userId: v.id,
      targetType: 'office',
      targetId: office.id,
      score: 0.5,
      reason: 'similar_office',
    });
    const served = await views(v.auth, { limit: '30' });
    expect(served.map(idOf)).toStrictEqual([survivor, office.id]);
    expect(served.map((view) => view.targetType)).toStrictEqual(['person', 'office']);
  });

  it("another user's suggestions never appear", async () => {
    const v = await member();
    const other = await member();
    const mine = await suggestUser(v.id, 1);
    const theirs = await suggestUser(other.id, 9);
    await suggestPerson(other.id, 8);
    expect(await ids(v.auth, { limit: '30' })).toStrictEqual([mine]);
    expect(await ids(other.auth, { limit: '30' })).toContain(theirs);
    const nobody = await member();
    expect(await ids(nobody.auth)).toStrictEqual([]);
  });

  it('reason label keys', async () => {
    const v = await member();
    await suggestUser(v.id, 5, 'co_follow');
    await suggestUser(v.id, 4, 'declared_in_district');
    await suggestUser(v.id, 3, 'posts_in_district');
    await suggestPerson(v.id, 2, 'candidate_in_district');
    await suggestPerson(v.id, 1, 'candidate_on_issue');
    const served = await views(v.auth, { limit: '30' });
    expect(served.map((view) => [view.targetType, view.reason, view.reasonLabelKey])).toStrictEqual(
      [
        ['user', 'co_follow', 'feed:suggestion.coFollow'],
        ['user', 'declared_in_district', 'feed:suggestion.declaredInDistrict'],
        ['user', 'posts_in_district', 'feed:suggestion.postsInDistrict'],
        ['person', 'candidate_in_district', 'feed:suggestion.candidateInDistrict'],
        ['person', 'candidate_on_issue', 'feed:suggestion.candidateOnIssue'],
      ],
    );
  });

  it('requires a session', async () => {
    await expectEnvelope(await list(null), 'unauthenticated');
    const row = await insertUser(db);
    const now = testApp.deps.clock.now();
    const expired = await signIn(db, row, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await list(expired), 'unauthenticated');
    const deleted = await signIn(db, row, 'bearer');
    await db.delete(sessions).where(eq(sessions.userId, row.id));
    await expectEnvelope(await list(deleted), 'unauthenticated');
  });

  it('needs finished onboarding', async () => {
    const v = await member({ onboardingStep: 'issues', onboardedAt: null });
    await suggestUser(v.id, 1);
    await expectEnvelope(await list(v.auth), 'onboarding_incomplete');
  });

  it('rejects invalid input', async () => {
    const v = await member();
    for (const limit of ['0', '31', 'x', '1.5']) {
      const body = await expectEnvelope(await list(v.auth, { limit }), 'invalid_request');
      expect(body, limit).toMatchObject({ error: { fields: { limit: expect.any(String) } } });
    }
  });

  it('envelope on every error', async () => {
    const v = await member();
    await expectEnvelope(await list(v.auth, { limit: '0' }), 'invalid_request');
    await expectEnvelope(await list(null), 'unauthenticated');
    const midway = await member({ onboardingStep: 'location', onboardedAt: null });
    await expectEnvelope(await list(midway.auth), 'onboarding_incomplete');
    const limited = await member();
    const now = testApp.deps.clock.now();
    await insertRateCounter(db, {
      key: `u:${limited.id}:list:1m`,
      windowStart: new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS),
      count: LISTS_PER_MINUTE,
    });
    await expectEnvelope(await list(limited.auth), 'rate_limited');
  });

  it('rate-limited', async () => {
    const v = await member();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(db, {
      key: `u:${v.id}:list:1m`,
      windowStart,
      count: LISTS_PER_MINUTE,
    });
    // The 61st within a minute.
    const response = await list(v.auth);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('no query per item', async () => {
    const small = await member();
    const large = await member();
    await suggestUser(small.id, 3);
    await suggestUser(small.id, 2);
    await suggestPerson(small.id, 1);
    for (let i = 0; i < 20; i += 1) {
      await suggestUser(large.id, 100 - i);
    }
    for (let i = 0; i < 10; i += 1) {
      await suggestPerson(large.id, 50 - i);
    }
    // A first request loads the app's caches.
    await views(small.auth);
    expect(await views(small.auth)).toHaveLength(3);
    const forThree = testApp.statementCount();
    expect(await views(large.auth, { limit: '30' })).toHaveLength(30);
    const forThirty = testApp.statementCount();
    expect(forThirty).toBe(forThree);
  });
});
