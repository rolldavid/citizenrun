import { blocks, conversationMembers, conversations, messages } from '@citizenrun/db';
import {
  captureOsEvents,
  insertConversation,
  insertMessage,
  insertUser,
  userOfEvent,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth } from '../../testing/request.ts';
import { applyBlockToConversations } from './block.ts';

// L-block-conversations: a block deletes the pair's pending request and keeps every other
// conversation, hidden by the visibility rule; a block and an unblock send `unread` to both (E-11).
const MINUTE_MS = 60_000;

let testApp: TestApp;
let capture: OsEventCapture | null = null;

beforeEach(async () => {
  testApp = await createTestApp();
});

afterEach(async () => {
  const stopping = capture;
  capture = null;
  await stopping?.stop();
});

async function startCapture(): Promise<OsEventCapture> {
  const started = await captureOsEvents(testApp.deps.db);
  capture = started;
  return started;
}

type Signed = { id: string; auth: TestAuth };

async function member(): Promise<Signed> {
  const row = await insertUser(testApp.deps.db, { onboardingStep: 'done' });
  return { id: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

function ago(minutes: number): Date {
  return new Date(testApp.deps.clock.now().getTime() - minutes * MINUTE_MS);
}

/** The blocker's block row and the conversation effect, in one transaction as E-USR-07 runs them. */
async function block(blockerId: string, blockedId: string): Promise<void> {
  await testApp.deps.db.transaction(async (tx) => {
    await tx.insert(blocks).values({ blockerId, blockedId, createdAt: testApp.deps.clock.now() });
    await applyBlockToConversations(tx, { blockerId, blockedId, kind: 'block' });
  });
}

async function conversationRow(id: string) {
  const [row] = await testApp.deps.db.select().from(conversations).where(eq(conversations.id, id));
  return row;
}

async function messageIds(conversationId: string): Promise<string[]> {
  const rows = await testApp.deps.db
    .select({ id: messages.id })
    .from(messages)
    .where(eq(messages.conversationId, conversationId));
  return rows.map((row) => row.id);
}

async function memberIds(conversationId: string): Promise<string[]> {
  const rows = await testApp.deps.db
    .select({ userId: conversationMembers.userId })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  return rows.map((row) => row.userId);
}

async function threadStatus(conversationId: string, viewer: Signed): Promise<number> {
  const response = await testApp.request.get(`/v1/conversations/${conversationId}`, {
    auth: viewer.auth,
  });
  return response.status;
}

/** The `unread` events and every other event the capture holds, after a flush. */
async function eventsAfterFlush(started: OsEventCapture) {
  await started.flush();
  return started.events.map((event) => ({ u: userOfEvent(event), t: event.t }));
}

describe('applyBlockToConversations', () => {
  it("a block deletes the pair's pending request with its messages", async () => {
    // Either side the requester, and either side the blocker.
    for (const requesterBlocks of [true, false]) {
      const requester = await member();
      const recipient = await member();
      const request = await insertConversation(testApp.deps.db, {
        users: [requester.id, recipient.id],
        status: 'request',
        requestedBy: requester.id,
      });
      await insertMessage(testApp.deps.db, {
        conversationId: request.id,
        senderId: requester.id,
        createdAt: ago(5),
      });
      expect(await messageIds(request.id)).toHaveLength(1);
      if (requesterBlocks) {
        await block(requester.id, recipient.id);
      } else {
        await block(recipient.id, requester.id);
      }
      expect(await conversationRow(request.id)).toBeUndefined();
      expect(await messageIds(request.id)).toEqual([]);
      expect(await memberIds(request.id)).toEqual([]);
    }
  });

  it('a block keeps an active conversation, hidden from both', async () => {
    const a = await member();
    const b = await member();
    const active = await insertConversation(testApp.deps.db, { users: [a.id, b.id] });
    const message = await insertMessage(testApp.deps.db, {
      conversationId: active.id,
      senderId: b.id,
      createdAt: ago(5),
    });
    expect(await threadStatus(active.id, a)).toBe(200);
    expect(await threadStatus(active.id, b)).toBe(200);
    await block(a.id, b.id);
    expect((await conversationRow(active.id))?.status).toBe('active');
    expect(await messageIds(active.id)).toEqual([message.id]);
    expect((await memberIds(active.id)).sort()).toEqual([a.id, b.id].sort());
    expect(await threadStatus(active.id, a)).toBe(404);
    expect(await threadStatus(active.id, b)).toBe(404);
  });

  it('a block keeps a declined conversation', async () => {
    const a = await member();
    const b = await member();
    const declined = await insertConversation(testApp.deps.db, {
      users: [a.id, b.id],
      status: 'declined',
      requestedBy: a.id,
      declinedAt: ago(60),
    });
    await insertMessage(testApp.deps.db, {
      conversationId: declined.id,
      senderId: a.id,
      createdAt: ago(90),
    });
    await block(b.id, a.id);
    expect((await conversationRow(declined.id))?.status).toBe('declined');
    expect(await messageIds(declined.id)).toHaveLength(1);
  });

  it('a block sends unread to both, and tells both to read rooms again', async () => {
    const a = await member();
    const b = await member();
    const started = await startCapture();
    // With no conversation at all, both badges still refresh.
    await block(a.id, b.id);
    expect(await eventsAfterFlush(started)).toEqual([
      { u: a.id, t: 'unread' },
      { u: b.id, t: 'unread' },
      { u: a.id, t: 'rooms_reset' },
      { u: b.id, t: 'rooms_reset' },
    ]);
    expect(started.invalidPayloads).toEqual([]);
  });

  it('an unblock sends unread to both and changes no row', async () => {
    const a = await member();
    const b = await member();
    const active = await insertConversation(testApp.deps.db, { users: [a.id, b.id] });
    await insertMessage(testApp.deps.db, {
      conversationId: active.id,
      senderId: b.id,
      createdAt: ago(5),
    });
    await block(a.id, b.id);
    const before = await conversationRow(active.id);
    const started = await startCapture();
    await testApp.deps.db.transaction(async (tx) => {
      await tx.delete(blocks).where(eq(blocks.blockerId, a.id));
      await applyBlockToConversations(tx, { blockerId: a.id, blockedId: b.id, kind: 'unblock' });
    });
    expect(await eventsAfterFlush(started)).toEqual([
      { u: a.id, t: 'unread' },
      { u: b.id, t: 'unread' },
      { u: a.id, t: 'rooms_reset' },
      { u: b.id, t: 'rooms_reset' },
    ]);
    expect(await conversationRow(active.id)).toEqual(before);
    expect(await threadStatus(active.id, a)).toBe(200);
    expect(await threadStatus(active.id, b)).toBe(200);
  });

  it('an unblock keeps a pending request', async () => {
    const a = await member();
    const b = await member();
    const request = await insertConversation(testApp.deps.db, {
      users: [a.id, b.id],
      status: 'request',
      requestedBy: a.id,
    });
    await testApp.deps.db.transaction(async (tx) => {
      await applyBlockToConversations(tx, { blockerId: b.id, blockedId: a.id, kind: 'unblock' });
    });
    expect((await conversationRow(request.id))?.status).toBe('request');
  });

  it('a request between two other users is untouched', async () => {
    const a = await member();
    const b = await member();
    const c = await member();
    const others = await insertConversation(testApp.deps.db, {
      users: [b.id, c.id],
      status: 'request',
      requestedBy: b.id,
    });
    const withA = await insertConversation(testApp.deps.db, {
      users: [a.id, c.id],
      status: 'request',
      requestedBy: c.id,
    });
    const started = await startCapture();
    await block(a.id, b.id);
    expect((await conversationRow(others.id))?.status).toBe('request');
    expect((await conversationRow(withA.id))?.status).toBe('request');
    // Only the pair's badges refresh.
    expect(new Set((await eventsAfterFlush(started)).map((event) => event.u))).toEqual(
      new Set([a.id, b.id]),
    );
  });

  it('a rolled-back block sends nothing', async () => {
    const a = await member();
    const b = await member();
    const request = await insertConversation(testApp.deps.db, {
      users: [b.id, a.id],
      status: 'request',
      requestedBy: b.id,
    });
    const started = await startCapture();
    await expect(
      testApp.deps.db.transaction(async (tx) => {
        await applyBlockToConversations(tx, { blockerId: a.id, blockedId: b.id, kind: 'block' });
        throw new Error('Fixture rollback');
      }),
    ).rejects.toThrow('Fixture rollback');
    expect(await eventsAfterFlush(started)).toEqual([]);
    expect((await conversationRow(request.id))?.status).toBe('request');
  });
});
