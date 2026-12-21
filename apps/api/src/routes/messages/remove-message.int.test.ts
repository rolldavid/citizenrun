import { conversationMembers, conversations, messages as messageRows } from '@citizenrun/db';
import type { UserRow } from '@citizenrun/db';
import {
  captureOsEvents,
  idAt,
  insertBlock,
  insertConversation,
  insertMessage,
  insertConversationMember,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import {
  ConversationViewSchema,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  ListConversationsResponseSchema,
  ListMessagesResponseSchema,
} from '@citizenrun/shared';
import type { ErrorCode, MessageView } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-MSG-06: TEST-messages-api for DELETE /v1/messages/:id (A-06, A-07, E-06).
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

function removeMessage(
  id: string,
  auth: TestAuth | null,
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.delete(`/v1/messages/${id}`, { auth, ...options });
}

async function expectRemoved(response: TestResponse): Promise<void> {
  expect(response.status).toBe(204);
  expect(await response.text()).toBe('');
}

async function deletedAt(id: string): Promise<Date | null | undefined> {
  const [row] = await testApp.deps.db
    .select({ deletedAt: messageRows.deletedAt })
    .from(messageRows)
    .where(eq(messageRows.id, id));
  return row?.deletedAt;
}

async function thread(id: string, auth: TestAuth): Promise<MessageView[]> {
  const response = await testApp.request.get(`/v1/conversations/${id}/messages`, { auth });
  expect(response.status).toBe(200);
  return ListMessagesResponseSchema.parse(await response.json()).items;
}

async function conversationView(id: string, auth: TestAuth) {
  const response = await testApp.request.get(`/v1/conversations/${id}`, { auth });
  expect(response.status).toBe(200);
  return ConversationViewSchema.parse(await response.json());
}

describe('DELETE /v1/messages/:id', () => {
  it('ok', async () => {
    const { requester, recipient, id, messages } = await pair('active');
    const target = messages[0] ?? '';
    await expectRemoved(await removeMessage(target, requester.auth));
    expect(await deletedAt(target)).toBeInstanceOf(Date);
    expect((await thread(id, recipient.auth)).map((item) => item.removed)).toEqual([true]);
  });

  it('rejects invalid input', async () => {
    const { requester, messages } = await pair('active');
    const envelope = await expectEnvelope(
      await testApp.request.delete('/v1/messages/not-a-uuid', { auth: requester.auth }),
      'invalid_request',
    );
    expect(Object.keys(envelope.error.fields)).toContain('id');
    expect(await deletedAt(messages[0] ?? '')).toBeNull();
  });

  it('envelope on every error', async () => {
    const { requester, recipient, messages } = await pair('active');
    const body = await expectEnvelope(
      await removeMessage(messages[0] ?? '', recipient.auth),
      'forbidden',
    );
    expect(Object.keys(body)).toEqual(['error']);
    expect(body.error.fields).toEqual({});
    expect(JSON.stringify(body)).not.toContain(requester.id);
  });

  it('requires a session', async () => {
    const { messages } = await pair('active');
    await expectEnvelope(await removeMessage(messages[0] ?? '', null), 'unauthenticated');
    expect(await deletedAt(messages[0] ?? '')).toBeNull();
  });

  it('needs finished onboarding', async () => {
    const other = await member();
    const unfinished = await member({ onboardingStep: 'issues', onboardedAt: null });
    const row = await insertConversation(testApp.deps.db, { users: [other.id, unfinished.id] });
    const message = await insertMessage(testApp.deps.db, {
      conversationId: row.id,
      senderId: unfinished.id,
    });
    await expectEnvelope(await removeMessage(message.id, unfinished.auth), 'onboarding_incomplete');
    expect(await deletedAt(message.id)).toBeNull();
  });

  it('checks origin on cookie writes', async () => {
    const { requester, messages } = await pair('active');
    const target = messages[0] ?? '';
    const cookie = await signIn(testApp.deps.db, requester.row, 'cookie');
    for (const options of [
      { origin: null },
      { origin: 'https://evil.example.test' },
      { client: 'ios/1.4.0' },
    ] satisfies TestRequestOptions[]) {
      await expectEnvelope(await removeMessage(target, cookie, options), 'origin_rejected');
    }
    expect(await deletedAt(target)).toBeNull();
    await expectRemoved(await removeMessage(target, cookie));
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
      senderId: suspended.id,
    });
    await expectEnvelope(await removeMessage(message.id, suspended.auth), 'account_suspended');
    expect(await deletedAt(message.id)).toBeNull();
  });

  it('hides what the viewer may not see', async () => {
    const stranger = await member();
    const { messages } = await pair('active');
    const hidden = await expectEnvelope(
      await removeMessage(messages[0] ?? '', stranger.auth),
      'not_found',
    );
    const missing = await expectEnvelope(
      await removeMessage(UNKNOWN_ID, stranger.auth),
      'not_found',
    );
    expect(hidden).toEqual(missing);
    // A blocked pair: 404 for the sender too.
    const blocked = await pair('active');
    await insertBlock(testApp.deps.db, {
      blockerId: blocked.recipient.id,
      blockedId: blocked.requester.id,
    });
    await expectEnvelope(
      await removeMessage(blocked.messages[0] ?? '', blocked.requester.auth),
      'not_found',
    );
    expect(await deletedAt(blocked.messages[0] ?? '')).toBeNull();
  });

  it('acts only on own resources', async () => {
    const { recipient, messages } = await pair('active');
    await expectEnvelope(await removeMessage(messages[0] ?? '', recipient.auth), 'forbidden');
    expect(await deletedAt(messages[0] ?? '')).toBeNull();
  });

  it('rate-limited', async () => {
    const { requester, messages } = await pair('active');
    const windowStart = await fillWriteWindow(requester.id);
    await expectRateLimited(await removeMessage(messages[0] ?? '', requester.auth), windowStart);
    expect(await deletedAt(messages[0] ?? '')).toBeNull();
  });

  it('repeat is safe', async () => {
    const { requester, messages } = await pair('active');
    await expectRemoved(await removeMessage(messages[0] ?? '', requester.auth));
    const first = await deletedAt(messages[0] ?? '');
    await expectRemoved(await removeMessage(messages[0] ?? '', requester.auth));
    expect(await deletedAt(messages[0] ?? '')).toEqual(first);
  });
});

