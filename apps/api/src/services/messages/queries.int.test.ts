import {
  insertConversation,
  insertConversationMember,
  insertMessage,
  insertUser,
} from '@citizenrun/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { requestCounts, startCounts } from './queries.ts';

// L-conversation-queries: the start counts and the request-message counts.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

function before(ms: number): Date {
  return new Date(testApp.deps.clock.now().getTime() - ms);
}

describe('startCounts', () => {
  it('startCounts counts conversations started in the last 24 hours and finds the oldest', async () => {
    const { db } = testApp.deps;
    const viewer = await insertUser(db);
    const times = [before(DAY_MS + SECOND_MS), before(DAY_MS - MINUTE_MS), before(HOUR_MS)];
    for (const createdAt of times) {
      const other = await insertUser(db);
      await insertConversation(db, {
        users: [viewer.id, other.id],
        requestedBy: viewer.id,
        status: 'request',
        createdAt,
      });
    }
    // A conversation started by the other member never counts for the viewer.
    const starter = await insertUser(db);
    await insertConversation(db, {
      users: [starter.id, viewer.id],
      requestedBy: starter.id,
      createdAt: before(HOUR_MS),
    });
    const counts = await startCounts(db, { viewerId: viewer.id, now: testApp.deps.clock.now() });
    expect(counts.conversationsStartedLast24h).toBe(2);
    expect(counts.oldestStartedAt?.toISOString()).toBe(times[1]?.toISOString());
    expect(counts.hiddenOrBlockedLast24h).toBe(0);
    expect(counts.thirdNewestHiddenOrBlockedAt).toBeNull();
  });

  it('startCounts finds the third-newest hidden or blocked message', async () => {
    const { db } = testApp.deps;
    const viewer = await insertUser(db);
    const other = await insertUser(db);
    const conversation = await insertConversation(db, {
      users: [viewer.id, other.id],
      requestedBy: viewer.id,
      status: 'request',
      createdAt: before(2 * DAY_MS),
    });
    const at = (hours: number): Date => before(hours * HOUR_MS);
    // One hidden message older than 24 hours never counts.
    await insertMessage(db, {
      conversationId: conversation.id,
      senderId: viewer.id,
      status: 'hidden',
      createdAt: before(DAY_MS + MINUTE_MS),
    });
    await insertMessage(db, {
      conversationId: conversation.id,
      senderId: viewer.id,
      status: 'hidden',
      createdAt: at(20),
    });
    await insertMessage(db, {
      conversationId: conversation.id,
      senderId: viewer.id,
      status: 'hidden',
      createdAt: at(10),
    });
    await insertMessage(db, {
      conversationId: conversation.id,
      senderId: viewer.id,
      photo: true,
      status: 'blocked',
      createdAt: at(5),
    });
    await insertMessage(db, {
      conversationId: conversation.id,
      senderId: viewer.id,
      status: 'hidden',
      createdAt: at(2),
    });
    // A sent message never counts.
    await insertMessage(db, {
      conversationId: conversation.id,
      senderId: viewer.id,
      createdAt: at(1),
    });
    const counts = await startCounts(db, { viewerId: viewer.id, now: testApp.deps.clock.now() });
    expect(counts.hiddenOrBlockedLast24h).toBe(4);
    expect(counts.thirdNewestHiddenOrBlockedAt?.toISOString()).toBe(at(10).toISOString());
    expect(counts.conversationsStartedLast24h).toBe(0);
    expect(counts.oldestStartedAt).toBeNull();
  });
});

describe('requestCounts', () => {
  it("requestCounts counts removed messages and only after the recipient's cleared_at", async () => {
    const { db } = testApp.deps;
    const requester = await insertUser(db);
    const recipient = await insertUser(db);
    const conversation = await insertConversation(db, {
      users: [requester.id, recipient.id],
      requestedBy: requester.id,
      status: 'request',
    });
    const id = conversation.id;
    await insertMessage(db, {
      conversationId: id,
      senderId: requester.id,
      createdAt: before(10 * MINUTE_MS),
    });
    await insertConversationMember(db, {
      conversationId: id,
      userId: recipient.id,
      clearedAt: before(8 * MINUTE_MS),
    });
    await insertMessage(db, {
      conversationId: id,
      senderId: requester.id,
      createdAt: before(6 * MINUTE_MS),
      deletedAt: before(MINUTE_MS),
    });
    await insertMessage(db, {
      conversationId: id,
      senderId: requester.id,
      createdAt: before(4 * MINUTE_MS),
    });
    // The requester's own cleared time does not matter.
    await insertConversationMember(db, {
      conversationId: id,
      userId: requester.id,
      clearedAt: before(2 * MINUTE_MS),
    });
    expect(await requestCounts(db, [id])).toEqual(new Map([[id, 2]]));
  });

  it('requestCounts answers 0 for a request with no message from the requester', async () => {
    const { db } = testApp.deps;
    const requester = await insertUser(db);
    const recipient = await insertUser(db);
    const empty = await insertConversation(db, {
      users: [requester.id, recipient.id],
      requestedBy: requester.id,
      status: 'request',
    });
    const declined = await insertConversation(db, {
      users: [requester.id, (await insertUser(db)).id],
      requestedBy: requester.id,
      status: 'declined',
      declinedAt: before(MINUTE_MS),
    });
    await insertMessage(db, { conversationId: declined.id, senderId: requester.id });
    const active = await insertConversation(db, {
      users: [requester.id, (await insertUser(db)).id],
    });
    await insertMessage(db, { conversationId: active.id, senderId: requester.id });
    expect(await requestCounts(db, [empty.id, declined.id, active.id])).toEqual(
      new Map([
        [empty.id, 0],
        [declined.id, 1],
      ]),
    );
    testApp.resetStatementCount();
    expect(await requestCounts(db, [])).toEqual(new Map());
    expect(testApp.statementCount()).toBe(0);
  });
});
