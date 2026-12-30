import {
  conversationMembers,
  conversations,
  emitEvent,
  markMessageBlocked,
  markMessageDelivered,
  messages,
  moderationFlags,
} from '@citizenrun/db';
import type { UserRow } from '@citizenrun/db';
import {
  captureOsEvents,
  FIXTURE_BLURHASH,
  idAt,
  insertFollow,
  insertOffice,
  insertPerson,
  insertPost,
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
  StartConversationResponseSchema,
  UnreadMessageCountsSchema,
  UploadTicketSchema,
} from '@citizenrun/shared';
import type {
  ConversationView,
  DmPolicy,
  ErrorCode,
  MessageView,
  StartConversationResponse,
} from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { FIXTURE_SLUR } from '../../services/moderation/__fixtures__/keyword-lists.fixtures.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

vi.mock('../../services/moderation/keyword-lists/index.ts', async () => {
  const fixtures = await import('../../services/moderation/__fixtures__/keyword-lists.fixtures.ts');
  return { KEYWORD_LISTS: fixtures.FIXTURE_KEYWORD_LISTS };
});

// TEST-api-MSG: the message rules proven through the API, one describe per row of the rules table
// and the further cases. Two stand-ins replace the media job: markMessageDelivered with E-04 and
// markMessageBlocked with E-05, each in its own transaction.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WAIT_MS = 720 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// messages.send: 60 a minute per user, across E-MSG-02 and E-MSG-05.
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

function now(): Date {
  return testApp.deps.clock.now();
}

function ago(ms: number): Date {
  return new Date(now().getTime() - ms);
}

async function settle(): Promise<void> {
  await capture.flush();
  capture.clear();
}

