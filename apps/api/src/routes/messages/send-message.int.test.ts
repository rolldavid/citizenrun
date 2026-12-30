import {
  conversationMembers,
  conversations,
  messages,
  moderationFlags,
  removeMessage,
  uploads,
} from '@citizenrun/db';
import type { UserRow } from '@citizenrun/db';
import {
  captureOsEvents,
  idAt,
  insertBlock,
  insertConversation,
  insertConversationMember,
  insertFollow,
  insertHelpOffer,
  insertMessage,
  insertOffice,
  insertPerson,
  insertPost,
  insertRateCounter,
  insertUpload,
  insertUser,
  itWithFeedOpen,
  uploadWithPolicy,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import {
  ConversationViewSchema,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  ListMessagesResponseSchema,
  MessageViewSchema,
  UploadTicketSchema,
} from '@citizenrun/shared';
import type { DmPolicy, ErrorCode, MessageView } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { FIXTURE_SLUR } from '../../services/moderation/__fixtures__/keyword-lists.fixtures.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

vi.mock('../../services/moderation/keyword-lists/index.ts', async () => {
  const fixtures = await import('../../services/moderation/__fixtures__/keyword-lists.fixtures.ts');
  return { KEYWORD_LISTS: fixtures.FIXTURE_KEYWORD_LISTS };
});

// E-MSG-05: TEST-messages-api and TEST-message-policy for POST /v1/conversations/:id/messages.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WAIT_MS = 720 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// messages.send: 60 a minute per user.
const MESSAGES_PER_MINUTE = 60;

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };
type Signed = { id: string; auth: TestAuth; row: UserRow };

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

function messageId(offsetMs = 0): string {
  return idAt(new Date(now().getTime() + offsetMs));
}

async function member(
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<Signed> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { id: row.id, row, auth: await signIn(testApp.deps.db, row, kind) };
}

function newMember(): Promise<Signed> {
  return member({ createdAt: ago(DAY_MS), onboardedAt: ago(DAY_MS) });
}

function send(
  conversationId: string,
  auth: TestAuth | null,
  body: unknown,
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.post(`/v1/conversations/${conversationId}/messages`, {
    auth,
    body,
    ...options,
  });
}

