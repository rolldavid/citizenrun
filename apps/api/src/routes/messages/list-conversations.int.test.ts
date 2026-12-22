import {
  blocks,
  conversations,
  insertMessage as insertMessageRow,
  markMessageDelivered,
  removeMessage,
  users,
} from '@citizenrun/db';
import {
  insertBlock,
  insertClaim,
  insertConversation,
  insertConversationMember,
  insertHelpOffer,
  insertMessage,
  insertPost,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  ListConversationsResponseSchema,
  newId,
} from '@citizenrun/shared';
import type { ConversationView, ErrorCode, ListConversationsResponse } from '@citizenrun/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-MSG-01: TEST-messages-api for GET /v1/conversations.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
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

/** An instant `minutes` before the clock. */
function ago(minutes: number): Date {
  return new Date(testApp.deps.clock.now().getTime() - minutes * MINUTE_MS);
}

function list(auth: TestAuth | null, query: Record<string, string> = {}): Promise<TestResponse> {
  return testApp.request.get('/v1/conversations', { auth, query });
}

async function pageOf(
  auth: TestAuth,
  query: Record<string, string> = {},
): Promise<ListConversationsResponse> {
  const response = await list(auth, query);
  expect(response.status).toBe(200);
  return ListConversationsResponseSchema.parse(await response.json());
}

async function idsOf(auth: TestAuth, box: 'inbox' | 'requests' = 'inbox'): Promise<string[]> {
  return (await pageOf(auth, { box })).items.map((item) => item.id);
}

