import { messages, uploads } from '@citizenrun/db';
import type { UserRow } from '@citizenrun/db';
import {
  captureOsEvents,
  idAt,
  insertConversation,
  insertFollow,
  insertMessage,
  insertUpload,
  insertUser,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import { ApiError, newId } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Viewer } from '../../middleware/session.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { ConcurrentRepeatError, runSendCore, sendMessage } from './send.ts';
import type { NormalisedMessage, SendPlan } from './send.ts';
import { startConversation } from './start.ts';

// The send core of E-MSG-02 and E-MSG-05 inside one transaction (D-234).
const ACTIVE: SendPlan = { resulting: 'active', created: false, stateChange: null };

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

function messageId(): string {
  return idAt(testApp.deps.clock.now());
}

async function activePair() {
  const { db } = testApp.deps;
  const sender = await insertUser(db);
  const other = await insertUser(db);
  const conversation = await insertConversation(db, { users: [sender.id, other.id] });
  capture.clear();
  return { sender, other, conversationId: conversation.id };
}

async function messagesIn(conversationId: string) {
  return testApp.deps.db
    .select({ id: messages.id })
    .from(messages)
    .where(eq(messages.conversationId, conversationId));
}

async function core(
  args: { sender: UserRow; otherId: string; conversationId: string },
  message: NormalisedMessage,
) {
  return testApp.deps.db.transaction((tx) =>
    runSendCore(tx, testApp.deps, {
      viewer: viewerOf(args.sender),
      conversationId: args.conversationId,
      otherId: args.otherId,
      plan: ACTIVE,
      message,
      kinds: [],
      now: testApp.deps.clock.now(),
    }),
  );
}

describe('a file between two people', () => {
  it('asks no switch once its transaction is open, for that would take a second connection', async () => {
    const { sender, other, conversationId } = await activePair();
    const stranger = await insertUser(testApp.deps.db, { dmPolicy: 'everyone' });
    // Who takes messages of somebody they follow gets a chat, not a request.
    await insertFollow(testApp.deps.db, {
      followerId: stranger.id,
      targetType: 'user',
      targetId: other.id,
    });
    const beside: unknown[] = [];
    let open = 0;
    const db = new Proxy(testApp.deps.db, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if (typeof value !== 'function') {
          return value;
        }
        return async (...args: unknown[]): Promise<unknown> => {
          if (key !== 'transaction') {
            if (open > 0) {
              beside.push(key);
            }
            return Reflect.apply(value, target, args) as unknown;
          }
          // What was remembered of the switches is too old by now.
          testApp.deps.clock.set(new Date(testApp.deps.clock.now().getTime() + 31_000));
          open += 1;
          try {
            return await (Reflect.apply(value, target, args) as Promise<unknown>);
          } finally {
            open -= 1;
          }
        };
      },
    });
    const deps = { ...testApp.deps, db };
    const file = async () => ({
      id: messageId(),
      attachmentUploadId: (
        await insertUpload(testApp.deps.db, {
          userId: sender.id,
          purpose: 'chat',
          kind: 'file',
          contentType: 'application/pdf',
          declaredBytes: 40,
        })
      ).id,
      fileName: 'Notes.pdf',
    });
    await testApp.deps.db.execute(
      sql`update app_flags set enabled = true where key = 'room_files_open'`,
    );
    const sent = await sendMessage(deps, viewerOf(sender), conversationId, await file());
    expect(sent.message.attachment).toMatchObject({ name: 'Notes.pdf' });
    await expect(
      startConversation(deps, viewerOf(other), { userId: stranger.id, message: await file() }),
    ).rejects.toMatchObject({ code: 'upload_invalid' });
    expect(beside).toEqual([]);
  });
});

