import { conversationMembers, conversations } from '@citizenrun/db';
import type { UserRow } from '@citizenrun/db';
import {
  captureOsEvents,
  idAt,
  insertBlock,
  insertConversation,
  insertMessage,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  ListConversationsResponseSchema,
  ListMessagesResponseSchema,
  MessageViewSchema,
} from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-MSG-11: TEST-messages-api for DELETE /v1/conversations/:id (A-05, E-09, E-10).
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

function remove(
  id: string,
  auth: TestAuth | null,
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.delete(`/v1/conversations/${id}`, { auth, ...options });
}

async function expectCleared(response: TestResponse): Promise<void> {
  expect(response.status).toBe(204);
  expect(await response.text()).toBe('');
}

async function threadIds(id: string, auth: TestAuth): Promise<string[]> {
  const response = await testApp.request.get(`/v1/conversations/${id}/messages`, { auth });
  expect(response.status).toBe(200);
  return ListMessagesResponseSchema.parse(await response.json()).items.map((item) => item.id);
}

async function inboxIds(auth: TestAuth): Promise<string[]> {
  const response = await testApp.request.get('/v1/conversations?box=inbox', { auth });
  expect(response.status).toBe(200);
  return ListConversationsResponseSchema.parse(await response.json()).items.map((item) => item.id);
}

/** cleared_at as microsecond text, so two clears within one millisecond still compare. */
async function clearedText(conversationId: string, userId: string): Promise<string | null> {
  const [row] = await testApp.deps.db.execute<{ cleared: string | null }>(
    sql`select to_char(cleared_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') as cleared
        from conversation_members
        where conversation_id = ${conversationId}::uuid and user_id = ${userId}::uuid`,
    'objects',
  );
  return row?.cleared ?? null;
}

describe('DELETE /v1/conversations/:id', () => {
  it('ok', async () => {
    const { requester, recipient, id, messages } = await pair('active', 2);
    await expectCleared(await remove(id, recipient.auth));
    const row = await memberRow(id, recipient.id);
    expect(row?.clearedAt).toBeInstanceOf(Date);
    expect(row?.lastReadId).toBe(messages[1]);
    expect((await memberRow(id, requester.id))?.clearedAt).toBeNull();
  });

  it('rejects invalid input', async () => {
    const { requester, id } = await pair('active');
    const envelope = await expectEnvelope(
      await testApp.request.delete('/v1/conversations/not-a-uuid', { auth: requester.auth }),
      'invalid_request',
    );
    expect(Object.keys(envelope.error.fields)).toContain('id');
    expect((await memberRow(id, requester.id))?.clearedAt).toBeNull();
  });

  it('envelope on every error', async () => {
    const stranger = await member();
    const { requester, id } = await pair('active');
    const body = await expectEnvelope(await remove(id, stranger.auth), 'not_found');
    expect(Object.keys(body)).toEqual(['error']);
    expect(body.error.fields).toEqual({});
    expect(JSON.stringify(body)).not.toContain(requester.id);
  });

  it('requires a session', async () => {
    const { requester, id } = await pair('active');
    await expectEnvelope(await remove(id, null), 'unauthenticated');
    expect((await memberRow(id, requester.id))?.clearedAt).toBeNull();
  });

  it('needs finished onboarding', async () => {
    const other = await member();
    const unfinished = await member({ onboardingStep: 'issues', onboardedAt: null });
    const row = await insertConversation(testApp.deps.db, { users: [other.id, unfinished.id] });
    await expectEnvelope(await remove(row.id, unfinished.auth), 'onboarding_incomplete');
    expect((await memberRow(row.id, unfinished.id))?.clearedAt).toBeNull();
  });

  it('checks origin on cookie writes', async () => {
    const { requester, id } = await pair('active');
    const cookie = await signIn(testApp.deps.db, requester.row, 'cookie');
    for (const options of [
      { origin: null },
      { origin: 'https://evil.example.test' },
      { client: 'ios/1.4.0' },
    ] satisfies TestRequestOptions[]) {
      await expectEnvelope(await remove(id, cookie, options), 'origin_rejected');
    }
    expect((await memberRow(id, requester.id))?.clearedAt).toBeNull();
    await expectCleared(await remove(id, cookie));
  });

  it('suspended accounts cannot write', async () => {
    const other = await member();
    const suspended = await member({
      status: 'suspended',
      suspendedAt: ago(MINUTE_MS),
      suspendedReason: 'other',
    });
    const row = await insertConversation(testApp.deps.db, { users: [other.id, suspended.id] });
    await expectEnvelope(await remove(row.id, suspended.auth), 'account_suspended');
    expect((await memberRow(row.id, suspended.id))?.clearedAt).toBeNull();
  });

  it('hides what the viewer may not see', async () => {
    const stranger = await member();
    const { id } = await pair('active');
    const hidden = await expectEnvelope(await remove(id, stranger.auth), 'not_found');
    const missing = await expectEnvelope(await remove(UNKNOWN_ID, stranger.auth), 'not_found');
    expect(hidden).toEqual(missing);
  });

  it('acts only on own resources', async () => {
    const { requester, recipient, id } = await pair('active');
    await expectCleared(await remove(id, requester.auth));
    expect(await memberRow(id, recipient.id)).toEqual({
      lastReadId: null,
      muted: false,
      clearedAt: null,
    });
  });

  it('rate-limited', async () => {
    const { requester, id } = await pair('active');
    const windowStart = await fillWriteWindow(requester.id);
    await expectRateLimited(await remove(id, requester.auth), windowStart);
    expect((await memberRow(id, requester.id))?.clearedAt).toBeNull();
  });
});