async function viewIn(
  auth: TestAuth,
  box: 'inbox' | 'requests',
  conversationId: string,
): Promise<ConversationView> {
  const view = (await pageOf(auth, { box })).items.find((item) => item.id === conversationId);
  if (view === undefined) {
    throw new Error(`conversation ${conversationId} is not in the ${box}`);
  }
  return view;
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

/** An active conversation between the two with one message from `from` at `at`. */
async function active(a: Signed, b: Signed, from: Signed, at: Date): Promise<string> {
  const conversation = await insertConversation(testApp.deps.db, { users: [a.id, b.id] });
  await insertMessage(testApp.deps.db, {
    conversationId: conversation.id,
    senderId: from.id,
    createdAt: at,
  });
  return conversation.id;
}

describe('GET /v1/conversations', () => {
  it('ok', async () => {
    const a = await member();
    const b = await member();
    const id = await active(a, b, b, ago(5));
    const page = await pageOf(a.auth);
    expect(page.nextCursor).toBeNull();
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      id,
      other: { id: b.id },
      state: 'active',
      muted: false,
      unread: true,
      canSend: true,
      requestMessagesLeft: null,
      linksClickable: true,
      unverifiedCandidate: false,
      lastMessage: { isOwn: false, kind: 'text', hidden: false, removed: false },
    });
  });

  it("inbox holds active conversations and the viewer's own requests, newest first", async () => {
    const [a, b, c, d, e] = [
      await member(),
      await member(),
      await member(),
      await member(),
      await member(),
    ];
    const { db } = testApp.deps;
    const withB = await active(a, b, b, ago(40));
    const withC = await insertConversation(db, {
      users: [a.id, c.id],
      status: 'request',
      requestedBy: a.id,
    });
    await insertMessage(db, { conversationId: withC.id, senderId: a.id, createdAt: ago(30) });
    const withD = await insertConversation(db, {
      users: [a.id, d.id],
      status: 'declined',
      requestedBy: a.id,
      declinedAt: ago(5),
    });
    await insertMessage(db, { conversationId: withD.id, senderId: a.id, createdAt: ago(20) });
    const fromE = await insertConversation(db, {
      users: [e.id, a.id],
      status: 'request',
      requestedBy: e.id,
    });
    await insertMessage(db, { conversationId: fromE.id, senderId: e.id, createdAt: ago(10) });
    expect(await idsOf(a.auth)).toEqual([withD.id, withC.id, withB]);
    expect(await idsOf(a.auth, 'requests')).toEqual([fromE.id]);
    const inbox = await pageOf(a.auth);
    expect(inbox.items.map((item) => item.state)).toEqual([
      'request_outgoing',
      'request_outgoing',
      'active',
    ]);
    expect((await pageOf(a.auth, { box: 'requests' })).items[0]?.state).toBe('request_incoming');
    // The recipients see the requests in Requests, the decliner nowhere.
    expect(await idsOf(c.auth, 'requests')).toEqual([withC.id]);
    expect(await idsOf(d.auth)).toEqual([]);
    expect(await idsOf(d.auth, 'requests')).toEqual([]);
  });

  it('a declined conversation looks pending to its requester', async () => {
    const a = await member();
    const d = await member();
    const { db } = testApp.deps;
    const conversation = await insertConversation(db, {
      users: [a.id, d.id],
      status: 'request',
      requestedBy: a.id,
    });
    await insertMessage(db, { conversationId: conversation.id, senderId: a.id, createdAt: ago(9) });
    await insertMessage(db, { conversationId: conversation.id, senderId: a.id, createdAt: ago(8) });
    const pending = await viewIn(a.auth, 'inbox', conversation.id);
    expect(pending).toMatchObject({
      state: 'request_outgoing',
      canSend: true,
      requestMessagesLeft: 1,
    });
    expect(await idsOf(d.auth, 'requests')).toEqual([conversation.id]);
    await db
      .update(conversations)
      .set({ status: 'declined', declinedAt: ago(1) })
      .where(eq(conversations.id, conversation.id));
    const declined = await viewIn(a.auth, 'inbox', conversation.id);
    expect(declined).toEqual(pending);
    // V-05: the decliner sees it in neither box.
    expect(await idsOf(d.auth)).toEqual([]);
    expect(await idsOf(d.auth, 'requests')).toEqual([]);
  });

  it('pages 45 conversations in 20, 20 and 5 with no duplicate or gap', async () => {
    const a = await member();
    const { db } = testApp.deps;
    const expected: Array<{ id: string; at: number }> = [];
    for (let index = 0; index < 43; index += 1) {
      const other = await member();
      const at = ago(100 + index);
      expected.push({ id: await active(a, other, other, at), at: at.getTime() });
    }
    // Two conversations whose last messages share one last_message_at: Postgres's now() of one
    // transaction.
    const tied: Array<{ id: string; sender: string }> = [];
    for (let index = 0; index < 2; index += 1) {
      const other = await member();
      const conversation = await insertConversation(db, { users: [a.id, other.id] });
      tied.push({ id: conversation.id, sender: other.id });
    }
    await db.transaction(async (tx) => {
      for (const { id: conversationId, sender } of tied) {
        await insertMessageRow(tx, {
          id: newId(),
          conversationId,
          senderId: sender,
          body: 'Fixture tied message',
          uploadId: null,
          mediaKey: null,
          sharedType: null,
          sharedId: null,
          status: 'sent',
        });
      }
    });
    const tiedTimes = await db
      .select({ at: conversations.lastMessageAt })
      .from(conversations)
      .where(
        inArray(
          conversations.id,
          tied.map((row) => row.id),
        ),
      );
    expect(tiedTimes).toHaveLength(2);
    expect(tiedTimes[0]?.at?.getTime()).toBe(tiedTimes[1]?.at?.getTime());
    const order = [
      ...tied.map((row) => row.id).sort(),
      ...expected.sort((x, y) => y.at - x.at).map((row) => row.id),
    ];
    const seen: string[] = [];
    const sizes: number[] = [];
    let cursor: string | null = null;
    do {
      const page = await pageOf(a.auth, cursor === null ? {} : { cursor });
      sizes.push(page.items.length);
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor !== null && sizes.length < 5);
    expect(sizes).toEqual([20, 20, 5]);
    expect(seen).toEqual(order);
    expect(new Set(seen).size).toBe(45);
  });

  it('pages with cursors', async () => {
    const a = await member();
    const ids: string[] = [];
    for (let index = 0; index < 7; index += 1) {
      const other = await member();
      ids.push(await active(a, other, other, ago(10 + index)));
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: Record<string, string> = { limit: '3' };
      if (cursor !== null) {
        query['cursor'] = cursor;
      }
      const page = await pageOf(a.auth, query);
      pages += 1;
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor !== null && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(ids);
  });

  it('a cleared conversation returns only after a later message', async () => {
    const a = await member();
    const b = await member();
    const { db } = testApp.deps;
    const id = await active(a, b, b, ago(10));
    await insertConversationMember(db, { conversationId: id, userId: a.id, clearedAt: ago(5) });
    expect(await idsOf(a.auth)).toEqual([]);
    // The other member is unaffected.
    expect(await idsOf(b.auth)).toEqual([id]);
    const later = await insertMessage(db, {
      conversationId: id,
      senderId: b.id,
      createdAt: ago(1),
    });
    const view = await viewIn(a.auth, 'inbox', id);
    expect(view.lastMessage?.id).toBe(later.id);
    expect(view.unread).toBe(true);
  });

  it('a conversation whose only message is a processing photo is listed for neither member until delivered', async () => {
    const a = await member();
    const b = await member();
    const { db } = testApp.deps;
    const conversation = await insertConversation(db, { users: [a.id, b.id] });
    const photo = await insertMessage(db, {
      conversationId: conversation.id,
      senderId: a.id,
      photo: true,
      status: 'processing',
    });
    expect(await idsOf(a.auth)).toEqual([]);
    expect(await idsOf(b.auth)).toEqual([]);
    await db.transaction(async (tx) => {
      await markMessageDelivered(tx, photo.id, {
        thumb_key: `messages/${conversation.id}/${photo.id}/320.jpg`,
        width: 1080,
        height: 1350,
        blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
        original_sha256: 'a'.repeat(64),
        sha256: 'b'.repeat(64),
        dhash: '0',
      });
    });
    expect(await idsOf(a.auth)).toEqual([conversation.id]);
    expect(await idsOf(b.auth)).toEqual([conversation.id]);
    expect((await viewIn(b.auth, 'inbox', conversation.id)).lastMessage).toMatchObject({
      id: photo.id,
      kind: 'photo',
      preview: null,
    });
  });

  it('the other member suspended or deleting hides the conversation', async () => {
    const a = await member();
    const kept = await member();
    const suspended = await member();
    const deleting = await member();
    const keptId = await active(a, kept, kept, ago(3));
    await active(a, suspended, suspended, ago(2));
    await active(a, deleting, deleting, ago(1));
    expect((await idsOf(a.auth)).length).toBe(3);
    await testApp.deps.db
      .update(users)
      .set({ status: 'suspended', suspendedAt: ago(0), suspendedReason: 'other' })
      .where(eq(users.id, suspended.id));
    await testApp.deps.db
      .update(users)
      .set({ status: 'deleting' })
      .where(eq(users.id, deleting.id));
    expect(await idsOf(a.auth)).toEqual([keptId]);
  });

  it('lastMessage reports hidden, removed and photo previews', async () => {
    const a = await member();
    const [b, c, d, e] = [await member(), await member(), await member(), await member()];
    const { db } = testApp.deps;
    // A hidden request message, from E to A.
    const request = await insertConversation(db, {
      users: [e.id, a.id],
      status: 'request',
      requestedBy: e.id,
    });
    await insertMessage(db, {
      conversationId: request.id,
      senderId: e.id,
      status: 'hidden',
      createdAt: ago(10),
    });
    expect((await viewIn(a.auth, 'requests', request.id)).lastMessage).toMatchObject({
      hidden: true,
      preview: null,
      kind: 'text',
    });
    expect((await viewIn(e.auth, 'inbox', request.id)).lastMessage).toMatchObject({
      hidden: false,
      isOwn: true,
    });
    // A removed last message: no preview, unread unchanged.
    const removedIn = await active(a, b, b, ago(9));
    const before = await viewIn(a.auth, 'inbox', removedIn);
    expect(before.lastMessage?.preview).not.toBeNull();
    await db.transaction(async (tx) => {
      await removeMessage(tx, before.lastMessage?.id ?? '');
    });
    const after = await viewIn(a.auth, 'inbox', removedIn);
    expect(after.lastMessage).toMatchObject({ removed: true, preview: null });
    expect(after.unread).toBe(before.unread);
    expect(after.unread).toBe(true);
    // A photo with a caption, and a shared post with text (D-488).
    const photoIn = await insertConversation(db, { users: [a.id, c.id] });
    await insertMessage(db, {
      conversationId: photoIn.id,
      senderId: c.id,
      photo: true,
      body: 'Fixture caption',
      createdAt: ago(8),
    });
    const post = await insertPost(db, { authorId: d.id });
    const sharedIn = await insertConversation(db, { users: [a.id, d.id] });
    await insertMessage(db, {
      conversationId: sharedIn.id,
      senderId: d.id,
      shared: { type: 'post', id: post.id },
      body: 'Fixture look at this',
      createdAt: ago(7),
    });
    expect((await viewIn(a.auth, 'inbox', photoIn.id)).lastMessage).toMatchObject({
      kind: 'photo',
      sharedType: null,
      preview: null,
    });
    expect((await viewIn(a.auth, 'inbox', sharedIn.id)).lastMessage).toMatchObject({
      kind: 'shared',
      sharedType: 'post',
      preview: null,
    });
  });

  it("unread and muted are the viewer's own", async () => {
    const a = await member();
    const b = await member();
    const { db } = testApp.deps;
    const id = await active(a, b, b, ago(5));
    await insertConversationMember(db, { conversationId: id, userId: a.id, muted: true });
    expect(await viewIn(a.auth, 'inbox', id)).toMatchObject({ unread: true, muted: true });
    expect(await viewIn(b.auth, 'inbox', id)).toMatchObject({ unread: false, muted: false });
    const view = await viewIn(a.auth, 'inbox', id);
    await insertConversationMember(db, {
      conversationId: id,
      userId: a.id,
      muted: true,
      lastReadId: view.lastMessage?.id ?? null,
    });
    expect(await viewIn(a.auth, 'inbox', id)).toMatchObject({
      unread: false,
      muted: true,
      lastReadId: view.lastMessage?.id,
    });
    // Seen: B's view carries A's read marker in an active conversation.
    expect((await viewIn(b.auth, 'inbox', id)).otherLastReadId).toBe(view.lastMessage?.id);
  });

  it('rejects invalid input', async () => {
    const a = await member();
    for (const query of [{ box: 'archive' }, { limit: '0' }, { limit: '51' }, { limit: 'x' }]) {
      const response = await list(a.auth, query);
      expect(response.status).toBe(400);
      const body = await response.json<{
        error: { code: string; fields: Record<string, string> };
      }>();
      expect(body.error.code).toBe('invalid_request');
      expect(Object.keys(body.error.fields)).toEqual(Object.keys(query));
    }
  });

  it('rejects a bad box, limit 0, limit 51 and a tampered cursor', async () => {
    const a = await member();
    await expectEnvelope(await list(a.auth, { box: 'all' }), 'invalid_request');
    await expectEnvelope(await list(a.auth, { limit: '0' }), 'invalid_request');
    await expectEnvelope(await list(a.auth, { limit: '51' }), 'invalid_request');
    for (let index = 0; index < 3; index += 1) {
      const other = await member();
      await active(a, other, other, ago(10 + index));
    }
    const first = await pageOf(a.auth, { limit: '1' });
    expect(first.nextCursor).not.toBeNull();
    await expectEnvelope(
      await list(a.auth, { cursor: `${(first.nextCursor ?? '').slice(0, -3)}AAA` }),
      'invalid_cursor',
    );
    await expectEnvelope(await list(a.auth, { cursor: 'not a cursor' }), 'invalid_cursor');
    const wrongShape = Buffer.from(JSON.stringify({ i: newId() }), 'utf8').toString('base64url');
    await expectEnvelope(await list(a.auth, { cursor: wrongShape }), 'invalid_cursor');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await list(null), 'unauthenticated');
    const a = await member();
    await expectEnvelope(await list(a.auth, { limit: '0' }), 'invalid_request');
    await expectEnvelope(await list(a.auth, { cursor: 'bad-cursor' }), 'invalid_cursor');
    const unfinished = await member({ onboardingStep: 'issues', onboardedAt: null });
    await expectEnvelope(await list(unfinished.auth), 'onboarding_incomplete');
  });

  it('requires a session', async () => {
    await expectEnvelope(await list(null), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await list(expired), 'unauthenticated');
  });

  it('needs finished onboarding', async () => {
    const unfinished = await member({ onboardingStep: 'issues', onboardedAt: null });
    await expectEnvelope(await list(unfinished.auth), 'onboarding_incomplete');
  });

  it('hides what the viewer may not see', async () => {
    const a = await member();
    const c = await member();
    const d = await member();
    const theirs = await active(c, d, d, ago(3));
    const body = await (await list(a.auth)).text();
    expect(JSON.parse(body)).toEqual({ items: [], nextCursor: null });
    expect(body).not.toContain(theirs);
    expect(await idsOf(c.auth)).toEqual([theirs]);
  });

  it('blocked pair sees nothing', async () => {
    const a = await member();
    const b = await member();
    const c = await member();
    const { db } = testApp.deps;
    const pair = await active(a, b, b, ago(5));
    const withC = await active(a, c, c, ago(4));
    for (const [blocker, blocked] of [
      [a, b],
      [b, a],
    ] as const) {
      await insertBlock(db, { blockerId: blocker.id, blockedId: blocked.id });
      expect(await idsOf(a.auth)).toEqual([withC]);
      expect(await idsOf(b.auth)).toEqual([]);
      await db
        .delete(blocks)
        .where(and(eq(blocks.blockerId, blocker.id), eq(blocks.blockedId, blocked.id)));
      expect(await idsOf(a.auth)).toEqual([withC, pair]);
      expect(await idsOf(b.auth)).toEqual([pair]);
    }
  });

  it('rate-limited', async () => {
    const a = await member();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${a.id}:msgr:1m`,
      windowStart,
      count: READS_PER_MINUTE,
    });
    await expectEnvelope(await list(a.auth), 'rate_limited');
  });

  it('the 121st read in a minute is 429 with Retry-After', async () => {
    const a = await member();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${a.id}:msgr:1m`,
      windowStart,
      count: READS_PER_MINUTE - 1,
    });
    expect((await list(a.auth)).status).toBe(200);
    const response = await list(a.auth);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('no query per item', async () => {
    const one = await member();
    const many = await member();
    const other = await member();
    await active(one, other, other, ago(1));
    for (let index = 0; index < 20; index += 1) {
      const peer = await member();
      await active(many, peer, peer, ago(2 + index));
    }
    expect((await pageOf(one.auth)).items).toHaveLength(1);
    const forOne = testApp.statementCount();
    expect((await pageOf(many.auth)).items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });
});