describe('runSendCore', () => {
  it('a send rolled back after the core leaves no message, no job and no event', async () => {
    const { sender, other, conversationId } = await activePair();
    const failure = new Error('fixture failure after the core');
    await expect(
      testApp.deps.db.transaction(async (tx) => {
        const result = await runSendCore(tx, testApp.deps, {
          viewer: viewerOf(sender),
          conversationId,
          otherId: other.id,
          plan: ACTIVE,
          message: { id: messageId(), body: 'Fixture hello', uploadKey: null, shared: null },
          kinds: [],
          now: testApp.deps.clock.now(),
        });
        expect(result).toEqual({ status: 'sent' });
        throw failure;
      }),
    ).rejects.toBe(failure);
    await capture.flush();
    expect(await messagesIn(conversationId)).toEqual([]);
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toEqual([]);
    expect(await queuedJobs(testApp.deps.db, 'media.process.image')).toEqual([]);
    expect(capture.events).toEqual([]);
  });

  it('the uploads row is consumed once', async () => {
    const { sender, other, conversationId } = await activePair();
    const upload = await insertUpload(testApp.deps.db, { userId: sender.id, purpose: 'message' });
    const args = { sender, otherId: other.id, conversationId };
    const first = messageId();
    expect(
      await core(args, { id: first, body: null, uploadKey: upload.key, shared: null }),
    ).toEqual({ status: 'processing' });
    const [consumed] = await testApp.deps.db
      .select({ consumedAt: uploads.consumedAt })
      .from(uploads)
      .where(eq(uploads.id, upload.id));
    expect(consumed?.consumedAt).toBeInstanceOf(Date);

    await capture.flush();
    capture.clear();
    const refused = await core(args, {
      id: messageId(),
      body: 'Fixture caption',
      uploadKey: upload.key,
      shared: null,
    }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).code).toBe('upload_invalid');
    await capture.flush();
    expect(capture.events).toEqual([]);
    expect((await messagesIn(conversationId)).map((row) => row.id)).toEqual([first]);
    const [after] = await testApp.deps.db
      .select({ consumedAt: uploads.consumedAt })
      .from(uploads)
      .where(eq(uploads.id, upload.id));
    expect(after?.consumedAt?.getTime()).toBe(consumed?.consumedAt?.getTime());
    expect(await queuedJobs(testApp.deps.db, 'media.process.image')).toHaveLength(1);
  });

  it('an existing id under the lock is a concurrent repeat', async () => {
    const { sender, other, conversationId } = await activePair();
    const existing = await insertMessage(testApp.deps.db, {
      conversationId,
      senderId: sender.id,
      body: 'Fixture first',
    });
    const upload = await insertUpload(testApp.deps.db, { userId: sender.id, purpose: 'message' });
    capture.clear();
    const refused = await core(
      { sender, otherId: other.id, conversationId },
      { id: existing.id, body: null, uploadKey: upload.key, shared: null },
    ).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ConcurrentRepeatError);
    await capture.flush();
    expect(capture.events).toEqual([]);
    expect((await messagesIn(conversationId)).map((row) => row.id)).toEqual([existing.id]);
    const [row] = await testApp.deps.db
      .select({ consumedAt: uploads.consumedAt })
      .from(uploads)
      .where(eq(uploads.id, upload.id));
    expect(row?.consumedAt).toBeNull();
    expect(await queuedJobs(testApp.deps.db, 'media.process.image')).toEqual([]);
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toEqual([]);
  });

  it('a sent message in an active conversation emits E-01 and queues one push', async () => {
    const { sender, other, conversationId } = await activePair();
    const id = messageId();
    await core(
      { sender, otherId: other.id, conversationId },
      { id, body: 'Fixture hello', uploadKey: null, shared: null },
    );
    await capture.flush();
    expect(capture.events).toEqual([
      { u: sender.id, t: 'message', c: conversationId, m: id },
      { u: sender.id, t: 'unread' },
      { u: other.id, t: 'message', c: conversationId, m: id },
      { u: other.id, t: 'unread' },
    ]);
    expect((await queuedJobs(testApp.deps.db, 'notify.push')).map((job) => job.data)).toEqual([
      { kind: 'message', messageId: id, recipientId: other.id, sessionIds: null },
    ]);
  });
});