describe('deleting a conversation for me', () => {
  it('A-05 in every column', async () => {
    const active = await pair('active');
    await settle();
    await expectCleared(await remove(active.id, active.recipient.auth));
    await capture.flush();
    expect(capture.events).toEqual([{ u: active.recipient.id, t: 'unread' }]);
    expect((await memberRow(active.id, active.recipient.id))?.clearedAt).toBeInstanceOf(Date);
    expect((await memberRow(active.id, active.requester.id))?.clearedAt).toBeNull();

    const outgoing = await pair('request');
    await expectCleared(await remove(outgoing.id, outgoing.requester.auth));
    expect((await memberRow(outgoing.id, outgoing.requester.id))?.clearedAt).toBeInstanceOf(Date);
    expect((await memberRow(outgoing.id, outgoing.recipient.id))?.clearedAt).toBeNull();
    expect((await storedConversation(outgoing.id))?.status).toBe('request');

    const incoming = await pair('request');
    await settle();
    await expectCleared(await remove(incoming.id, incoming.recipient.auth));
    await capture.flush();
    const declined = await storedConversation(incoming.id);
    expect(declined?.status).toBe('declined');
    expect(declined?.declinedAt).toBeInstanceOf(Date);
    // A decline, not a clear: silent to the requester.
    expect(capture.events).toEqual([{ u: incoming.recipient.id, t: 'unread' }]);
    expect((await memberRow(incoming.id, incoming.recipient.id))?.clearedAt).toBeNull();
    expect((await memberRow(incoming.id, incoming.recipient.id))?.lastReadId).toBe(
      incoming.messages[0],
    );

    const waiting = await pair('declined');
    await expectCleared(await remove(waiting.id, waiting.requester.auth));
    expect((await memberRow(waiting.id, waiting.requester.id))?.clearedAt).toBeInstanceOf(Date);

    for (const hidden of await hiddenViewers()) {
      await expectEnvelope(await remove(hidden.id, hidden.auth), 'not_found');
    }
  });

  it('clearing hides history from the viewer only', async () => {
    const { requester, recipient, id, messages } = await pair('active', 3);
    expect(await inboxIds(recipient.auth)).toContain(id);
    await expectCleared(await remove(id, recipient.auth));
    expect(await threadIds(id, recipient.auth)).toEqual([]);
    expect(await inboxIds(recipient.auth)).not.toContain(id);
    expect(await threadIds(id, requester.auth)).toEqual([...messages].reverse());
    expect(await inboxIds(requester.auth)).toContain(id);
  });

  it('a later message brings it back with only that message', async () => {
    const { requester, recipient, id } = await pair('active', 2);
    await expectCleared(await remove(id, recipient.auth));
    const sent = await testApp.request.post(`/v1/conversations/${id}/messages`, {
      auth: requester.auth,
      body: { id: idAt(now()), body: 'Fixture after clearing' },
    });
    expect(sent.status).toBe(201);
    const { id: laterId } = MessageViewSchema.parse(await sent.json());
    expect(await threadIds(id, recipient.auth)).toEqual([laterId]);
    expect(await inboxIds(recipient.auth)).toContain(id);
  });

  it('a repeat moves cleared_at again', async () => {
    const { recipient, id } = await pair('active');
    await expectCleared(await remove(id, recipient.auth));
    const first = await clearedText(id, recipient.id);
    await expectCleared(await remove(id, recipient.auth));
    const second = await clearedText(id, recipient.id);
    expect(first).not.toBeNull();
    expect((second ?? '') > (first ?? '')).toBe(true);
  });

  it('a repeat on an incoming request is 404', async () => {
    const { recipient, id } = await pair('request');
    await expectCleared(await remove(id, recipient.auth));
    await settle();
    await expectEnvelope(await remove(id, recipient.auth), 'not_found');
    await capture.flush();
    expect(capture.events).toEqual([]);
    expect((await storedConversation(id))?.status).toBe('declined');
  });
});
