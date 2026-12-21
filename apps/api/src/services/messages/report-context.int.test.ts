import {
  insertBlock,
  insertConversation,
  insertConversationMember,
  insertMessage,
  insertUser,
} from '@citizenrun/db/testing';
import { ApiError } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resolveMessageReportTarget } from './report-context.ts';
import type { MessageReportTarget } from './report-context.ts';

// L-report-context rules 1 and 2: the stored target of a message or conversation report.
const MINUTE_MS = 60_000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

function ago(minutes: number): Date {
  return new Date(testApp.deps.clock.now().getTime() - minutes * MINUTE_MS);
}

/** Two users A and B in an active conversation. */
async function pair(overrides: { b?: Parameters<typeof insertUser>[1] } = {}) {
  const { db } = testApp.deps;
  const a = await insertUser(db);
  const b = await insertUser(db, overrides.b ?? {});
  const conversation = await insertConversation(db, { users: [a.id, b.id] });
  return { a: a.id, b: b.id, c: conversation.id };
}

function resolve(
  reporterId: string,
  targetType: 'message' | 'conversation',
  targetId: string,
): Promise<MessageReportTarget> {
  return testApp.deps.db.transaction((tx) =>
    resolveMessageReportTarget(tx, { reporterId, targetType, targetId }),
  );
}

async function refusal(promise: Promise<unknown>): Promise<ErrorCode> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) {
      return error.code;
    }
    throw error;
  }
  throw new Error('The target resolved.');
}

