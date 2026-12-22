import { users } from '@citizenrun/db';
import {
  insertBlock,
  insertClaim,
  insertConversation,
  insertFollow,
  insertHelpOffer,
  insertMessage,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import { ConversationLookupSchema, ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ConversationLookup, DmPolicy, ErrorCode, StartMode } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-MSG-13: TEST-messages-api for GET /v1/conversations/with/:userId.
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

function lookup(userId: string, auth: TestAuth | null): Promise<TestResponse> {
  return testApp.request.get(`/v1/conversations/with/${userId}`, { auth });
}

async function lookupOf(userId: string, auth: TestAuth): Promise<ConversationLookup> {
  const response = await lookup(userId, auth);
  expect(response.status).toBe(200);
  return ConversationLookupSchema.parse(await response.json());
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

async function expectMissing(userId: string, auth: TestAuth): Promise<void> {
  const seen = await expectEnvelope(await lookup(userId, auth), 'not_found');
  const missing = await expectEnvelope(await lookup(UNKNOWN_ID, auth), 'not_found');
  expect(seen).toBe(missing);
}

async function conversation(
  requester: Signed,
  recipient: Signed,
  status: 'active' | 'request' | 'declined',
): Promise<string> {
  const row = await insertConversation(testApp.deps.db, {
    users: [requester.id, recipient.id],
    status,
    requestedBy: requester.id,
    declinedAt: status === 'declined' ? ago(1) : null,
  });
  await insertMessage(testApp.deps.db, {
    conversationId: row.id,
    senderId: requester.id,
    createdAt: ago(5),
  });
  return row.id;
}

describe('GET /v1/conversations/with/:userId', () => {
  it('ok', async () => {
    const a = await member();
    const b = await member();
    expect(await lookupOf(b.id, a.auth)).toEqual({ conversation: null, startMode: 'request' });
  });

  it('start mode follows S-08 to S-13', async () => {
    const viewer = await member();
    const cases: Array<[DmPolicy, boolean, StartMode]> = [
      ['everyone', true, 'active'],
      ['following', true, 'active'],
      ['none', true, 'not_allowed'],
      ['everyone', false, 'request'],
      ['following', false, 'not_allowed'],
      ['none', false, 'not_allowed'],
    ];
    for (const [dmPolicy, follows, expected] of cases) {
      const recipient = await member({ dmPolicy });
      if (follows) {
        await insertFollow(testApp.deps.db, {
          followerId: recipient.id,
          targetType: 'user',
          targetId: viewer.id,
        });
      }
      expect(await lookupOf(recipient.id, viewer.auth), `${dmPolicy} ${String(follows)}`).toEqual({
        conversation: null,
        startMode: expected,
      });
    }
  });

  it('an existing active, outgoing or declined-by-the-other conversation is returned', async () => {
    const a = await member();
    const b = await member();
    const c = await member({ dmPolicy: 'none' });
    const d = await member();
    const activeId = await conversation(b, a, 'active');
    const outgoingId = await conversation(a, c, 'request');
    const declinedId = await conversation(a, d, 'declined');
    const found: Array<[string, string, string]> = [
      [b.id, activeId, 'active'],
      [c.id, outgoingId, 'request_outgoing'],
      [d.id, declinedId, 'request_outgoing'],
    ];
    for (const [userId, id, state] of found) {
      const result = await lookupOf(userId, a.auth);
      expect(result.startMode).toBeNull();
      expect(result.conversation).toMatchObject({ id, state, other: { id: userId } });
    }
    // The recipient of a pending request sees it too.
    expect((await lookupOf(a.id, c.auth)).conversation).toMatchObject({
      id: outgoingId,
      state: 'request_incoming',
    });
  });

  it('a conversation the viewer declined returns no conversation and the start mode', async () => {
    const a = await member();
    const d = await member();
    await conversation(a, d, 'declined');
    expect(await lookupOf(a.id, d.auth)).toEqual({ conversation: null, startMode: 'request' });
    await insertFollow(testApp.deps.db, { followerId: a.id, targetType: 'user', targetId: d.id });
    expect(await lookupOf(a.id, d.auth)).toEqual({ conversation: null, startMode: 'active' });
  });

  it('self is 422 cannot_message_self', async () => {
    const a = await member();
    await expectEnvelope(await lookup(a.id, a.auth), 'cannot_message_self');
  });

  it('a block either way is 404', async () => {
    const a = await member();
    const blocker = await member();
    const blocked = await member();
    await conversation(a, blocker, 'active');
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: a.id });
    await insertBlock(testApp.deps.db, { blockerId: a.id, blockedId: blocked.id });
    await expectMissing(blocker.id, a.auth);
    await expectMissing(blocked.id, a.auth);
    await expectMissing(a.id, blocker.auth);
    await expectMissing(a.id, blocked.auth);
  });

  it('a suspended, deleting or unfinished user is 404', async () => {
    const a = await member();
    const suspended = await member();
    const deleting = await member({ status: 'deleting' });
    const unfinished = await member({ onboardingStep: 'issues', onboardedAt: null });
    await conversation(a, suspended, 'active');
    await testApp.deps.db
      .update(users)
      .set({ status: 'suspended', suspendedAt: ago(0), suspendedReason: 'other' })
      .where(eq(users.id, suspended.id));
    for (const user of [suspended, deleting, unfinished]) {
      await expectMissing(user.id, a.auth);
    }
  });

  it('logged out 401', async () => {
    const b = await member();
    await expectEnvelope(await lookup(b.id, null), 'unauthenticated');
  });

  it('requires a session', async () => {
    await expectEnvelope(await lookup(UNKNOWN_ID, null), 'unauthenticated');
  });

  it('needs finished onboarding', async () => {
    const b = await member();
    const unfinished = await member({ onboardingStep: 'issues', onboardedAt: null });
    await expectEnvelope(await lookup(b.id, unfinished.auth), 'onboarding_incomplete');
  });

  it('rejects invalid input', async () => {
    const a = await member();
    await expectEnvelope(await lookup('someone', a.auth), 'invalid_request');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await lookup(UNKNOWN_ID, null), 'unauthenticated');
    const a = await member();
    await expectEnvelope(await lookup('x', a.auth), 'invalid_request');
    await expectEnvelope(await lookup(UNKNOWN_ID, a.auth), 'not_found');
    await expectEnvelope(await lookup(a.id, a.auth), 'cannot_message_self');
  });

  it('hides what the viewer may not see', async () => {
    const a = await member();
    const b = await member();
    const c = await member();
    const theirs = await conversation(b, c, 'active');
    const text = await (await lookup(b.id, a.auth)).text();
    expect(text).not.toContain(theirs);
    expect(JSON.parse(text)).toEqual({ conversation: null, startMode: 'request' });
  });

  it('rate-limited', async () => {
    const a = await member();
    const b = await member();
    const now = testApp.deps.clock.now();
    await insertRateCounter(testApp.deps.db, {
      key: `u:${a.id}:msgr:1m`,
      windowStart: new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS),
      count: READS_PER_MINUTE,
    });
    await expectEnvelope(await lookup(b.id, a.auth), 'rate_limited');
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

  /** The conversation `viewer` finds with the other member. */
  async function helpView(conversationId: string, viewer: Signed, other: Signed) {
    const { conversation } = await lookupOf(other.id, viewer.auth);
    if (conversation?.id !== conversationId) {
      throw new Error('The lookup did not find the conversation.');
    }
    return conversation;
  }

  async function reply(conversationId: string, senderId: string): Promise<void> {
    await insertMessage(testApp.deps.db, { conversationId, senderId, createdAt: ago(1) });
  }

  it('canSend is false for the offerer while the help gate holds and true after the candidate replies', async () => {
    const { offerer, candidate, id } = await helpThread();
    expect((await helpView(id, offerer, candidate)).canSend).toBe(false);
    // The gate holds the offerer only.
    expect((await helpView(id, candidate, offerer)).canSend).toBe(true);
    await reply(id, candidate.id);
    expect((await helpView(id, offerer, candidate)).canSend).toBe(true);
  });

  it('unverifiedCandidate is true for the offerer when the candidate has no approved claim and false once a claim is approved', async () => {
    const { offerer, candidate, id } = await helpThread();
    expect((await helpView(id, offerer, candidate)).unverifiedCandidate).toBe(true);
    // Only the offerer is told.
    expect((await helpView(id, candidate, offerer)).unverifiedCandidate).toBe(false);
    // A pending claim does not verify.
    await insertClaim(testApp.deps.db, { userId: candidate.id, status: 'pending' });
    expect((await helpView(id, offerer, candidate)).unverifiedCandidate).toBe(true);
    await insertClaim(testApp.deps.db, { userId: candidate.id, status: 'approved' });
    expect((await helpView(id, offerer, candidate)).unverifiedCandidate).toBe(false);
  });

  it('linksClickable is false for both members of an unverified help thread', async () => {
    const { offerer, candidate, id } = await helpThread();
    expect((await helpView(id, offerer, candidate)).linksClickable).toBe(false);
    expect((await helpView(id, candidate, offerer)).linksClickable).toBe(false);
    await insertClaim(testApp.deps.db, { userId: candidate.id, status: 'approved' });
    expect((await helpView(id, offerer, candidate)).linksClickable).toBe(true);
    expect((await helpView(id, candidate, offerer)).linksClickable).toBe(true);
  });

  it('the gate ignores a withdrawn offer', async () => {
    const { offerer, candidate, id } = await helpThread({ withdrawn: true });
    const view = await helpView(id, offerer, candidate);
    expect(view.canSend).toBe(false);
    expect(view.unverifiedCandidate).toBe(true);
    expect(view.linksClickable).toBe(false);
  });
});
