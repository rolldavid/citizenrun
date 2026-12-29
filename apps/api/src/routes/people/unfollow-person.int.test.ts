import { follows } from '@citizenrun/db';
import { insertFollow, insertPerson, insertRateCounter } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { candidateIn, memberOf } from '../../services/people/testing/candidates.ts';
import { turn } from '../../services/rooms/testing/world.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-PPL-04: TEST-api-PPL for DELETE /v1/people/:id/follow.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// people_write: 30 a minute per user.
const PEOPLE_WRITES_PER_MINUTE = 30;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  await turn(testApp, 'room_joins_open', true);
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

function unfollow(personId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.delete(`/v1/people/${personId}/follow`, options);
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

async function followRows(userId: string) {
  return testApp.deps.db.select().from(follows).where(eq(follows.followerId, userId));
}

/** A claimed candidate, and a viewer following both the person and its owner. */
async function followedBoth() {
  const { db } = testApp.deps;
  const owner = await memberOf(testApp);
  const person = await candidateIn(testApp, 'ZZ', { claimedBy: owner.user.id });
  const viewer = await memberOf(testApp);
  await insertFollow(db, { followerId: viewer.user.id, targetType: 'person', targetId: person.id });
  await insertFollow(db, {
    followerId: viewer.user.id,
    targetType: 'user',
    targetId: owner.user.id,
  });
  return { owner, person, viewer };
}

describe('DELETE /v1/people/:id/follow', () => {
  it('ok', async () => {
    const { db } = testApp.deps;
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp);
    await insertFollow(db, { followerId: user.id, targetType: 'person', targetId: person.id });
    const response = await unfollow(person.id, { auth });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      following: false,
      chat: { state: 'none', roomId: null },
    });
    expect(await followRows(user.id)).toHaveLength(0);
  });

  it('rejects invalid input', async () => {
    const { auth } = await memberOf(testApp);
    const text = await expectEnvelope(await unfollow('not-a-uuid', { auth }), 'invalid_request');
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { id: expect.any(String) } } });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await unfollow(UNKNOWN_ID), 'unauthenticated');
    const { auth } = await memberOf(testApp);
    await expectEnvelope(await unfollow('not-a-uuid', { auth }), 'invalid_request');
    await expectEnvelope(await unfollow(UNKNOWN_ID, { auth }), 'not_found');
  });

  it('requires a session', async () => {
    const person = await candidateIn(testApp);
    await expectEnvelope(await unfollow(person.id), 'unauthenticated');
  });

  it('checks origin on cookie writes', async () => {
    const { db } = testApp.deps;
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp, { kind: 'cookie' });
    await insertFollow(db, { followerId: user.id, targetType: 'person', targetId: person.id });
    await expectEnvelope(await unfollow(person.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await unfollow(person.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    expect(await followRows(user.id)).toHaveLength(1);
    expect((await unfollow(person.id, { auth })).status).toBe(200);
    expect(await followRows(user.id)).toHaveLength(0);
  });

  it('suspended accounts cannot write', async () => {
    const { db } = testApp.deps;
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp, {
      overrides: {
        status: 'suspended',
        suspendedAt: testApp.deps.clock.now(),
        suspendedReason: 'other',
      },
    });
    await insertFollow(db, { followerId: user.id, targetType: 'person', targetId: person.id });
    await expectEnvelope(await unfollow(person.id, { auth }), 'account_suspended');
    expect(await followRows(user.id)).toHaveLength(1);
  });

  it('rate-limited', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${user.id}:pwrite:1m`,
      windowStart,
      count: PEOPLE_WRITES_PER_MINUTE,
    });
    const response = await unfollow(person.id, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('repeat is safe', async () => {
    const { person, viewer } = await followedBoth();
    for (let call = 0; call < 3; call += 1) {
      const response = await unfollow(person.id, { auth: viewer.auth });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        following: false,
        chat: { state: 'none', roomId: null },
      });
    }
    expect(await followRows(viewer.user.id)).toHaveLength(0);
  });

  it('unfollowing the person removes the owner-user follow too', async () => {
    const { db } = testApp.deps;
    const { owner, person, viewer } = await followedBoth();
    // A follow of someone else stays.
    const elsewhere = await memberOf(testApp);
    await insertFollow(db, {
      followerId: viewer.user.id,
      targetType: 'user',
      targetId: elsewhere.user.id,
    });
    expect((await unfollow(person.id, { auth: viewer.auth })).status).toBe(200);
    const left = await followRows(viewer.user.id);
    expect(left.map((row) => row.targetId)).toEqual([elsewhere.user.id]);
    const detail = await testApp.request.get(`/v1/people/${person.id}`, { auth: viewer.auth });
    expect(await detail.json()).toMatchObject({ viewer: { following: false }, followerCount: 0 });
    expect(owner.user.id).not.toBe(viewer.user.id);
  });

  it('twice gives 200', async () => {
    const person = await candidateIn(testApp);
    const { auth } = await memberOf(testApp);
    expect((await unfollow(person.id, { auth })).status).toBe(200);
    expect((await unfollow(person.id, { auth })).status).toBe(200);
  });

  it('a merged person removes the follow of the survivor', async () => {
    const { db } = testApp.deps;
    const { person: survivor, viewer } = await followedBoth();
    const merged = await insertPerson(db, { mergedInto: survivor.id });
    expect((await unfollow(merged.id, { auth: viewer.auth })).status).toBe(200);
    expect(await followRows(viewer.user.id)).toHaveLength(0);
  });

  it('an unknown person gets 404', async () => {
    const { auth } = await memberOf(testApp);
    await expectEnvelope(await unfollow(UNKNOWN_ID, { auth }), 'not_found');
    const rosterOnly = await insertPerson(testApp.deps.db, { rosterOnly: true });
    await expectEnvelope(await unfollow(rosterOnly.id, { auth }), 'not_found');
  });
});
