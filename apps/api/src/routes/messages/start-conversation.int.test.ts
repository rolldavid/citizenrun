import { conversations, messages, moderationFlags, uploads } from '@citizenrun/db';
import type { UserRow } from '@citizenrun/db';
import {
  captureOsEvents,
  idAt,
  insertBlock,
  insertConversation,
  insertFollow,
  insertHelpOffer,
  insertMessage,
  insertOffice,
  insertRateCounter,
  insertUser,
  uploadWithPolicy,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  ListMessagesResponseSchema,
  StartConversationResponseSchema,
  ConversationViewSchema,
  UploadTicketSchema,
} from '@citizenrun/shared';
import type { DmPolicy, ErrorCode, StartConversationResponse } from '@citizenrun/shared';
import { and, eq, or, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_SLUR } from '../../services/moderation/__fixtures__/keyword-lists.fixtures.ts';
import { startCounts } from '../../services/messages/queries.ts';
import { flagsOf } from '../../deps.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

vi.mock('../../services/moderation/keyword-lists/index.ts', async () => {
  const fixtures = await import('../../services/moderation/__fixtures__/keyword-lists.fixtures.ts');
  return { KEYWORD_LISTS: fixtures.FIXTURE_KEYWORD_LISTS };
});

// E-MSG-02: TEST-messages-api, TEST-message-policy and TEST-rate-limits for POST /v1/conversations.
const PATH = '/v1/conversations';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// messages.send: 60 a minute per user, shared with E-MSG-05.
const MESSAGES_PER_MINUTE = 60;
const POLICIES: readonly DmPolicy[] = ['everyone', 'following', 'none'];

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };
type Signed = { id: string; auth: TestAuth; row: UserRow };
type Sender = 'established' | 'new' | 'suspended';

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

function now(): Date {
  return testApp.deps.clock.now();
}

function ago(ms: number): Date {
  return new Date(now().getTime() - ms);
}

/** A client message id made at `offsetMs` from the test clock. */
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

/** A sender of the given kind: 30 days old, 1 day old, or suspended. */
function sender(kind: Sender): Promise<Signed> {
  switch (kind) {
    case 'established':
      return member();
    case 'new':
      return member({ createdAt: ago(DAY_MS), onboardedAt: ago(DAY_MS) });
    case 'suspended':
      return member({ status: 'suspended', suspendedAt: ago(MINUTE_MS), suspendedReason: 'other' });
  }
}

async function follows(followerId: string, targetId: string): Promise<void> {
  await insertFollow(testApp.deps.db, { followerId, targetType: 'user', targetId });
}

