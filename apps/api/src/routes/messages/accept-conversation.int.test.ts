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
  ConversationViewSchema,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  ListMessagesResponseSchema,
  MessageViewSchema,
  StartConversationResponseSchema,
} from '@citizenrun/shared';
import type { ConversationView, ErrorCode } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-MSG-07: TEST-messages-api for POST /v1/conversations/:id/accept (A-01, E-08).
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

function accept(
  id: string,
  auth: TestAuth | null,
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.post(`/v1/conversations/${id}/accept`, { auth, ...options });
}

async function expectView(response: TestResponse): Promise<ConversationView> {
  expect(response.status).toBe(200);
  return ConversationViewSchema.parse(await response.json());
}

async function conversationView(id: string, auth: TestAuth): Promise<ConversationView> {
  return expectView(await testApp.request.get(`/v1/conversations/${id}`, { auth }));
}

function sendText(id: string, auth: TestAuth, body = 'Fixture reply'): Promise<TestResponse> {
  return testApp.request.post(`/v1/conversations/${id}/messages`, {
    auth,
    body: { id: idAt(now()), body },
  });
}

describe('POST /v1/conversations/:id/accept', () => {
  it('ok', async () => {
    const { requester, recipient, id } = await pair('request');
    const response = await accept(id, recipient.auth);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const view = await expectView(response);
    expect(view.id).toBe(id);
    expect(view.other.id).toBe(requester.id);
    expect(view.state).toBe('active');
    expect(view.canSend).toBe(true);
    expect((await storedConversation(id))?.status).toBe('active');
  });

  it('rejects invalid input', async () => {
    const { recipient, id } = await pair('request');
    const envelope = await expectEnvelope(
      await testApp.request.post('/v1/conversations/not-a-uuid/accept', { auth: recipient.auth }),
      'invalid_request',
    );
    expect(Object.keys(envelope.error.fields)).toContain('id');
    expect((await storedConversation(id))?.status).toBe('request');
  });

  it('envelope on every error', async () => {
    const { requester, recipient, id } = await pair('request');
    const body = await expectEnvelope(await accept(id, requester.auth), 'forbidden');
    expect(Object.keys(body)).toEqual(['error']);
    expect(body.error.fields).toEqual({});
    expect(JSON.stringify(body)).not.toContain(recipient.id);
  });

  it('requires a session', async () => {
    const { id } = await pair('request');
    await expectEnvelope(await accept(id, null), 'unauthenticated');
    expect((await storedConversation(id))?.status).toBe('request');
  });

  it('needs finished onboarding', async () => {
    const requester = await member();
    const unfinished = await member({ onboardingStep: 'issues', onboardedAt: null });
    const row = await insertConversation(testApp.deps.db, {
      users: [requester.id, unfinished.id],
      requestedBy: requester.id,
      status: 'request',
    });
    await expectEnvelope(await accept(row.id, unfinished.auth), 'onboarding_incomplete');
    expect((await storedConversation(row.id))?.status).toBe('request');
  });

  it('checks origin on cookie writes', async () => {
    const { recipient, id } = await pair('request');
    const cookie = await signIn(testApp.deps.db, recipient.row, 'cookie');
    for (const options of [
      { origin: null },
      { origin: 'https://evil.example.test' },
      { client: 'ios/1.4.0' },
    ] satisfies TestRequestOptions[]) {
      await expectEnvelope(await accept(id, cookie, options), 'origin_rejected');
    }
    expect((await storedConversation(id))?.status).toBe('request');
    await expectView(await accept(id, cookie));
  });

  it('suspended accounts cannot write', async () => {
    const requester = await member();
    const suspended = await member({
      status: 'suspended',
      suspendedAt: ago(MINUTE_MS),
      suspendedReason: 'other',
    });
    const row = await insertConversation(testApp.deps.db, {
      users: [requester.id, suspended.id],
      requestedBy: requester.id,
      status: 'request',
    });
    await expectEnvelope(await accept(row.id, suspended.auth), 'account_suspended');
    expect((await storedConversation(row.id))?.status).toBe('request');
  });

  it('hides what the viewer may not see', async () => {
    const stranger = await member();
    const { id } = await pair('request');
    const hidden = await expectEnvelope(await accept(id, stranger.auth), 'not_found');
    const missing = await expectEnvelope(await accept(UNKNOWN_ID, stranger.auth), 'not_found');
    expect(hidden).toEqual(missing);
    expect((await storedConversation(id))?.status).toBe('request');
  });

  it('acts only on own resources', async () => {
    // The requester cannot accept on the recipient's behalf.
    const { requester, id } = await pair('request');
    await expectEnvelope(await accept(id, requester.auth), 'forbidden');
    expect((await storedConversation(id))?.status).toBe('request');
  });

  it('rate-limited', async () => {
    const { recipient, id } = await pair('request');
    const windowStart = await fillWriteWindow(recipient.id);
    await expectRateLimited(await accept(id, recipient.auth), windowStart);
    expect((await storedConversation(id))?.status).toBe('request');
  });

  it('repeat is safe', async () => {
    const { recipient, id } = await pair('request');
    const first = await expectView(await accept(id, recipient.auth));
    await settle();
    const again = await expectView(await accept(id, recipient.auth));
    await capture.flush();
    expect(again).toEqual(first);
    expect(capture.events).toEqual([]);
  });
});

