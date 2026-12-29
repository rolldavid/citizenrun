import { blocks, conversations, follows, helpOffers, messages, postTags } from '@citizenrun/db';
import {
  captureOsEvents,
  insertBlock,
  insertConversation,
  insertFollow,
  insertHelpOffer,
  insertMessage,
  insertOffice,
  insertPerson,
  insertPost,
  insertPostTag,
  insertRateCounter,
  insertUser,
  userOfEvent,
} from '@citizenrun/db/testing';
import { BlockUserResponseSchema, ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-USR-07: TEST-api-USR for POST /v1/users/:id/block (INV-31, PC3C-39).
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// block.write: 30 a minute per user.
const BLOCKS_PER_MINUTE = 30;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Signed = { id: string; handle: string; auth: TestAuth };

async function member(
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<Signed> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { id: row.id, handle: row.handle ?? '', auth: await signIn(testApp.deps.db, row, kind) };
}

function suspendedOverrides(): Parameters<typeof insertUser>[1] {
  return { status: 'suspended', suspendedAt: testApp.deps.clock.now(), suspendedReason: 'other' };
}

function block(targetId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(`/v1/users/${targetId}/block`, options);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<string> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const text = await response.text();
  const body: unknown = JSON.parse(text);
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return text;
}

async function blockRows(blockerId: string) {
  return testApp.deps.db.select().from(blocks).where(eq(blocks.blockerId, blockerId));
}

async function followTargets(followerId: string): Promise<string[]> {
  const rows = await testApp.deps.db
    .select({ targetId: follows.targetId })
    .from(follows)
    .where(eq(follows.followerId, followerId));
  return rows.map((row) => row.targetId).sort();
}

/** The statuses of the conversations still stored among `ids`, by id. */
async function conversationStatuses(ids: readonly string[]): Promise<Record<string, string>> {
  const rows = await testApp.deps.db
    .select({ id: conversations.id, status: conversations.status })
    .from(conversations)
    .where(inArray(conversations.id, [...ids]));
  return Object.fromEntries(rows.map((row) => [row.id, row.status]));
}

async function tagTargets(postId: string): Promise<string[]> {
  const rows = await testApp.deps.db
    .select({ targetId: postTags.targetId })
    .from(postTags)
    .where(eq(postTags.postId, postId));
  return rows.map((row) => row.targetId).sort();
}

describe('POST /v1/users/:id/block', () => {
  it('ok', async () => {
    const viewer = await member();
    const target = await member();
    const response = await block(target.id, { auth: viewer.auth });
    expect(response.status).toBe(200);
    expect(BlockUserResponseSchema.parse(await response.json())).toEqual({ blocked: true });
    const rows = await blockRows(viewer.id);
    expect(rows.map((row) => row.blockedId)).toEqual([target.id]);
    expect(rows[0]?.createdAt.toISOString()).toBe(testApp.deps.clock.now().toISOString());
  });

  it('rejects invalid input', async () => {
    const viewer = await member();
    const text = await expectEnvelope(
      await block('not-a-uuid', { auth: viewer.auth }),
      'invalid_request',
    );
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { id: 'invalid_format' } } });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await block(UNKNOWN_ID), 'unauthenticated');
    const viewer = await member();
    await expectEnvelope(await block('not-a-uuid', { auth: viewer.auth }), 'invalid_request');
    await expectEnvelope(await block(UNKNOWN_ID, { auth: viewer.auth }), 'not_found');
    await expectEnvelope(await block(viewer.id, { auth: viewer.auth }), 'cannot_block_self');
  });

  it('requires a session', async () => {
    const target = await member();
    await expectEnvelope(await block(target.id), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await block(target.id, { auth: expired }), 'unauthenticated');
    expect(await blockRows(row.id)).toHaveLength(0);
  });

  it('checks origin on cookie writes', async () => {
    const target = await member();
    const viewer = await member({}, 'cookie');
    const { auth } = viewer;
    await expectEnvelope(await block(target.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await block(target.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await block(target.id, { auth, client: 'ios/1.4.0' }), 'origin_rejected');
    expect(await blockRows(viewer.id)).toHaveLength(0);
    expect((await block(target.id, { auth })).status).toBe(200);
    const bearer = await member();
    expect((await block(target.id, { auth: bearer.auth, origin: null })).status).toBe(200);
  });

  it('suspended accounts cannot write', async () => {
    const target = await member();
    const viewer = await member(suspendedOverrides());
    await expectEnvelope(await block(target.id, { auth: viewer.auth }), 'account_suspended');
    expect(await blockRows(viewer.id)).toHaveLength(0);
    expect((await testApp.request.get('/v1/me/blocks', { auth: viewer.auth })).status).toBe(200);
  });

  it('a suspended viewer gets 403 account_suspended', async () => {
    const viewer = await member(suspendedOverrides());
    const target = await member();
    await insertFollow(testApp.deps.db, {
      followerId: target.id,
      targetType: 'user',
      targetId: viewer.id,
    });
    await expectEnvelope(await block(target.id, { auth: viewer.auth }), 'account_suspended');
    expect(await followTargets(target.id)).toEqual([viewer.id]);
  });

  it('hides what the viewer may not see', async () => {
    const viewer = await member();
    const missing = await expectEnvelope(
      await block(UNKNOWN_ID, { auth: viewer.auth }),
      'not_found',
    );
    const deleting = await member({ status: 'deleting' });
    expect(await expectEnvelope(await block(deleting.id, { auth: viewer.auth }), 'not_found')).toBe(
      missing,
    );
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const target = await member();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:block:1m`,
      windowStart,
      count: BLOCKS_PER_MINUTE,
    });
    const response = await block(target.id, { auth: viewer.auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await blockRows(viewer.id)).toHaveLength(0);
  });

  it('repeat is safe', async () => {
    const viewer = await member();
    const target = await member();
    for (let call = 0; call < 3; call += 1) {
      const response = await block(target.id, { auth: viewer.auth });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ blocked: true });
    }
    expect(await blockRows(viewer.id)).toHaveLength(1);
  });

  it('blocking removes follows, requests, offers and mutual tags', async () => {
    const { db } = testApp.deps;
    const a = await member();
    const b = await member();
    const c = await member();
    const pa = await insertPerson(db, { claimedBy: a.id });
    const pb = await insertPerson(db, { claimedBy: b.id });
    const office = await insertOffice(db);
    // Follows both ways, of the users and of their persons, plus follows that stay.
    for (const [follower, type, target] of [
      [a.id, 'user', b.id],
      [a.id, 'person', pb.id],
      [b.id, 'user', a.id],
      [b.id, 'person', pa.id],
      [a.id, 'office', office.id],
      [a.id, 'user', c.id],
      [b.id, 'user', c.id],
      [c.id, 'user', a.id],
      [c.id, 'user', b.id],
      [c.id, 'person', pa.id],
    ] as const) {
      await insertFollow(db, { followerId: follower, targetType: type, targetId: target });
    }
    // Tags of each other and of each other's person on each other's posts, plus tags that stay.
    const postA = await insertPost(db, { authorId: a.id });
    const postB = await insertPost(db, { authorId: b.id });
    const postC = await insertPost(db, { authorId: c.id });
    for (const [postId, type, target] of [
      [postA.id, 'user', b.id],
      [postA.id, 'person', pb.id],
      [postA.id, 'user', c.id],
      [postA.id, 'office', office.id],
      [postA.id, 'user', a.id],
      [postB.id, 'user', a.id],
      [postB.id, 'person', pa.id],
      [postB.id, 'user', c.id],
      [postC.id, 'user', a.id],
      [postC.id, 'user', b.id],
      [postC.id, 'person', pb.id],
    ] as const) {
      await insertPostTag(db, { postId, targetType: type, targetId: target });
    }
    // B's pending message request to A goes; A's request to C stays.
    const request = await insertConversation(db, {
      users: [b.id, a.id],
      status: 'request',
      requestedBy: b.id,
    });
    const other = await insertConversation(db, {
      users: [a.id, c.id],
      status: 'request',
      requestedBy: a.id,
    });
    // Help offers both ways go, a withdrawn one included; offers with C stay.
    for (const [offerer, candidate, withdrawnAt] of [
      [a.id, b.id, null],
      [b.id, a.id, testApp.deps.clock.now()],
      [a.id, c.id, null],
      [c.id, b.id, null],
    ] as const) {
      await insertHelpOffer(db, { userId: offerer, candidateUserId: candidate, withdrawnAt });
    }
    expect((await block(b.id, { auth: a.auth })).status).toBe(200);
    expect(await conversationStatuses([request.id, other.id])).toEqual({ [other.id]: 'request' });
    const offers = await db
      .select({ userId: helpOffers.userId, candidateUserId: helpOffers.candidateUserId })
      .from(helpOffers)
      .where(inArray(helpOffers.userId, [a.id, b.id, c.id]));
    expect(offers.map((row) => `${row.userId}>${row.candidateUserId}`).sort()).toEqual(
      [`${a.id}>${c.id}`, `${c.id}>${b.id}`].sort(),
    );
    expect(await followTargets(a.id)).toEqual([office.id, c.id].sort());
    expect(await followTargets(b.id)).toEqual([c.id]);
    expect(await followTargets(c.id)).toEqual([a.id, b.id, pa.id].sort());
    expect(await tagTargets(postA.id)).toEqual([a.id, c.id, office.id].sort());
    expect(await tagTargets(postB.id)).toEqual([c.id]);
    expect(await tagTargets(postC.id)).toEqual([a.id, b.id, pb.id].sort());
  });

  it('a pending request between them is deleted and an active conversation is kept', async () => {
    const { db } = testApp.deps;
    const a = await member({ onboardingStep: 'done' });
    const b = await member({ onboardingStep: 'done' });
    const c = await member({ onboardingStep: 'done' });
    const request = await insertConversation(db, {
      users: [a.id, b.id],
      status: 'request',
      requestedBy: a.id,
    });
    const requestMessage = await insertMessage(db, {
      conversationId: request.id,
      senderId: a.id,
    });
    const active = await insertConversation(db, { users: [a.id, c.id] });
    await insertMessage(db, { conversationId: active.id, senderId: c.id });
    const capture = await captureOsEvents(db);
    try {
      expect((await block(b.id, { auth: a.auth })).status).toBe(200);
      expect((await block(c.id, { auth: a.auth })).status).toBe(200);
      await capture.flush();
      // Each block refreshes both of its pair's badges, and what the one who blocks reads of rooms.
      expect(capture.events.map((event) => `${event.t}:${userOfEvent(event)}`).sort()).toEqual(
        [
          ...[a.id, b.id, a.id, c.id].map((id) => `unread:${id}`),
          ...[a.id, a.id].map((id) => `rooms_reset:${id}`),
        ].sort(),
      );
    } finally {
      await capture.stop();
    }
    expect(await conversationStatuses([request.id, active.id])).toEqual({
      [active.id]: 'active',
    });
    // The request's messages went with it.
    expect(await db.select().from(messages).where(eq(messages.id, requestMessage.id))).toEqual([]);
    // The kept conversation is hidden from both of its pair.
    for (const viewer of [a, c]) {
      const response = await testApp.request.get(`/v1/conversations/${active.id}`, {
        auth: viewer.auth,
      });
      expect(response.status).toBe(404);
    }
  });

  it("each side then gets 404 on the other's profile", async () => {
    const a = await member();
    const b = await member();
    expect((await testApp.request.get(`/v1/users/${b.handle}`, { auth: a.auth })).status).toBe(200);
    expect((await block(b.id, { auth: a.auth })).status).toBe(200);
    await expectEnvelope(
      await testApp.request.get(`/v1/users/${b.handle}`, { auth: a.auth }),
      'not_found',
    );
    await expectEnvelope(
      await testApp.request.get(`/v1/users/${a.handle}`, { auth: b.auth }),
      'not_found',
    );
    await expectEnvelope(
      await testApp.request.get(`/v1/users/${a.handle}/posts`, { auth: b.auth }),
      'not_found',
    );
  });

  it('a repeat is 200', async () => {
    const viewer = await member();
    const target = await member();
    expect((await block(target.id, { auth: viewer.auth })).status).toBe(200);
    // A follow made outside the API is removed by the repeat too.
    await insertFollow(testApp.deps.db, {
      followerId: viewer.id,
      targetType: 'user',
      targetId: target.id,
    });
    expect((await block(target.id, { auth: viewer.auth })).status).toBe(200);
    expect(await followTargets(viewer.id)).toEqual([]);
  });

  it('blocking oneself is 422', async () => {
    const viewer = await member();
    await expectEnvelope(await block(viewer.id, { auth: viewer.auth }), 'cannot_block_self');
    expect(await blockRows(viewer.id)).toHaveLength(0);
  });

  it('a deleting user is 404 and a suspended user can be blocked', async () => {
    const viewer = await member();
    const deleting = await member({ status: 'deleting' });
    const suspended = await member(suspendedOverrides());
    await expectEnvelope(await block(deleting.id, { auth: viewer.auth }), 'not_found');
    expect((await block(suspended.id, { auth: viewer.auth })).status).toBe(200);
    expect((await blockRows(viewer.id)).map((row) => row.blockedId)).toEqual([suspended.id]);
  });

  it('the answer is the same when the other side blocked first', async () => {
    const viewer = await member();
    const blocker = await member();
    const plain = await member();
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: viewer.id });
    const first = await block(blocker.id, { auth: viewer.auth });
    const second = await block(plain.id, { auth: viewer.auth });
    expect(first.status).toBe(second.status);
    expect(first.headers.get('content-type')).toBe(second.headers.get('content-type'));
    expect(await first.text()).toBe(await second.text());
    const both = await testApp.deps.db
      .select()
      .from(blocks)
      .where(and(eq(blocks.blockerId, viewer.id), eq(blocks.blockedId, blocker.id)));
    expect(both).toHaveLength(1);
  });
});
