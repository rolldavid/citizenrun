import { conversationMembers, conversations, selectMessagesByIds } from '@citizenrun/db';
import {
  captureOsEvents,
  insertChatQueue,
  insertConversation,
  insertFollow,
  insertHelpOffer,
  insertMessage,
  insertUser,
} from '@citizenrun/db/testing';
import type { OsEventCapture, UserOverrides } from '@citizenrun/db/testing';
import { NEW_CONVERSATIONS_PER_DAY_NEW_ACCOUNT } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { openHelpThread } from './help-thread.ts';
import { startCounts } from './queries.ts';

// L-help-thread: one case per row of its table, the fixed message and its events.
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const FIXED_MESSAGE = "I'd like to help with your campaign";

let testApp: TestApp;
let capture: OsEventCapture;

beforeEach(async () => {
  testApp = await createTestApp();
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

async function user(overrides: UserOverrides = {}): Promise<string> {
  return (await insertUser(testApp.deps.db, overrides)).id;
}

/** An offerer and a candidate whose offer row exists, as E-HELP-01 leaves it before the thread. */
async function pairWithOffer(
  options: {
    offerer?: UserOverrides;
    candidate?: UserOverrides;
    notifiedAt?: Date | null;
  } = {},
): Promise<{ offererId: string; candidateId: string }> {
  const offererId = await user(options.offerer);
  const candidateId = await user({ dmPolicy: 'everyone', ...options.candidate });
  await insertHelpOffer(testApp.deps.db, {
    userId: offererId,
    candidateUserId: candidateId,
    notifiedAt: options.notifiedAt ?? null,
  });
  return { offererId, candidateId };
}

function open(offererId: string, candidateId: string) {
  return testApp.deps.db.transaction((tx) =>
    openHelpThread(tx, { offererId, candidateId, now: now() }, { flags: flagsOf(testApp.deps) }),
  );
}

async function pairRow(a: string, b: string) {
  const [row] = await testApp.deps.db.execute<{
    id: string;
    status: string;
    requestedBy: string;
  }>(
    sql`select id, status, requested_by as "requestedBy" from conversations
        where user_a = least(${a}::uuid, ${b}::uuid) and user_b = greatest(${a}::uuid, ${b}::uuid)`,
    'objects',
  );
  return row ?? null;
}

/** The conversation's messages by the sender, oldest first: id and status only. */
async function messagesBy(conversationId: string, senderId: string) {
  return testApp.deps.db.execute<{ id: string; status: string }>(
    sql`select id, status from messages
        where conversation_id = ${conversationId}::uuid and sender_id = ${senderId}::uuid
        order by id`,
    'objects',
  );
}

async function memberCount(conversationId: string): Promise<number> {
  const rows = await testApp.deps.db
    .select({ userId: conversationMembers.userId })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  return rows.length;
}

describe('openHelpThread', () => {
  it('no pair row and a policy that refuses the offerer: no thread', async () => {
    for (const dmPolicy of ['none', 'following'] as const) {
      const { offererId, candidateId } = await pairWithOffer({ candidate: { dmPolicy } });
      expect(await open(offererId, candidateId), dmPolicy).toEqual({ conversationId: null });
      expect(await pairRow(offererId, candidateId), dmPolicy).toBeNull();
    }
  });

  it('no pair row and the offerer at the new-conversation limit: no thread, the offer stands', async () => {
    const { offererId, candidateId } = await pairWithOffer({
      offerer: { createdAt: ago(DAY_MS), onboardedAt: ago(DAY_MS) },
    });
    for (let index = 0; index < NEW_CONVERSATIONS_PER_DAY_NEW_ACCOUNT; index += 1) {
      await insertConversation(testApp.deps.db, {
        users: [offererId, await user()],
        requestedBy: offererId,
        createdAt: ago((index + 1) * MINUTE_MS),
      });
    }
    expect(await open(offererId, candidateId)).toEqual({ conversationId: null });
    expect(await pairRow(offererId, candidateId)).toBeNull();
  });

  it('no pair row otherwise: an active conversation requested by the offerer with the fixed message', async () => {
    // A candidate who does not follow the offerer, with policy everyone: no request step.
    const { offererId, candidateId } = await pairWithOffer();
    const before = await startCounts(testApp.deps.db, { viewerId: offererId, now: now() });
    const { conversationId } = await open(offererId, candidateId);
    expect(conversationId).not.toBeNull();
    const row = await pairRow(offererId, candidateId);
    expect(row).toEqual({ id: conversationId, status: 'active', requestedBy: offererId });
    expect(await memberCount(conversationId ?? '')).toBe(2);
    expect(await messagesBy(conversationId ?? '', offererId)).toHaveLength(1);
    // It counts toward the offerer's new conversations (L-01).
    const after = await startCounts(testApp.deps.db, { viewerId: offererId, now: now() });
    expect(after.conversationsStartedLast24h).toBe(before.conversationsStartedLast24h + 1);
  });

  it('no pair row, a candidate with policy following who follows the offerer: a thread', async () => {
    const { offererId, candidateId } = await pairWithOffer({
      candidate: { dmPolicy: 'following' },
    });
    await insertFollow(testApp.deps.db, {
      followerId: candidateId,
      targetType: 'user',
      targetId: offererId,
    });
    const { conversationId } = await open(offererId, candidateId);
    expect(conversationId).not.toBeNull();
    expect((await pairRow(offererId, candidateId))?.status).toBe('active');
  });

  it('an active pair with no notice, or one older than 30 days, gets the fixed message', async () => {
    for (const notifiedAt of [null, ago(31 * DAY_MS)]) {
      const { offererId, candidateId } = await pairWithOffer({ notifiedAt });
      const conversation = await insertConversation(testApp.deps.db, {
        users: [candidateId, offererId],
        requestedBy: candidateId,
      });
      expect(await open(offererId, candidateId)).toEqual({ conversationId: conversation.id });
      expect(await messagesBy(conversation.id, offererId)).toHaveLength(1);
    }
  });

  it('an active pair noticed within 30 days gets no message', async () => {
    const { offererId, candidateId } = await pairWithOffer({ notifiedAt: ago(29 * DAY_MS) });
    const conversation = await insertConversation(testApp.deps.db, {
      users: [candidateId, offererId],
      requestedBy: candidateId,
    });
    expect(await open(offererId, candidateId)).toEqual({ conversationId: conversation.id });
    expect(await messagesBy(conversation.id, offererId)).toHaveLength(0);
  });

  it('a request started by the offerer becomes active with the fixed message', async () => {
    const { offererId, candidateId } = await pairWithOffer();
    const conversation = await insertConversation(testApp.deps.db, {
      users: [offererId, candidateId],
      status: 'request',
      requestedBy: offererId,
    });
    await insertMessage(testApp.deps.db, {
      conversationId: conversation.id,
      senderId: offererId,
      createdAt: ago(MINUTE_MS),
    });
    expect(await open(offererId, candidateId)).toEqual({ conversationId: conversation.id });
    expect(await pairRow(offererId, candidateId)).toMatchObject({
      status: 'active',
      requestedBy: offererId,
    });
    expect(await messagesBy(conversation.id, offererId)).toHaveLength(2);
  });

  it('a request started by the candidate becomes active with the fixed message', async () => {
    const { offererId, candidateId } = await pairWithOffer();
    const conversation = await insertConversation(testApp.deps.db, {
      users: [candidateId, offererId],
      status: 'request',
      requestedBy: candidateId,
    });
    expect(await open(offererId, candidateId)).toEqual({ conversationId: conversation.id });
    expect((await pairRow(offererId, candidateId))?.status).toBe('active');
    expect(await messagesBy(conversation.id, offererId)).toHaveLength(1);
  });

  it('a pair the offerer had declined gets no thread', async () => {
    const { offererId, candidateId } = await pairWithOffer();
    const conversation = await insertConversation(testApp.deps.db, {
      users: [candidateId, offererId],
      status: 'declined',
      requestedBy: candidateId,
      declinedAt: ago(DAY_MS),
    });
    expect(await open(offererId, candidateId)).toEqual({ conversationId: null });
    expect((await pairRow(offererId, candidateId))?.status).toBe('declined');
    expect(await messagesBy(conversation.id, offererId)).toHaveLength(0);
  });

  it('a pair the candidate had declined gets no thread', async () => {
    const { offererId, candidateId } = await pairWithOffer();
    const conversation = await insertConversation(testApp.deps.db, {
      users: [offererId, candidateId],
      status: 'declined',
      requestedBy: offererId,
      declinedAt: ago(40 * DAY_MS),
    });
    expect(await open(offererId, candidateId)).toEqual({ conversationId: null });
    expect((await pairRow(offererId, candidateId))?.status).toBe('declined');
    expect(await messagesBy(conversation.id, offererId)).toHaveLength(0);
  });

  it('no thread while protected chats are on, nor after they have been', async () => {
    const { db } = testApp.deps;
    const { offererId, candidateId } = await pairWithOffer();
    const turn = (enabled: boolean) =>
      db.execute(sql`update app_flags set enabled = ${enabled} where key = 'protected_chats'`);
    await turn(true);
    expect(await open(offererId, candidateId)).toEqual({ conversationId: null });
    // Two others have a protected chat by now, and the switch goes off again.
    const others = [await user(), await user()] as const;
    const { id } = await insertConversation(db, { users: others });
    await insertChatQueue(db, { of: { conversationId: id }, devices: [], texts: 0, now: now() });
    await turn(false);
    expect(await open(offererId, candidateId)).toEqual({ conversationId: null });
    expect(await pairRow(offererId, candidateId)).toBeNull();
  });

  it('dms_open off: no thread', async () => {
    const { offererId, candidateId } = await pairWithOffer();
    await testApp.deps.db.execute(sql`update app_flags set enabled = false where key = 'dms_open'`);
    flagsOf(testApp.deps).invalidate();
    expect(await open(offererId, candidateId)).toEqual({ conversationId: null });
    expect(await pairRow(offererId, candidateId)).toBeNull();
  });

  it("the fixed message is rendered in the offerer's locale and delivered sent", async () => {
    for (const locale of ['en', 'es']) {
      const { offererId, candidateId } = await pairWithOffer({ offerer: { locale } });
      const { conversationId } = await open(offererId, candidateId);
      const [sent] = await messagesBy(conversationId ?? '', offererId);
      expect(sent?.status, locale).toBe('sent');
      // Only English catalogs exist; another locale falls back to English.
      const [stored] = await selectMessagesByIds(testApp.deps.db, [sent?.id ?? '']);
      expect(stored?.body, locale).toBe(FIXED_MESSAGE);
      // The conversation's last message is the fixed message.
      const [row] = await testApp.deps.db
        .select({ lastMessageId: conversations.lastMessageId })
        .from(conversations)
        .where(eq(conversations.id, conversationId ?? ''));
      expect(row?.lastMessageId).toBe(sent?.id);
    }
  });

  it('the E-01 frames go to both members', async () => {
    const { offererId, candidateId } = await pairWithOffer();
    await capture.flush();
    capture.clear();
    const { conversationId } = await open(offererId, candidateId);
    const [sent] = await messagesBy(conversationId ?? '', offererId);
    await capture.flush();
    expect(capture.events).toEqual([
      { u: offererId, t: 'message', c: conversationId, m: sent?.id },
      { u: offererId, t: 'unread' },
      { u: candidateId, t: 'message', c: conversationId, m: sent?.id },
      { u: candidateId, t: 'unread' },
    ]);
  });

  it('the fixed message enqueues no job', async () => {
    const { offererId, candidateId } = await pairWithOffer();
    expect((await open(offererId, candidateId)).conversationId).not.toBeNull();
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toEqual([]);
    expect(await queuedJobs(testApp.deps.db, 'notify.event')).toEqual([]);
  });
});