async function member(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Signed> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { id: row.id, row, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

async function follows(followerId: string, targetId: string): Promise<void> {
  await insertFollow(testApp.deps.db, { followerId, targetType: 'user', targetId });
}

function text(body = 'Fixture hello', id = idAt(now())): Record<string, unknown> {
  return { id, body };
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<Envelope> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body = JSON.parse(await response.text()) as Envelope; // checked against the schema below
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body.error.code).toBe(code);
  return body;
}

function start(auth: TestAuth, userId: string, message: Record<string, unknown>) {
  return testApp.request.post('/v1/conversations', { auth, body: { userId, message } });
}

async function started(
  response: TestResponse,
  status: 200 | 201 = 201,
): Promise<StartConversationResponse> {
  expect(response.status).toBe(status);
  return StartConversationResponseSchema.parse(await response.json());
}

function send(id: string, auth: TestAuth, body: Record<string, unknown>) {
  return testApp.request.post(`/v1/conversations/${id}/messages`, { auth, body });
}

async function sent(response: TestResponse, status: 200 | 201 = 201): Promise<MessageView> {
  expect(response.status).toBe(status);
  return MessageViewSchema.parse(await response.json());
}

async function view(id: string, auth: TestAuth): Promise<ConversationView> {
  const response = await testApp.request.get(`/v1/conversations/${id}`, { auth });
  expect(response.status).toBe(200);
  return ConversationViewSchema.parse(await response.json());
}

async function thread(id: string, auth: TestAuth): Promise<MessageView[]> {
  const response = await testApp.request.get(`/v1/conversations/${id}/messages`, { auth });
  expect(response.status).toBe(200);
  return ListMessagesResponseSchema.parse(await response.json()).items;
}

async function rawBodies(id: string, auth: TestAuth): Promise<string[]> {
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

async function storedConversation(id: string) {
  const [row] = await testApp.deps.db
    .select({ status: conversations.status, declinedAt: conversations.declinedAt })
    .from(conversations)
    .where(eq(conversations.id, id));
  return row;
}

async function storedMessage(id: string) {
  const [row] = await testApp.deps.db
    .select({ status: messages.status, deletedAt: messages.deletedAt })
    .from(messages)
    .where(eq(messages.id, id));
  return row;
}

async function memberRow(conversationId: string, userId: string) {
  const [row] = await testApp.deps.db
    .select({
      lastReadId: conversationMembers.lastReadId,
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

/** A pending request from `requester` to a fresh recipient who does not follow them. */
async function request(requester: Signed): Promise<{ recipient: Signed; id: string }> {
  const recipient = await member();
  const result = await started(await start(requester.auth, recipient.id, text('Fixture ask')));
  expect(result.conversation.state).toBe('request_outgoing');
  return { recipient, id: result.conversation.id };
}

/** An active conversation started through the API: the recipient follows the sender. */
async function active(sender: Signed): Promise<{ other: Signed; id: string; first: string }> {
  const other = await member();
  await follows(other.id, sender.id);
  const result = await started(await start(sender.auth, other.id, text('Fixture first')));
  expect(result.conversation.state).toBe('active');
  return { other, id: result.conversation.id, first: result.message.id };
}

async function photoUpload(auth: TestAuth): Promise<string> {
  const jpeg = await sharp({
    create: { width: 8, height: 10, channels: 3, background: { r: 90, g: 120, b: 150 } },
  })
    .jpeg()
    .toBuffer();
  const bytes = new Uint8Array(jpeg);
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

/** Stand-in for a photo the media job passed: delivered, with E-04. */
async function deliverPhoto(
  message: MessageView,
  senderId: string,
  otherId: string,
): Promise<void> {
  await testApp.deps.db.transaction(async (tx) => {
    const { delivered } = await markMessageDelivered(tx, message.id, {
      thumb_key: `messages/${message.conversationId}/${message.id}/320.jpg`,
      width: 1080,
      height: 1350,
      blurhash: FIXTURE_BLURHASH,
      original_sha256: 'a'.repeat(64),
      sha256: 'b'.repeat(64),
      dhash: '0',
    });
    expect(delivered).toBe(true);
    await emitEvent(tx, { u: senderId, t: 'message', c: message.conversationId, m: message.id });
    await emitEvent(tx, { u: otherId, t: 'message', c: message.conversationId, m: message.id });
    await emitEvent(tx, { u: otherId, t: 'unread' });
  });
}

/** Stand-in for a photo the media job blocked: blocked, with E-05. */
async function blockPhoto(message: MessageView, senderId: string): Promise<void> {
  await testApp.deps.db.transaction(async (tx) => {
    const { changed } = await markMessageBlocked(tx, message.id);
    expect(changed).toBe(true);
    await emitEvent(tx, { u: senderId, t: 'message', c: message.conversationId, m: message.id });
  });
}

async function turnOffDms(): Promise<void> {
  await testApp.deps.db.execute(sql`update app_flags set enabled = false where key = 'dms_open'`);
  flagsOf(testApp.deps).invalidate();
}

describe('who can start', () => {
  it('who can start', async () => {
    // A block either way: both directions are 404.
    for (const blockerIsSender of [true, false]) {
      const sender = await member();
      const recipient = await member();
      const [blocker, blocked] = blockerIsSender ? [sender, recipient] : [recipient, sender];
      const block = await testApp.request.post(`/v1/users/${blocked.id}/block`, {
        auth: blocker.auth,
      });
      expect(block.status).toBe(200);
      await expectEnvelope(await start(sender.auth, recipient.id, text()), 'not_found');
      await expectEnvelope(await start(recipient.auth, sender.id, text()), 'not_found');
    }

    const policies: Record<DmPolicy, Signed> = {
      none: await member({ dmPolicy: 'none' }),
      following: await member({ dmPolicy: 'following' }),
      everyone: await member({ dmPolicy: 'everyone' }),
    };
    const sender = await member();
    // none: refused even when the recipient follows the sender.
    await follows(policies.none.id, sender.id);
    await expectEnvelope(
      await start(sender.auth, policies.none.id, text()),
      'messages_not_allowed',
    );
    // following: only with a follow from the recipient.
    await expectEnvelope(
      await start(sender.auth, policies.following.id, text()),
      'messages_not_allowed',
    );
    await follows(policies.following.id, sender.id);
    await started(await start(sender.auth, policies.following.id, text()));
    // everyone: allowed.
    await started(await start(sender.auth, policies.everyone.id, text()));
  });
});

describe('request or active', () => {
  it('request or active', async () => {
    const sender = await member();
    const { id: activeId } = await active(sender);
    expect((await storedConversation(activeId))?.status).toBe('active');
    const { id: requestId } = await request(sender);
    expect((await storedConversation(requestId))?.status).toBe('request');
  });
});

describe('requests', () => {
  itWithFeedOpen('requests', async () => {
    const requester = await member();
    const author = await insertUser(testApp.deps.db);
    const post = await insertPost(testApp.deps.db, { authorId: author.id });
    const { recipient, id } = await request(requester);

    // Text only.
    await expectEnvelope(
      await send(id, requester.auth, {
        id: idAt(now()),
        uploadKey: await photoUpload(requester.auth),
      }),
      'request_text_only',
    );
    await expectEnvelope(
      await send(id, requester.auth, { id: idAt(now()), shared: { type: 'post', id: post.id } }),
      'request_text_only',
    );
    // At most 3 messages before an answer.
    await sent(await send(id, requester.auth, text('Fixture second')));
    await sent(await send(id, requester.auth, text('Fixture third')));
    await expectEnvelope(await send(id, requester.auth, text('Fixture fourth')), 'awaiting_reply');
    // No push for a request message.
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toEqual([]);

    // Accept: active.
    const accepted = await testApp.request.post(`/v1/conversations/${id}/accept`, {
      auth: recipient.auth,
    });
    expect(accepted.status).toBe(200);
    expect((await view(id, requester.auth)).state).toBe('active');
    expect((await view(id, recipient.auth)).state).toBe('active');

    // Decline: still pending to the requester.
    const second = await request(requester);
    const declined = await testApp.request.post(`/v1/conversations/${second.id}/decline`, {
      auth: second.recipient.auth,
    });
    expect(declined.status).toBe(204);
    expect((await view(second.id, requester.auth)).state).toBe('request_outgoing');

    // Block: hidden from both.
    const third = await request(requester);
    const blocked = await testApp.request.post(`/v1/users/${requester.id}/block`, {
      auth: third.recipient.auth,
    });
    expect(blocked.status).toBe(200);
    for (const auth of [requester.auth, third.recipient.auth]) {
      await expectEnvelope(
        await testApp.request.get(`/v1/conversations/${third.id}`, { auth }),
        'not_found',
      );
    }

    // A keyword-tripped request is delivered hidden and collapsed, and goes nowhere else.
    const flaggedRecipient = await member();
    const flagged = await started(
      await start(requester.auth, flaggedRecipient.id, text(`Fixture ${FIXTURE_SLUR}`)),
    );
    expect((await storedMessage(flagged.message.id))?.status).toBe('hidden');
    const items = await thread(flagged.conversation.id, flaggedRecipient.auth);
    expect(items.map((item) => [item.id, item.collapsed])).toEqual([[flagged.message.id, true]]);
    const flags = await testApp.deps.db
      .select({ id: moderationFlags.id })
      .from(moderationFlags)
      .where(eq(moderationFlags.targetId, flagged.message.id));
    expect(flags).toEqual([]);
    expect(await queuedJobs(testApp.deps.db, 'moderate.text')).toEqual([]);
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toEqual([]);
  });
});

describe('declined', () => {
  it('declined', async () => {
    const requester = await member();
    const { recipient, id } = await request(requester);
    const before = await rawBodies(id, requester.auth);
    const declined = await testApp.request.post(`/v1/conversations/${id}/decline`, {
      auth: recipient.auth,
    });
    expect(declined.status).toBe(204);
    expect(await rawBodies(id, requester.auth)).toEqual(before);

    const declinedAt = (await storedConversation(id))?.declinedAt;
    if (declinedAt === null || declinedAt === undefined) {
      throw new Error('The decline stored no declined_at.');
    }
    // Within 30 days: the same code as the cap, and nothing is delivered.
    testApp.deps.clock.set(new Date(declinedAt.getTime() + DAY_MS));
    await expectEnvelope(await send(id, requester.auth, text('Fixture again')), 'awaiting_reply');
    testApp.deps.clock.set(new Date(declinedAt.getTime() + WAIT_MS - SECOND_MS));
    await expectEnvelope(await send(id, requester.auth, text('Fixture again')), 'awaiting_reply');
    expect((await storedConversation(id))?.status).toBe('declined');
    // After 30 days the next send makes it a request again.
    testApp.deps.clock.set(new Date(declinedAt.getTime() + WAIT_MS));
    const reopened = await sent(await send(id, requester.auth, text('Fixture after a month')));
    expect(await storedConversation(id)).toEqual({ status: 'request', declinedAt: null });
    expect((await thread(id, recipient.auth)).map((item) => item.id)).toEqual([reopened.id]);
  });
});

describe('content', () => {
  itWithFeedOpen('content', async () => {
    const sender = await member();
    const { other, id } = await active(sender);

    // 2,000 code points accepted, 2,001 refused.
    const longest = await sent(await send(id, sender.auth, text('😀'.repeat(2000))));
    expect(longest.body).toBe('😀'.repeat(2000));
    const tooLong = await expectEnvelope(
      await send(id, sender.auth, text('😀'.repeat(2001))),
      'invalid_request',
    );
    expect(tooLong.error.fields).toEqual({ body: 'too_long' });

    // One photo, through the media job.
    const photo = await sent(
      await send(id, sender.auth, { id: idAt(now()), uploadKey: await photoUpload(sender.auth) }),
    );
    expect(photo.status).toBe('processing');
    expect((await thread(id, sender.auth)).find((item) => item.id === photo.id)?.status).toBe(
      'processing',
    );
    expect((await thread(id, other.auth)).map((item) => item.id)).not.toContain(photo.id);
    await deliverPhoto(photo, sender.id, other.id);
    const delivered = (await thread(id, other.auth)).find((item) => item.id === photo.id);
    expect(delivered?.status).toBe('sent');
    expect(delivered?.photo?.full.key).toBe(`messages/${id}/${photo.id}/1080.jpg`);
    expect(delivered?.photo?.thumb.key).toBe(`messages/${id}/${photo.id}/320.jpg`);

    // A shared post, office, person and user each render.
    const author = await member();
    const post = await insertPost(testApp.deps.db, { authorId: author.id });
    const office = await insertOffice(testApp.deps.db);
    const person = await insertPerson(testApp.deps.db);
    const shares = [
      { type: 'post', id: post.id },
      { type: 'office', id: office.id },
      { type: 'person', id: person.id },
      { type: 'user', id: author.id },
    ] as const;
    const sharedIds: string[] = [];
    for (const shared of shares) {
      sharedIds.push((await sent(await send(id, sender.auth, { id: idAt(now()), shared }))).id);
    }
    const rendered = await thread(id, other.auth);
    for (const [index, shared] of shares.entries()) {
      const item = rendered.find((message) => message.id === sharedIds[index]);
      expect(item?.shared?.type).toBe(shared.type);
      expect(item?.shared).toMatchObject({ [shared.type]: { id: shared.id } });
    }

    // A shared post deleted afterwards renders as no longer available.
    const deleted = await testApp.request.delete(`/v1/posts/${post.id}`, { auth: author.auth });
    expect(deleted.status).toBe(204);
    const afterDelete = (await thread(id, other.auth)).find((item) => item.id === sharedIds[0]);
    expect(afterDelete?.shared).toEqual({ type: 'post', post: null });
  });
});

describe('limits', () => {
  it('a new account starts at most 5 conversations a day', async () => {
    const fresh = await member({ createdAt: ago(DAY_MS), onboardedAt: ago(DAY_MS) });
    for (let index = 0; index < 5; index += 1) {
      await started(await start(fresh.auth, (await member()).id, text()));
    }
    const refused = await start(fresh.auth, (await member()).id, text());
    await expectEnvelope(refused, 'daily_limit_reached');
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('an established account starts at most 30 conversations a day', async () => {
    const established = await member();
    for (let index = 0; index < 30; index += 1) {
      await started(await start(established.auth, (await member()).id, text()));
    }
    await expectEnvelope(
      await start(established.auth, (await member()).id, text()),
      'daily_limit_reached',
    );
  });

  it('the 61st message in a minute is 429', async () => {
    const sender = await member();
    const { id } = await active(sender);
    for (let index = 1; index < MESSAGES_PER_MINUTE; index += 1) {
      await sent(await send(id, sender.auth, text(`Fixture ${String(index)}`)));
    }
    const refused = await send(id, sender.auth, text('Fixture one too many'));
    await expectEnvelope(refused, 'rate_limited');
    expect(refused.headers.get('retry-after')).toBe('55');
  });

  it('3 hidden or blocked messages in a day stop new conversations', async () => {
    const sender = await member();
    // Two hidden request messages.
    const first = await member();
    const flagged = await started(
      await start(sender.auth, first.id, text(`Fixture ${FIXTURE_SLUR}`)),
    );
    await sent(await send(flagged.conversation.id, sender.auth, text(`Again ${FIXTURE_SLUR}`)));
    // One blocked photo in an active conversation.
    const { other, id } = await active(sender);
    const photo = await sent(
      await send(id, sender.auth, { id: idAt(now()), uploadKey: await photoUpload(sender.auth) }),
    );
    await blockPhoto(photo, sender.id);
    const refused = await start(sender.auth, (await member()).id, text());
    await expectEnvelope(refused, 'daily_limit_reached');
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    // Existing conversations are unaffected.
    await sent(await send(id, sender.auth, text('Fixture still here')));
    expect((await thread(id, other.auth)).length).toBeGreaterThan(0);
  });
});

describe('read state', () => {
  it('read state', async () => {
    const sender = await member();
    const { other, id, first } = await active(sender);
    expect((await view(id, sender.auth)).otherLastReadId).toBeNull();
    const read = await testApp.request.post(`/v1/conversations/${id}/read`, {
      auth: other.auth,
      body: { messageId: first },
    });
    expect(read.status).toBe(204);
    expect((await memberRow(id, other.id))?.lastReadId).toBe(first);
    expect((await view(id, sender.auth)).otherLastReadId).toBe(first);
  });
});

describe('remove', () => {
  it('remove', async () => {
    const sender = await member();
    const { other, id, first } = await active(sender);
    const second = await sent(await send(id, sender.auth, text('Fixture kept')));
    const removed = await testApp.request.delete(`/v1/messages/${first}`, { auth: sender.auth });
    expect(removed.status).toBe(204);
    expect((await storedMessage(first))?.deletedAt).toBeInstanceOf(Date);
    for (const auth of [sender.auth, other.auth]) {
      const item = (await thread(id, auth)).find((message) => message.id === first);
      expect(item).toMatchObject({ removed: true, body: null });
    }

    const cleared = await testApp.request.delete(`/v1/conversations/${id}`, { auth: other.auth });
    expect(cleared.status).toBe(204);
    expect((await memberRow(id, other.id))?.clearedAt).toBeInstanceOf(Date);
    expect((await memberRow(id, sender.id))?.clearedAt).toBeNull();
    expect(await thread(id, other.auth)).toEqual([]);
    // Ids made in one millisecond have no fixed order: compare as sets.
    expect(new Set((await thread(id, sender.auth)).map((item) => item.id))).toEqual(
      new Set([second.id, first]),
    );
  });
});

describe('further cases', () => {
  it('push goes to active conversations', async () => {
    const sender = await member();
    const { other, first } = await active(sender);
    await request(sender);
    expect((await queuedJobs(testApp.deps.db, 'notify.push')).map((job) => job.data)).toEqual([
      { kind: 'message', messageId: first, recipientId: other.id, sessionIds: null },
    ]);
  });

  it('a flagged photo is not delivered', async () => {
    const sender = await member();
    const { other, id } = await active(sender);
    const photo = await sent(
      await send(id, sender.auth, { id: idAt(now()), uploadKey: await photoUpload(sender.auth) }),
    );
    await settle();
    await blockPhoto(photo, sender.id);
    await capture.flush();
    expect(capture.events).toEqual([{ u: sender.id, t: 'message', c: id, m: photo.id }]);
    const own = (await thread(id, sender.auth)).find((item) => item.id === photo.id);
    expect(own).toMatchObject({ status: 'blocked', photo: null });
    expect((await thread(id, other.auth)).map((item) => item.id)).not.toContain(photo.id);
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toHaveLength(1);
  });

  it('client ids', async () => {
    const sender = await member();
    const { other, id } = await active(sender);
    const body = text('Fixture once');
    const first = await sent(await send(id, sender.auth, body));
    const repeat = await sent(await send(id, sender.auth, body), 200);
    expect(repeat).toEqual(first);
    // Another sender's id.
    await expectEnvelope(
      await send(id, other.auth, { ...body, body: 'Fixture taken' }),
      'id_conflict',
    );
    // Outside the window.
    await expectEnvelope(
      await send(id, sender.auth, text('Fixture stale', idAt(ago(DAY_MS + MINUTE_MS)))),
      'id_out_of_window',
    );
    await expectEnvelope(
      await send(
        id,
        sender.auth,
        text('Fixture early', idAt(new Date(now().getTime() + 6 * MINUTE_MS))),
      ),
      'id_out_of_window',
    );
    const ids = (await thread(id, other.auth)).map((item) => item.id);
    expect(ids).toHaveLength(2);
    expect(ids).toContain(first.id);
  });

  it('kill switch', async () => {
    const sender = await member();
    const { other, id, first } = await active(sender);
    const pending = await request(sender);
    const toDecline = await request(sender);
    await turnOffDms();

    await expectEnvelope(await start(sender.auth, (await member()).id, text()), 'dms_paused');
    await expectEnvelope(await send(id, sender.auth, text()), 'dms_paused');

    expect((await testApp.request.get('/v1/conversations', { auth: other.auth })).status).toBe(200);
    expect((await view(id, other.auth)).id).toBe(id);
    expect((await thread(id, other.auth)).length).toBeGreaterThan(0);
    const unread = await testApp.request.get('/v1/messages/unread-count', { auth: other.auth });
    expect(UnreadMessageCountsSchema.parse(await unread.json()).messages).toBe(1);

    const accepted = await testApp.request.post(`/v1/conversations/${pending.id}/accept`, {
      auth: pending.recipient.auth,
    });
    expect(accepted.status).toBe(200);
    const declined = await testApp.request.post(`/v1/conversations/${toDecline.id}/decline`, {
      auth: toDecline.recipient.auth,
    });
    expect(declined.status).toBe(204);
    const read = await testApp.request.post(`/v1/conversations/${id}/read`, {
      auth: other.auth,
      body: { messageId: first },
    });
    expect(read.status).toBe(204);
    const muted = await testApp.request.patch(`/v1/conversations/${id}`, {
      auth: other.auth,
      body: { muted: true },
    });
    expect(muted.status).toBe(200);
    const cleared = await testApp.request.delete(`/v1/conversations/${id}`, { auth: other.auth });
    expect(cleared.status).toBe(204);
  });
});
