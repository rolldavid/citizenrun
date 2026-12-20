import { conversationMembers, conversations } from '@citizenrun/db';
import type { UserRow } from '@citizenrun/db';
import {
  captureOsEvents,
  insertBlock,
  insertConversationMember,
  insertConversation,
  insertMessage,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import {
  ConversationViewSchema,
  UnreadMessageCountsSchema,
  ERROR_CODES,
  ErrorEnvelopeSchema,
} from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-MSG-09: TEST-messages-api for POST /v1/conversations/:id/read (A-03, E-07).
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// messages.write: 120 a minute per user.
const WRITES_PER_MINUTE = 120;

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };
type Signed = { id: string; auth: TestAuth; row: UserRow };
type Pair = { requester: Signed; recipient: Signed; id: string; messages: string[] };

let testApp: TestApp;
let capture: OsEventCapture;

beforeEach(async () => {
  testApp = await createTestApp();
  // Five seconds into a minute, so no case crosses a rate-limit window.
  const at = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
  capture = await captureOsEvents(testApp.deps.db);
});

afterEach(async () => {
  await capture.stop();
});

/** Waits for the events of earlier requests, then forgets them. */
async function settle(): Promise<void> {
  await capture.flush();
  capture.clear();
}

function now(): Date {
  return testApp.deps.clock.now();
}

function ago(ms: number): Date {
  return new Date(now().getTime() - ms);
}

async function member(
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<Signed> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { id: row.id, row, auth: await signIn(testApp.deps.db, row, kind) };
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<Envelope> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body = JSON.parse(await response.text()) as Envelope; // checked against the schema below
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

/** A conversation between two fresh members, with `count` messages from the requester. */
async function pair(status: 'active' | 'request' | 'declined', count = 1): Promise<Pair> {
  const requester = await member();
  const recipient = await member();
  const row = await insertConversation(testApp.deps.db, {
    users: [requester.id, recipient.id],
    requestedBy: requester.id,
    status,
    declinedAt: status === 'declined' ? ago(HOUR_MS) : null,
    createdAt: ago(DAY_MS),
  });
  const messages: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const message = await insertMessage(testApp.deps.db, {
      conversationId: row.id,
      senderId: requester.id,
      body: `Fixture message ${String(index)}`,
      createdAt: ago(2 * HOUR_MS - index * MINUTE_MS),
    });
    messages.push(message.id);
  }
  return { requester, recipient, id: row.id, messages };
}

/** The viewers that may not see a conversation: its decliner, a non-member, a blocked member. */
async function hiddenViewers(): Promise<Array<{ auth: TestAuth; id: string }>> {
  const declined = await pair('declined');
  const stranger = await member();
  const active = await pair('active');
  await insertBlock(testApp.deps.db, {
    blockerId: active.requester.id,
    blockedId: active.recipient.id,
  });
  return [
    { auth: declined.recipient.auth, id: declined.id },
    { auth: stranger.auth, id: active.id },
    { auth: active.recipient.auth, id: active.id },
    { auth: active.requester.auth, id: active.id },
  ];
}

async function storedConversation(id: string) {
  const [row] = await testApp.deps.db
    .select({
      status: conversations.status,
      declinedAt: conversations.declinedAt,
      lastMessageId: conversations.lastMessageId,
    })
    .from(conversations)
    .where(eq(conversations.id, id));
  return row;
}

async function memberRow(conversationId: string, userId: string) {
  const [row] = await testApp.deps.db
    .select({
      lastReadId: conversationMembers.lastReadId,
      muted: conversationMembers.muted,
      clearedAt: conversationMembers.clearedAt,
    })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId),
      ),
    );
  return row;
}

/** Fills the viewer's messages.write window, so the next write is the 121st in the minute. */
async function fillWriteWindow(userId: string): Promise<Date> {
  const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
  await insertRateCounter(testApp.deps.db, {
    key: `u:${userId}:msgw:1m`,
    windowStart,
    count: WRITES_PER_MINUTE,
  });
  return windowStart;
}

