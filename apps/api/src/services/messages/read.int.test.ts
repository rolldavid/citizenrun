import {
  getTestDb,
  insertConversation,
  insertConversationMember,
  insertMessage,
  insertUser,
} from '@citizenrun/db/testing';
import type { UserRow } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { buildConversationViews, loadConversationForViewer } from './read.ts';

// The common conversation load and the ConversationView builder (E-MSG-01, E-MSG-03).
const MINUTE_MS = 60_000;
// Postgres's lock_not_available, raised when lock_timeout expires.
const LOCK_NOT_AVAILABLE = '55P03';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

function ago(minutes: number): Date {
  return new Date(testApp.deps.clock.now().getTime() - minutes * MINUTE_MS);
}

/** The Postgres error code anywhere in an error's cause chain. */
function pgCodeOf(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') {
      return code;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

/** From a second connection: lock the conversation row, waiting at most 200 ms. */
async function lockFromElsewhere(conversationId: string): Promise<string | null> {
  try {
    await getTestDb().transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '200ms'`);
      await tx.execute(
        sql`select id from conversations where id = ${conversationId}::uuid for update`,
      );
    });
    return null;
  } catch (error) {
    return pgCodeOf(error) ?? 'unknown';
  }
}

describe('loadConversationForViewer', () => {
  it('loadConversationForViewer locks only with forUpdate', async () => {
    const { db } = testApp.deps;
    const a = await insertUser(db);
    const b = await insertUser(db);
    const conversation = await insertConversation(db, { users: [a.id, b.id] });
    await db.transaction(async (tx) => {
      const row = await loadConversationForViewer(tx, {
        viewerId: a.id,
        conversationId: conversation.id,
        forUpdate: true,
      });
      expect(row?.id).toBe(conversation.id);
      expect(await lockFromElsewhere(conversation.id)).toBe(LOCK_NOT_AVAILABLE);
    });
    await db.transaction(async (tx) => {
      const row = await loadConversationForViewer(tx, {
        viewerId: a.id,
        conversationId: conversation.id,
        forUpdate: false,
      });
      expect(row?.id).toBe(conversation.id);
      expect(await lockFromElsewhere(conversation.id)).toBeNull();
    });
  });

  it('a non-member, a declined recipient and a hidden other member load nothing', async () => {
    const { db } = testApp.deps;
    const a = await insertUser(db);
    const b = await insertUser(db);
    const stranger = await insertUser(db);
    const declined = await insertConversation(db, {
      users: [a.id, b.id],
      status: 'declined',
      requestedBy: a.id,
      declinedAt: ago(1),
    });
    const load = (viewerId: string) =>
      loadConversationForViewer(db, { viewerId, conversationId: declined.id, forUpdate: false });
    expect((await load(a.id))?.status).toBe('declined');
    expect(await load(b.id)).toBeNull();
    expect(await load(stranger.id)).toBeNull();
  });
});

describe('buildConversationViews', () => {
  it('the view keys follow the V rows', async () => {
    const { db } = testApp.deps;
    const viewer = await insertUser(db);
    const peers: UserRow[] = [];
    for (let index = 0; index < 4; index += 1) {
      peers.push(await insertUser(db));
    }
    const [b, c, d, e] = peers.map((peer) => peer.id);
    if (b === undefined || c === undefined || d === undefined || e === undefined) {
      throw new Error('four peers');
    }
    // V-01: active, the last message from B, read by B up to the viewer's message.
    const v01 = await insertConversation(db, { users: [viewer.id, b], createdAt: ago(60) });
    const own = await insertMessage(db, {
      conversationId: v01.id,
      senderId: viewer.id,
      createdAt: ago(30),
    });
    const fromB = await insertMessage(db, {
      conversationId: v01.id,
      senderId: b,
      createdAt: ago(20),
    });
    await insertConversationMember(db, { conversationId: v01.id, userId: b, lastReadId: own.id });
    await insertConversationMember(db, {
      conversationId: v01.id,
      userId: viewer.id,
      lastReadId: own.id,
      muted: true,
    });
    // V-02: the viewer's pending request to C, one message sent.
    const v02 = await insertConversation(db, {
      users: [viewer.id, c],
      status: 'request',
      requestedBy: viewer.id,
      createdAt: ago(50),
    });
    const toC = await insertMessage(db, {
      conversationId: v02.id,
      senderId: viewer.id,
      createdAt: ago(19),
    });
    // V-03: D's request to the viewer, unread.
    const v03 = await insertConversation(db, {
      users: [d, viewer.id],
      status: 'request',
      requestedBy: d,
      createdAt: ago(40),
    });
    const fromD = await insertMessage(db, {
      conversationId: v03.id,
      senderId: d,
      createdAt: ago(18),
    });
    // V-04: the viewer's request that E declined, three messages sent.
    const v04 = await insertConversation(db, {
      users: [viewer.id, e],
      status: 'declined',
      requestedBy: viewer.id,
      declinedAt: ago(1),
      createdAt: ago(45),
    });
    let toE = own;
    for (let index = 0; index < 3; index += 1) {
      toE = await insertMessage(db, {
        conversationId: v04.id,
        senderId: viewer.id,
        createdAt: ago(17 - index),
      });
    }
    const rows = [];
    for (const conversation of [v01, v02, v03, v04]) {
      const row = await loadConversationForViewer(db, {
        viewerId: viewer.id,
        conversationId: conversation.id,
        forUpdate: false,
      });
      if (row === null) {
        throw new Error('a V-01 to V-04 row loads');
      }
      rows.push(row);
    }
    const views = await buildConversationViews(testApp.deps, { viewerId: viewer.id, rows });
    const text = (message: { id: string; body: string | null }, isOwn: boolean, at: Date) => ({
      id: message.id,
      isOwn,
      kind: 'text',
      sharedType: null,
      preview: message.body,
      hidden: false,
      removed: false,
      createdAt: at.toISOString(),
    });
    expect(views).toEqual([
      {
        id: v01.id,
        other: expect.objectContaining({ id: b }),
        state: 'active',
        muted: true,
        unread: true,
        lastReadId: own.id,
        otherLastReadId: own.id,
        canSend: true,
        requestMessagesLeft: null,
        linksClickable: true,
        unverifiedCandidate: false,
        lastMessage: text(fromB, false, ago(20)),
        createdAt: ago(60).toISOString(),
      },
      {
        id: v02.id,
        other: expect.objectContaining({ id: c }),
        state: 'request_outgoing',
        muted: false,
        unread: false,
        lastReadId: null,
        otherLastReadId: null,
        canSend: true,
        requestMessagesLeft: 2,
        linksClickable: false,
        unverifiedCandidate: false,
        lastMessage: text(toC, true, ago(19)),
        createdAt: ago(50).toISOString(),
      },
      {
        id: v03.id,
        other: expect.objectContaining({ id: d }),
        state: 'request_incoming',
        muted: false,
        unread: true,
        lastReadId: null,
        otherLastReadId: null,
        canSend: false,
        requestMessagesLeft: null,
        linksClickable: false,
        unverifiedCandidate: false,
        lastMessage: text(fromD, false, ago(18)),
        createdAt: ago(40).toISOString(),
      },
      {
        id: v04.id,
        other: expect.objectContaining({ id: e }),
        state: 'request_outgoing',
        muted: false,
        unread: false,
        lastReadId: null,
        otherLastReadId: null,
        canSend: false,
        requestMessagesLeft: 0,
        linksClickable: false,
        unverifiedCandidate: false,
        lastMessage: text(toE, true, ago(15)),
        createdAt: ago(45).toISOString(),
      },
    ]);
  });
});