function text(body = 'Fixture hello', id = messageId()): Record<string, unknown> {
  return { id, body };
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<Envelope> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const raw = await response.text();
  const body = JSON.parse(raw) as Envelope; // checked against the schema below
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

async function expectSent(response: TestResponse, status: 200 | 201 = 201): Promise<MessageView> {
  expect(response.status).toBe(status);
  return MessageViewSchema.parse(await response.json());
}

/** An active conversation between two fresh members. */
async function activePair(
  aOverrides: Parameters<typeof insertUser>[1] = {},
): Promise<{ a: Signed; b: Signed; id: string }> {
  const a = await member(aOverrides);
  const b = await member();
  const row = await insertConversation(testApp.deps.db, {
    users: [a.id, b.id],
    createdAt: ago(DAY_MS),
  });
  return { a, b, id: row.id };
}

/** A pending request from `requester` with `count` requester messages. */
async function requestPair(
  args: {
    requester?: Signed;
    recipientPolicy?: DmPolicy;
    count?: number;
    status?: 'request' | 'declined';
    declinedAgo?: number;
    recipientFollows?: boolean;
  } = {},
): Promise<{ requester: Signed; recipient: Signed; id: string; earlier: string[] }> {
  const requester = args.requester ?? (await member());
  const recipient = await member({ dmPolicy: args.recipientPolicy ?? 'everyone' });
  if (args.recipientFollows === true) {
    await insertFollow(testApp.deps.db, {
      followerId: recipient.id,
      targetType: 'user',
      targetId: requester.id,
    });
  }
  const status = args.status ?? 'request';
  const row = await insertConversation(testApp.deps.db, {
    users: [requester.id, recipient.id],
    requestedBy: requester.id,
    status,
    declinedAt: status === 'declined' ? ago(args.declinedAgo ?? HOUR_MS) : null,
    createdAt: ago(40 * DAY_MS),
  });
  const earlier: string[] = [];
  for (let index = 0; index < (args.count ?? 1); index += 1) {
    const message = await insertMessage(testApp.deps.db, {
      conversationId: row.id,
      senderId: requester.id,
      body: `Fixture earlier ${String(index)}`,
      createdAt: ago(35 * DAY_MS - index * MINUTE_MS),
    });
    earlier.push(message.id);
  }
  return { requester, recipient, id: row.id, earlier };
}

async function conversationRow(id: string) {
  const [row] = await testApp.deps.db
    .select({
      status: conversations.status,
      requestedBy: conversations.requestedBy,
      declinedAt: conversations.declinedAt,
      lastMessageId: conversations.lastMessageId,
    })
    .from(conversations)
    .where(eq(conversations.id, id));
  return row;
}

async function storedMessage(id: string) {
  const [row] = await testApp.deps.db
    .select({ status: messages.status, mediaKey: messages.mediaKey, uploadId: messages.uploadId })
    .from(messages)
    .where(eq(messages.id, id));
  return row;
}

async function messageCount(conversationId: string): Promise<number> {
  const rows = await testApp.deps.db
    .select({ id: messages.id })
    .from(messages)
    .where(eq(messages.conversationId, conversationId));
  return rows.length;
}

async function threadIds(conversationId: string, auth: TestAuth): Promise<string[]> {
  const response = await testApp.request.get(`/v1/conversations/${conversationId}/messages`, {
    auth,
  });
  expect(response.status).toBe(200);
  return ListMessagesResponseSchema.parse(await response.json()).items.map((item) => item.id);
}

async function conversationView(conversationId: string, auth: TestAuth) {
  const response = await testApp.request.get(`/v1/conversations/${conversationId}`, { auth });
  expect(response.status).toBe(200);
  return ConversationViewSchema.parse(await response.json());
}

async function turnOffDms(): Promise<void> {
  await testApp.deps.db.execute(sql`update app_flags set enabled = false where key = 'dms_open'`);
  flagsOf(testApp.deps).invalidate();
}

async function smallJpeg(): Promise<Uint8Array> {
  const jpeg = await sharp({
    create: { width: 8, height: 10, channels: 3, background: { r: 90, g: 120, b: 150 } },
  })
    .jpeg()
    .toBuffer();
  return new Uint8Array(jpeg);
}

/** A message photo uploaded through E-UPL-01 and the signed policy; returns its key. */
async function photoUpload(auth: TestAuth): Promise<string> {
  const bytes = await smallJpeg();
  const response = await testApp.request.post('/v1/uploads', {
    auth,
    body: { kind: 'photo', purpose: 'message', contentType: 'image/jpeg', size: bytes.length },
  });
  expect(response.status).toBe(201);
  const ticket = UploadTicketSchema.parse(await response.json());
  const posted = await uploadWithPolicy(ticket, bytes, 'image/jpeg');
  expect(posted.status).toBeLessThan(300);
  return ticket.key;
}

describe('POST /v1/conversations/:id/messages', () => {
  it('ok', async () => {
    const { a, b, id } = await activePair();
    const messageIdSent = messageId();
    const response = await send(id, a.auth, { id: messageIdSent, body: ' Fixture hello\n' });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await expectSent(response)).toEqual({
      id: messageIdSent,
      conversationId: id,
      senderId: a.id,
      isOwn: true,
      status: 'sent',
      collapsed: false,
      removed: false,
      body: 'Fixture hello',
      photo: null,
      shared: null,
      createdAt: expect.any(String),
    });
    expect(await threadIds(id, b.auth)).toEqual([messageIdSent]);
    expect((await conversationRow(id))?.lastMessageId).toBe(messageIdSent);
  });

  it('requires a session', async () => {
    const { id } = await activePair();
    await expectEnvelope(await send(id, null, text()), 'unauthenticated');
    expect(await messageCount(id)).toBe(0);
  });

  it('needs finished onboarding', async () => {
    const unfinished = await member({ onboardingStep: 'issues', onboardedAt: null });
    const other = await member();
    const row = await insertConversation(testApp.deps.db, { users: [unfinished.id, other.id] });
    await expectEnvelope(await send(row.id, unfinished.auth, text()), 'onboarding_incomplete');
    expect(await messageCount(row.id)).toBe(0);
  });

  it('checks origin on cookie writes', async () => {
    const { a, id } = await activePair();
    const cookie = await signIn(testApp.deps.db, a.row, 'cookie');
    for (const options of [
      { origin: null },
      { origin: 'https://evil.example.test' },
      { client: 'ios/1.4.0' },
    ] satisfies TestRequestOptions[]) {
      await expectEnvelope(await send(id, cookie, text(), options), 'origin_rejected');
    }
    expect(await messageCount(id)).toBe(0);
    await expectSent(await send(id, a.auth, text(), { origin: null }));
  });

  it('a suspended sender gets 403 account_suspended', async () => {
    const { a, id } = await activePair({
      status: 'suspended',
      suspendedAt: ago(MINUTE_MS),
      suspendedReason: 'other',
    });
    await expectEnvelope(await send(id, a.auth, text()), 'account_suspended');
    expect(await messageCount(id)).toBe(0);
    // Reads still answer.
    const read = await testApp.request.get('/v1/conversations', { auth: a.auth });
    expect(read.status).toBe(200);
  });

  it('suspended accounts cannot write', async () => {
    const suspended = await member({
      status: 'suspended',
      suspendedAt: ago(MINUTE_MS),
      suspendedReason: 'other',
    });
    const other = await member();
    const row = await insertConversation(testApp.deps.db, { users: [suspended.id, other.id] });
    await expectEnvelope(await send(row.id, suspended.auth, text()), 'account_suspended');
    expect(await messageCount(row.id)).toBe(0);
  });

  it('logged out 401', async () => {
    const { id } = await activePair();
    await expectEnvelope(await send(id, null, text()), 'unauthenticated');
  });

  it('rejects invalid input', async () => {
    const { a, id } = await activePair();
    const cases: Array<[unknown, string]> = [
      [{ body: 'Fixture' }, 'id'],
      [{ id: 'not-a-uuid', body: 'Fixture' }, 'id'],
      [{ id: messageId(), body: 7 }, 'body'],
      [{ id: messageId(), body: 'a'.repeat(8_001) }, 'body'],
      [{ id: messageId(), shared: { type: 'poll', id: a.id } }, 'shared.type'],
      [{ id: messageId(), shared: { type: 'post', id: 'x' } }, 'shared.id'],
      [{ id: messageId(), uploadKey: 'posts/x.jpg' }, 'uploadKey'],
      [{ id: messageId() }, 'body'],
    ];
    for (const [body, field] of cases) {
      const envelope = await expectEnvelope(await send(id, a.auth, body), 'invalid_request');
      expect(Object.keys(envelope.error.fields), field).toContain(field);
    }
    const badPath = await testApp.request.post('/v1/conversations/not-a-uuid/messages', {
      auth: a.auth,
      body: text(),
    });
    expect(badPath.status).toBe(400);
    expect(await messageCount(id)).toBe(0);
    // An unknown key is dropped.
    const sent = await expectSent(await send(id, a.auth, { ...text(), note: 'Fixture extra' }));
    expect(JSON.stringify(sent)).not.toContain('Fixture extra');
  });

  it('envelope on every error', async () => {
    const { requester, recipient, id } = await requestPair();
    const body = await expectEnvelope(
      await send(id, recipient.auth, text()),
      'request_not_accepted',
    );
    expect(Object.keys(body)).toEqual(['error']);
    expect(body.error.fields).toEqual({});
    expect(JSON.stringify(body)).not.toContain(requester.id);
  });

  it('hides what the viewer may not see', async () => {
    const { id } = await activePair();
    const stranger = await member();
    const hidden = await expectEnvelope(await send(id, stranger.auth, text()), 'not_found');
    const missing = await expectEnvelope(
      await send(UNKNOWN_ID, stranger.auth, text()),
      'not_found',
    );
    expect(hidden).toEqual(missing);
    expect(await messageCount(id)).toBe(0);
  });

  it('rate-limited', async () => {
    const { a, id } = await activePair();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${a.id}:msg:1m`,
      windowStart,
      count: MESSAGES_PER_MINUTE,
    });
    const response = await send(id, a.auth, text());
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await messageCount(id)).toBe(0);
  });

  it('repeat is safe', async () => {
    const { a, b, id } = await activePair();
    const body = text();
    const first = await expectSent(await send(id, a.auth, body));
    const again = await expectSent(await send(id, a.auth, body), 200);
    expect(again).toEqual(first);
    expect(await messageCount(id)).toBe(1);
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toHaveLength(1);
    expect(await threadIds(id, b.auth)).toEqual([first.id]);
  });

  it('a blocked pair gets 404 both ways', async () => {
    const { a, b, id } = await activePair();
    await insertBlock(testApp.deps.db, { blockerId: a.id, blockedId: b.id });
    await expectEnvelope(await send(id, a.auth, text()), 'not_found');
    await expectEnvelope(await send(id, b.auth, text()), 'not_found');
    expect(await messageCount(id)).toBe(0);
  });
});

describe('X-01 to X-17 through a send', () => {
  it('X-01 to X-17 through a send', async () => {
    // X-01.
    const off = await activePair();
    await turnOffDms();
    await expectEnvelope(await send(off.id, off.a.auth, text()), 'dms_paused');
    await testApp.deps.db.execute(sql`update app_flags set enabled = true where key = 'dms_open'`);
    flagsOf(testApp.deps).invalidate();

    // X-02: blocked, the other member suspended, and a non-member.
    const blocked = await activePair();
    await insertBlock(testApp.deps.db, { blockerId: blocked.b.id, blockedId: blocked.a.id });
    await expectEnvelope(await send(blocked.id, blocked.a.auth, text()), 'not_found');
    const suspendedOther = await activePair();
    await testApp.deps.db.execute(
      sql`update users set status = 'suspended', suspended_at = now(), suspended_reason = 'other'
          where id = ${suspendedOther.b.id}::uuid`,
    );
    await expectEnvelope(await send(suspendedOther.id, suspendedOther.a.auth, text()), 'not_found');

    // X-03.
    const active = await activePair();
    await expectSent(await send(active.id, active.b.auth, text()));
    expect((await conversationRow(active.id))?.status).toBe('active');

    // X-05 to X-08.
    const x05 = await requestPair({ count: 2 });
    await expectSent(await send(x05.id, x05.requester.auth, text()));
    expect((await conversationRow(x05.id))?.status).toBe('request');
    const x06 = await requestPair({ count: 3 });
    await expectEnvelope(await send(x06.id, x06.requester.auth, text()), 'awaiting_reply');
    const x07 = await requestPair({ recipientPolicy: 'none' });
    await expectEnvelope(await send(x07.id, x07.requester.auth, text()), 'awaiting_reply');
    const x08 = await requestPair();
    await expectEnvelope(await send(x08.id, x08.recipient.auth, text()), 'request_not_accepted');

    // X-09 to X-12 and X-17: the requester of a declined request.
    const x09 = await requestPair({ status: 'declined', declinedAgo: WAIT_MS - SECOND_MS });
    await expectEnvelope(await send(x09.id, x09.requester.auth, text()), 'awaiting_reply');
    const x10 = await requestPair({
      status: 'declined',
      declinedAgo: WAIT_MS + HOUR_MS,
      recipientFollows: true,
    });
    await expectSent(await send(x10.id, x10.requester.auth, text()));
    expect(await conversationRow(x10.id)).toMatchObject({ status: 'request', declinedAt: null });
    const x11 = await requestPair({ status: 'declined', declinedAgo: WAIT_MS + DAY_MS });
    await expectSent(await send(x11.id, x11.requester.auth, text()));
    expect(await conversationRow(x11.id)).toMatchObject({ status: 'request', declinedAt: null });
    const x12 = await requestPair({
      status: 'declined',
      declinedAgo: WAIT_MS,
      recipientPolicy: 'following',
    });
    await expectEnvelope(await send(x12.id, x12.requester.auth, text()), 'messages_not_allowed');
    expect((await conversationRow(x12.id))?.status).toBe('declined');
    const x17 = await requestPair({ status: 'declined', declinedAgo: WAIT_MS });
    await expectSent(await send(x17.id, x17.requester.auth, text()));
    expect(await conversationRow(x17.id)).toMatchObject({ status: 'request', declinedAt: null });

    // X-13 to X-16: the member who declined finds nothing here, whatever their start mode.
    for (const recipientFollows of [false, true]) {
      for (const policy of ['everyone', 'none'] as const) {
        const declined = await requestPair({ status: 'declined', recipientPolicy: policy });
        if (recipientFollows) {
          await insertFollow(testApp.deps.db, {
            followerId: declined.requester.id,
            targetType: 'user',
            targetId: declined.recipient.id,
          });
        }
        await expectEnvelope(await send(declined.id, declined.recipient.auth, text()), 'not_found');
        expect((await conversationRow(declined.id))?.status).toBe('declined');
      }
    }
  });
});

describe('content', () => {
  it('C-01 to C-15 in an active conversation and in a request', async () => {
    const office = await insertOffice(testApp.deps.db);
    const shared = { type: 'office', id: office.id };
    type Case = {
      row: string;
      sender: 'established' | 'new';
      active: boolean;
      message: (auth: TestAuth) => Promise<Record<string, unknown>>;
      want: 'sent' | 'hidden' | 'processing' | ErrorCode;
    };
    const plain = (body: string) => () => Promise.resolve({ id: messageId(), body });
    const CASES: Case[] = [
      {
        row: 'C-01',
        sender: 'established',
        active: true,
        message: plain('Fixture hi'),
        want: 'sent',
      },
      {
        row: 'C-02',
        sender: 'new',
        active: true,
        message: plain('https://example.org/a'),
        want: 'sent',
      },
      {
        row: 'C-03',
        sender: 'established',
        active: true,
        message: async (auth) => ({ id: messageId(), uploadKey: await photoUpload(auth) }),
        want: 'processing',
      },
      {
        row: 'C-04',
        sender: 'established',
        active: true,
        message: async (auth) => ({
          id: messageId(),
          body: 'Fixture caption',
          uploadKey: await photoUpload(auth),
        }),
        want: 'processing',
      },
      {
        row: 'C-05',
        sender: 'established',
        active: true,
        message: () => Promise.resolve({ id: messageId(), shared }),
        want: 'sent',
      },
      {
        row: 'C-06',
        sender: 'new',
        active: true,
        message: () => Promise.resolve({ id: messageId(), body: 'Fixture look', shared }),
        want: 'sent',
      },
      { row: 'C-07', sender: 'new', active: false, message: plain('Fixture hi'), want: 'sent' },
      {
        row: 'C-08',
        sender: 'established',
        active: false,
        message: plain('example.org'),
        want: 'sent',
      },
      {
        row: 'C-09',
        sender: 'new',
        active: false,
        message: plain('example.org'),
        want: 'links_not_allowed',
      },
      {
        row: 'C-10',
        sender: 'new',
        active: false,
        message: plain(`Fixture ${FIXTURE_SLUR}`),
        want: 'hidden',
      },
      {
        row: 'C-11',
        sender: 'established',
        active: false,
        message: plain(`example.org ${FIXTURE_SLUR}`),
        want: 'hidden',
      },
      {
        row: 'C-12',
        sender: 'established',
        active: false,
        message: async (auth) => ({ id: messageId(), uploadKey: await photoUpload(auth) }),
        want: 'request_text_only',
      },
      {
        row: 'C-13',
        sender: 'established',
        active: false,
        message: () => Promise.resolve({ id: messageId(), body: 'Fixture', shared }),
        want: 'request_text_only',
      },
    ];
    for (const item of CASES) {
      const from = item.sender === 'new' ? await newMember() : await member();
      const pair = item.active
        ? await (async () => {
            const other = await member();
            const row = await insertConversation(testApp.deps.db, { users: [from.id, other.id] });
            return row.id;
          })()
        : (await requestPair({ requester: from })).id;
      const before = await messageCount(pair);
      const message = await item.message(from.auth);
      const response = await send(pair, from.auth, message);
      if (item.want === 'sent' || item.want === 'hidden' || item.want === 'processing') {
        const view = await expectSent(response);
        expect(view.status, item.row).toBe(item.want === 'processing' ? 'processing' : 'sent');
        expect((await storedMessage(String(message['id'])))?.status, item.row).toBe(item.want);
      } else {
        await expectEnvelope(response, item.want);
        expect(await messageCount(pair), item.row).toBe(before);
      }
      // C-14 and C-15, in this conversation.
      const empty = await expectEnvelope(
        await send(pair, from.auth, { id: messageId(), body: ' ' }),
        'invalid_request',
      );
      expect(empty.error.fields, item.row).toEqual({ body: 'required' });
      const both = await expectEnvelope(
        await send(pair, from.auth, {
          id: messageId(),
          uploadKey: `incoming/${from.id}/${messageId()}.jpg`,
          shared,
        }),
        'invalid_request',
      );
      expect(both.error.fields, item.row).toEqual({ shared: 'not_allowed' });
    }
    expect(await testApp.deps.db.select().from(moderationFlags)).toEqual([]);
    expect(await queuedJobs(testApp.deps.db, 'moderate.text')).toEqual([]);
  });

  it('a photo message waits for the worker', async () => {
    const { a, b, id } = await activePair();
    const before = (await conversationRow(id))?.lastMessageId;
    const key = await photoUpload(a.auth);
    const sentId = messageId();
    const response = await send(id, a.auth, { id: sentId, uploadKey: key });
    expect(response.status).toBe(201);
    const raw = await response.text();
    const view = MessageViewSchema.parse(JSON.parse(raw));
    expect(view.status).toBe('processing');
    expect(view.photo).toBeNull();
    expect(raw).not.toContain('incoming/');
    const stored = await storedMessage(sentId);
    expect(stored?.mediaKey).toBe(`messages/${id}/${sentId}/1080.jpg`);
    expect(stored?.uploadId).not.toBeNull();
    expect((await conversationRow(id))?.lastMessageId).toBe(before ?? null);
    // The recipient does not see it until the worker delivers it.
    expect(await threadIds(id, b.auth)).toEqual([]);
    const list = await testApp.request.get('/v1/conversations', { auth: a.auth });
    expect(await list.text()).not.toContain('incoming/');
  });

  it('unusable uploads', async () => {
    const { a, id } = await activePair();
    const { db } = testApp.deps;
    const stranger = await insertUser(db);
    const keys = [
      (await insertUpload(db, { userId: stranger.id, purpose: 'message' })).key,
      (await insertUpload(db, { userId: a.id, purpose: 'message', consumedAt: ago(MINUTE_MS) }))
        .key,
      (await insertUpload(db, { userId: a.id, purpose: 'post' })).key,
      (await insertUpload(db, { userId: a.id, purpose: 'avatar' })).key,
      (
        await insertUpload(db, {
          userId: a.id,
          purpose: 'message',
          objectDeletedAt: ago(MINUTE_MS),
        })
      ).key,
      `incoming/${a.id}/${messageId()}.jpg`,
    ];
    for (const uploadKey of keys) {
      await expectEnvelope(
        await send(id, a.auth, { id: messageId(), uploadKey }),
        'upload_invalid',
      );
    }
    // A video row under a photo key: the kind is checked, not the extension.
    const video = makeVideoKey(a.id);
    await insertUpload(db, {
      id: video.id,
      userId: a.id,
      purpose: 'message',
      kind: 'video',
      contentType: 'video/mp4',
      key: video.key,
    });
    await expectEnvelope(
      await send(id, a.auth, { id: messageId(), uploadKey: video.key }),
      'upload_invalid',
    );
    expect(await messageCount(id)).toBe(0);
    // Only the fixture consumed before the sends is consumed.
    const consumed = await db
      .select({ id: uploads.id })
      .from(uploads)
      .where(and(eq(uploads.userId, a.id), sql`${uploads.consumedAt} is not null`));
    expect(consumed).toHaveLength(1);
  });

  itWithFeedOpen('shared items must be available', async () => {
    const { a, b, id } = await activePair();
    const { db } = testApp.deps;
    const author = await insertUser(db);
    const blocker = await insertUser(db);
    const removedPost = await insertPost(db, { authorId: author.id, status: 'removed' });
    const blockerPost = await insertPost(db, { authorId: blocker.id });
    await insertBlock(db, { blockerId: blocker.id, blockedId: a.id });
    const retiredOffice = await insertOffice(db, { retiredAt: ago(DAY_MS) });
    const kept = await insertPerson(db);
    const merged = await insertPerson(db, { mergedInto: kept.id });
    const retiredPerson = await insertPerson(db, { retiredAt: ago(DAY_MS) });
    const unfinished = await insertUser(db, { onboardingStep: 'issues', onboardedAt: null });
    const refused = [
      { type: 'post', id: removedPost.id },
      { type: 'post', id: blockerPost.id },
      { type: 'post', id: UNKNOWN_ID },
      { type: 'office', id: retiredOffice.id },
      { type: 'person', id: merged.id },
      { type: 'person', id: retiredPerson.id },
      { type: 'user', id: unfinished.id },
    ];
    for (const shared of refused) {
      await expectEnvelope(
        await send(id, a.auth, { id: messageId(), shared }),
        'shared_item_unavailable',
      );
    }
    expect(await messageCount(id)).toBe(0);
    const livePost = await insertPost(db, { authorId: author.id });
    const office = await insertOffice(db);
    const accepted = [
      { type: 'post', id: livePost.id },
      { type: 'office', id: office.id },
      { type: 'person', id: kept.id },
      { type: 'user', id: b.id },
    ] as const;
    for (const shared of accepted) {
      const view = await expectSent(await send(id, a.auth, { id: messageId(), shared }));
      expect(view.shared?.type).toBe(shared.type);
    }
    expect(await messageCount(id)).toBe(accepted.length);
  });
});

/** An upload id and a photo-shaped key for it. */
function makeVideoKey(userId: string): { id: string; key: string } {
  const uploadId = messageId();
  return { id: uploadId, key: `incoming/${userId}/${uploadId}.jpg` };
}

describe('request rules', () => {
  it('the cap of 3 counts removed messages', async () => {
    const { requester, id, earlier } = await requestPair({ count: 3 });
    const first = earlier[0] ?? '';
    await testApp.deps.db.transaction((tx) => removeMessage(tx, first));
    await expectEnvelope(await send(id, requester.auth, text()), 'awaiting_reply');
    expect(await messageCount(id)).toBe(3);
  });

  it("a decline is invisible to the requester's sends", async () => {
    const { requester, recipient, id } = await requestPair({ count: 1 });
    // The recipient declines (E-MSG-08's write).
    await testApp.deps.db.execute(
      sql`update conversations set status = 'declined', declined_at = now() where id = ${id}::uuid`,
    );
    await expectEnvelope(await send(id, requester.auth, text()), 'awaiting_reply');
    expect((await conversationView(id, requester.auth)).requestMessagesLeft).toBe(2);
    // 30 days later, by the service clock.
    await testApp.deps.db.execute(
      sql`update conversations set declined_at = ${ago(WAIT_MS).toISOString()}::timestamptz
          where id = ${id}::uuid`,
    );
    const sentId = messageId();
    await expectSent(await send(id, requester.auth, text('Fixture again', sentId)));
    expect(await conversationRow(id)).toMatchObject({
      status: 'request',
      declinedAt: null,
      requestedBy: requester.id,
    });
    expect(await threadIds(id, recipient.auth)).toEqual([sentId]);
    expect(await threadIds(id, requester.auth)).toHaveLength(2);
    expect((await conversationView(id, requester.auth)).requestMessagesLeft).toBe(2);
  });

  it('the recipient of a request must accept before replying', async () => {
    const { recipient, id } = await requestPair();
    await expectEnvelope(await send(id, recipient.auth, text()), 'request_not_accepted');
    expect(await messageCount(id)).toBe(1);
  });

  it('repeats and conflicts', async () => {
    const { a, b, id } = await activePair();
    const body = text();
    const first = await expectSent(await send(id, a.auth, body));
    expect(await expectSent(await send(id, a.auth, body), 200)).toEqual(first);
    // The same sender to another conversation.
    const other = await insertConversation(testApp.deps.db, { users: [a.id, (await member()).id] });
    const elsewhere = await expectEnvelope(await send(other.id, a.auth, body), 'id_conflict');
    expect(JSON.stringify(elsewhere)).not.toContain(id);
    // Another sender, into the same conversation.
    await expectEnvelope(await send(id, b.auth, body), 'id_conflict');
    expect(await messageCount(id)).toBe(1);
    expect(await messageCount(other.id)).toBe(0);
  });

  it('two identical sends at once give one message', async () => {
    const { requester, id } = await requestPair({ count: 2 });
    const body = text();
    const responses = await Promise.all([
      send(id, requester.auth, body),
      send(id, requester.auth, body),
    ]);
    // The third request message: the twin answers as the repeat, not awaiting_reply.
    expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
    expect(await messageCount(id)).toBe(3);
  });
});

describe('events, jobs and read state', () => {
  it('events and jobs of a send', async () => {
    const { a, b, id } = await activePair();
    await settle();
    const sent = await expectSent(await send(id, a.auth, text()));
    await capture.flush();
    expect(capture.events).toEqual([
      { u: a.id, t: 'message', c: id, m: sent.id },
      { u: a.id, t: 'unread' },
      { u: b.id, t: 'message', c: id, m: sent.id },
      { u: b.id, t: 'unread' },
    ]);
    expect((await queuedJobs(testApp.deps.db, 'notify.push')).map((job) => job.data)).toEqual([
      { kind: 'message', messageId: sent.id, recipientId: b.id, sessionIds: null },
    ]);

    // A muted conversation still queues the push: the job applies the mute.
    await insertConversationMember(testApp.deps.db, {
      conversationId: id,
      userId: b.id,
      muted: true,
    });
    const muted = await expectSent(await send(id, a.auth, text('Fixture muted')));
    expect(
      (await queuedJobs(testApp.deps.db, 'notify.push')).map((job) => job.data),
    ).toContainEqual({ kind: 'message', messageId: muted.id, recipientId: b.id, sessionIds: null });

    // A photo: the sender only, and the media job only.
    await settle();
    const photo = await expectSent(
      await send(id, a.auth, { id: messageId(), uploadKey: await photoUpload(a.auth) }),
    );
    await capture.flush();
    expect(capture.events).toEqual([
      { u: a.id, t: 'message', c: id, m: photo.id },
      { u: a.id, t: 'unread' },
    ]);
    expect(
      (await queuedJobs(testApp.deps.db, 'media.process.image')).map((job) => job.data),
    ).toEqual([{ target: 'message', messageId: photo.id }]);
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toHaveLength(2);

    // A hidden request message: request and unread to the recipient, nothing queued.
    const request = await requestPair();
    await settle();
    const hidden = await expectSent(
      await send(request.id, request.requester.auth, text(`Fixture ${FIXTURE_SLUR}`)),
    );
    await capture.flush();
    expect((await storedMessage(hidden.id))?.status).toBe('hidden');
    expect(capture.events).toEqual([
      { u: request.requester.id, t: 'message', c: request.id, m: hidden.id },
      { u: request.requester.id, t: 'unread' },
      { u: request.recipient.id, t: 'request', c: request.id },
      { u: request.recipient.id, t: 'unread' },
    ]);
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toHaveLength(2);
    expect(await queuedJobs(testApp.deps.db, 'notify.event')).toEqual([]);
    expect(await queuedJobs(testApp.deps.db, 'moderate.text')).toEqual([]);
  });

  it("the sender's read marker moves to the sent message", async () => {
    const { a, b, id } = await activePair();
    const incoming = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: b.id,
      body: 'Fixture from b',
      createdAt: ago(MINUTE_MS),
    });
    expect((await conversationView(id, a.auth)).unread).toBe(true);
    const sent = await expectSent(await send(id, a.auth, text()));
    const [row] = await testApp.deps.db
      .select({ lastReadId: conversationMembers.lastReadId })
      .from(conversationMembers)
      .where(and(eq(conversationMembers.conversationId, id), eq(conversationMembers.userId, a.id)));
    expect(row?.lastReadId).toBe(sent.id);
    expect(sent.id > incoming.id).toBe(true);
    const view = await conversationView(id, a.auth);
    expect(view.lastReadId).toBe(sent.id);
    expect(view.unread).toBe(false);
  });

  it('dms_open off refuses sends and leaves reads working', async () => {
    const { a, id } = await activePair();
    const before = text();
    await expectSent(await send(id, a.auth, before));
    await turnOffDms();
    await expectEnvelope(await send(id, a.auth, text()), 'dms_paused');
    expect((await testApp.request.get('/v1/conversations', { auth: a.auth })).status).toBe(200);
    expect(
      (await testApp.request.get(`/v1/conversations/${id}/messages`, { auth: a.auth })).status,
    ).toBe(200);
    await expectSent(await send(id, a.auth, before), 200);
    expect(await messageCount(id)).toBe(1);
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
      withdrawnAt: options.withdrawn === true ? ago(2 * MINUTE_MS) : null,
    });
    const conversation = await insertConversation(testApp.deps.db, {
      users: [offerer.id, candidate.id],
      requestedBy: offerer.id,
    });
    await insertMessage(testApp.deps.db, {
      conversationId: conversation.id,
      senderId: offerer.id,
      createdAt: ago(5 * MINUTE_MS),
    });
    return { offerer, candidate, id: conversation.id };
  }

  it('the offerer cannot send a second message before a reply', async () => {
    const { offerer, candidate, id } = await helpThread();
    await expectEnvelope(await send(id, offerer.auth, text()), 'awaiting_reply');
    await expectSent(await send(id, candidate.auth, text()), 201);
    await expectSent(await send(id, offerer.auth, text()), 201);
  });

  it('the gate ignores a withdrawn offer', async () => {
    const { offerer, id } = await helpThread({ withdrawn: true });
    await expectEnvelope(await send(id, offerer.auth, text()), 'awaiting_reply');
  });

  it('a candidate whose only message is a blocked photo has not replied', async () => {
    const { offerer, candidate, id } = await helpThread();
    await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: candidate.id,
      status: 'blocked',
      photo: true,
      createdAt: ago(MINUTE_MS),
    });
    await expectEnvelope(await send(id, offerer.auth, text()), 'awaiting_reply');
  });
});
