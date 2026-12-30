import { sessions } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  insertBookmark,
  insertFollow,
  insertOffice,
  insertPerson,
  insertRateCounter,
  insertSuggestion,
  insertUser,
  setUserIssues,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  ListSuggestionsResponseSchema,
  SUGGESTIONS_LIMIT_DEFAULT,
  SUGGESTIONS_LIMIT_MAX,
} from '@citizenrun/shared';
import type { ErrorCode, SuggestionReason, SuggestionView } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// E-FEED-04 (TEST-api-FEED): the nightly suggestions, best first, leaving out what the viewer
// follows and what is no longer visible. The endpoint never computes a suggestion.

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

/** A live office suggested to the viewer, as J-suggestions.build writes one. */
async function suggestOffice(
  viewerId: string,
  score: number,
  overrides: Parameters<typeof insertOffice>[1] = {},
): Promise<string> {
  const office = await insertOffice(db, overrides);
  await insertSuggestion(db, {
    userId: viewerId,
    targetType: 'office',
    targetId: office.id,
    score,
    reason: 'similar_office',
  });
  return office.id;
}

function officeView(view: SuggestionView | undefined) {
  if (view?.targetType !== 'office') {
    throw new Error('The suggestion is not an office.');
  }
  return view;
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
    await suggestOffice(small.id, 2);
    await suggestPerson(small.id, 1);
    for (let i = 0; i < 10; i += 1) {
      await suggestUser(large.id, 100 - i);
      await suggestPerson(large.id, 80 - i);
      await suggestOffice(large.id, 60 - i);
    }
    // A first request loads the app's caches.
    await views(small.auth);
    expect(await views(small.auth)).toHaveLength(3);
    const forThree = testApp.statementCount();
    const thirty = await views(large.auth, { limit: '30' });
    const forThirty = testApp.statementCount();
    expect(thirty).toHaveLength(30);
    expect(thirty.filter((view) => view.targetType === 'office')).toHaveLength(10);
    expect(forThirty).toBe(forThree);
  });

  it('returns an office suggestion', async () => {
    const v = await member();
    const office = await insertOffice(db);
    await insertSuggestion(db, {
      userId: v.id,
      targetType: 'office',
      targetId: office.id,
      score: 0.55,
      reason: 'similar_office',
    });
    const response = await list(v.auth);
    const text = await response.text();
    expect(response.status, text).toBe(200);
    const page = ListSuggestionsResponseSchema.parse(JSON.parse(text));
    expect(page.nextCursor).toBeNull();
    expect(page.items).toHaveLength(1);
    const item = officeView(page.items[0]);
    expect(item.reason).toBe('similar_office');
    expect(item.reasonLabelKey).toBe('feed:suggestion.similarOffice');
    const [jurisdiction] = await db.execute<{ name: string }>(
      sql`select name from jurisdictions where id = ${office.jurisdictionId}::uuid`,
      'objects',
    );
    expect(item.office.id).toBe(office.id);
    expect(item.office.slug).toBe(office.slug);
    expect(item.office.title).toBe(office.title);
    expect(item.office.officeTypeId).toBe(office.officeTypeId);
    expect(item.office.jurisdiction.name).toBe(jurisdiction?.name);
    expect(item.office.viewer).toStrictEqual({
      following: false,
      bookmarked: false,
      running: false,
      declarationId: null,
    });
  });

  it("the office is the viewer's summary", async () => {
    const v = await member();
    const officeId = await suggestOffice(v.id, 0.55);
    const before = officeView((await views(v.auth))[0]);
    expect(before.office.viewer.bookmarked).toBe(false);
    expect(before.office.impactMode).toBe('single_issue');
    // Bookmarked after the build: the item stays, with the viewer's flag.
    await insertBookmark(db, { userId: v.id, officeId });
    await setUserIssues(db, v.id);
    const after = officeView((await views(v.auth))[0]);
    expect(after.office.id).toBe(officeId);
    expect(after.office.viewer.bookmarked).toBe(true);
    expect(after.office.impactMode).toBe('personal');
  });

  it('an office followed since the build is left out', async () => {
    const v = await member();
    const officeId = await suggestOffice(v.id, 0.55);
    expect(await ids(v.auth)).toStrictEqual([officeId]);
    const followed = await testApp.request.post(`/v1/offices/${officeId}/follow`, {
      auth: v.auth,
    });
    expect(followed.status, await followed.text()).toBe(200);
    expect(await ids(v.auth)).toStrictEqual([]);
    const unfollowed = await testApp.request.delete(`/v1/offices/${officeId}/follow`, {
      auth: v.auth,
    });
    expect(unfollowed.status, await unfollowed.text()).toBe(200);
    expect(await ids(v.auth)).toStrictEqual([officeId]);
  });

  it('kinds are ordered by score', async () => {
    const v = await member();
    const user = await suggestUser(v.id, 0.9, 'co_follow');
    const office = await suggestOffice(v.id, 0.55);
    const person = await suggestPerson(v.id, 0.5, 'candidate_on_issue');
    const served = await views(v.auth, { limit: '3' });
    expect(served.map((view) => view.targetType)).toStrictEqual(['user', 'office', 'person']);
    expect(served.map(idOf)).toStrictEqual([user, office, person]);

    // A tie: 'office' sorts before 'user' as text.
    const w = await member();
    const tiedUser = await suggestUser(w.id, 0.6, 'co_follow');
    const tiedOffice = await suggestOffice(w.id, 0.6);
    expect(await ids(w.auth)).toStrictEqual([tiedOffice, tiedUser]);
  });

  it("the right column's three", async () => {
    const v = await member();
    const offices: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      offices.push(await suggestOffice(v.id, 0.55));
    }
    expect(await ids(v.auth, { limit: '3' })).toStrictEqual([...offices].sort().slice(0, 3));
  });

  it("another user's office suggestions never appear", async () => {
    const v = await member();
    const w = await member();
    const mine = await suggestOffice(v.id, 0.3);
    const theirs = await suggestOffice(w.id, 0.55);
    expect(await ids(v.auth, { limit: '30' })).toStrictEqual([mine]);
    expect(await ids(w.auth, { limit: '30' })).toStrictEqual([theirs]);
  });
});
