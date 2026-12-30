import { conversationMembers, conversations } from '@citizenrun/db';
import type { UserRow } from '@citizenrun/db';
import {
  captureOsEvents,
  insertConversation,
  insertConversationMember,
  insertMessage,
  insertUser,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Viewer } from '../../middleware/session.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { loadConversationForViewer } from './read.ts';
import { acceptConversation, applyDecline } from './state.ts';

// E-MSG-07 and E-MSG-08 under the conversation row lock (D-234).
const MINUTE_MS = 60_000;

let testApp: TestApp;
let capture: OsEventCapture;

beforeEach(async () => {
  testApp = await createTestApp();
  capture = await captureOsEvents(testApp.deps.db);
});

afterEach(async () => {
  await capture.stop();
});

function viewerOf(user: UserRow): Viewer {
  return {
    userId: user.id,
    sessionId: newId(),
    platform: 'ios',
    role: 'user',
    email: null,
    status: 'active',
    onboardingStep: 'done',
    createdAt: user.createdAt,
    authenticatedAt: testApp.deps.clock.now(),
  };
}

function ago(ms: number): Date {
  return new Date(testApp.deps.clock.now().getTime() - ms);
}

async function requestPair() {
  const { db } = testApp.deps;
  const requester = await insertUser(db);
  const recipient = await insertUser(db);
  const conversation = await insertConversation(db, {
    users: [requester.id, recipient.id],
    requestedBy: requester.id,
    status: 'request',
  });
  return { requester, recipient, id: conversation.id };
}

async function lastReadOf(conversationId: string, userId: string) {
  const [row] = await testApp.deps.db
    .select({ lastReadId: conversationMembers.lastReadId })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId),
      ),
    );
  return row?.lastReadId;
}

async function statusOf(conversationId: string) {
  const [row] = await testApp.deps.db
    .select({ status: conversations.status, declinedAt: conversations.declinedAt })
    .from(conversations)
    .where(eq(conversations.id, conversationId));
  return row;
}

describe('conversation state', () => {
  it('two concurrent accepts write one change and one pair of events', async () => {
    const { requester, recipient, id } = await requestPair();
    await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: requester.id,
      createdAt: ago(MINUTE_MS),
    });
    await capture.flush();
    capture.clear();
    const viewer = viewerOf(recipient);
    const views = await Promise.all([
      acceptConversation(testApp.deps, viewer, id),
      acceptConversation(testApp.deps, viewer, id),
    ]);
    await capture.flush();
    expect(views.map((view) => view.state)).toEqual(['active', 'active']);
    expect((await statusOf(id))?.status).toBe('active');
    expect(capture.events).toEqual([
      { u: requester.id, t: 'request', c: id },
      { u: recipient.id, t: 'unread' },
    ]);
  });

  it("applyDecline moves the decliner's read marker to the last message", async () => {
    const { db } = testApp.deps;
    const { requester, recipient, id } = await requestPair();
    const first = await insertMessage(db, {
      conversationId: id,
      senderId: requester.id,
      createdAt: ago(3 * MINUTE_MS),
    });
    const last = await insertMessage(db, {
      conversationId: id,
      senderId: requester.id,
      createdAt: ago(MINUTE_MS),
    });
    await insertConversationMember(db, {
      conversationId: id,
      userId: recipient.id,
      lastReadId: first.id,
    });
    await capture.flush();
    capture.clear();
    // The hour of the application, which every rule on a decline compares it with.
    const now = new Date('2031-05-06T07:08:09.000Z');
    await db.transaction(async (tx) => {
      const row = await loadConversationForViewer(tx, {
        viewerId: recipient.id,
        conversationId: id,
        forUpdate: true,
      });
      if (row === null) {
        throw new Error('The recipient cannot see the request.');
      }
      await applyDecline(tx, row, now);
    });
    await capture.flush();
    expect(await lastReadOf(id, recipient.id)).toBe(last.id);
    expect(await lastReadOf(id, requester.id)).toBeNull();
    const stored = await statusOf(id);
    expect(stored?.status).toBe('declined');
    expect(stored?.declinedAt).toEqual(now);
    expect(capture.events).toEqual([{ u: recipient.id, t: 'unread' }]);

    // With no message yet, greatest() ignores the null and the marker stays as it was.
    const empty = await requestPair();
    await db.transaction(async (tx) => {
      const row = await loadConversationForViewer(tx, {
        viewerId: empty.recipient.id,
        conversationId: empty.id,
        forUpdate: true,
      });
      if (row === null) {
        throw new Error('The recipient cannot see the request.');
      }
      await applyDecline(tx, row, now);
    });
    expect(await lastReadOf(empty.id, empty.recipient.id)).toBeNull();
    expect((await statusOf(empty.id))?.status).toBe('declined');
  });
});