function start(
  auth: TestAuth | null,
  userId: string,
  message: Record<string, unknown>,
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.post(PATH, { auth, body: { userId, message }, ...options });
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

async function expectStarted(
  response: TestResponse,
  status: 200 | 201,
): Promise<StartConversationResponse> {
  expect(response.status).toBe(status);
  return StartConversationResponseSchema.parse(await response.json());
}

/** The pair's conversation row, or undefined. */
async function pairRow(a: string, b: string) {
  const [row] = await testApp.deps.db
    .select({
      id: conversations.id,
      status: conversations.status,
      requestedBy: conversations.requestedBy,
      declinedAt: conversations.declinedAt,
    })
    .from(conversations)
    .where(
      or(
        and(eq(conversations.userA, a), eq(conversations.userB, b)),
        and(eq(conversations.userA, b), eq(conversations.userB, a)),
      ),
    );
  return row;
}

async function conversationsOf(userId: string) {
  return testApp.deps.db
    .select({ id: conversations.id })
    .from(conversations)
    .where(or(eq(conversations.userA, userId), eq(conversations.userB, userId)));
}

async function storedMessage(id: string) {
  const [row] = await testApp.deps.db
    .select({
      status: messages.status,
      mediaKey: messages.mediaKey,
      uploadId: messages.uploadId,
      conversationId: messages.conversationId,
    })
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

async function consumedUploads(userId: string): Promise<number> {
  const rows = await testApp.deps.db
    .select({ consumedAt: uploads.consumedAt })
    .from(uploads)
    .where(eq(uploads.userId, userId));
  return rows.filter((row) => row.consumedAt !== null).length;
}

/** `count` conversations the user started, `first` the oldest and one a minute after it. */
async function startedConversations(userId: string, first: Date, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    const createdAt = new Date(first.getTime() + index * MINUTE_MS);
    const other = await insertUser(testApp.deps.db);
    await insertConversation(testApp.deps.db, {
      users: [userId, other.id],
      requestedBy: userId,
      createdAt,
    });
  }
}

/** A recipient who follows the sender and accepts anyone: S-08. */
async function openRecipient(senderId: string): Promise<Signed> {
  const recipient = await member();
  await follows(recipient.id, senderId);
  return recipient;
}

describe('POST /v1/conversations', () => {
  it('ok', async () => {
    const a = await member();
    const b = await openRecipient(a.id);
    const id = messageId();
    const response = await start(a.auth, b.id, { id, body: '  Fixture hello  ' });
    expect(response.headers.get('cache-control')).toBe('no-store');
    const started = await expectStarted(response, 201);
    expect(started.conversation.other.id).toBe(b.id);
    expect(started.conversation.state).toBe('active');
    expect(started.conversation.unread).toBe(false);
    expect(started.conversation.lastReadId).toBe(id);
    expect(started.message).toMatchObject({
      id,
      conversationId: started.conversation.id,
      senderId: a.id,
      isOwn: true,
      status: 'sent',
      collapsed: false,
      removed: false,
      body: 'Fixture hello',
      photo: null,
      shared: null,
    });
    expect((await pairRow(a.id, b.id))?.status).toBe('active');
  });

  it('requires a session', async () => {
    const b = await member();
    await expectEnvelope(await start(null, b.id, text()), 'unauthenticated');
    expect(await conversationsOf(b.id)).toEqual([]);
  });

  it('needs finished onboarding', async () => {
    const a = await member({ onboardingStep: 'issues', onboardedAt: null });
    const b = await member();
    await expectEnvelope(await start(a.auth, b.id, text()), 'onboarding_incomplete');
    expect(await conversationsOf(a.id)).toEqual([]);
  });

  it('checks origin on cookie writes', async () => {
    const a = await member({}, 'cookie');
    const b = await openRecipient(a.id);
    for (const options of [
      { origin: null },
      { origin: 'https://evil.example.test' },
      { client: 'ios/1.4.0' },
    ] satisfies TestRequestOptions[]) {
      await expectEnvelope(await start(a.auth, b.id, text(), options), 'origin_rejected');
    }
    expect(await conversationsOf(a.id)).toEqual([]);
    const bearer = await signIn(testApp.deps.db, a.row, 'bearer');
    await expectStarted(await start(bearer, b.id, text(), { origin: null }), 201);
  });

  it('suspended accounts cannot write', async () => {
    const a = await sender('suspended');
    const b = await openRecipient(a.id);
    await expectEnvelope(await start(a.auth, b.id, text()), 'account_suspended');
    expect(await conversationsOf(a.id)).toEqual([]);
    const read = await testApp.request.get(PATH, { auth: a.auth });
    expect(read.status).toBe(200);
  });

  it('rejects invalid input', async () => {
    const a = await member();
    const b = await openRecipient(a.id);
    const cases: Array<[unknown, string]> = [
      [{ message: text() }, 'userId'],
      [{ userId: 'not-a-uuid', message: text() }, 'userId'],
      [{ userId: b.id }, 'message'],
      [{ userId: b.id, message: { body: 'Fixture' } }, 'message.id'],
      [{ userId: b.id, message: { id: messageId(), body: 7 } }, 'message.body'],
      [
        { userId: b.id, message: { id: messageId(), shared: { type: 'poll', id: b.id } } },
        'message.shared.type',
      ],
      [
        { userId: b.id, message: { id: messageId(), uploadKey: 'posts/x.jpg' } },
        'message.uploadKey',
      ],
    ];
    for (const [body, field] of cases) {
      const envelope = await expectEnvelope(
        await testApp.request.post(PATH, { auth: a.auth, body }),
        'invalid_request',
      );
      expect(Object.keys(envelope.error.fields), field).toContain(field);
    }
    const malformed = await testApp.request.post(PATH, {
      auth: a.auth,
      body: '{',
      headers: { 'content-type': 'application/json' },
    });
    expect(malformed.status).toBe(400);
    // An unknown key is dropped.
    const started = await expectStarted(
      await start(a.auth, b.id, { ...text(), note: 'Fixture extra' }),
      201,
    );
    expect(JSON.stringify(started)).not.toContain('Fixture extra');
    expect(await conversationsOf(a.id)).toHaveLength(1);
  });

  it('envelope on every error', async () => {
    const a = await member();
    const b = await member({ dmPolicy: 'none' });
    const body = await expectEnvelope(await start(a.auth, b.id, text()), 'messages_not_allowed');
    expect(Object.keys(body)).toEqual(['error']);
    expect(body.error.fields).toEqual({});
    expect(JSON.stringify(body)).not.toContain(b.id);
  });

  it('rate-limited', async () => {
    const a = await member();
    const b = await openRecipient(a.id);
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${a.id}:msg:1m`,
      windowStart,
      count: MESSAGES_PER_MINUTE,
    });
    const response = await start(a.auth, b.id, text());
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await conversationsOf(a.id)).toEqual([]);
  });

  it('the 61st message in a minute is 429 rate_limited', async () => {
    const a = await member();
    const b = await openRecipient(a.id);
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${a.id}:msg:1m`,
      windowStart,
      count: MESSAGES_PER_MINUTE - 1,
    });
    // The 60th through a start, the 61st through a send: one key for both endpoints.
    const started = await expectStarted(await start(a.auth, b.id, text()), 201);
    const send = await testApp.request.post(
      `/v1/conversations/${started.conversation.id}/messages`,
      { auth: a.auth, body: text('Fixture again') },
    );
    await expectEnvelope(send, 'rate_limited');
    expect(await messageCount(started.conversation.id)).toBe(1);
  });
});

