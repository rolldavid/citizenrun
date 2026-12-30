import { follows, roomJoinIntents, roomMembers } from '@citizenrun/db';
import {
  insertBlock,
  insertFollow,
  insertPerson,
  insertRateCounter,
  insertUser,
  makeFollow,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  FollowUserResponseSchema,
  LIMITS,
  NotifyEventSchema,
} from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { turn } from '../../services/rooms/testing/world.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-USR-05: TEST-api-USR for POST /v1/users/:id/follow.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// follow.write: 60 a minute per user.
const FOLLOWS_PER_MINUTE = 60;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Signed = { id: string; auth: TestAuth };

/** A finished user `ageMs` old at the clock's time, signed in by bearer unless told otherwise. */
async function member(
  ageMs: number = 30 * DAY_MS,
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<Signed> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - ageMs);
  const row = await insertUser(testApp.deps.db, {
    createdAt,
    onboardedAt: createdAt,
    ...overrides,
  });
  return { id: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

function follow(targetId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(`/v1/users/${targetId}/follow`, options);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<string> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const text = await response.text();
  const body: unknown = JSON.parse(text);
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return text;
}

async function followRows(followerId: string, targetId?: string) {
  return testApp.deps.db
    .select()
    .from(follows)
    .where(
      targetId === undefined
        ? eq(follows.followerId, followerId)
        : and(eq(follows.followerId, followerId), eq(follows.targetId, targetId)),
    );
}

/** The follow notifications raised by this follower. */
async function followEvents(followerId: string): Promise<unknown[]> {
  const jobs = await queuedJobs(testApp.deps.db, 'notify.event');
  return jobs
    .map((job) => job.data)
    .filter(
      (data) =>
        typeof data === 'object' &&
        data !== null &&
        'followerId' in data &&
        data.followerId === followerId,
    );
}

/** `count` follows by the user of other targets, the oldest at `oldest`, the rest a second apart. */
async function priorFollows(
  followerId: string,
  count: number,
  oldest: Date,
  targetType: 'office' | 'person' | 'user' = 'office',
): Promise<void> {
  await testApp.deps.db.insert(follows).values(
    Array.from({ length: count }, (_, index) =>
      makeFollow({
        followerId,
        targetType,
        createdAt: new Date(oldest.getTime() + index * SECOND_MS),
      }),
    ),
  );
}

describe('POST /v1/users/:id/follow', () => {
  it('ok', async () => {
    const viewer = await member();
    const target = await member();
    const response = await follow(target.id, { auth: viewer.auth });
    expect(response.status).toBe(200);
    expect(FollowUserResponseSchema.parse(await response.json())).toEqual({
      following: true,
      followerCount: 1,
    });
    const rows = await followRows(viewer.id, target.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.targetType).toBe('user');
    expect(rows[0]?.createdAt.toISOString()).toBe(testApp.deps.clock.now().toISOString());
  });

  it('rejects invalid input', async () => {
    const viewer = await member();
    const text = await expectEnvelope(
      await follow('not-a-uuid', { auth: viewer.auth }),
      'invalid_request',
    );
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { id: 'invalid_format' } } });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await follow(UNKNOWN_ID), 'unauthenticated');
    const viewer = await member();
    await expectEnvelope(await follow('not-a-uuid', { auth: viewer.auth }), 'invalid_request');
    await expectEnvelope(await follow(UNKNOWN_ID, { auth: viewer.auth }), 'not_found');
    await expectEnvelope(await follow(viewer.id, { auth: viewer.auth }), 'cannot_follow_self');
  });

  it('requires a session', async () => {
    const target = await member();
    await expectEnvelope(await follow(target.id), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await follow(target.id, { auth: expired }), 'unauthenticated');
    expect(await followRows(row.id)).toHaveLength(0);
  });

  it('needs finished onboarding', async () => {
    const target = await member();
    const viewer = await member(30 * DAY_MS, { onboardingStep: 'issues', onboardedAt: null });
    await expectEnvelope(await follow(target.id, { auth: viewer.auth }), 'onboarding_incomplete');
    expect(await followRows(viewer.id)).toHaveLength(0);
  });

  it('a viewer mid-onboarding gets 403 onboarding_incomplete', async () => {
    const target = await member();
    const viewer = await member(DAY_MS, { onboardingStep: 'location', onboardedAt: null });
    await expectEnvelope(await follow(target.id, { auth: viewer.auth }), 'onboarding_incomplete');
    expect(await followEvents(viewer.id)).toEqual([]);
  });

  it('checks origin on cookie writes', async () => {
    const target = await member();
    const viewer = await member(30 * DAY_MS, {}, 'cookie');
    const { auth } = viewer;
    await expectEnvelope(await follow(target.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await follow(target.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await follow(target.id, { auth, client: 'ios/1.4.0' }), 'origin_rejected');
    expect(await followRows(viewer.id)).toHaveLength(0);
    expect((await follow(target.id, { auth })).status).toBe(200);
    const bearer = await member();
    expect((await follow(target.id, { auth: bearer.auth, origin: null })).status).toBe(200);
  });

  it('suspended accounts cannot write', async () => {
    const target = await member();
    const viewer = await member(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    await expectEnvelope(await follow(target.id, { auth: viewer.auth }), 'account_suspended');
    expect(await followRows(viewer.id)).toHaveLength(0);
    expect((await testApp.request.get('/v1/me/blocks', { auth: viewer.auth })).status).toBe(200);
  });

  it('a suspended viewer gets 403 account_suspended', async () => {
    const target = await member();
    const viewer = await member(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'spam',
    });
    await expectEnvelope(await follow(target.id, { auth: viewer.auth }), 'account_suspended');
    expect(await followEvents(viewer.id)).toEqual([]);
  });

  it('hides what the viewer may not see', async () => {
    const viewer = await member();
    const missing = await expectEnvelope(
      await follow(UNKNOWN_ID, { auth: viewer.auth }),
      'not_found',
    );
    const suspended = await member(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    const deleting = await member(30 * DAY_MS, { status: 'deleting' });
    const blocker = await member();
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: viewer.id });
    for (const hidden of [suspended, deleting, blocker]) {
      expect(
        await expectEnvelope(await follow(hidden.id, { auth: viewer.auth }), 'not_found'),
      ).toBe(missing);
    }
    expect(await followRows(viewer.id)).toHaveLength(0);
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const target = await member();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:follow:1m`,
      windowStart,
      count: FOLLOWS_PER_MINUTE,
    });
    const response = await follow(target.id, { auth: viewer.auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await followRows(viewer.id)).toHaveLength(0);
  });

  it('repeat is safe', async () => {
    const viewer = await member();
    const target = await member();
    for (let call = 0; call < 3; call += 1) {
      const response = await follow(target.id, { auth: viewer.auth });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ following: true, followerCount: 1 });
    }
    expect(await followRows(viewer.id, target.id)).toHaveLength(1);
  });

  it('follow then repeat gives one row and one notification', async () => {
    const viewer = await member();
    const target = await member();
    expect((await follow(target.id, { auth: viewer.auth })).status).toBe(200);
    expect((await follow(target.id, { auth: viewer.auth })).status).toBe(200);
    expect(await followRows(viewer.id, target.id)).toHaveLength(1);
    expect(await followEvents(viewer.id)).toEqual([
      { event: 'follow', followerId: viewer.id, targetType: 'user', targetId: target.id },
    ]);
  });

  it('following oneself is 422 cannot_follow_self', async () => {
    const viewer = await member();
    await expectEnvelope(await follow(viewer.id, { auth: viewer.auth }), 'cannot_follow_self');
    expect(await followRows(viewer.id)).toHaveLength(0);
  });

  it('a blocked pair is 404', async () => {
    const blocker = await member();
    const blocked = await member();
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: blocked.id });
    await expectEnvelope(await follow(blocked.id, { auth: blocker.auth }), 'not_found');
    await expectEnvelope(await follow(blocker.id, { auth: blocked.auth }), 'not_found');
    expect(await followRows(blocker.id)).toHaveLength(0);
    expect(await followRows(blocked.id)).toHaveLength(0);
    expect(await followEvents(blocker.id)).toEqual([]);
  });

  it('the 101st follow of a 3-day-old account in 24 hours is 429 with Retry-After', async () => {
    const viewer = await member(3 * DAY_MS);
    const target = await member();
    const now = testApp.deps.clock.now();
    const oldest = new Date(now.getTime() - 20 * HOUR_MS);
    await priorFollows(viewer.id, LIMITS.followsPerDay.newAccount, oldest);
    const response = await follow(target.id, { auth: viewer.auth });
    await expectEnvelope(response, 'daily_limit_reached');
    const wait = Math.ceil((oldest.getTime() + DAY_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(wait));
    expect(await followRows(viewer.id, target.id)).toHaveLength(0);
    expect(await followEvents(viewer.id)).toEqual([]);
  });

  it("an established account's 401st likewise", async () => {
    const viewer = await member(30 * DAY_MS);
    const target = await member();
    const now = testApp.deps.clock.now();
    const oldest = new Date(now.getTime() - 23 * HOUR_MS);
    await priorFollows(viewer.id, LIMITS.followsPerDay.established - 1, oldest);
    // The 400th is allowed.
    expect((await follow((await member()).id, { auth: viewer.auth })).status).toBe(200);
    const response = await follow(target.id, { auth: viewer.auth });
    await expectEnvelope(response, 'daily_limit_reached');
    const wait = Math.ceil((oldest.getTime() + DAY_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(wait));
    // Follows older than 24 hours do not count.
    const fresh = await member(30 * DAY_MS);
    await priorFollows(
      fresh.id,
      LIMITS.followsPerDay.established,
      new Date(now.getTime() - DAY_MS - HOUR_MS),
    );
    expect((await follow(target.id, { auth: fresh.auth })).status).toBe(200);
  });

  it('office and person follows count toward the limit', async () => {
    const viewer = await member(3 * DAY_MS);
    const target = await member();
    const oldest = new Date(testApp.deps.clock.now().getTime() - HOUR_MS);
    const half = LIMITS.followsPerDay.newAccount / 2;
    await priorFollows(viewer.id, half, oldest, 'office');
    await priorFollows(viewer.id, LIMITS.followsPerDay.newAccount - half, oldest, 'person');
    await expectEnvelope(await follow(target.id, { auth: viewer.auth }), 'daily_limit_reached');
  });

  it('a follow that exists answers at the limit', async () => {
    const viewer = await member(3 * DAY_MS);
    const target = await member();
    const oldest = new Date(testApp.deps.clock.now().getTime() - HOUR_MS);
    await insertFollow(testApp.deps.db, {
      followerId: viewer.id,
      targetType: 'user',
      targetId: target.id,
      createdAt: oldest,
    });
    await priorFollows(viewer.id, LIMITS.followsPerDay.newAccount - 1, oldest);
    const response = await follow(target.id, { auth: viewer.auth });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ following: true, followerCount: 1 });
    expect(await followEvents(viewer.id)).toEqual([]);
  });

  it('followerCount answers the new count', async () => {
    const target = await member();
    const person = await insertPerson(testApp.deps.db, { claimedBy: target.id });
    const personFan = await member();
    await insertFollow(testApp.deps.db, {
      followerId: personFan.id,
      targetType: 'person',
      targetId: person.id,
    });
    const first = await member();
    expect(await (await follow(target.id, { auth: first.auth })).json()).toEqual({
      following: true,
      followerCount: 2,
    });
    // A follower of the person already counts once.
    expect(await (await follow(target.id, { auth: personFan.auth })).json()).toEqual({
      following: true,
      followerCount: 2,
    });
    const third = await member();
    expect(await (await follow(target.id, { auth: third.auth })).json()).toEqual({
      following: true,
      followerCount: 3,
    });
  });

  it('a follow of the owner of a candidate page adds no discussion', async () => {
    const { db } = testApp.deps;
    const viewer = await member();
    const owner = await member();
    await insertPerson(db, { claimedBy: owner.id });
    const answer = await follow(owner.id, { auth: viewer.auth });
    expect(await answer.json()).toEqual({ following: true, followerCount: 1 });
    expect(await db.select().from(roomMembers)).toEqual([]);
    expect(await db.select().from(roomJoinIntents)).toEqual([]);
    expect((await queuedJobs(db, 'notify.event')).map(({ data }) => data)).toEqual([
      { event: 'follow', followerId: viewer.id, targetType: 'user', targetId: owner.id },
    ]);
  });

  it.each(['the account first', 'the page first'])(
    'who follows the owner and the page is in the discussion once, by the page: %s',
    async (order) => {
      const { db } = testApp.deps;
      await turn(testApp, 'room_joins_open', true);
      const viewer = await member();
      const owner = await member();
      const person = await insertPerson(db, { claimedBy: owner.id });
      const paths = [`/v1/users/${owner.id}/follow`, `/v1/people/${person.id}/follow`];
      for (const path of order === 'the page first' ? paths.reverse() : paths) {
        expect((await testApp.request.post(path, { auth: viewer.auth })).status).toBe(200);
      }
      expect(await db.select().from(roomMembers)).toMatchObject([
        { userId: viewer.id, status: 'active', entry: 'follow', viaSubjectId: person.id, epoch: 1 },
      ]);
      const events = (await queuedJobs(db, 'notify.event')).map(({ data }) =>
        NotifyEventSchema.parse(data),
      );
      expect(events.filter(({ event }) => event === 'discussion_added')).toHaveLength(1);

      // Both follows end with an unfollow of the account, and the chat stays.
      const ended = await testApp.request.delete(`/v1/users/${owner.id}/follow`, {
        auth: viewer.auth,
      });
      expect(await ended.json()).toEqual({ following: false, followerCount: 0 });
      expect(await db.select().from(roomMembers)).toMatchObject([{ status: 'active' }]);
    },
  );
});