describe('accepting a request', () => {
  it('A-01 in every column', async () => {
    const active = await pair('active');
    await settle();
    const unchanged = await expectView(await accept(active.id, active.recipient.auth));
    await capture.flush();
    expect(unchanged.state).toBe('active');
    expect((await storedConversation(active.id))?.status).toBe('active');
    expect(capture.events).toEqual([]);

    const request = await pair('request');
    await expectEnvelope(await accept(request.id, request.requester.auth), 'forbidden');
    expect((await storedConversation(request.id))?.status).toBe('request');
    expect((await expectView(await accept(request.id, request.recipient.auth))).state).toBe(
      'active',
    );
    expect((await storedConversation(request.id))?.status).toBe('active');

    const declined = await pair('declined');
    await expectEnvelope(await accept(declined.id, declined.requester.auth), 'forbidden');
    expect((await storedConversation(declined.id))?.status).toBe('declined');

    for (const hidden of await hiddenViewers()) {
      await expectEnvelope(await accept(hidden.id, hidden.auth), 'not_found');
    }
    expect((await storedConversation(declined.id))?.status).toBe('declined');
  });

  it('after accepting, the requester sees an active conversation', async () => {
    const { requester, recipient, id, messages } = await pair('request', 2);
    const newest = messages[1] ?? '';
    await settle();
    const read = await testApp.request.post(`/v1/conversations/${id}/read`, {
      auth: recipient.auth,
      body: { messageId: newest },
    });
    expect(read.status).toBe(204);
    await capture.flush();
    expect(capture.forUser(requester.id)).toEqual([]);
    expect((await conversationView(id, requester.auth)).otherLastReadId).toBeNull();

    await expectView(await accept(id, recipient.auth));
    const view = await conversationView(id, requester.auth);
    expect(view.state).toBe('active');
    expect(view.canSend).toBe(true);
    expect(view.linksClickable).toBe(true);
    expect(view.otherLastReadId).toBe(newest);
  });

  it('the recipient can reply once accepted', async () => {
    const { recipient, id } = await pair('request');
    await expectEnvelope(await sendText(id, recipient.auth), 'request_not_accepted');
    await expectView(await accept(id, recipient.auth));
    expect((await sendText(id, recipient.auth)).status).toBe(201);
  });

  it('the next sent message enqueues a push, and no request message did', async () => {
    const requester = await member();
    const recipient = await member();
    const started = await testApp.request.post('/v1/conversations', {
      auth: requester.auth,
      body: { userId: recipient.id, message: { id: idAt(now()), body: 'Fixture first' } },
    });
    expect(started.status).toBe(201);
    const { conversation } = StartConversationResponseSchema.parse(await started.json());
    expect((await sendText(conversation.id, requester.auth, 'Fixture second')).status).toBe(201);
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toEqual([]);

    await expectView(await accept(conversation.id, recipient.auth));
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toEqual([]);
    const next = await sendText(conversation.id, requester.auth, 'Fixture third');
    expect(next.status).toBe(201);
    const { id: nextId } = MessageViewSchema.parse(await next.json());
    expect((await queuedJobs(testApp.deps.db, 'notify.push')).map((job) => job.data)).toEqual([
      { kind: 'message', messageId: nextId, recipientId: recipient.id, sessionIds: null },
    ]);
  });

  it('hidden request messages stay collapsed after accepting', async () => {
    const { requester, recipient, id } = await pair('request', 0);
    const hidden = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: requester.id,
      body: 'Fixture collapsed',
      status: 'hidden',
      createdAt: ago(HOUR_MS),
    });
    await expectView(await accept(id, recipient.auth));
    const thread = await testApp.request.get(`/v1/conversations/${id}/messages`, {
      auth: recipient.auth,
    });
    expect(thread.status).toBe(200);
    const items = ListMessagesResponseSchema.parse(await thread.json()).items;
    expect(items.map((item) => [item.id, item.collapsed, item.status])).toEqual([
      [hidden.id, true, 'sent'],
    ]);
    const [stored] = await testApp.deps.db.execute<{ status: string }>(
      sql`select status from messages where id = ${hidden.id}::uuid`,
      'objects',
    );
    expect(stored?.status).toBe('hidden');
  });

  it('events of an accept', async () => {
    const { requester, recipient, id } = await pair('request');
    await settle();
    await expectView(await accept(id, recipient.auth));
    await capture.flush();
    expect(capture.events).toEqual([
      { u: requester.id, t: 'request', c: id },
      { u: recipient.id, t: 'unread' },
    ]);
    await settle();
    await expectView(await accept(id, recipient.auth));
    await capture.flush();
    expect(capture.events).toEqual([]);
    // Who asked is told once that the conversation is there.
    expect((await queuedJobs(testApp.deps.db, 'notify.event')).map((job) => job.data)).toEqual([
      { event: 'chat_started', conversationId: id, userId: requester.id },
    ]);
    expect((await memberRow(id, recipient.id))?.muted).toBe(false);
  });
});