describe('S-01 to S-14', () => {
  type Row = {
    row: string;
    recipient:
      | 'self'
      | 'missing'
      | 'suspended'
      | 'deleting'
      | 'unfinished'
      | 'sender_blocks'
      | 'recipient_blocks'
      | 'follows'
      | 'not_following';
    policy: DmPolicy;
  };
  type Expected =
    { status: number; code: ErrorCode } | { status: 201; stored: 'active' | 'request' };

  const anyPolicy = (row: string, recipient: Row['recipient']): Row[] =>
    POLICIES.map((policy) => ({ row, recipient, policy }));
  const ROWS: Row[] = [
    ...anyPolicy('S-01', 'self'),
    ...anyPolicy('S-02', 'missing'),
    ...anyPolicy('S-03', 'suspended'),
    ...anyPolicy('S-04', 'deleting'),
    ...anyPolicy('S-05', 'unfinished'),
    ...anyPolicy('S-06', 'sender_blocks'),
    ...anyPolicy('S-07', 'recipient_blocks'),
    { row: 'S-08', recipient: 'follows', policy: 'everyone' },
    { row: 'S-09', recipient: 'follows', policy: 'following' },
    { row: 'S-10', recipient: 'follows', policy: 'none' },
    { row: 'S-11', recipient: 'not_following', policy: 'everyone' },
    { row: 'S-12', recipient: 'not_following', policy: 'following' },
    { row: 'S-13', recipient: 'not_following', policy: 'none' },
  ];

  function expected(row: Row, kind: Sender, dmsOff: boolean): Expected {
    if (kind === 'suspended') return { status: 403, code: 'account_suspended' };
    if (dmsOff) return { status: 403, code: 'dms_paused' };
    switch (row.row) {
      case 'S-01':
        return { status: 422, code: 'cannot_message_self' };
      case 'S-08':
      case 'S-09':
        return { status: 201, stored: 'active' };
      case 'S-11':
        return { status: 201, stored: 'request' };
      case 'S-10':
      case 'S-12':
      case 'S-13':
        return { status: 403, code: 'messages_not_allowed' };
      default:
        return { status: 404, code: 'not_found' };
    }
  }

  async function recipientFor(row: Row, from: Signed): Promise<string> {
    const { db } = testApp.deps;
    const policy = { dmPolicy: row.policy };
    switch (row.recipient) {
      case 'self':
        return from.id;
      case 'missing':
        return UNKNOWN_ID;
      case 'suspended':
        return (
          await insertUser(db, {
            ...policy,
            status: 'suspended',
            suspendedAt: ago(MINUTE_MS),
            suspendedReason: 'other',
          })
        ).id;
      case 'deleting':
        return (await insertUser(db, { ...policy, status: 'deleting' })).id;
      case 'unfinished':
        return (await insertUser(db, { ...policy, onboardingStep: 'issues', onboardedAt: null }))
          .id;
      case 'sender_blocks': {
        const target = await insertUser(db, policy);
        await follows(target.id, from.id);
        await insertBlock(db, { blockerId: from.id, blockedId: target.id });
        return target.id;
      }
      case 'recipient_blocks': {
        const target = await insertUser(db, policy);
        await follows(target.id, from.id);
        await insertBlock(db, { blockerId: target.id, blockedId: from.id });
        return target.id;
      }
      case 'follows': {
        const target = await insertUser(db, policy);
        await follows(target.id, from.id);
        return target.id;
      }
      case 'not_following':
        return (await insertUser(db, policy)).id;
    }
  }

  const CASES = (['established', 'new', 'suspended'] as const).flatMap((kind) =>
    [false, true].flatMap((dmsOff) =>
      ROWS.map((row) => ({
        ...row,
        kind,
        dmsOff,
        label: dmsOff ? `S-14 over ${row.row}` : row.row,
      })),
    ),
  );

  it.each(CASES)('$label, $policy policy, $kind sender', async (row) => {
    const from = await sender(row.kind);
    const to = await recipientFor(row, from);
    if (row.dmsOff) {
      await turnOffDms();
    }
    const response = await start(from.auth, to, text());
    const want = expected(row, row.kind, row.dmsOff);
    if ('code' in want) {
      await expectEnvelope(response, want.code);
      expect(await conversationsOf(from.id)).toEqual([]);
      return;
    }
    const started = await expectStarted(response, 201);
    expect((await pairRow(from.id, to))?.status).toBe(want.stored);
    expect(started.conversation.state).toBe(
      want.stored === 'active' ? 'active' : 'request_outgoing',
    );
  });
});