async function expectRateLimited(response: TestResponse, windowStart: Date): Promise<void> {
  await expectEnvelope(response, 'rate_limited');
  const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
  expect(response.headers.get('retry-after')).toBe(String(left));
}

function markRead(
  id: string,
  auth: TestAuth | null,
  body: unknown,
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.post(`/v1/conversations/${id}/read`, { auth, body, ...options });
}

async function expectMarked(response: TestResponse): Promise<void> {
  expect(response.status).toBe(204);
  expect(await response.text()).toBe('');
}

async function otherLastReadId(id: string, auth: TestAuth): Promise<string | null> {
  const response = await testApp.request.get(`/v1/conversations/${id}`, { auth });
  expect(response.status).toBe(200);
  return ConversationViewSchema.parse(await response.json()).otherLastReadId;
}

/** An active pair with `count` messages from the recipient to the requester, oldest first. */
async function incoming(count: number): Promise<Pair & { incoming: string[] }> {
  const active = await pair('active', 0);
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const message = await insertMessage(testApp.deps.db, {
      conversationId: active.id,
      senderId: active.recipient.id,
      body: `Fixture incoming ${String(index)}`,
      createdAt: ago(HOUR_MS - index * MINUTE_MS),
    });
    ids.push(message.id);
  }
  return { ...active, incoming: ids };
}

