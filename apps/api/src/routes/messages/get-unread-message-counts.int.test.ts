import { markMessageDelivered, users } from '@citizenrun/db';
import {
  insertBlock,
  insertConversation,
  insertConversationMember,
  insertMessage,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, UnreadMessageCountsSchema } from '@citizenrun/shared';
import type { ErrorCode, UnreadMessageCounts } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-MSG-12: TEST-messages-api for GET /v1/messages/unread-count.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// messages.unread: 60 a minute per user.
const COUNTS_PER_MINUTE = 60;
const CAPPED_TEST_MS = 120_000;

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

function counts(auth: TestAuth | null): Promise<TestResponse> {
  return testApp.request.get('/v1/messages/unread-count', { auth });
}

async function countsOf(auth: TestAuth): Promise<UnreadMessageCounts> {
  const response = await counts(auth);
  expect(response.status).toBe(200);
  return UnreadMessageCountsSchema.parse(await response.json());
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

/** A conversation of `status` requested by `requester`, with one message from `from`. */
async function withMessage(
  requester: string,
  recipient: string,
  status: 'active' | 'request' | 'declined',
  from: string,
  at: Date = ago(5),
): Promise<string> {
  const conversation = await insertConversation(testApp.deps.db, {
    users: [requester, recipient],
    status,
    requestedBy: requester,
    declinedAt: status === 'declined' ? ago(1) : null,
  });
  await insertMessage(testApp.deps.db, {
    conversationId: conversation.id,
    senderId: from,
    createdAt: at,
  });
  return conversation.id;
}

describe('GET /v1/messages/unread-count', () => {
  it('ok', async () => {
    const a = await member();
    expect(await countsOf(a.auth)).toEqual({ messages: 0, requests: 0 });
    const b = await member();
    await withMessage(b.id, a.id, 'active', b.id);
    expect(await countsOf(a.auth)).toEqual({ messages: 1, requests: 0 });
    expect(await countsOf(b.auth)).toEqual({ messages: 0, requests: 0 });
  });

  it('only V-01 and V-03 count', async () => {
    const a = await member();
    const b = await member();
    const c = await member();
    const d = await member();
    const e = await member();
    // V-01: unread active, from B.
    await withMessage(b.id, a.id, 'active', b.id);
    // V-03: an incoming request from C.
    await withMessage(c.id, a.id, 'request', c.id);
    // V-02: A's own outgoing request to D, never counted for A.
    await withMessage(a.id, d.id, 'request', a.id);
    // V-04 and V-05: A's request that E declined; counted for neither.
    await withMessage(a.id, e.id, 'declined', a.id);
    expect(await countsOf(a.auth)).toEqual({ messages: 1, requests: 1 });
    expect(await countsOf(d.auth)).toEqual({ messages: 0, requests: 1 });
    expect(await countsOf(e.auth)).toEqual({ messages: 0, requests: 0 });
  });

  it('muted conversations count', async () => {
    const a = await member();
    const b = await member();
    const id = await withMessage(b.id, a.id, 'active', b.id);
    await insertConversationMember(testApp.deps.db, {
      conversationId: id,
      userId: a.id,
      muted: true,
    });
    expect(await countsOf(a.auth)).toEqual({ messages: 1, requests: 0 });
  });

  it('a cleared conversation counts only after a later message', async () => {
    const a = await member();
    const b = await member();
    const { db } = testApp.deps;
    const id = await withMessage(b.id, a.id, 'active', b.id, ago(10));
    await insertConversationMember(db, { conversationId: id, userId: a.id, clearedAt: ago(5) });
    expect(await countsOf(a.auth)).toEqual({ messages: 0, requests: 0 });
    await insertMessage(db, { conversationId: id, senderId: b.id, createdAt: ago(1) });
    expect(await countsOf(a.auth)).toEqual({ messages: 1, requests: 0 });
  });

  it('a processing photo counts only once delivered', async () => {
    const a = await member();
    const b = await member();
    const { db } = testApp.deps;
    const conversation = await insertConversation(db, { users: [a.id, b.id] });
    const photo = await insertMessage(db, {
      conversationId: conversation.id,
      senderId: b.id,
      photo: true,
      status: 'processing',
    });
    expect(await countsOf(a.auth)).toEqual({ messages: 0, requests: 0 });
    await db.transaction(async (tx) => {
      await markMessageDelivered(tx, photo.id, {
        thumb_key: `messages/${conversation.id}/${photo.id}/320.jpg`,
        width: 1080,
        height: 1080,
        blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
        original_sha256: 'a'.repeat(64),
        sha256: 'b'.repeat(64),
        dhash: '0',
      });
    });
    expect(await countsOf(a.auth)).toEqual({ messages: 1, requests: 0 });
  });

  it('a blocked pair or a suspended other member does not count', async () => {
    const a = await member();
    const blocker = await member();
    const blocked = await member();
    const suspended = await member();
    const kept = await member();
    await withMessage(blocker.id, a.id, 'active', blocker.id);
    await withMessage(blocked.id, a.id, 'request', blocked.id);
    await withMessage(suspended.id, a.id, 'active', suspended.id);
    await withMessage(kept.id, a.id, 'active', kept.id);
    expect(await countsOf(a.auth)).toEqual({ messages: 3, requests: 1 });
    const { db } = testApp.deps;
    await insertBlock(db, { blockerId: blocker.id, blockedId: a.id });
    await insertBlock(db, { blockerId: a.id, blockedId: blocked.id });
    await db
      .update(users)
      .set({ status: 'suspended', suspendedAt: ago(0), suspendedReason: 'other' })
      .where(eq(users.id, suspended.id));
    expect(await countsOf(a.auth)).toEqual({ messages: 1, requests: 0 });
  });

  it(
    'both counts cap at 100',
    async () => {
      const a = await member();
      for (let index = 0; index < 101; index += 1) {
        const activePeer = await member();
        await withMessage(activePeer.id, a.id, 'active', activePeer.id, ago(300 - index));
        const requester = await member();
        await withMessage(requester.id, a.id, 'request', requester.id, ago(300 - index));
      }
      expect(await countsOf(a.auth)).toEqual({ messages: 100, requests: 100 });
    },
    CAPPED_TEST_MS,
  );

  it('hides what the viewer may not see', async () => {
    const a = await member();
    const c = await member();
    const d = await member();
    const e = await member();
    await withMessage(c.id, d.id, 'active', c.id);
    await withMessage(c.id, e.id, 'request', c.id);
    expect(await countsOf(a.auth)).toEqual({ messages: 0, requests: 0 });
    expect(await countsOf(d.auth)).toEqual({ messages: 1, requests: 0 });
    expect(await countsOf(e.auth)).toEqual({ messages: 0, requests: 1 });
  });

  it('the 61st request in a minute is 429', async () => {
    const a = await member();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${a.id}:msgc:1m`,
      windowStart,
      count: COUNTS_PER_MINUTE - 1,
    });
    expect((await counts(a.auth)).status).toBe(200);
    const response = await counts(a.auth);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('rate-limited', async () => {
    const a = await member();
    const now = testApp.deps.clock.now();
    await insertRateCounter(testApp.deps.db, {
      key: `u:${a.id}:msgc:1m`,
      windowStart: new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS),
      count: COUNTS_PER_MINUTE,
    });
    await expectEnvelope(await counts(a.auth), 'rate_limited');
  });

  it('logged out 401', async () => {
    await expectEnvelope(await counts(null), 'unauthenticated');
  });

  it('requires a session', async () => {
    await expectEnvelope(await counts(null), 'unauthenticated');
  });

  it('needs finished onboarding', async () => {
    const unfinished = await member({ onboardingStep: 'issues', onboardedAt: null });
    await expectEnvelope(await counts(unfinished.auth), 'onboarding_incomplete');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await counts(null), 'unauthenticated');
    const unfinished = await member({ onboardingStep: 'location', onboardedAt: null });
    await expectEnvelope(await counts(unfinished.auth), 'onboarding_incomplete');
  });
});