describe('who may be messaged', () => {
  type Block = 'none' | 'sender_blocks' | 'recipient_blocks';
  const CASES = POLICIES.flatMap((policy) =>
    [true, false].flatMap((followsSender) =>
      (['none', 'sender_blocks', 'recipient_blocks'] as Block[]).flatMap((block) =>
        (['text', 'office card'] as const).map((content) => ({
          policy,
          followsSender,
          block,
          content,
        })),
      ),
    ),
  );

  it.each(CASES)(
    'the setting holds on every path that opens a conversation: $policy, follows $followsSender, block $block, $content',
    async ({ policy, followsSender, block, content }) => {
      const from = await member();
      const to = await member({ dmPolicy: policy });
      if (followsSender) await follows(to.id, from.id);
      if (block === 'sender_blocks') {
        await insertBlock(testApp.deps.db, { blockerId: from.id, blockedId: to.id });
      }
      if (block === 'recipient_blocks') {
        await insertBlock(testApp.deps.db, { blockerId: to.id, blockedId: from.id });
      }
      const office = await insertOffice(testApp.deps.db);
      const message =
        content === 'text'
          ? text()
          : { id: messageId(), shared: { type: 'office', id: office.id } };
      const response = await start(from.auth, to.id, message);
      const mode = followsSender ? (policy === 'none' ? 'none' : 'active') : policy;
      if (block !== 'none') {
        await expectEnvelope(response, 'not_found');
      } else if (mode === 'none' || mode === 'following') {
        await expectEnvelope(response, 'messages_not_allowed');
      } else if (mode === 'everyone' && content === 'office card') {
        await expectEnvelope(response, 'request_text_only');
      } else if (mode === 'everyone') {
        await expectStarted(response, 201);
        expect((await pairRow(from.id, to.id))?.status).toBe('request');
        return;
      } else {
        await expectStarted(response, 201);
        expect((await pairRow(from.id, to.id))?.status).toBe('active');
        return;
      }
      expect(await pairRow(from.id, to.id)).toBeUndefined();
    },
  );
});

describe('L-01 to L-06', () => {
  it('L-01 to L-06 at both sides of each boundary', async () => {
    // L-01, L-02: a new account; one conversation 24 hours and 1 second old is not counted.
    const fresh = await member({ createdAt: ago(2 * DAY_MS), onboardedAt: ago(2 * DAY_MS) });
    await startedConversations(fresh.id, ago(DAY_MS + SECOND_MS), 1);
    await startedConversations(fresh.id, ago(23 * HOUR_MS), 4);
    await expectStarted(await start(fresh.auth, (await openRecipient(fresh.id)).id, text()), 201);
    const sixth = await openRecipient(fresh.id);
    const refusedNew = await start(fresh.auth, sixth.id, text());
    await expectEnvelope(refusedNew, 'daily_limit_reached');
    // The oldest counted conversation is 23 hours old.
    expect(refusedNew.headers.get('retry-after')).toBe(String(HOUR_MS / SECOND_MS));
    expect(await pairRow(fresh.id, sixth.id)).toBeUndefined();

    // L-03, L-04: an established account.
    const old = await member();
    await startedConversations(old.id, ago(23 * HOUR_MS - 30 * MINUTE_MS), 29);
    await expectStarted(await start(old.auth, (await openRecipient(old.id)).id, text()), 201);
    const refusedOld = await start(old.auth, (await openRecipient(old.id)).id, text());
    await expectEnvelope(refusedOld, 'daily_limit_reached');
    expect(refusedOld.headers.get('retry-after')).toBe(
      String((HOUR_MS + 30 * MINUTE_MS) / SECOND_MS),
    );

    // L-05, L-06: hidden or blocked messages of the last 24 hours.
    const flagged = await member();
    const other = await insertUser(testApp.deps.db);
    const existing = await insertConversation(testApp.deps.db, {
      users: [flagged.id, other.id],
      requestedBy: flagged.id,
      status: 'active',
      createdAt: ago(3 * DAY_MS),
    });
    await insertMessage(testApp.deps.db, {
      conversationId: existing.id,
      senderId: flagged.id,
      status: 'hidden',
      createdAt: ago(DAY_MS + SECOND_MS),
    });
    await insertMessage(testApp.deps.db, {
      conversationId: existing.id,
      senderId: flagged.id,
      status: 'hidden',
      createdAt: ago(2 * HOUR_MS),
    });
    await insertMessage(testApp.deps.db, {
      conversationId: existing.id,
      senderId: flagged.id,
      photo: true,
      status: 'blocked',
      createdAt: ago(HOUR_MS),
    });
    await expectStarted(
      await start(flagged.auth, (await openRecipient(flagged.id)).id, text()),
      201,
    );
    await insertMessage(testApp.deps.db, {
      conversationId: existing.id,
      senderId: flagged.id,
      status: 'hidden',
      createdAt: ago(30 * MINUTE_MS),
    });
    const refusedSpam = await start(flagged.auth, (await openRecipient(flagged.id)).id, text());
    await expectEnvelope(refusedSpam, 'daily_limit_reached');
    // The third-newest of the three counted is 2 hours old.
    expect(refusedSpam.headers.get('retry-after')).toBe(String((22 * HOUR_MS) / SECOND_MS));

    // Sending into an existing conversation is unaffected by L-06, through either endpoint.
    await expectStarted(await start(flagged.auth, other.id, text('Fixture again')), 200);
    const sent = await testApp.request.post(`/v1/conversations/${existing.id}/messages`, {
      auth: flagged.auth,
      body: text('Fixture once more'),
    });
    expect(sent.status).toBe(201);
  });

  it('new-account limits use account age', async () => {
    const young = await member({
      createdAt: ago(7 * DAY_MS - HOUR_MS),
      onboardedAt: ago(7 * DAY_MS - HOUR_MS),
    });
    await startedConversations(young.id, ago(2 * HOUR_MS), 5);
    await expectEnvelope(
      await start(young.auth, (await openRecipient(young.id)).id, text()),
      'daily_limit_reached',
    );
    const established = await member({ createdAt: ago(7 * DAY_MS), onboardedAt: ago(7 * DAY_MS) });
    await startedConversations(established.id, ago(2 * HOUR_MS), 5);
    await expectStarted(
      await start(established.auth, (await openRecipient(established.id)).id, text()),
      201,
    );
  });
});