describe('POST /v1/conversations/:id/read', () => {
  it('ok', async () => {
    const { requester, id, incoming: ids } = await incoming(1);
    const target = ids[0] ?? '';
    await expectMarked(await markRead(id, requester.auth, { messageId: target }));
    expect((await memberRow(id, requester.id))?.lastReadId).toBe(target);
  });

  it('rejects invalid input', async () => {
    const { requester, id } = await incoming(1);
    const cases: Array<[unknown, string, string]> = [
      [{}, 'messageId', 'required'],
      [{ messageId: 'not-a-uuid' }, 'messageId', 'invalid_format'],
      [{ messageId: 7 }, 'messageId', 'invalid_type'],
    ];
    for (const [body, field, code] of cases) {
      const envelope = await expectEnvelope(
        await markRead(id, requester.auth, body),
        'invalid_request',
      );
      expect(Object.keys(envelope.error.fields), JSON.stringify(body)).toContain(field);
      if (code === 'required') {
        expect(envelope.error.fields[field]).toBe('required');
      }
    }
    expect((await memberRow(id, requester.id))?.lastReadId).toBeNull();
  });

  it('envelope on every error', async () => {
    const { requester, id } = await incoming(1);
    const other = await pair('active');
    const body = await expectEnvelope(
      await markRead(id, requester.auth, { messageId: other.messages[0] }),
      'invalid_request',
    );
    expect(Object.keys(body)).toEqual(['error']);
    expect(body.error.fields).toEqual({ messageId: 'not_allowed' });
  });

  it('requires a session', async () => {
    const { requester, id, incoming: ids } = await incoming(1);
    await expectEnvelope(await markRead(id, null, { messageId: ids[0] }), 'unauthenticated');
    expect((await memberRow(id, requester.id))?.lastReadId).toBeNull();
  });

  it('needs finished onboarding', async () => {
    const other = await member();
    const unfinished = await member({ onboardingStep: 'issues', onboardedAt: null });
    const row = await insertConversation(testApp.deps.db, { users: [other.id, unfinished.id] });
    const message = await insertMessage(testApp.deps.db, {
      conversationId: row.id,
      senderId: other.id,
    });
    await expectEnvelope(
      await markRead(row.id, unfinished.auth, { messageId: message.id }),
      'onboarding_incomplete',
    );
    expect((await memberRow(row.id, unfinished.id))?.lastReadId).toBeNull();
  });

  it('checks origin on cookie writes', async () => {
    const { requester, id, incoming: ids } = await incoming(1);
    const cookie = await signIn(testApp.deps.db, requester.row, 'cookie');
    for (const options of [
      { origin: null },
      { origin: 'https://evil.example.test' },
      { client: 'ios/1.4.0' },
    ] satisfies TestRequestOptions[]) {
      await expectEnvelope(
        await markRead(id, cookie, { messageId: ids[0] }, options),
        'origin_rejected',
      );
    }
    expect((await memberRow(id, requester.id))?.lastReadId).toBeNull();
    await expectMarked(await markRead(id, cookie, { messageId: ids[0] }));
  });

  it('suspended accounts cannot write', async () => {
    const other = await member();
    const suspended = await member({
      status: 'suspended',
      suspendedAt: ago(MINUTE_MS),
      suspendedReason: 'other',
    });
    const row = await insertConversation(testApp.deps.db, { users: [other.id, suspended.id] });
    const message = await insertMessage(testApp.deps.db, {
      conversationId: row.id,
      senderId: other.id,
    });
    await expectEnvelope(
      await markRead(row.id, suspended.auth, { messageId: message.id }),
      'account_suspended',
    );
    expect((await memberRow(row.id, suspended.id))?.lastReadId).toBeNull();
  });

  it('hides what the viewer may not see', async () => {
    const stranger = await member();
    const { id, incoming: ids } = await incoming(1);
    const hidden = await expectEnvelope(
      await markRead(id, stranger.auth, { messageId: ids[0] }),
      'not_found',
    );
    const missing = await expectEnvelope(
      await markRead(UNKNOWN_ID, stranger.auth, { messageId: ids[0] }),
      'not_found',
    );
    expect(hidden).toEqual(missing);
  });

  it('acts only on own resources', async () => {
    const { requester, recipient, id, incoming: ids } = await incoming(1);
    const othersBefore = (await memberRow(id, recipient.id))?.lastReadId;
    await expectMarked(await markRead(id, requester.auth, { messageId: ids[0] }));
    expect((await memberRow(id, requester.id))?.lastReadId).toBe(ids[0]);
    // The other member's marker is theirs alone.
    expect((await memberRow(id, recipient.id))?.lastReadId).toBe(othersBefore);
    const later = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: requester.id,
      createdAt: ago(MINUTE_MS),
    });
    await expectMarked(await markRead(id, requester.auth, { messageId: later.id }));
    expect((await memberRow(id, recipient.id))?.lastReadId).toBe(othersBefore);
  });

  it('rate-limited', async () => {
    const { requester, id, incoming: ids } = await incoming(1);
    const windowStart = await fillWriteWindow(requester.id);
    await expectRateLimited(await markRead(id, requester.auth, { messageId: ids[0] }), windowStart);
    expect((await memberRow(id, requester.id))?.lastReadId).toBeNull();
  });

  it('repeat is safe', async () => {
    const { requester, id, incoming: ids } = await incoming(1);
    await expectMarked(await markRead(id, requester.auth, { messageId: ids[0] }));
    await settle();
    await expectMarked(await markRead(id, requester.auth, { messageId: ids[0] }));
    await capture.flush();
    expect(capture.events).toEqual([]);
    expect((await memberRow(id, requester.id))?.lastReadId).toBe(ids[0]);
  });
});

