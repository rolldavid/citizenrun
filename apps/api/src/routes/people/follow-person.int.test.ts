import { follows } from '@citizenrun/db';
import { insertBlock, insertPerson, insertRateCounter, makeFollow } from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  FollowPersonResponseSchema,
  LIMITS,
  NotifyEventSchema,
} from '@citizenrun/shared';
import type { ErrorCode, NotifyEvent } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { followPerson } from '../../services/people/follow-person.ts';
import { candidateIn, memberOf } from '../../services/people/testing/candidates.ts';
import { turn } from '../../services/rooms/testing/world.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-PPL-03: TEST-api-PPL for POST /v1/people/:id/follow.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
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

function follow(personId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(`/v1/people/${personId}/follow`, options);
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

async function followRows(userId: string, targetId?: string) {
  return testApp.deps.db
    .select()
    .from(follows)
    .where(
      targetId === undefined
        ? eq(follows.followerId, userId)
        : and(eq(follows.followerId, userId), eq(follows.targetId, targetId)),
    );
}

/** Every queued notice, by the name of its event. */
async function notifyEvents(): Promise<NotifyEvent[]> {
  const jobs = await queuedJobs(testApp.deps.db, 'notify.event');
  return jobs
    .map(({ data }) => NotifyEventSchema.parse(data))
    .sort((one, other) => one.event.localeCompare(other.event));
}

/** Follows, and gives the room of the chat it brought. */
async function followedChat(personId: string, auth: TestAuth): Promise<string> {
  const response = await follow(personId, { auth });
  expect(response.status).toBe(200);
  const { chat } = FollowPersonResponseSchema.parse(await response.json());
  return chat?.roomId ?? '';
}

/** A claimed candidate and its owner. */
async function claimedCandidate() {
  const owner = await memberOf(testApp);
  const person = await candidateIn(testApp, 'ZZ', { claimedBy: owner.user.id });
  return { owner, person };
}

describe('POST /v1/people/:id/follow', () => {
  it('ok', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp);
    const response = await follow(person.id, { auth });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      following: true,
      chat: { state: 'joined', roomId: expect.any(String) as string },
    });
    const rows = await followRows(user.id, person.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.targetType).toBe('person');
  });

  it('rejects invalid input', async () => {
    const { auth } = await memberOf(testApp);
    const text = await expectEnvelope(await follow('not-a-uuid', { auth }), 'invalid_request');
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { id: expect.any(String) } } });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await follow(UNKNOWN_ID), 'unauthenticated');
    const { auth } = await memberOf(testApp);
    await expectEnvelope(await follow('not-a-uuid', { auth }), 'invalid_request');
    await expectEnvelope(await follow(UNKNOWN_ID, { auth }), 'not_found');
    const retired = await candidateIn(testApp, 'ZZ', {
      retiredAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    await expectEnvelope(await follow(retired.id, { auth }), 'person_retired');
  });

  it('requires a session', async () => {
    const person = await candidateIn(testApp);
    await expectEnvelope(await follow(person.id), 'unauthenticated');
  });

  it('needs finished onboarding', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp, {
      overrides: { onboardingStep: 'issues', onboardedAt: null },
    });
    await expectEnvelope(await follow(person.id, { auth }), 'onboarding_incomplete');
    expect(await followRows(user.id)).toHaveLength(0);
  });

  it('checks origin on cookie writes', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp, { kind: 'cookie' });
    await expectEnvelope(await follow(person.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await follow(person.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await follow(person.id, { auth, client: 'ios/1.4.0' }), 'origin_rejected');
    expect(await followRows(user.id)).toHaveLength(0);
    expect((await follow(person.id, { auth })).status).toBe(200);
    const bearer = await memberOf(testApp);
    expect((await follow(person.id, { auth: bearer.auth, origin: null })).status).toBe(200);
  });

  it('suspended accounts cannot write', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp, {
      overrides: {
        status: 'suspended',
        suspendedAt: testApp.deps.clock.now(),
        suspendedReason: 'other',
      },
    });
    await expectEnvelope(await follow(person.id, { auth }), 'account_suspended');
    expect(await followRows(user.id)).toHaveLength(0);
    expect((await testApp.request.get(`/v1/people/${person.id}`, { auth })).status).toBe(200);
  });

  it('hides what the viewer may not see', async () => {
    const { auth } = await memberOf(testApp);
    const rosterOnly = await insertPerson(testApp.deps.db, { rosterOnly: true });
    const unknown = await expectEnvelope(await follow(UNKNOWN_ID, { auth }), 'not_found');
    const hidden = await expectEnvelope(await follow(rosterOnly.id, { auth }), 'not_found');
    expect(unknown.replace(/"requestId":"[^"]*"/, '')).toBe(
      hidden.replace(/"requestId":"[^"]*"/, ''),
    );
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
    const response = await follow(person.id, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await followRows(user.id)).toHaveLength(0);
  });

  it('repeat is safe', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp);
    for (let call = 0; call < 3; call += 1) {
      const response = await follow(person.id, { auth });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        following: true,
        chat: { state: 'joined', roomId: expect.any(String) as string },
      });
    }
    expect(await followRows(user.id, person.id)).toHaveLength(1);
  });

  it('twice gives one row, one job for the person and one for the chat', async () => {
    const { person } = await claimedCandidate();
    const { user, auth } = await memberOf(testApp);
    const roomId = await followedChat(person.id, auth);
    expect(await notifyEvents()).toEqual([
      { event: 'discussion_added', userId: user.id, roomId },
      { event: 'follow', followerId: user.id, targetType: 'person', targetId: person.id },
    ]);

    // Queued notices of chats are thrown together for some minutes, which would hide a second one.
    await testApp.deps.db.execute(sql`delete from pgboss.job where name = 'notify.event'`);
    expect(await followedChat(person.id, auth)).toBe(roomId);
    expect(await notifyEvents()).toEqual([]);
    expect(await followRows(user.id, person.id)).toHaveLength(1);
  });

  it("an unclaimed person's follow enqueues nothing but the notice of the chat", async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp);
    const roomId = await followedChat(person.id, auth);
    expect(await notifyEvents()).toEqual([{ event: 'discussion_added', userId: user.id, roomId }]);
  });

  it('a follow of a merged person is written for the survivor', async () => {
    const { owner, person: survivor } = await claimedCandidate();
    const merged = await insertPerson(testApp.deps.db, { mergedInto: survivor.id });
    const { user, auth } = await memberOf(testApp);
    expect((await follow(merged.id, { auth })).status).toBe(200);
    const rows = await followRows(user.id);
    expect(rows.map((row) => row.targetId)).toEqual([survivor.id]);
    expect((await notifyEvents()).filter(({ event }) => event === 'follow')).toEqual([
      { event: 'follow', followerId: user.id, targetType: 'person', targetId: survivor.id },
    ]);
    expect(owner.user.id).not.toBe(user.id);
  });

  it('a blocked pair gets 403', async () => {
    const { owner, person } = await claimedCandidate();
    const blocked = await memberOf(testApp);
    const blocker = await memberOf(testApp);
    await insertBlock(testApp.deps.db, { blockerId: owner.user.id, blockedId: blocked.user.id });
    await insertBlock(testApp.deps.db, { blockerId: blocker.user.id, blockedId: owner.user.id });
    for (const viewer of [blocked, blocker]) {
      await expectEnvelope(await follow(person.id, { auth: viewer.auth }), 'forbidden');
      expect(await followRows(viewer.user.id)).toHaveLength(0);
    }
    expect(await notifyEvents()).toEqual([]);
  });

  it('a retired person gets 422 person_retired', async () => {
    const retired = await candidateIn(testApp, 'ZZ', {
      retiredAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const { user, auth } = await memberOf(testApp);
    await expectEnvelope(await follow(retired.id, { auth }), 'person_retired');
    expect(await followRows(user.id)).toHaveLength(0);
  });

  it('the 101st follow of a 3-day-old account in 24 hours gets 429 daily_limit_reached, office and user follows included', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp, { ageMs: 3 * DAY_MS });
    const now = testApp.deps.clock.now();
    const oldest = new Date(now.getTime() - 20 * HOUR_MS);
    const kinds = ['office', 'user', 'person'] as const;
    await testApp.deps.db.insert(follows).values(
      Array.from({ length: LIMITS.followsPerDay.newAccount }, (_, index) =>
        makeFollow({
          followerId: user.id,
          targetType: kinds[index % kinds.length] ?? 'office',
          createdAt: new Date(oldest.getTime() + index * SECOND_MS),
        }),
      ),
    );
    const response = await follow(person.id, { auth });
    await expectEnvelope(response, 'daily_limit_reached');
    const wait = Math.ceil((oldest.getTime() + DAY_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(wait));
    expect(await followRows(user.id, person.id)).toHaveLength(0);
  });

  it('a rolled-back follow leaves no job', async () => {
    const { person } = await claimedCandidate();
    const { user } = await memberOf(testApp);
    const failing: TestApp['deps'] = {
      ...testApp.deps,
      queue: {
        ...testApp.deps.queue,
        enqueue: async (name, payload, options) => {
          await testApp.deps.queue.enqueue(name, payload, options);
          throw new Error('Fixture failure after the enqueue');
        },
      },
    };
    await expect(
      followPerson(failing, {
        viewer: { userId: user.id, createdAt: user.createdAt },
        personId: person.id,
        now: testApp.deps.clock.now(),
      }),
    ).rejects.toThrow('Fixture failure after the enqueue');
    expect(await followRows(user.id)).toHaveLength(0);
    expect(await notifyEvents()).toEqual([]);
  });
});