describe('content through a start', () => {
  it('C-01 to C-15 through a start', async () => {
    const office = await insertOffice(testApp.deps.db);
    const fresh = await member({ createdAt: ago(DAY_MS), onboardedAt: ago(DAY_MS) });
    const old = await member();
    const shared = { type: 'office', id: office.id };
    type Case = {
      row: string;
      from: Signed;
      active: boolean;
      message: () => Promise<Record<string, unknown>>;
      want: 'sent' | 'hidden' | 'processing' | ErrorCode;
    };
    const plain = (body: string) => () => Promise.resolve({ id: messageId(), body });
    const CASES: Case[] = [
      { row: 'C-01', from: old, active: true, message: plain('Fixture hello'), want: 'sent' },
      {
        row: 'C-02',
        from: fresh,
        active: true,
        message: plain('See https://example.org/a'),
        want: 'sent',
      },
      {
        row: 'C-03',
        from: old,
        active: true,
        message: async () => ({ id: messageId(), uploadKey: await photoUpload(old.auth) }),
        want: 'processing',
      },
      {
        row: 'C-04',
        from: old,
        active: true,
        message: async () => ({
          id: messageId(),
          body: 'Fixture caption',
          uploadKey: await photoUpload(old.auth),
        }),
        want: 'processing',
      },
      {
        row: 'C-05',
        from: old,
        active: true,
        message: () => Promise.resolve({ id: messageId(), shared }),
        want: 'sent',
      },
      {
        row: 'C-06',
        from: old,
        active: true,
        message: () => Promise.resolve({ id: messageId(), body: 'Fixture look', shared }),
        want: 'sent',
      },
      { row: 'C-07', from: old, active: false, message: plain('Fixture hello'), want: 'sent' },
      {
        row: 'C-08',
        from: old,
        active: false,
        message: plain('See https://example.org/a'),
        want: 'sent',
      },
      {
        row: 'C-09',
        from: fresh,
        active: false,
        message: plain('See example.org'),
        want: 'links_not_allowed',
      },
      {
        row: 'C-10',
        from: old,
        active: false,
        message: plain(`Fixture ${FIXTURE_SLUR}`),
        want: 'hidden',
      },
      {
        row: 'C-11',
        from: old,
        active: false,
        message: plain(`See https://example.org ${FIXTURE_SLUR}`),
        want: 'hidden',
      },
      {
        row: 'C-12',
        from: old,
        active: false,
        message: async () => ({
          id: messageId(),
          body: 'Fixture',
          uploadKey: await photoUpload(old.auth),
        }),
        want: 'request_text_only',
      },
      {
        row: 'C-13',
        from: old,
        active: false,
        message: () => Promise.resolve({ id: messageId(), shared }),
        want: 'request_text_only',
      },
    ];
    for (const item of CASES) {
      const to = await member();
      if (item.active) await follows(to.id, item.from.id);
      const message = await item.message();
      const response = await start(item.from.auth, to.id, message);
      if (item.want === 'sent' || item.want === 'hidden' || item.want === 'processing') {
        const started = await expectStarted(response, 201);
        expect(started.message.status, item.row).toBe(
          item.want === 'processing' ? 'processing' : 'sent',
        );
        expect((await storedMessage(String(message['id'])))?.status, item.row).toBe(item.want);
      } else {
        await expectEnvelope(response, item.want);
        expect(await pairRow(item.from.id, to.id), item.row).toBeUndefined();
      }
    }
    // C-10 and C-11 wrote no flag and queued no screening.
    expect(await testApp.deps.db.select().from(moderationFlags)).toEqual([]);
    expect(await queuedJobs(testApp.deps.db, 'moderate.text')).toEqual([]);

    // C-14 and C-15 are the schema's.
    const to = await openRecipient(old.id);
    const empty = await expectEnvelope(
      await start(old.auth, to.id, { id: messageId(), body: '   ' }),
      'invalid_request',
    );
    expect(empty.error.fields).toEqual({ 'message.body': 'required' });
    const both = await expectEnvelope(
      await start(old.auth, to.id, {
        id: messageId(),
        uploadKey: await photoUpload(old.auth),
        shared,
      }),
      'invalid_request',
    );
    expect(both.error.fields).toEqual({ 'message.shared': 'not_allowed' });
    expect(await pairRow(old.id, to.id)).toBeUndefined();
  });
});