describe('resolveMessageReportTarget', () => {
  it("a member resolves the other member's message", async () => {
    const { a, b, c } = await pair();
    const message = await insertMessage(testApp.deps.db, {
      conversationId: c,
      senderId: b,
      createdAt: ago(5),
    });
    expect(await resolve(a, 'message', message.id)).toEqual({
      storedTargetId: message.id,
      conversationId: c,
      kind: 'message',
    });
  });

  it('a non-member gets not_found', async () => {
    const { b, c } = await pair();
    const stranger = await insertUser(testApp.deps.db);
    const message = await insertMessage(testApp.deps.db, { conversationId: c, senderId: b });
    expect(await refusal(resolve(stranger.id, 'message', message.id))).toBe('not_found');
    expect(await refusal(resolve(stranger.id, 'conversation', c))).toBe('not_found');
    // An id that names nothing answers the same.
    const nothing = '00000000-0000-7000-8000-00000000ffff';
    expect(await refusal(resolve(b, 'message', nothing))).toBe('not_found');
    expect(await refusal(resolve(b, 'conversation', nothing))).toBe('not_found');
  });

  it("one's own message gives cannot_report_self", async () => {
    const { a, c } = await pair();
    const own = await insertMessage(testApp.deps.db, { conversationId: c, senderId: a });
    expect(await refusal(resolve(a, 'message', own.id))).toBe('cannot_report_self');
  });

  it("the other member's processing photo is not_found", async () => {
    const { a, b, c } = await pair();
    const processing = await insertMessage(testApp.deps.db, {
      conversationId: c,
      senderId: b,
      photo: true,
      status: 'processing',
    });
    const blocked = await insertMessage(testApp.deps.db, {
      conversationId: c,
      senderId: b,
      photo: true,
      status: 'blocked',
    });
    expect(await refusal(resolve(a, 'message', processing.id))).toBe('not_found');
    expect(await refusal(resolve(a, 'message', blocked.id))).toBe('not_found');
    // The sender sees their own, so reporting it is refused as their own.
    expect(await refusal(resolve(b, 'message', processing.id))).toBe('cannot_report_self');
  });

  it("a message before the reporter's cleared_at is not_found", async () => {
    const { a, b, c } = await pair();
    const old = await insertMessage(testApp.deps.db, {
      conversationId: c,
      senderId: b,
      createdAt: ago(10),
    });
    await insertConversationMember(testApp.deps.db, {
      conversationId: c,
      userId: a,
      clearedAt: ago(5),
    });
    expect(await refusal(resolve(a, 'message', old.id))).toBe('not_found');
    const later = await insertMessage(testApp.deps.db, {
      conversationId: c,
      senderId: b,
      createdAt: ago(1),
    });
    expect((await resolve(a, 'message', later.id)).storedTargetId).toBe(later.id);
  });

  it('a removed message can be reported', async () => {
    const { a, b, c } = await pair();
    const removed = await insertMessage(testApp.deps.db, {
      conversationId: c,
      senderId: b,
      createdAt: ago(5),
      deletedAt: ago(4),
    });
    expect((await resolve(a, 'message', removed.id)).storedTargetId).toBe(removed.id);
  });

  it('a conversation resolves to its newest delivered message, removed ones included', async () => {
    const { a, b, c } = await pair();
    const { db } = testApp.deps;
    await insertMessage(db, { conversationId: c, senderId: b, createdAt: ago(10) });
    const newest = await insertMessage(db, {
      conversationId: c,
      senderId: b,
      createdAt: ago(5),
      deletedAt: ago(4),
    });
    // The other member's photo that is still processing is never the anchor.
    await insertMessage(db, { conversationId: c, senderId: b, photo: true, status: 'processing' });
    expect(await resolve(a, 'conversation', c)).toEqual({
      storedTargetId: newest.id,
      conversationId: c,
      kind: 'conversation',
    });
  });

  it("a conversation whose newest message is the reporter's own resolves to it", async () => {
    const { a, b, c } = await pair();
    const { db } = testApp.deps;
    await insertMessage(db, { conversationId: c, senderId: b, createdAt: ago(10) });
    const own = await insertMessage(db, { conversationId: c, senderId: a, createdAt: ago(5) });
    // The reporter's own processing and blocked photos are never the anchor.
    await insertMessage(db, { conversationId: c, senderId: a, photo: true, status: 'processing' });
    await insertMessage(db, { conversationId: c, senderId: a, photo: true, status: 'blocked' });
    expect((await resolve(a, 'conversation', c)).storedTargetId).toBe(own.id);
  });

  it('a conversation with nothing after cleared_at gives report_target_empty', async () => {
    const { a, b, c } = await pair();
    const { db } = testApp.deps;
    expect(await refusal(resolve(a, 'conversation', c))).toBe('report_target_empty');
    await insertMessage(db, { conversationId: c, senderId: b, createdAt: ago(10) });
    await insertConversationMember(db, { conversationId: c, userId: a, clearedAt: ago(5) });
    expect(await refusal(resolve(a, 'conversation', c))).toBe('report_target_empty');
    // The other member did not clear it.
    expect((await resolve(b, 'conversation', c)).kind).toBe('conversation');
  });

  it('a blocked member can still resolve', async () => {
    const { a, b, c } = await pair();
    const message = await insertMessage(testApp.deps.db, { conversationId: c, senderId: b });
    await insertBlock(testApp.deps.db, { blockerId: a, blockedId: b });
    expect((await resolve(a, 'message', message.id)).storedTargetId).toBe(message.id);
    expect((await resolve(a, 'conversation', c)).storedTargetId).toBe(message.id);
    // Blocked the other way, too.
    await insertBlock(testApp.deps.db, { blockerId: b, blockedId: a });
    expect((await resolve(a, 'message', message.id)).storedTargetId).toBe(message.id);
  });

  it('a member whose partner is suspended can still resolve', async () => {
    const { a, b, c } = await pair({
      b: { status: 'suspended', suspendedAt: new Date(), suspendedReason: 'spam' },
    });
    const message = await insertMessage(testApp.deps.db, { conversationId: c, senderId: b });
    expect((await resolve(a, 'message', message.id)).storedTargetId).toBe(message.id);
    expect((await resolve(a, 'conversation', c)).storedTargetId).toBe(message.id);
  });
});