describe('removing a message', () => {
  it('A-06 in each state', async () => {
    for (const status of ['active', 'request', 'declined'] as const) {
      const { requester, messages } = await pair(status);
      await expectRemoved(await removeMessage(messages[0] ?? '', requester.auth));
      expect(await deletedAt(messages[0] ?? ''), status).toBeInstanceOf(Date);
    }
    for (const hidden of await hiddenViewers()) {
      await expectEnvelope(await removeMessage(UNKNOWN_ID, hidden.auth), 'not_found');
    }
  });

  it("A-07 another member's message is 403", async () => {
    const active = await pair('active');
    await expectEnvelope(
      await removeMessage(active.messages[0] ?? '', active.recipient.auth),
      'forbidden',
    );
    const request = await pair('request');
    await expectEnvelope(
      await removeMessage(request.messages[0] ?? '', request.recipient.auth),
      'forbidden',
    );
    expect(await deletedAt(active.messages[0] ?? '')).toBeNull();
    expect(await deletedAt(request.messages[0] ?? '')).toBeNull();
  });

  it('a repeat is 204 with no second event', async () => {
    const { requester, recipient, id, messages } = await pair('active');
    const target = messages[0] ?? '';
    await settle();
    await expectRemoved(await removeMessage(target, requester.auth));
    await capture.flush();
    expect(capture.events).toEqual([
      { u: requester.id, t: 'message', c: id, m: target },
      { u: recipient.id, t: 'message', c: id, m: target },
    ]);
    await settle();
    await expectRemoved(await removeMessage(target, requester.auth));
    await capture.flush();
    expect(capture.events).toEqual([]);
  });

  it('a removed message reads as removed for both', async () => {
    const { requester, recipient, id } = await pair('active', 0);
    const text = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: requester.id,
      body: 'Fixture removed text',
      createdAt: ago(3 * MINUTE_MS),
    });
    const photo = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: requester.id,
      photo: true,
      createdAt: ago(2 * MINUTE_MS),
    });
    const shared = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: requester.id,
      shared: { type: 'user', id: recipient.id },
      createdAt: ago(MINUTE_MS),
    });
    const before = await thread(id, recipient.auth);
    expect(before.find((item) => item.id === photo.id)?.photo).not.toBeNull();
    expect(before.find((item) => item.id === shared.id)?.shared).not.toBeNull();
    for (const message of [text, photo, shared]) {
      await expectRemoved(await removeMessage(message.id, requester.auth));
    }
    for (const auth of [requester.auth, recipient.auth]) {
      const items = await thread(id, auth);
      expect(items.map((item) => item.id)).toEqual([shared.id, photo.id, text.id]);
      for (const item of items) {
        expect(item).toMatchObject({ removed: true, body: null, photo: null, shared: null });
      }
      expect(JSON.stringify(items)).not.toContain('Fixture removed text');
    }
  });

  it('removing the last message keeps order and unread state', async () => {
    const older = await pair('active');
    const { requester, recipient, id } = await pair('active', 0);
    const last = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: recipient.id,
      body: 'Fixture last',
      createdAt: ago(MINUTE_MS),
    });
    // A second, older conversation of the viewer.
    const second = await insertConversation(testApp.deps.db, {
      users: [requester.id, older.recipient.id],
      createdAt: ago(DAY_MS),
    });
    await insertMessage(testApp.deps.db, {
      conversationId: second.id,
      senderId: older.recipient.id,
      createdAt: ago(HOUR_MS),
    });
    const inbox = async () => {
      const response = await testApp.request.get('/v1/conversations', { auth: requester.auth });
      expect(response.status).toBe(200);
      return ListConversationsResponseSchema.parse(await response.json()).items.map(
        (item) => item.id,
      );
    };
    const orderBefore = await inbox();
    expect(orderBefore).toEqual([id, second.id]);
    expect((await conversationView(id, requester.auth)).unread).toBe(true);
    const [lastBefore] = await testApp.deps.db
      .select({ at: conversations.lastMessageAt, id: conversations.lastMessageId })
      .from(conversations)
      .where(eq(conversations.id, id));

    await expectRemoved(await removeMessage(last.id, recipient.auth));
    const view = await conversationView(id, requester.auth);
    expect(view.lastMessage).toMatchObject({ id: last.id, removed: true, preview: null });
    expect(view.unread).toBe(true);
    expect(await inbox()).toEqual(orderBefore);
    const [lastAfter] = await testApp.deps.db
      .select({ at: conversations.lastMessageAt, id: conversations.lastMessageId })
      .from(conversations)
      .where(eq(conversations.id, id));
    expect(lastAfter).toEqual(lastBefore);
    expect((await storedConversation(id))?.lastMessageId).toBe(last.id);
  });

  it('removal frees no request slot', async () => {
    const { requester, id, messages } = await pair('request', 3);
    await expectRemoved(await removeMessage(messages[2] ?? '', requester.auth));
    await expectEnvelope(
      await testApp.request.post(`/v1/conversations/${id}/messages`, {
        auth: requester.auth,
        body: { id: idAt(now()), body: 'Fixture fourth' },
      }),
      'awaiting_reply',
    );
  });

  it('a processing photo removed by its sender tells only the sender', async () => {
    const { requester, id } = await pair('active', 0);
    const photo = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: requester.id,
      photo: true,
      status: 'processing',
      createdAt: ago(MINUTE_MS),
    });
    await settle();
    await expectRemoved(await removeMessage(photo.id, requester.auth));
    await capture.flush();
    expect(capture.events).toEqual([{ u: requester.id, t: 'message', c: id, m: photo.id }]);
    expect(await deletedAt(photo.id)).toBeInstanceOf(Date);
  });

  it('a message the viewer cannot see is 404', async () => {
    const { requester, recipient, id } = await pair('active', 0);
    const processing = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: recipient.id,
      photo: true,
      status: 'processing',
      createdAt: ago(MINUTE_MS),
    });
    const own = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: requester.id,
      createdAt: ago(2 * HOUR_MS),
    });
    await insertConversationMember(testApp.deps.db, {
      conversationId: id,
      userId: requester.id,
      clearedAt: ago(HOUR_MS),
    });
    for (const messageId of [processing.id, own.id, UNKNOWN_ID]) {
      await expectEnvelope(await removeMessage(messageId, requester.auth), 'not_found');
    }
    expect(await deletedAt(processing.id)).toBeNull();
    expect(await deletedAt(own.id)).toBeNull();
    // The other member cleared nothing: the message is visible to them, and not theirs.
    await expectEnvelope(await removeMessage(own.id, recipient.auth), 'forbidden');
    expect((await memberRow(id, recipient.id))?.clearedAt).toBeNull();
  });
});