describe('a start on an existing pair', () => {
  type PairState = {
    status: 'active' | 'request' | 'declined';
    viewerIsRequester: boolean;
    declinedAgo?: number;
    requesterMessages?: number;
    /** The other member's policy and whether they follow the viewer. */
    otherPolicy?: DmPolicy;
    otherFollows?: boolean;
  };

  async function existingPair(state: PairState) {
    const viewer = await member();
    const other = await member({ dmPolicy: state.otherPolicy ?? 'everyone' });
    if (state.otherFollows === true) await follows(other.id, viewer.id);
    const requester = state.viewerIsRequester ? viewer : other;
    const pair = await insertConversation(testApp.deps.db, {
      users: [requester.id, state.viewerIsRequester ? other.id : viewer.id],
      requestedBy: requester.id,
      status: state.status,
      declinedAt: state.status === 'declined' ? ago(state.declinedAgo ?? DAY_MS) : null,
      createdAt: ago(40 * DAY_MS),
    });
    const count = state.requesterMessages ?? (state.status === 'active' ? 0 : 1);
    for (let index = 0; index < count; index += 1) {
      await insertMessage(testApp.deps.db, {
        conversationId: pair.id,
        senderId: requester.id,
        body: `Fixture earlier ${String(index)}`,
        createdAt: ago(35 * DAY_MS - index * MINUTE_MS),
      });
    }
    return { viewer, other, pairId: pair.id };
  }

  const WAIT = 30 * DAY_MS;
  const CASES: Array<{ row: string; state: PairState; want: number | ErrorCode; stored?: string }> =
    [
      {
        row: 'X-03',
        state: { status: 'active', viewerIsRequester: false },
        want: 200,
        stored: 'active',
      },
      {
        row: 'X-05',
        state: { status: 'request', viewerIsRequester: true, requesterMessages: 2 },
        want: 200,
        stored: 'request',
      },
      {
        row: 'X-06',
        state: { status: 'request', viewerIsRequester: true, requesterMessages: 3 },
        want: 'awaiting_reply',
      },
      {
        row: 'X-07',
        state: { status: 'request', viewerIsRequester: true, otherPolicy: 'none' },
        want: 'awaiting_reply',
      },
      {
        row: 'X-08',
        state: { status: 'request', viewerIsRequester: false },
        want: 'request_not_accepted',
      },
      {
        row: 'X-09',
        state: { status: 'declined', viewerIsRequester: true, declinedAgo: WAIT - SECOND_MS },
        want: 'awaiting_reply',
      },
      {
        row: 'X-10',
        state: {
          status: 'declined',
          viewerIsRequester: true,
          declinedAgo: WAIT,
          otherFollows: true,
        },
        want: 200,
        stored: 'request',
      },
      {
        row: 'X-11',
        state: { status: 'declined', viewerIsRequester: true, declinedAgo: WAIT + DAY_MS },
        want: 200,
        stored: 'request',
      },
      {
        row: 'X-12',
        state: {
          status: 'declined',
          viewerIsRequester: true,
          declinedAgo: WAIT,
          otherPolicy: 'following',
        },
        want: 'messages_not_allowed',
      },
      {
        row: 'X-14',
        state: { status: 'declined', viewerIsRequester: false, otherFollows: true },
        want: 200,
        stored: 'active',
      },
      {
        row: 'X-15',
        state: { status: 'declined', viewerIsRequester: false },
        want: 200,
        stored: 'request',
      },
      {
        row: 'X-16',
        state: { status: 'declined', viewerIsRequester: false, otherPolicy: 'none' },
        want: 'messages_not_allowed',
      },
    ];

  it.each(CASES)(
    'X-03 to X-16 through a start on an existing pair: $row',
    async ({ state, want, stored }) => {
      const { viewer, other, pairId } = await existingPair(state);
      const before = await messageCount(pairId);
      const response = await start(viewer.auth, other.id, text());
      if (typeof want === 'number') {
        const started = await expectStarted(response, 200);
        expect(started.conversation.id).toBe(pairId);
        const row = await pairRow(viewer.id, other.id);
        expect(row?.status).toBe(stored);
        expect(row?.declinedAt).toBeNull();
        if (state.status === 'declined') {
          expect(row?.requestedBy).toBe(viewer.id);
        }
        expect(await messageCount(pairId)).toBe(before + 1);
      } else {
        await expectEnvelope(response, want);
        expect(await messageCount(pairId)).toBe(before);
        expect((await pairRow(viewer.id, other.id))?.status).toBe(state.status);
      }
      expect(await conversationsOf(viewer.id)).toHaveLength(1);
    },
  );

  it('the member who declined starts again', async () => {
    // X-14: active; X-15: request; X-16: refused.
    const active = await existingPair({
      status: 'declined',
      viewerIsRequester: false,
      otherFollows: true,
    });
    expect(
      (await expectStarted(await start(active.viewer.auth, active.other.id, text()), 200))
        .conversation.state,
    ).toBe('active');
    const request = await existingPair({ status: 'declined', viewerIsRequester: false });
    expect(
      (await expectStarted(await start(request.viewer.auth, request.other.id, text()), 200))
        .conversation.state,
    ).toBe('request_outgoing');
    const refused = await existingPair({
      status: 'declined',
      viewerIsRequester: false,
      otherPolicy: 'none',
    });
    await expectEnvelope(
      await start(refused.viewer.auth, refused.other.id, text()),
      'messages_not_allowed',
    );
  });

  it('the restart hides the declined messages from the member who declined only', async () => {
    const { viewer, other, pairId } = await existingPair({
      status: 'declined',
      viewerIsRequester: false,
      requesterMessages: 2,
    });
    const id = messageId();
    await expectStarted(await start(viewer.auth, other.id, text('Fixture restart', id)), 200);
    const decliner = await testApp.request.get(`${PATH}/${pairId}/messages`, { auth: viewer.auth });
    expect(ListMessagesResponseSchema.parse(await decliner.json()).items.map((m) => m.id)).toEqual([
      id,
    ]);
    const keeper = await testApp.request.get(`${PATH}/${pairId}/messages`, { auth: other.auth });
    expect(ListMessagesResponseSchema.parse(await keeper.json()).items).toHaveLength(3);
    const view = await testApp.request.get(`${PATH}/${pairId}`, { auth: other.auth });
    const parsed = ConversationViewSchema.parse(await view.json());
    expect(parsed.state).toBe('request_incoming');
    expect(parsed.requestMessagesLeft).toBeNull();
  });
});

