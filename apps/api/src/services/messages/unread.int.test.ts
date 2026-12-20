import {
  insertBlock,
  insertConversation,
  insertConversationMember,
  insertMessage,
  insertUser,
} from '@citizenrun/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { buildConversationViews, loadConversationRows } from './read.ts';
import { countUnreadMessages } from './unread.ts';

// L-unread-count: the badge and the views' `unread` flags never disagree.
const MINUTE_MS = 60_000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

function ago(minutes: number): Date {
  return new Date(testApp.deps.clock.now().getTime() - minutes * MINUTE_MS);
}

type Fixture = {
  status: 'active' | 'request' | 'declined';
  viewerRequested: boolean;
  lastFromViewer: boolean;
  read?: boolean;
  muted?: boolean;
  cleared?: 'before' | 'after';
  blocked?: boolean;
};

// Twelve conversations over every V row, with read, muted, cleared and blocked variants.
const FIXTURES: readonly Fixture[] = [
  { status: 'active', viewerRequested: true, lastFromViewer: false },
  { status: 'active', viewerRequested: false, lastFromViewer: false, muted: true },
  { status: 'active', viewerRequested: false, lastFromViewer: false, read: true },
  { status: 'active', viewerRequested: true, lastFromViewer: true },
  { status: 'active', viewerRequested: false, lastFromViewer: false, cleared: 'after' },
  { status: 'active', viewerRequested: false, lastFromViewer: false, cleared: 'before' },
  { status: 'active', viewerRequested: false, lastFromViewer: false, blocked: true },
  { status: 'request', viewerRequested: false, lastFromViewer: false },
  { status: 'request', viewerRequested: false, lastFromViewer: false, muted: true, read: true },
  { status: 'request', viewerRequested: true, lastFromViewer: true },
  { status: 'declined', viewerRequested: true, lastFromViewer: true },
  { status: 'declined', viewerRequested: false, lastFromViewer: false },
];

describe('countUnreadMessages', () => {
  it('the count and the view agree', async () => {
    const { db } = testApp.deps;
    const viewer = await insertUser(db);
    const ids: string[] = [];
    for (const fixture of FIXTURES) {
      const other = await insertUser(db);
      const requester = fixture.viewerRequested ? viewer.id : other.id;
      const conversation = await insertConversation(db, {
        users: [requester, requester === viewer.id ? other.id : viewer.id],
        status: fixture.status,
        requestedBy: requester,
        declinedAt: fixture.status === 'declined' ? ago(1) : null,
      });
      const last = await insertMessage(db, {
        conversationId: conversation.id,
        senderId: fixture.lastFromViewer ? viewer.id : other.id,
        createdAt: ago(10),
      });
      await insertConversationMember(db, {
        conversationId: conversation.id,
        userId: viewer.id,
        muted: fixture.muted ?? false,
        lastReadId: fixture.read === true ? last.id : null,
        clearedAt:
          fixture.cleared === 'after' ? ago(5) : fixture.cleared === 'before' ? ago(20) : null,
      });
      if (fixture.blocked === true) {
        await insertBlock(db, { blockerId: other.id, blockedId: viewer.id });
      }
      ids.push(conversation.id);
    }
    const rows = await loadConversationRows(db, { viewerId: viewer.id, ids });
    // The declined row where the viewer is the recipient (V-05) and the blocked one do not load.
    expect(rows).toHaveLength(FIXTURES.length - 2);
    const views = await buildConversationViews(testApp.deps, { viewerId: viewer.id, rows });
    const counts = await countUnreadMessages(db, viewer.id);
    const unreadActive = views.filter((view) => view.unread && view.state === 'active').length;
    const unreadRequests = views.filter(
      (view) => view.unread && view.state === 'request_incoming',
    ).length;
    expect(counts).toEqual({ messages: unreadActive, requests: unreadRequests });
    // Unread: the first two active rows, the one cleared before its message, and one request.
    expect(counts).toEqual({ messages: 3, requests: 1 });
    expect(views.filter((view) => view.state === 'request_outgoing' && view.unread)).toEqual([]);
  });
});
