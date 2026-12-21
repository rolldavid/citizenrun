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
import { UnreadMessageCountsSchema, ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-MSG-08: TEST-messages-api for POST /v1/conversations/:id/decline (A-02, E-09).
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

const WAIT_MS = 720 * HOUR_MS;

function decline(
  id: string,
  auth: TestAuth | null,
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.post(`/v1/conversations/${id}/decline`, { auth, ...options });
}

async function expectDeclined(response: TestResponse): Promise<void> {
  expect(response.status).toBe(204);
  expect(await response.text()).toBe('');
}

/** The raw bodies of the requester's inbox, conversation and thread. */
async function requesterBodies(id: string, auth: TestAuth): Promise<string[]> {
  const bodies: string[] = [];
  for (const path of [
    '/v1/conversations?box=inbox',
    `/v1/conversations/${id}`,
    `/v1/conversations/${id}/messages`,
  ]) {
    const response = await testApp.request.get(path, { auth });
    expect(response.status).toBe(200);
    bodies.push(await response.text());
  }
  return bodies;
}

async function unreadCounts(auth: TestAuth) {
  const response = await testApp.request.get('/v1/messages/unread-count', { auth });
  expect(response.status).toBe(200);
  return UnreadMessageCountsSchema.parse(await response.json());
}

describe('POST /v1/conversations/:id/decline', () => {
  it('ok', async () => {
    const { recipient, id, messages } = await pair('request', 2);
    await expectDeclined(await decline(id, recipient.auth));
    const stored = await storedConversation(id);
    expect(stored?.status).toBe('declined');
    expect(stored?.declinedAt).not.toBeNull();
    expect((await memberRow(id, recipient.id))?.lastReadId).toBe(messages[1]);
  });

  it('rejects invalid input', async () => {
    const { recipient, id } = await pair('request');
    const envelope = await expectEnvelope(
      await testApp.request.post('/v1/conversations/not-a-uuid/decline', { auth: recipient.auth }),
      'invalid_request',
    );
    expect(Object.keys(envelope.error.fields)).toContain('id');
    expect((await storedConversation(id))?.status).toBe('request');
  });

  it('envelope on every error', async () => {
    const { requester, recipient, id } = await pair('active');
    const conflict = await expectEnvelope(await decline(id, recipient.auth), 'not_a_request');
    expect(Object.keys(conflict)).toEqual(['error']);
    expect(conflict.error.fields).toEqual({});
    expect(JSON.stringify(conflict)).not.toContain(requester.id);
  });

  it('requires a session', async () => {
    const { id } = await pair('request');
    await expectEnvelope(await decline(id, null), 'unauthenticated');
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
    await expectEnvelope(await decline(row.id, unfinished.auth), 'onboarding_incomplete');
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
      await expectEnvelope(await decline(id, cookie, options), 'origin_rejected');
    }
    expect((await storedConversation(id))?.status).toBe('request');
    await expectDeclined(await decline(id, cookie));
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
    await expectEnvelope(await decline(row.id, suspended.auth), 'account_suspended');
    expect((await storedConversation(row.id))?.status).toBe('request');
  });

  it('hides what the viewer may not see', async () => {
    const stranger = await member();
    const { id } = await pair('request');
    const hidden = await expectEnvelope(await decline(id, stranger.auth), 'not_found');
    const missing = await expectEnvelope(await decline(UNKNOWN_ID, stranger.auth), 'not_found');
    expect(hidden).toEqual(missing);
    expect((await storedConversation(id))?.status).toBe('request');
  });

  it('acts only on own resources', async () => {
    // The requester cannot decline their own request.
    const { requester, id } = await pair('request');
    await expectEnvelope(await decline(id, requester.auth), 'forbidden');
    expect((await storedConversation(id))?.status).toBe('request');
  });

  it('rate-limited', async () => {
    const { recipient, id } = await pair('request');
    const windowStart = await fillWriteWindow(recipient.id);
    await expectRateLimited(await decline(id, recipient.auth), windowStart);
    expect((await storedConversation(id))?.status).toBe('request');
  });
});