describe('repeats and ids', () => {
  it('a repeat returns the first result', async () => {
    const a = await member();
    const b = await openRecipient(a.id);
    const message = text();
    const first = await expectStarted(await start(a.auth, b.id, message), 201);
    const again = await expectStarted(await start(a.auth, b.id, message), 200);
    expect(again.message).toEqual(first.message);
    expect(again.conversation.id).toBe(first.conversation.id);
    expect(await messageCount(first.conversation.id)).toBe(1);
    expect(await conversationsOf(a.id)).toHaveLength(1);
    const counts = await startCounts(testApp.deps.db, { viewerId: a.id, now: now() });
    expect(counts.conversationsStartedLast24h).toBe(1);

    // A photo start: the upload is consumed once.
    const c = await openRecipient(a.id);
    const photo = { id: messageId(), uploadKey: await photoUpload(a.auth) };
    const firstPhoto = await expectStarted(await start(a.auth, c.id, photo), 201);
    expect(firstPhoto.message.status).toBe('processing');
    await expectStarted(await start(a.auth, c.id, photo), 200);
    expect(await consumedUploads(a.id)).toBe(1);

    // The same id from another user names nothing about the row.
    const intruder = await member();
    const conflict = await expectEnvelope(await start(intruder.auth, b.id, message), 'id_conflict');
    const raw = JSON.stringify(conflict);
    expect(raw).not.toContain(first.conversation.id);
    expect(raw).not.toContain(a.id);
    expect(conflict.error.fields).toEqual({});
    // The same id from the same sender to another user is a conflict too.
    await expectEnvelope(await start(a.auth, c.id, message), 'id_conflict');
  });

  it('repeat is safe', async () => {
    const a = await member();
    const b = await member();
    const message = text();
    const first = await expectStarted(await start(a.auth, b.id, message), 201);
    expect(first.conversation.state).toBe('request_outgoing');
    // dms_open has gone off since: the retry is still answered.
    await turnOffDms();
    const again = await expectStarted(await start(a.auth, b.id, message), 200);
    expect(again.message.id).toBe(first.message.id);
    expect(again.conversation.requestMessagesLeft).toBe(2);
    expect(await messageCount(first.conversation.id)).toBe(1);
  });

  it('a repeat after the recipient blocked the sender is 404', async () => {
    const a = await member();
    const b = await openRecipient(a.id);
    const message = text();
    await expectStarted(await start(a.auth, b.id, message), 201);
    await insertBlock(testApp.deps.db, { blockerId: b.id, blockedId: a.id });
    await expectEnvelope(await start(a.auth, b.id, message), 'not_found');
  });

  it('client ids outside the window', async () => {
    const a = await member();
    const b = await openRecipient(a.id);
    await expectEnvelope(
      await start(a.auth, b.id, text('Fixture', messageId(-(DAY_MS + SECOND_MS)))),
      'id_out_of_window',
    );
    await expectEnvelope(
      await start(a.auth, b.id, text('Fixture', messageId(5 * MINUTE_MS + SECOND_MS))),
      'id_out_of_window',
    );
    const v7 = messageId();
    const v4 = `${v7.slice(0, 14)}4${v7.slice(15)}`;
    const badId = await expectEnvelope(
      await start(a.auth, b.id, text('Fixture', v4)),
      'invalid_request',
    );
    expect(badId.error.fields).toEqual({ 'message.id': 'invalid_format' });
    const nul = await expectEnvelope(
      await start(a.auth, b.id, text('Fixture\u0000x')),
      'invalid_request',
    );
    expect(nul.error.fields).toEqual({ 'message.body': 'invalid_format' });
    const emoji = '\u{1F600}';
    const long = await expectEnvelope(
      await start(a.auth, b.id, text(emoji.repeat(2_001))),
      'invalid_request',
    );
    expect(long.error.fields).toEqual({ 'message.body': 'too_long' });
    const raw = await expectEnvelope(
      await start(a.auth, b.id, text('a'.repeat(8_001))),
      'invalid_request',
    );
    expect(raw.error.fields).toEqual({ 'message.body': 'too_long' });
    expect(await conversationsOf(a.id)).toEqual([]);
    const fits = await expectStarted(await start(a.auth, b.id, text(emoji.repeat(2_000))), 201);
    expect(fits.message.body).toBe(emoji.repeat(2_000));
  });
});