describe('read markers', () => {
  it('A-03 in every column', async () => {
    const active = await incoming(1);
    await expectMarked(
      await markRead(active.id, active.requester.auth, { messageId: active.incoming[0] }),
    );
    const request = await pair('request');
    await expectMarked(
      await markRead(request.id, request.requester.auth, { messageId: request.messages[0] }),
    );
    await expectMarked(
      await markRead(request.id, request.recipient.auth, { messageId: request.messages[0] }),
    );
    expect((await memberRow(request.id, request.recipient.id))?.lastReadId).toBe(
      request.messages[0],
    );
    const declined = await pair('declined');
    await expectMarked(
      await markRead(declined.id, declined.requester.auth, { messageId: declined.messages[0] }),
    );
    expect((await memberRow(declined.id, declined.requester.id))?.lastReadId).toBe(
      declined.messages[0],
    );
    for (const hidden of await hiddenViewers()) {
      await expectEnvelope(
        await markRead(hidden.id, hidden.auth, { messageId: UNKNOWN_ID }),
        'not_found',
      );
    }
  });

  it('the marker only moves forward', async () => {
    const { requester, id, incoming: ids } = await incoming(2);
    const [first, second] = ids;
    await expectMarked(await markRead(id, requester.auth, { messageId: second }));
    await settle();
    await expectMarked(await markRead(id, requester.auth, { messageId: first }));
    await capture.flush();
    expect(capture.events).toEqual([]);
    expect((await memberRow(id, requester.id))?.lastReadId).toBe(second);
  });

  it('read reaches the other member only in an active conversation', async () => {
    const active = await incoming(1);
    await settle();
    await expectMarked(
      await markRead(active.id, active.requester.auth, { messageId: active.incoming[0] }),
    );
    await capture.flush();
    expect(capture.events).toEqual([
      { u: active.requester.id, t: 'unread' },
      { u: active.recipient.id, t: 'read', c: active.id, m: active.incoming[0] },
    ]);

    const request = await pair('request');
    await settle();
    await expectMarked(
      await markRead(request.id, request.recipient.auth, { messageId: request.messages[0] }),
    );
    await capture.flush();
    expect(capture.events).toEqual([{ u: request.recipient.id, t: 'unread' }]);
    expect(await otherLastReadId(request.id, request.requester.auth)).toBeNull();
  });

  it("the viewer's unread count drops", async () => {
    const { requester, id, incoming: ids } = await incoming(2);
    const counts = async () => {
      const response = await testApp.request.get('/v1/messages/unread-count', {
        auth: requester.auth,
      });
      expect(response.status).toBe(200);
      return UnreadMessageCountsSchema.parse(await response.json());
    };
    expect(await counts()).toEqual({ messages: 1, requests: 0 });
    await expectMarked(await markRead(id, requester.auth, { messageId: ids[0] }));
    expect(await counts()).toEqual({ messages: 1, requests: 0 });
    await expectMarked(await markRead(id, requester.auth, { messageId: ids[1] }));
    expect(await counts()).toEqual({ messages: 0, requests: 0 });
  });

  it('a message the viewer cannot see is refused', async () => {
    const { requester, recipient, id } = await incoming(0);
    const elsewhere = await pair('active');
    const beforeClear = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: recipient.id,
      createdAt: ago(2 * HOUR_MS),
    });
    await insertConversationMember(testApp.deps.db, {
      conversationId: id,
      userId: requester.id,
      clearedAt: ago(HOUR_MS),
    });
    const processing = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: recipient.id,
      photo: true,
      status: 'processing',
      createdAt: ago(MINUTE_MS),
    });
    for (const messageId of [elsewhere.messages[0], beforeClear.id, processing.id]) {
      const envelope = await expectEnvelope(
        await markRead(id, requester.auth, { messageId }),
        'invalid_request',
      );
      expect(envelope.error.fields).toEqual({ messageId: 'not_allowed' });
    }
    const missing = await expectEnvelope(await markRead(id, requester.auth, {}), 'invalid_request');
    expect(missing.error.fields).toEqual({ messageId: 'required' });
    expect((await memberRow(id, requester.id))?.lastReadId).toBeNull();
    // The sender's own processing photo is visible to the sender.
    await expectMarked(await markRead(id, recipient.auth, { messageId: processing.id }));
  });

  it('a removed message may be marked read', async () => {
    const { requester, recipient, id } = await incoming(0);
    const removed = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: recipient.id,
      createdAt: ago(MINUTE_MS),
      deletedAt: ago(SECOND_MS),
    });
    await expectMarked(await markRead(id, requester.auth, { messageId: removed.id }));
    expect((await memberRow(id, requester.id))?.lastReadId).toBe(removed.id);
    expect((await storedConversation(id))?.lastMessageId).toBe(removed.id);
  });
});