describe('help threads', () => {
  /** An offerer, a candidate and their active help thread holding the offerer's fixed message. */
  async function helpThread(options: { withdrawn?: boolean } = {}) {
    const offerer = await member();
    const candidate = await member();
    await insertHelpOffer(testApp.deps.db, {
      userId: offerer.id,
      candidateUserId: candidate.id,
      withdrawnAt: options.withdrawn === true ? ago(2) : null,
    });
    const conversation = await insertConversation(testApp.deps.db, {
      users: [offerer.id, candidate.id],
      requestedBy: offerer.id,
    });
    await insertMessage(testApp.deps.db, {
      conversationId: conversation.id,
      senderId: offerer.id,
      createdAt: ago(5),
    });
    return { offerer, candidate, id: conversation.id };
  }

  /** The conversation as `viewer` sees it in the inbox. */
  async function helpView(conversationId: string, viewer: Signed) {
    const item = (await pageOf(viewer.auth)).items.find((view) => view.id === conversationId);
    if (item === undefined) {
      throw new Error('The conversation is not in the inbox.');
    }
    return item;
  }

  async function reply(conversationId: string, senderId: string): Promise<void> {
    await insertMessage(testApp.deps.db, { conversationId, senderId, createdAt: ago(1) });
  }

  it('canSend is false for the offerer while the help gate holds and true after the candidate replies', async () => {
    const { offerer, candidate, id } = await helpThread();
    expect((await helpView(id, offerer)).canSend).toBe(false);
    // The gate holds the offerer only.
    expect((await helpView(id, candidate)).canSend).toBe(true);
    await reply(id, candidate.id);
    expect((await helpView(id, offerer)).canSend).toBe(true);
  });

  it('unverifiedCandidate is true for the offerer when the candidate has no approved claim and false once a claim is approved', async () => {
    const { offerer, candidate, id } = await helpThread();
    expect((await helpView(id, offerer)).unverifiedCandidate).toBe(true);
    // Only the offerer is told.
    expect((await helpView(id, candidate)).unverifiedCandidate).toBe(false);
    // A pending claim does not verify.
    await insertClaim(testApp.deps.db, { userId: candidate.id, status: 'pending' });
    expect((await helpView(id, offerer)).unverifiedCandidate).toBe(true);
    await insertClaim(testApp.deps.db, { userId: candidate.id, status: 'approved' });
    expect((await helpView(id, offerer)).unverifiedCandidate).toBe(false);
  });

  it('linksClickable is false for both members of an unverified help thread', async () => {
    const { offerer, candidate, id } = await helpThread();
    expect((await helpView(id, offerer)).linksClickable).toBe(false);
    expect((await helpView(id, candidate)).linksClickable).toBe(false);
    await insertClaim(testApp.deps.db, { userId: candidate.id, status: 'approved' });
    expect((await helpView(id, offerer)).linksClickable).toBe(true);
    expect((await helpView(id, candidate)).linksClickable).toBe(true);
  });

  it('the gate ignores a withdrawn offer', async () => {
    const { offerer, id } = await helpThread({ withdrawn: true });
    const view = await helpView(id, offerer);
    expect(view.canSend).toBe(false);
    expect(view.unverifiedCandidate).toBe(true);
    expect(view.linksClickable).toBe(false);
  });
});
