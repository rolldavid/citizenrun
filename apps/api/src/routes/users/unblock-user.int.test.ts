import { blocks, follows } from '@citizenrun/db';
import {
  captureOsEvents,
  insertBlock,
  insertConversation,
  insertFollow,
  insertMessage,
  insertPost,
  insertRateCounter,
  insertUser,
  itWithFeedOpen,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  PostViewPageSchema,
  UnblockUserResponseSchema,
  UnreadMessageCountsSchema,
} from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-USR-08: TEST-api-USR for DELETE /v1/users/:id/block.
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

function unblock(targetId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.delete(`/v1/users/${targetId}/block`, options);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

async function blockRows(blockerId: string) {
  return testApp.deps.db.select().from(blocks).where(eq(blocks.blockerId, blockerId));
}

/** The viewer blocks the target through the API, which runs the clean-up. */
async function blockByApi(viewer: Signed, targetId: string): Promise<void> {
  const response = await testApp.request.post(`/v1/users/${targetId}/block`, {
    auth: viewer.auth,
  });
  expect(response.status).toBe(200);
}

describe('DELETE /v1/users/:id/block', () => {
  it('ok', async () => {
    const viewer = await member();
    const target = await member();
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: target.id });
    const response = await unblock(target.id, { auth: viewer.auth });
    expect(response.status).toBe(200);
    expect(UnblockUserResponseSchema.parse(await response.json())).toEqual({ blocked: false });
    expect(await blockRows(viewer.id)).toHaveLength(0);
  });

  it('rejects invalid input', async () => {
    const viewer = await member();
    await expectEnvelope(await unblock('not-a-uuid', { auth: viewer.auth }), 'invalid_request');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await unblock(UNKNOWN_ID), 'unauthenticated');
    const viewer = await member();
    await expectEnvelope(await unblock('not-a-uuid', { auth: viewer.auth }), 'invalid_request');
    await expectEnvelope(await unblock(UNKNOWN_ID, { auth: viewer.auth }), 'not_found');
  });

  it('requires a session', async () => {
    const target = await member();
    await expectEnvelope(await unblock(target.id), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    await insertBlock(testApp.deps.db, { blockerId: row.id, blockedId: target.id });
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await unblock(target.id, { auth: expired }), 'unauthenticated');
    expect(await blockRows(row.id)).toHaveLength(1);
  });

  it('checks origin on cookie writes', async () => {
    const target = await member();
    const viewer = await member({}, 'cookie');
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: target.id });
    const { auth } = viewer;
    await expectEnvelope(await unblock(target.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await unblock(target.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(
      await unblock(target.id, { auth, client: 'ios/1.4.0' }),
      'origin_rejected',
    );
    expect(await blockRows(viewer.id)).toHaveLength(1);
    expect((await unblock(target.id, { auth })).status).toBe(200);
    expect(await blockRows(viewer.id)).toHaveLength(0);
    const bearer = await member();
    expect((await unblock(target.id, { auth: bearer.auth, origin: null })).status).toBe(200);
  });

  it('suspended accounts cannot write', async () => {
    const target = await member();
    const viewer = await member(suspendedOverrides());
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: target.id });
    await expectEnvelope(await unblock(target.id, { auth: viewer.auth }), 'account_suspended');
    expect(await blockRows(viewer.id)).toHaveLength(1);
    expect((await testApp.request.get('/v1/me/blocks', { auth: viewer.auth })).status).toBe(200);
  });

  it('a suspended viewer gets 403', async () => {
    const viewer = await member(suspendedOverrides());
    const target = await member();
    await expectEnvelope(await unblock(target.id, { auth: viewer.auth }), 'account_suspended');
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const target = await member();
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: target.id });
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:block:1m`,
      windowStart,
      count: BLOCKS_PER_MINUTE,
    });
    const response = await unblock(target.id, { auth: viewer.auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await blockRows(viewer.id)).toHaveLength(1);
  });

  it('repeat is safe', async () => {
    const viewer = await member();
    const target = await member();
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: target.id });
    for (let call = 0; call < 3; call += 1) {
      const response = await unblock(target.id, { auth: viewer.auth });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ blocked: false });
    }
  });

  itWithFeedOpen('unblock restores visibility of profiles and posts', async () => {
    const viewer = await member();
    const target = await member();
    const post = await insertPost(testApp.deps.db, { authorId: target.id });
    await blockByApi(viewer, target.id);
    expect(
      (await testApp.request.get(`/v1/users/${target.handle}`, { auth: viewer.auth })).status,
    ).toBe(404);
    expect((await unblock(target.id, { auth: viewer.auth })).status).toBe(200);
    for (const [who, whose] of [
      [viewer, target],
      [target, viewer],
    ] as const) {
      expect(
        (await testApp.request.get(`/v1/users/${whose.handle}`, { auth: who.auth })).status,
      ).toBe(200);
    }
    const posts = await testApp.request.get(`/v1/users/${target.handle}/posts`, {
      auth: viewer.auth,
    });
    expect(posts.status).toBe(200);
    expect(PostViewPageSchema.parse(await posts.json()).items.map((item) => item.id)).toEqual([
      post.id,
    ]);
  });

  it('a block by the other side still hides', async () => {
    const viewer = await member();
    const target = await member();
    await blockByApi(viewer, target.id);
    await blockByApi(target, viewer.id);
    expect((await unblock(target.id, { auth: viewer.auth })).status).toBe(200);
    expect(
      (await testApp.request.get(`/v1/users/${target.handle}`, { auth: viewer.auth })).status,
    ).toBe(404);
    expect(
      (await testApp.request.get(`/v1/users/${viewer.handle}`, { auth: target.auth })).status,
    ).toBe(404);
    expect(await blockRows(target.id)).toHaveLength(1);
  });

  it('follows stay deleted', async () => {
    const viewer = await member();
    const target = await member();
    const { db } = testApp.deps;
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: target.id });
    await insertFollow(db, { followerId: target.id, targetType: 'user', targetId: viewer.id });
    await blockByApi(viewer, target.id);
    expect((await unblock(target.id, { auth: viewer.auth })).status).toBe(200);
    const rows = await db.select().from(follows).where(eq(follows.targetId, target.id));
    expect(rows).toHaveLength(0);
    expect(await db.select().from(follows).where(eq(follows.targetId, viewer.id))).toHaveLength(0);
  });

  it('a repeat is 200', async () => {
    const viewer = await member();
    const target = await member();
    expect((await unblock(target.id, { auth: viewer.auth })).status).toBe(200);
    expect((await unblock(target.id, { auth: viewer.auth })).status).toBe(200);
  });

  it('an unknown id is 404', async () => {
    const viewer = await member();
    await expectEnvelope(await unblock(UNKNOWN_ID, { auth: viewer.auth }), 'not_found');
  });

  it('unblock shows the kept conversation again and sends unread to both', async () => {
    const { db } = testApp.deps;
    const viewer = await member({ onboardingStep: 'done' });
    const target = await member({ onboardingStep: 'done' });
    const conversation = await insertConversation(db, { users: [viewer.id, target.id] });
    await insertMessage(db, {
      conversationId: conversation.id,
      senderId: target.id,
      createdAt: new Date(testApp.deps.clock.now().getTime() - MINUTE_MS),
    });
    const unreadOf = async (who: Signed) => {
      const response = await testApp.request.get('/v1/messages/unread-count', { auth: who.auth });
      expect(response.status).toBe(200);
      return UnreadMessageCountsSchema.parse(await response.json());
    };
    const threadStatus = async (who: Signed) =>
      (await testApp.request.get(`/v1/conversations/${conversation.id}`, { auth: who.auth }))
        .status;
    await blockByApi(viewer, target.id);
    expect(await threadStatus(viewer)).toBe(404);
    expect(await unreadOf(viewer)).toEqual({ messages: 0, requests: 0 });
    const capture = await captureOsEvents(db);
    try {
      expect((await unblock(target.id, { auth: viewer.auth })).status).toBe(200);
      await capture.flush();
      expect(capture.events).toEqual([
        { u: viewer.id, t: 'unread' },
        { u: target.id, t: 'unread' },
        { u: viewer.id, t: 'rooms_reset' },
      ]);
    } finally {
      await capture.stop();
    }
    expect(await threadStatus(viewer)).toBe(200);
    expect(await threadStatus(target)).toBe(200);
    expect(await unreadOf(viewer)).toEqual({ messages: 1, requests: 0 });
  });

  it('a repeat unblock sends nothing', async () => {
    const { db } = testApp.deps;
    const viewer = await member();
    const target = await member();
    await insertBlock(db, { blockerId: viewer.id, blockedId: target.id });
    expect((await unblock(target.id, { auth: viewer.auth })).status).toBe(200);
    const capture = await captureOsEvents(db);
    try {
      for (let call = 0; call < 2; call += 1) {
        expect((await unblock(target.id, { auth: viewer.auth })).status).toBe(200);
      }
      // A block by the other side is not the viewer's to remove: still nothing.
      await insertBlock(db, { blockerId: target.id, blockedId: viewer.id });
      expect((await unblock(target.id, { auth: viewer.auth })).status).toBe(200);
      await capture.flush();
      expect(capture.events).toEqual([]);
    } finally {
      await capture.stop();
    }
  });

  it('unblocking a suspended or deleting user works', async () => {
    const viewer = await member();
    const suspended = await member(suspendedOverrides());
    const deleting = await member({ status: 'deleting' });
    const { db } = testApp.deps;
    await insertBlock(db, { blockerId: viewer.id, blockedId: suspended.id });
    await insertBlock(db, { blockerId: viewer.id, blockedId: deleting.id });
    expect((await unblock(suspended.id, { auth: viewer.auth })).status).toBe(200);
    expect((await unblock(deleting.id, { auth: viewer.auth })).status).toBe(200);
    expect(await blockRows(viewer.id)).toHaveLength(0);
  });
});
