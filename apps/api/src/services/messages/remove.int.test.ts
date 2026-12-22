import { messages } from '@citizenrun/db';
import type { UserRow } from '@citizenrun/db';
import {
  captureOsEvents,
  idAt,
  insertConversation,
  insertMessage,
  insertUser,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { OsEvent } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Viewer } from '../../middleware/session.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { removeOwnMessage } from './remove.ts';
import { sendMessage } from './send.ts';

// E-MSG-06 through the message-body module only (D-488), under the conversation row lock.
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

async function activePair() {
  const { db } = testApp.deps;
  const a = await insertUser(db);
  const b = await insertUser(db);
  const conversation = await insertConversation(db, { users: [a.id, b.id] });
  return { a, b, id: conversation.id };
}

async function stored(id: string) {
  const [row] = await testApp.deps.db
    .select({ mediaKey: messages.mediaKey, media: messages.media, deletedAt: messages.deletedAt })
    .from(messages)
    .where(eq(messages.id, id));
  return row;
}

describe('removeOwnMessage', () => {
  it('a removed photo keeps its media key for the purge', async () => {
    const { a, id } = await activePair();
    const photo = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: a.id,
      photo: true,
      createdAt: ago(MINUTE_MS),
    });
    const before = await stored(photo.id);
    expect(before?.mediaKey).not.toBeNull();
    expect(before?.media).not.toBeNull();
    await removeOwnMessage(testApp.deps, viewerOf(a), photo.id);
    const after = await stored(photo.id);
    expect(after?.deletedAt).toBeInstanceOf(Date);
    // The retention job clears them 14 days later (N28).
    expect(after?.mediaKey).toBe(before?.mediaKey);
    expect(after?.media).toEqual(before?.media);
  });

  it('a removal and a concurrent send on one conversation serialise', async () => {
    const { a, b, id } = await activePair();
    const old = await insertMessage(testApp.deps.db, {
      conversationId: id,
      senderId: a.id,
      createdAt: ago(MINUTE_MS),
    });
    await capture.flush();
    capture.clear();
    const newMessageId = idAt(testApp.deps.clock.now());
    const [, sent] = await Promise.all([
      removeOwnMessage(testApp.deps, viewerOf(a), old.id),
      sendMessage(testApp.deps, viewerOf(b), id, { id: newMessageId, body: 'Fixture concurrent' }),
    ]);
    await capture.flush();
    expect(sent.httpStatus).toBe(201);
    expect((await stored(old.id))?.deletedAt).toBeInstanceOf(Date);
    const removal: OsEvent[] = [
      { u: a.id, t: 'message', c: id, m: old.id },
      { u: b.id, t: 'message', c: id, m: old.id },
    ];
    const send: OsEvent[] = [
      { u: b.id, t: 'message', c: id, m: newMessageId },
      { u: b.id, t: 'unread' },
      { u: a.id, t: 'message', c: id, m: newMessageId },
      { u: a.id, t: 'unread' },
    ];
    // Each transaction's events arrive together, in commit order.
    expect([
      [...removal, ...send],
      [...send, ...removal],
    ]).toContainEqual(capture.events);
  });
});