describe('concurrent starts', () => {
  it('two users who follow each other start at once', async () => {
    const a = await member();
    const b = await member();
    await follows(a.id, b.id);
    await follows(b.id, a.id);
    const responses = await Promise.all([
      start(a.auth, b.id, text('Fixture from a')),
      start(b.auth, a.id, text('Fixture from b')),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
    const rows = await conversationsOf(a.id);
    expect(rows).toHaveLength(1);
    expect(await messageCount(rows[0]?.id ?? '')).toBe(2);
  });

  it('two identical starts at once give one message', async () => {
    const a = await member();
    const b = await openRecipient(a.id);
    const message = text();
    const responses = await Promise.all([
      start(a.auth, b.id, message),
      start(a.auth, b.id, message),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
    const rows = await conversationsOf(a.id);
    expect(rows).toHaveLength(1);
    expect(await messageCount(rows[0]?.id ?? '')).toBe(1);

    const c = await openRecipient(a.id);
    const photo = { id: messageId(), uploadKey: await photoUpload(a.auth) };
    const photos = await Promise.all([start(a.auth, c.id, photo), start(a.auth, c.id, photo)]);
    expect(photos.map((response) => response.status).sort()).toEqual([200, 201]);
    expect(await consumedUploads(a.id)).toBe(1);
    const pair = await pairRow(a.id, c.id);
    expect(await messageCount(pair?.id ?? '')).toBe(1);
  });
});

describe('events and jobs', () => {
  it('events of a start', async () => {
    const a = await member();
    const active = await openRecipient(a.id);
    capture.clear();
    const s08 = await expectStarted(await start(a.auth, active.id, text()), 201);
    await capture.flush();
    const c08 = s08.conversation.id;
    const m08 = s08.message.id;
    expect(capture.events).toEqual([
      { u: a.id, t: 'message', c: c08, m: m08 },
      { u: a.id, t: 'unread' },
      { u: active.id, t: 'message', c: c08, m: m08 },
      { u: active.id, t: 'unread' },
    ]);

    const request = await member();
    capture.clear();
    const s11 = await expectStarted(await start(a.auth, request.id, text()), 201);
    await capture.flush();
    expect(capture.events).toEqual([
      { u: a.id, t: 'message', c: s11.conversation.id, m: s11.message.id },
      { u: a.id, t: 'unread' },
      { u: request.id, t: 'request', c: s11.conversation.id },
      { u: request.id, t: 'unread' },
    ]);
  });

  it('jobs of a start', async () => {
    const a = await member();
    const active = await openRecipient(a.id);
    const s08 = await expectStarted(await start(a.auth, active.id, text()), 201);
    expect((await queuedJobs(testApp.deps.db, 'notify.push')).map((job) => job.data)).toEqual([
      { kind: 'message', messageId: s08.message.id, recipientId: active.id, sessionIds: null },
    ]);
    // The receiver is told once that the conversation is there; ids only.
    const started = [
      { event: 'chat_started', conversationId: s08.conversation.id, userId: active.id },
    ];
    const events = async () =>
      (await queuedJobs(testApp.deps.db, 'notify.event')).map((job) => job.data);
    expect(await events()).toEqual(started);

    // A request that waits is told to nobody.
    await expectStarted(await start(a.auth, (await member()).id, text()), 201);
    expect(await events()).toEqual(started);
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toHaveLength(1);
    expect(await queuedJobs(testApp.deps.db, 'media.process.image')).toEqual([]);

    const photo = await expectStarted(
      await start(a.auth, (await openRecipient(a.id)).id, {
        id: messageId(),
        uploadKey: await photoUpload(a.auth),
      }),
      201,
    );
    expect(
      (await queuedJobs(testApp.deps.db, 'media.process.image')).map((job) => job.data),
    ).toEqual([{ target: 'message', messageId: photo.message.id }]);
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toHaveLength(1);
    expect((await events())[1]).toMatchObject({ conversationId: photo.conversation.id });
    expect(await queuedJobs(testApp.deps.db, 'moderate.text')).toEqual([]);

    // Once for each conversation: the next message in it tells nothing.
    await expectStarted(await start(a.auth, active.id, text()), 200);
    expect(await events()).toHaveLength(2);
  });

  it('dms_open off refuses every start', async () => {
    const a = await member();
    const b = await openRecipient(a.id);
    // The flag helper's cache holds the switch on for 30 seconds.
    expect(await flagsOf(testApp.deps).isOn('dms_open')).toBe(true);
    await testApp.deps.db.execute(sql`update app_flags set enabled = false where key = 'dms_open'`);
    testApp.deps.clock.set(new Date(now().getTime() + 31 * SECOND_MS));
    for (const userId of [b.id, a.id, UNKNOWN_ID]) {
      await expectEnvelope(await start(a.auth, userId, text()), 'dms_paused');
    }
    expect(await conversationsOf(a.id)).toEqual([]);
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

  it('an offerer writing into the help thread through a start waits for a reply', async () => {
    const { offerer, candidate } = await helpThread();
    await expectEnvelope(await start(offerer.auth, candidate.id, text()), 'awaiting_reply');
    const replied = await start(candidate.auth, offerer.id, text());
    expect(replied.status).toBe(200);
    expect((await start(offerer.auth, candidate.id, text())).status).toBe(200);
  });
});
