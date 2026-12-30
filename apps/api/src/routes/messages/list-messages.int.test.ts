import { posts, selectPurgeableRemovedMessages } from '@citizenrun/db';
import {
  insertBlock,
  insertConversation,
  insertConversationMember,
  insertMessage,
  insertOffice,
  insertPerson,
  insertPost,
  insertRateCounter,
  insertUser,
  itWithFeedOpen,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, ListMessagesResponseSchema } from '@citizenrun/shared';
import type { ErrorCode, ListMessagesResponse, MessageView } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-MSG-04: TEST-messages-api for GET /v1/conversations/:id/messages.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// messages.read: 120 a minute per user.
const READS_PER_MINUTE = 120;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Signed = { id: string; auth: TestAuth };

async function member(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Signed> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { id: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

function ago(minutes: number): Date {
  return new Date(testApp.deps.clock.now().getTime() - minutes * MINUTE_MS);
}

function thread(
  id: string,
  auth: TestAuth | null,
  query: Record<string, string> = {},
): Promise<TestResponse> {
  return testApp.request.get(`/v1/conversations/${id}/messages`, { auth, query });
}

async function pageOf(
  id: string,
  auth: TestAuth,
  query: Record<string, string> = {},
): Promise<ListMessagesResponse> {
  const response = await thread(id, auth, query);
  expect(response.status).toBe(200);
  return ListMessagesResponseSchema.parse(await response.json());
}

async function messageIn(id: string, auth: TestAuth, messageId: string): Promise<MessageView> {
  const view = (await pageOf(id, auth, { limit: '50' })).items.find(
    (item) => item.id === messageId,
  );
  if (view === undefined) {
    throw new Error(`message ${messageId} is not in the thread`);
  }
  return view;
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

async function expectMissing(id: string, auth: TestAuth): Promise<void> {
  const seen = await expectEnvelope(await thread(id, auth), 'not_found');
  const missing = await expectEnvelope(await thread(UNKNOWN_ID, auth), 'not_found');
  expect(seen).toBe(missing);
}

async function pair(): Promise<{ a: Signed; b: Signed; id: string }> {
  const a = await member();
  const b = await member();
  const conversation = await insertConversation(testApp.deps.db, { users: [a.id, b.id] });
  return { a, b, id: conversation.id };
}

describe('GET /v1/conversations/:id/messages', () => {
  it('ok', async () => {
    const { a, b, id } = await pair();
    const sent = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: a.id,
      body: 'Fixture hello',
      createdAt: ago(1),
    });
    const page = await pageOf(id, b.auth);
    expect(page).toEqual({
      items: [
        {
          id: sent.id,
          conversationId: id,
          senderId: a.id,
          isOwn: false,
          status: 'sent',
          collapsed: false,
          removed: false,
          body: 'Fixture hello',
          photo: null,
          shared: null,
          createdAt: ago(1).toISOString(),
        },
      ],
      nextCursor: null,
    });
    expect((await pageOf(id, a.auth)).items[0]?.isOwn).toBe(true);
  });

  it('pages 75 messages newest first and stably', async () => {
    const { a, b, id } = await pair();
    const ids: string[] = [];
    for (let index = 0; index < 75; index += 1) {
      const sender = index % 2 === 0 ? a : b;
      const message = await insertMessage(testApp.deps.db, {
        conversationId: id,
        senderId: sender.id,
        createdAt: ago(200 - index),
      });
      ids.push(message.id);
    }
    const seen: string[] = [];
    const sizes: number[] = [];
    let cursor: string | null = null;
    do {
      const page = await pageOf(id, a.auth, cursor === null ? {} : { cursor });
      sizes.push(page.items.length);
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor !== null && sizes.length < 5);
    expect(sizes).toEqual([30, 30, 15]);
    expect(seen).toEqual([...ids].reverse());
    expect(new Set(seen).size).toBe(75);
  });

  it('pages with cursors', async () => {
    const { a, b, id } = await pair();
    for (let index = 0; index < 5; index += 1) {
      await insertMessage(testApp.deps.db, {
        conversationId: id,
        senderId: b.id,
        createdAt: ago(10 - index),
      });
    }
    const first = await pageOf(id, a.auth, { limit: '2' });
    const second = await pageOf(id, a.auth, { limit: '2', cursor: first.nextCursor ?? '' });
    const third = await pageOf(id, a.auth, { limit: '2', cursor: second.nextCursor ?? '' });
    expect([first, second, third].map((page) => page.items.length)).toEqual([2, 2, 1]);
    expect(third.nextCursor).toBeNull();
  });

  it('the sender sees own processing and blocked rows and the recipient never does', async () => {
    const { a, b, id } = await pair();
    const { db } = testApp.deps;
    const processing = await insertMessage(db, {
      conversationId: id,
      senderId: a.id,
      photo: true,
      status: 'processing',
      createdAt: ago(3),
    });
    const blocked = await insertMessage(db, {
      conversationId: id,
      senderId: a.id,
      photo: true,
      status: 'blocked',
      createdAt: ago(2),
    });
    const own = await pageOf(id, a.auth);
    expect(own.items.map((item) => [item.id, item.status])).toEqual([
      [blocked.id, 'blocked'],
      [processing.id, 'processing'],
    ]);
    expect(own.items.every((item) => item.photo === null)).toBe(true);
    expect((await pageOf(id, b.auth)).items).toEqual([]);
  });

  it('a blocked photo has no photo', async () => {
    const { a, id } = await pair();
    const blocked = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: a.id,
      photo: true,
      status: 'blocked',
    });
    expect(await messageIn(id, a.auth, blocked.id)).toMatchObject({
      status: 'blocked',
      photo: null,
    });
  });

  it('a sent photo has thumb and full media with signed urls', async () => {
    const { a, b, id } = await pair();
    const photo = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: a.id,
      photo: true,
    });
    const response = await thread(id, b.auth);
    const text = await response.text();
    expect(text).not.toContain('incoming/');
    const view = ListMessagesResponseSchema.parse(JSON.parse(text)).items[0];
    expect(view?.id).toBe(photo.id);
    expect(view?.photo?.full).toMatchObject({
      kind: 'image',
      key: `messages/${id}/${photo.id}/1080.jpg`,
      width: 1080,
      height: 1350,
      thumb: { key: `messages/${id}/${photo.id}/320.jpg`, width: 320, height: 400 },
    });
    expect(view?.photo?.thumb).toMatchObject({
      kind: 'image',
      key: `messages/${id}/${photo.id}/320.jpg`,
      width: 320,
      height: 400,
      thumb: null,
    });
    for (const url of [view?.photo?.full.url ?? '', view?.photo?.thumb.url ?? '']) {
      expect(new URL(url).searchParams.has('X-Amz-Signature')).toBe(true);
    }
    expect(view?.photo?.full.url).toContain(`messages/${id}/${photo.id}/1080.jpg`);
    expect(view?.photo?.thumb.url).toContain(`messages/${id}/${photo.id}/320.jpg`);
  });

  it('a hidden request message is collapsed for the recipient and plain sent for the sender', async () => {
    const a = await member();
    const b = await member();
    const conversation = await insertConversation(testApp.deps.db, {
      users: [a.id, b.id],
      status: 'request',
      requestedBy: a.id,
    });
    const hidden = await insertMessage(testApp.deps.db, {
      conversationId: conversation.id,
      senderId: a.id,
      status: 'hidden',
    });
    expect(await messageIn(conversation.id, b.auth, hidden.id)).toMatchObject({
      status: 'sent',
      collapsed: true,
      body: hidden.body,
    });
    expect(await messageIn(conversation.id, a.auth, hidden.id)).toMatchObject({
      status: 'sent',
      collapsed: false,
      isOwn: true,
    });
  });

  it('a removed message is removed for both with no body, photo or shared', async () => {
    const { a, b, id } = await pair();
    const { db } = testApp.deps;
    const post = await insertPost(db, { authorId: a.id });
    const text = await insertMessage(db, {
      conversationId: id,
      senderId: a.id,
      createdAt: ago(5),
      deletedAt: ago(1),
    });
    const photo = await insertMessage(db, {
      conversationId: id,
      senderId: a.id,
      photo: true,
      createdAt: ago(4),
      deletedAt: ago(1),
    });
    const shared = await insertMessage(db, {
      conversationId: id,
      senderId: a.id,
      shared: { type: 'post', id: post.id },
      createdAt: ago(3),
      deletedAt: ago(1),
    });
    for (const viewer of [a, b]) {
      const response = await thread(id, viewer.auth);
      const body = await response.text();
      expect(body).not.toContain(text.body ?? '');
      const items = ListMessagesResponseSchema.parse(JSON.parse(body)).items;
      expect(items.map((item) => item.id)).toEqual([shared.id, photo.id, text.id]);
      for (const item of items) {
        expect(item).toMatchObject({ removed: true, body: null, photo: null, shared: null });
      }
    }
    // The stored body and photo are kept for the retention job; the shared item stores neither.
    const purgeable = await selectPurgeableRemovedMessages(db, {
      removedBefore: new Date(testApp.deps.clock.now().getTime() + DAY_MS),
      limit: 10,
    });
    expect(purgeable.map((row) => row.id).sort()).toEqual([text.id, photo.id].sort());
  });

  it("messages before the viewer's cleared_at are absent", async () => {
    const { a, b, id } = await pair();
    const { db } = testApp.deps;
    const old = await insertMessage(db, { conversationId: id, senderId: b.id, createdAt: ago(10) });
    const later = await insertMessage(db, {
      conversationId: id,
      senderId: b.id,
      createdAt: ago(2),
    });
    await insertConversationMember(db, { conversationId: id, userId: a.id, clearedAt: ago(5) });
    expect((await pageOf(id, a.auth)).items.map((item) => item.id)).toEqual([later.id]);
    expect((await pageOf(id, b.auth)).items.map((item) => item.id)).toEqual([later.id, old.id]);
  });

  itWithFeedOpen(
    'a shared post that was deleted, or whose author blocked the viewer, resolves to null',
    async () => {
      const { a, b, id } = await pair();
      const { db } = testApp.deps;
      const author = await member();
      const blocker = await member();
      const live = await insertPost(db, { authorId: author.id });
      const deleted = await insertPost(db, { authorId: author.id });
      const blockersPost = await insertPost(db, { authorId: blocker.id });
      const sharedLive = await insertMessage(db, {
        conversationId: id,
        senderId: a.id,
        shared: { type: 'post', id: live.id },
        createdAt: ago(3),
      });
      const sharedDeleted = await insertMessage(db, {
        conversationId: id,
        senderId: a.id,
        shared: { type: 'post', id: deleted.id },
        createdAt: ago(2),
      });
      const sharedBlocked = await insertMessage(db, {
        conversationId: id,
        senderId: a.id,
        shared: { type: 'post', id: blockersPost.id },
        createdAt: ago(1),
      });
      await db.delete(posts).where(eq(posts.id, deleted.id));
      await insertBlock(db, { blockerId: blocker.id, blockedId: b.id });
      const items = (await pageOf(id, b.auth)).items;
      const byId = new Map(items.map((item) => [item.id, item]));
      expect(byId.get(sharedLive.id)?.shared).toMatchObject({
        type: 'post',
        post: { id: live.id },
      });
      expect(byId.get(sharedDeleted.id)?.shared).toEqual({ type: 'post', post: null });
      expect(byId.get(sharedBlocked.id)?.shared).toEqual({ type: 'post', post: null });
      // The sender, whom the blocker did not block, still sees the post.
      expect((await messageIn(id, a.auth, sharedBlocked.id)).shared).toMatchObject({
        type: 'post',
        post: { id: blockersPost.id },
      });
    },
  );

  it('a shared retired office still resolves with retiredAt', async () => {
    const { a, b, id } = await pair();
    const office = await insertOffice(testApp.deps.db, { retiredAt: ago(60) });
    const message = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: a.id,
      shared: { type: 'office', id: office.id },
    });
    const shared = (await messageIn(id, b.auth, message.id)).shared;
    expect(shared?.type).toBe('office');
    if (shared?.type === 'office') {
      expect(shared.office?.id).toBe(office.id);
      expect(shared.office?.retiredAt).not.toBeNull();
    }
  });

  it('a shared merged person resolves to the survivor', async () => {
    const { a, b, id } = await pair();
    const { db } = testApp.deps;
    const survivor = await insertPerson(db);
    const merged = await insertPerson(db, { mergedInto: survivor.id });
    const message = await insertMessage(db, {
      conversationId: id,
      senderId: a.id,
      shared: { type: 'person', id: merged.id },
    });
    const shared = (await messageIn(id, b.auth, message.id)).shared;
    expect(shared).toMatchObject({ type: 'person', person: { id: survivor.id } });
  });

  it('a shared suspended user resolves to null', async () => {
    const { a, b, id } = await pair();
    const { db } = testApp.deps;
    const shown = await member();
    const suspended = await member({
      status: 'suspended',
      suspendedAt: ago(10),
      suspendedReason: 'other',
    });
    const sharedShown = await insertMessage(db, {
      conversationId: id,
      senderId: a.id,
      shared: { type: 'user', id: shown.id },
      createdAt: ago(2),
    });
    const sharedSuspended = await insertMessage(db, {
      conversationId: id,
      senderId: a.id,
      shared: { type: 'user', id: suspended.id },
      createdAt: ago(1),
    });
    expect((await messageIn(id, b.auth, sharedShown.id)).shared).toMatchObject({
      type: 'user',
      user: { id: shown.id },
    });
    expect((await messageIn(id, b.auth, sharedSuspended.id)).shared).toEqual({
      type: 'user',
      user: null,
    });
  });

  it("a marker in a body is absent from a non-member's response and from every log line", async () => {
    const { a, b, id } = await pair();
    const stranger = await member();
    const message = await insertMessage(testApp.deps.db, { conversationId: id, senderId: a.id });
    expect(message.body).toContain(marker());
    // The members read it.
    expect(await (await thread(id, b.auth)).text()).toContain(marker());
    const response = await thread(id, stranger.auth);
    const body = await expectEnvelope(response, 'not_found');
    expect(body).not.toContain(marker());
    expect(testApp.logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(testApp.logs)).not.toContain(marker());
  });

  it('a blocked pair gets 404 both ways', async () => {
    const { a, b, id } = await pair();
    await insertMessage(testApp.deps.db, { conversationId: id, senderId: a.id });
    await insertBlock(testApp.deps.db, { blockerId: b.id, blockedId: a.id });
    await expectMissing(id, a.auth);
    await expectMissing(id, b.auth);
  });

  it('blocked pair sees nothing', async () => {
    const { a, b, id } = await pair();
    await insertMessage(testApp.deps.db, { conversationId: id, senderId: a.id });
    await insertBlock(testApp.deps.db, { blockerId: a.id, blockedId: b.id });
    for (const viewer of [a, b]) {
      const text = await expectEnvelope(await thread(id, viewer.auth), 'not_found');
      expect(text).not.toContain(marker());
    }
  });

  it('logged out 401', async () => {
    const { id } = await pair();
    await expectEnvelope(await thread(id, null), 'unauthenticated');
  });

  it('requires a session', async () => {
    await expectEnvelope(await thread(UNKNOWN_ID, null), 'unauthenticated');
  });

  it('needs finished onboarding', async () => {
    const unfinished = await member({ onboardingStep: 'issues', onboardedAt: null });
    await expectEnvelope(await thread(UNKNOWN_ID, unfinished.auth), 'onboarding_incomplete');
  });

  it('hides what the viewer may not see', async () => {
    const { a, id } = await pair();
    await insertMessage(testApp.deps.db, { conversationId: id, senderId: a.id });
    const stranger = await member();
    await expectMissing(id, stranger.auth);
  });

  it('a tampered cursor is 400 invalid_cursor', async () => {
    const { a, b, id } = await pair();
    for (let index = 0; index < 3; index += 1) {
      await insertMessage(testApp.deps.db, {
        conversationId: id,
        senderId: b.id,
        createdAt: ago(5 - index),
      });
    }
    const first = await pageOf(id, a.auth, { limit: '1' });
    expect(first.nextCursor).not.toBeNull();
    await expectEnvelope(
      await thread(id, a.auth, { cursor: `${(first.nextCursor ?? '').slice(0, -3)}AAA` }),
      'invalid_cursor',
    );
    await expectEnvelope(await thread(id, a.auth, { cursor: '!!' }), 'invalid_cursor');
  });

  it('rejects invalid input', async () => {
    const { a, id } = await pair();
    await expectEnvelope(await thread('nope', a.auth), 'invalid_request');
    await expectEnvelope(await thread(id, a.auth, { limit: '0' }), 'invalid_request');
    await expectEnvelope(await thread(id, a.auth, { limit: '51' }), 'invalid_request');
  });

  it('envelope on every error', async () => {
    const { a, id } = await pair();
    await expectEnvelope(await thread(id, null), 'unauthenticated');
    await expectEnvelope(await thread(id, a.auth, { limit: '0' }), 'invalid_request');
    await expectEnvelope(await thread(id, a.auth, { cursor: 'bad-cursor' }), 'invalid_cursor');
    await expectEnvelope(await thread(UNKNOWN_ID, a.auth), 'not_found');
  });

  it('rate-limited', async () => {
    const { a, id } = await pair();
    const now = testApp.deps.clock.now();
    await insertRateCounter(testApp.deps.db, {
      key: `u:${a.id}:msgr:1m`,
      windowStart: new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS),
      count: READS_PER_MINUTE,
    });
    await expectEnvelope(await thread(id, a.auth), 'rate_limited');
  });

  it('no query per item', async () => {
    const one = await pair();
    const many = await pair();
    const { db } = testApp.deps;
    const office = await insertOffice(db);
    const person = await insertPerson(db);
    const post = await insertPost(db, { authorId: one.a.id });
    const shares = [
      { type: 'post' as const, id: post.id },
      { type: 'office' as const, id: office.id },
      { type: 'person' as const, id: person.id },
      { type: 'user' as const, id: one.a.id },
    ];
    for (const shared of shares) {
      await insertMessage(db, { conversationId: one.id, senderId: one.a.id, shared });
    }
    for (let index = 0; index < 30; index += 1) {
      await insertMessage(db, {
        conversationId: many.id,
        senderId: many.a.id,
        shared: shares[index % shares.length] ?? null,
        createdAt: ago(40 - index),
      });
    }
    // The switches are kept for 30 seconds, so their read is in neither count.
    await pageOf(one.id, one.b.auth);
    expect((await pageOf(one.id, one.b.auth)).items).toHaveLength(4);
    const forFour = testApp.statementCount();
    expect((await pageOf(many.id, many.b.auth)).items).toHaveLength(30);
    expect(testApp.statementCount()).toBe(forFour);
  });
});
