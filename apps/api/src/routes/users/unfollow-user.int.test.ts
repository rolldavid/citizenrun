import { follows, users } from '@citizenrun/db';
import {
  insertFollow,
  insertOffice,
  insertPerson,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, UnfollowUserResponseSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-USR-06: TEST-api-USR for DELETE /v1/users/:id/follow (R-158, PC3C-38).
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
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

async function member(
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<Signed> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { id: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

function unfollow(targetId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.delete(`/v1/users/${targetId}/follow`, options);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

async function followRows(followerId: string) {
  return testApp.deps.db.select().from(follows).where(eq(follows.followerId, followerId));
}

/** The viewer follows the target user. */
async function following(viewerId: string, targetId: string): Promise<void> {
  await insertFollow(testApp.deps.db, { followerId: viewerId, targetType: 'user', targetId });
}

describe('DELETE /v1/users/:id/follow', () => {
  it('ok', async () => {
    const viewer = await member();
    const target = await member();
    const other = await member();
    await following(viewer.id, target.id);
    await following(other.id, target.id);
    const response = await unfollow(target.id, { auth: viewer.auth });
    expect(response.status).toBe(200);
    expect(UnfollowUserResponseSchema.parse(await response.json())).toEqual({
      following: false,
      followerCount: 1,
    });
    expect(await followRows(viewer.id)).toHaveLength(0);
  });

  it('rejects invalid input', async () => {
    const viewer = await member();
    await expectEnvelope(await unfollow('not-a-uuid', { auth: viewer.auth }), 'invalid_request');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await unfollow(UNKNOWN_ID), 'unauthenticated');
    const viewer = await member();
    await expectEnvelope(await unfollow('not-a-uuid', { auth: viewer.auth }), 'invalid_request');
    await expectEnvelope(await unfollow(UNKNOWN_ID, { auth: viewer.auth }), 'not_found');
  });

  it('requires a session', async () => {
    const target = await member();
    await expectEnvelope(await unfollow(target.id), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    await following(row.id, target.id);
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await unfollow(target.id, { auth: expired }), 'unauthenticated');
    expect(await followRows(row.id)).toHaveLength(1);
  });

  it('checks origin on cookie writes', async () => {
    const target = await member();
    const viewer = await member({}, 'cookie');
    await following(viewer.id, target.id);
    const { auth } = viewer;
    await expectEnvelope(await unfollow(target.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await unfollow(target.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(
      await unfollow(target.id, { auth, client: 'ios/1.4.0' }),
      'origin_rejected',
    );
    expect(await followRows(viewer.id)).toHaveLength(1);
    expect((await unfollow(target.id, { auth })).status).toBe(200);
    expect(await followRows(viewer.id)).toHaveLength(0);
    const bearer = await member();
    expect((await unfollow(target.id, { auth: bearer.auth, origin: null })).status).toBe(200);
  });

  it('suspended accounts cannot write', async () => {
    const target = await member();
    const viewer = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    await following(viewer.id, target.id);
    await expectEnvelope(await unfollow(target.id, { auth: viewer.auth }), 'account_suspended');
    expect(await followRows(viewer.id)).toHaveLength(1);
    expect((await testApp.request.get('/v1/me/blocks', { auth: viewer.auth })).status).toBe(200);
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const target = await member();
    await following(viewer.id, target.id);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:follow:1m`,
      windowStart,
      count: FOLLOWS_PER_MINUTE,
    });
    const response = await unfollow(target.id, { auth: viewer.auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await followRows(viewer.id)).toHaveLength(1);
  });

  it('repeat is safe', async () => {
    const viewer = await member();
    const target = await member();
    await following(viewer.id, target.id);
    for (let call = 0; call < 3; call += 1) {
      const response = await unfollow(target.id, { auth: viewer.auth });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ following: false, followerCount: 0 });
    }
  });

  it('unfollow removes the user follow and the follow of their person', async () => {
    const viewer = await member();
    const target = await member();
    const { db } = testApp.deps;
    const person = await insertPerson(db, { claimedBy: target.id });
    const office = await insertOffice(db);
    const elsewhere = await insertPerson(db);
    await following(viewer.id, target.id);
    await insertFollow(db, { followerId: viewer.id, targetType: 'person', targetId: person.id });
    await insertFollow(db, { followerId: viewer.id, targetType: 'office', targetId: office.id });
    await insertFollow(db, { followerId: viewer.id, targetType: 'person', targetId: elsewhere.id });
    expect((await unfollow(target.id, { auth: viewer.auth })).status).toBe(200);
    const left = await followRows(viewer.id);
    expect(left.map((row) => row.targetId).sort()).toEqual([office.id, elsewhere.id].sort());
    // No notification for an unfollow.
    const jobs = await queuedJobs(db, 'notify.event');
    expect(JSON.stringify(jobs.map((job) => job.data))).not.toContain(viewer.id);
  });

  it('a repeat is 200', async () => {
    const viewer = await member();
    const target = await member();
    expect((await unfollow(target.id, { auth: viewer.auth })).status).toBe(200);
    expect((await unfollow(target.id, { auth: viewer.auth })).status).toBe(200);
  });

  it('an unknown id is 404', async () => {
    const viewer = await member();
    await expectEnvelope(await unfollow(UNKNOWN_ID, { auth: viewer.auth }), 'not_found');
  });

  it('unfollowing a suspended user works', async () => {
    const viewer = await member();
    const target = await member();
    await following(viewer.id, target.id);
    // The target was suspended after the follow.
    await testApp.deps.db
      .update(users)
      .set({ status: 'suspended', suspendedAt: testApp.deps.clock.now(), suspendedReason: 'other' })
      .where(eq(users.id, target.id));
    const response = await unfollow(target.id, { auth: viewer.auth });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ following: false, followerCount: 0 });
    expect(await followRows(viewer.id)).toHaveLength(0);
  });
});
