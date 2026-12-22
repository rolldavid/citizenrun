import { conversationMembers, conversations, users } from '@citizenrun/db';
import {
  insertBlock,
  insertClaim,
  insertConversation,
  insertConversationMember,
  insertHelpOffer,
  insertMessage,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import { ConversationViewSchema, ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ConversationView, ErrorCode } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-MSG-03: TEST-messages-api for GET /v1/conversations/:id.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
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

function ago(minutes: number): Date {
  return new Date(testApp.deps.clock.now().getTime() - minutes * MINUTE_MS);
}

function read(id: string, auth: TestAuth | null): Promise<TestResponse> {
  return testApp.request.get(`/v1/conversations/${id}`, { auth });
}

async function viewOf(id: string, auth: TestAuth): Promise<ConversationView> {
  const response = await read(id, auth);
  expect(response.status).toBe(200);
  return ConversationViewSchema.parse(await response.json());
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<string> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const text = await response.text();
  const body: unknown = JSON.parse(text);
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return text;
}

/** 404 with a body byte-identical to a nonexistent id's. */
async function expectMissing(id: string, auth: TestAuth): Promise<void> {
  const seen = await expectEnvelope(await read(id, auth), 'not_found');
  const missing = await expectEnvelope(await read(UNKNOWN_ID, auth), 'not_found');
  expect(seen).toBe(missing);
}

async function conversationWith(
  requester: Signed,
  recipient: Signed,
  status: 'active' | 'request' | 'declined',
): Promise<string> {
  const conversation = await insertConversation(testApp.deps.db, {
    users: [requester.id, recipient.id],
    status,
    requestedBy: requester.id,
    declinedAt: status === 'declined' ? ago(1) : null,
  });
  await insertMessage(testApp.deps.db, {
    conversationId: conversation.id,
    senderId: requester.id,
    createdAt: ago(5),
  });
  return conversation.id;
}

describe('GET /v1/conversations/:id', () => {
  it('ok', async () => {
    const a = await member();
    const b = await member();
    const id = await conversationWith(a, b, 'active');
    expect(await viewOf(id, b.auth)).toMatchObject({
      id,
      other: { id: a.id },
      state: 'active',
      unread: true,
      canSend: true,
      lastMessage: { isOwn: false, kind: 'text' },
    });
  });

  it('each V row from both sides', async () => {
    const a = await member();
    const b = await member();
    const stranger = await member();
    // V-01
    const activeId = await conversationWith(a, b, 'active');
    expect((await viewOf(activeId, a.auth)).state).toBe('active');
    expect((await viewOf(activeId, b.auth)).state).toBe('active');
    // V-02 and V-03
    const c = await member();
    const requestId = await conversationWith(a, c, 'request');
    expect((await viewOf(requestId, a.auth)).state).toBe('request_outgoing');
    expect((await viewOf(requestId, c.auth)).state).toBe('request_incoming');
    // V-04 and V-05
    const d = await member();
    const declinedId = await conversationWith(a, d, 'declined');
    expect((await viewOf(declinedId, a.auth)).state).toBe('request_outgoing');
    await expectMissing(declinedId, d.auth);
    // V-06: not a member, and a conversation that is not visible.
    for (const id of [activeId, requestId, declinedId]) {
      await expectMissing(id, stranger.auth);
    }
    await testApp.deps.db
      .update(users)
      .set({ status: 'suspended', suspendedAt: ago(0), suspendedReason: 'other' })
      .where(eq(users.id, b.id));
    await expectMissing(activeId, a.auth);
  });

  it('otherLastReadId only in an active conversation', async () => {
    const a = await member();
    const b = await member();
    const { db } = testApp.deps;
    const id = await conversationWith(a, b, 'request');
    const [message] = await db
      .select({ id: conversations.lastMessageId })
      .from(conversations)
      .where(eq(conversations.id, id));
    const lastId = message?.id ?? null;
    await insertConversationMember(db, { conversationId: id, userId: b.id, lastReadId: lastId });
    await insertConversationMember(db, { conversationId: id, userId: a.id, lastReadId: lastId });
    expect((await viewOf(id, a.auth)).otherLastReadId).toBeNull();
    await db
      .update(conversations)
      .set({ status: 'declined', declinedAt: ago(1) })
      .where(eq(conversations.id, id));
    expect((await viewOf(id, a.auth)).otherLastReadId).toBeNull();
    await db
      .update(conversations)
      .set({ status: 'active', declinedAt: null })
      .where(eq(conversations.id, id));
    expect((await viewOf(id, a.auth)).otherLastReadId).toBe(lastId);
    expect((await viewOf(id, b.auth)).otherLastReadId).toBe(lastId);
  });

  it('requestMessagesLeft counts down and survives a decline', async () => {
    const a = await member();
    const b = await member();
    const { db } = testApp.deps;
    const conversation = await insertConversation(db, {
      users: [a.id, b.id],
      status: 'request',
      requestedBy: a.id,
    });
    const id = conversation.id;
    expect(await viewOf(id, a.auth)).toMatchObject({ requestMessagesLeft: 3, canSend: true });
    const left: number[] = [];
    for (let index = 0; index < 3; index += 1) {
      await insertMessage(db, { conversationId: id, senderId: a.id, createdAt: ago(10 - index) });
      left.push((await viewOf(id, a.auth)).requestMessagesLeft ?? -1);
    }
    expect(left).toEqual([2, 1, 0]);
    expect((await viewOf(id, a.auth)).canSend).toBe(false);
    // The recipient's view of a request carries no count.
    expect((await viewOf(id, b.auth)).requestMessagesLeft).toBeNull();
    await db
      .update(conversations)
      .set({ status: 'declined', declinedAt: ago(1) })
      .where(eq(conversations.id, id));
    expect(await viewOf(id, a.auth)).toMatchObject({ requestMessagesLeft: 0, canSend: false });
    // The reset the send core makes: back to a request, the decliner cleared to the newest message.
    await db
      .update(conversations)
      .set({ status: 'request', declinedAt: null })
      .where(eq(conversations.id, id));
    await db.execute(
      sql`update conversation_members
          set cleared_at = (select max(created_at) from messages where conversation_id = ${id}::uuid)
          where conversation_id = ${id}::uuid and user_id = ${b.id}::uuid`,
    );
    expect(await viewOf(id, a.auth)).toMatchObject({ requestMessagesLeft: 3, canSend: true });
    // The recipient cleared to the newest message has no visible last message.
    expect((await viewOf(id, b.auth)).lastMessage).toBeNull();
    const [cleared] = await db
      .select({ clearedAt: conversationMembers.clearedAt })
      .from(conversationMembers)
      .where(and(eq(conversationMembers.conversationId, id), eq(conversationMembers.userId, b.id)));
    expect(cleared?.clearedAt).not.toBeNull();
  });

  it('a blocked pair gets 404 both ways', async () => {
    const a = await member();
    const b = await member();
    const id = await conversationWith(a, b, 'active');
    await insertBlock(testApp.deps.db, { blockerId: a.id, blockedId: b.id });
    await expectMissing(id, a.auth);
    await expectMissing(id, b.auth);
  });

  it('logged out 401', async () => {
    const a = await member();
    const b = await member();
    const id = await conversationWith(a, b, 'active');
    await expectEnvelope(await read(id, null), 'unauthenticated');
  });

  it('rejects invalid input', async () => {
    const a = await member();
    const response = await read('not-a-uuid', a.auth);
    await expectEnvelope(response, 'invalid_request');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await read(UNKNOWN_ID, null), 'unauthenticated');
    const a = await member();
    await expectEnvelope(await read('x', a.auth), 'invalid_request');
    await expectEnvelope(await read(UNKNOWN_ID, a.auth), 'not_found');
    const unfinished = await member({ onboardingStep: 'issues', onboardedAt: null });
    await expectEnvelope(await read(UNKNOWN_ID, unfinished.auth), 'onboarding_incomplete');
  });

  it('requires a session', async () => {
    await expectEnvelope(await read(UNKNOWN_ID, null), 'unauthenticated');
  });

  it('needs finished onboarding', async () => {
    const a = await member();
    const unfinished = await member({ onboardingStep: 'issues', onboardedAt: null });
    const id = await conversationWith(a, unfinished, 'active');
    await expectEnvelope(await read(id, unfinished.auth), 'onboarding_incomplete');
  });

  it('hides what the viewer may not see', async () => {
    const a = await member();
    const b = await member();
    const stranger = await member();
    const id = await conversationWith(a, b, 'active');
    await expectMissing(id, stranger.auth);
  });

  it('rate-limited', async () => {
    const a = await member();
    const now = testApp.deps.clock.now();
    await insertRateCounter(testApp.deps.db, {
      key: `u:${a.id}:msgr:1m`,
      windowStart: new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS),
      count: READS_PER_MINUTE,
    });
    const response = await read(UNKNOWN_ID, a.auth);
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).not.toBeNull();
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

  /** The conversation as `viewer` reads it. */
  function helpView(conversationId: string, viewer: Signed) {
    return viewOf(conversationId, viewer.auth);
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