describe('declining a request', () => {
  it('A-02 in every column', async () => {
    const active = await pair('active');
    await expectEnvelope(await decline(active.id, active.recipient.auth), 'not_a_request');
    await expectEnvelope(await decline(active.id, active.requester.auth), 'not_a_request');
    expect((await storedConversation(active.id))?.status).toBe('active');

    const request = await pair('request');
    await expectEnvelope(await decline(request.id, request.requester.auth), 'forbidden');
    expect((await storedConversation(request.id))?.status).toBe('request');
    await expectDeclined(await decline(request.id, request.recipient.auth));
    const stored = await storedConversation(request.id);
    expect(stored?.status).toBe('declined');
    expect(stored?.declinedAt).toBeInstanceOf(Date);

    const declined = await pair('declined');
    await expectEnvelope(await decline(declined.id, declined.requester.auth), 'forbidden');

    for (const hidden of await hiddenViewers()) {
      await expectEnvelope(await decline(hidden.id, hidden.auth), 'not_found');
    }
  });

  it('the decline changes nothing the requester can see', async () => {
    const { requester, recipient, id } = await pair('request', 2);
    const before = await requesterBodies(id, requester.auth);
    await expectDeclined(await decline(id, recipient.auth));
    expect(await requesterBodies(id, requester.auth)).toEqual(before);
  });

  it('no event reaches the requester', async () => {
    const { requester, recipient, id } = await pair('request');
    await settle();
    await expectDeclined(await decline(id, recipient.auth));
    await capture.flush();
    expect(capture.events).toEqual([{ u: recipient.id, t: 'unread' }]);
    expect(capture.forUser(requester.id)).toEqual([]);
  });

  it('the decliner no longer sees it', async () => {
    const { recipient, id } = await pair('request');
    const requestsBefore = await testApp.request.get('/v1/conversations?box=requests', {
      auth: recipient.auth,
    });
    expect(JSON.stringify(await requestsBefore.json())).toContain(id);
    expect((await unreadCounts(recipient.auth)).requests).toBe(1);

    await expectDeclined(await decline(id, recipient.auth));
    await expectEnvelope(
      await testApp.request.get(`/v1/conversations/${id}`, { auth: recipient.auth }),
      'not_found',
    );
    const requestsAfter = await testApp.request.get('/v1/conversations?box=requests', {
      auth: recipient.auth,
    });
    expect(requestsAfter.status).toBe(200);
    expect(JSON.stringify(await requestsAfter.json())).not.toContain(id);
    expect(await unreadCounts(recipient.auth)).toEqual({ messages: 0, requests: 0 });
  });

  it('the requester waits 30 days', async () => {
    const { requester, recipient, id } = await pair('request');
    await expectDeclined(await decline(id, recipient.auth));
    const declinedAt = (await storedConversation(id))?.declinedAt;
    if (declinedAt === null || declinedAt === undefined) {
      throw new Error('The decline stored no declined_at.');
    }
    const sendAt = async (offsetMs: number): Promise<TestResponse> => {
      testApp.deps.clock.set(new Date(declinedAt.getTime() + offsetMs));
      return testApp.request.post(`/v1/conversations/${id}/messages`, {
        auth: requester.auth,
        body: { id: idAt(now()), body: 'Fixture after the wait' },
      });
    };
    await expectEnvelope(await sendAt(WAIT_MS - MINUTE_MS), 'awaiting_reply');
    expect((await storedConversation(id))?.status).toBe('declined');
    expect((await sendAt(WAIT_MS)).status).toBe(201);
    const stored = await storedConversation(id);
    expect(stored?.status).toBe('request');
    expect(stored?.declinedAt).toBeNull();
  });

  it('a repeat decline is 404', async () => {
    const { recipient, id } = await pair('request');
    await expectDeclined(await decline(id, recipient.auth));
    const declinedAt = (await storedConversation(id))?.declinedAt;
    await settle();
    await expectEnvelope(await decline(id, recipient.auth), 'not_found');
    await capture.flush();
    expect(capture.events).toEqual([]);
    expect((await storedConversation(id))?.declinedAt).toEqual(declinedAt);
  });
});
