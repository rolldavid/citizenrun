import type { UserSummary } from '@citizenrun/shared';
import type { ConversationView } from '@citizenrun/shared/api';
import { describe, expect, it } from 'vitest';

import { fixtureFeedPerson } from '@/lib/optimistic-feed.fixtures';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixturePost, fixtureUser } from '@/lib/view-models/__fixtures__/social';

import type { ConversationPage } from '../data/use-conversations';

import { chatOf } from './chat-paths';
import {
  chatEntries,
  conversationEntries,
  inboxRouteInputFor,
  pagedStatus,
  sharingRef,
  userEntryFor,
} from './inbox.build';

const CONVERSATION = '01890000-0000-7000-8000-000000003001';
const OTHER = '01890000-0000-7000-8000-000000003002';

function id(n: number): string {
  return `01890000-0000-7000-8000-${String(3100 + n).padStart(12, '0')}`;
}

function user(n: number): UserSummary {
  return fixtureUser({ id: id(n), handle: `test_user_${String(n)}`, avatar: null });
}

function conversation(
  n: number,
  other: UserSummary,
  state: ConversationView['state'] = 'active',
): ConversationPage['items'][number] {
  return {
    id: id(200 + n),
    other,
    state,
    muted: false,
    unread: false,
    lastReadId: null,
    otherLastReadId: null,
    canSend: true,
    requestMessagesLeft: state === 'request_outgoing' ? 2 : null,
    linksClickable: state === 'active',
    unverifiedCandidate: false,
    lastMessage: null,
    createdAt: '2026-11-16T12:00:00.000Z',
  };
}

function page(
  items: ConversationPage['items'],
  nextCursor: string | null = null,
): ConversationPage {
  return { items, nextCursor };
}

describe('inboxRouteInputFor', () => {
  it('route input', () => {
    expect(inboxRouteInputFor('/chats', {}, 'requests')).toEqual({
      box: 'inbox',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
    expect(inboxRouteInputFor('/chats/requests', {}, 'inbox')).toEqual({
      box: 'requests',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
    expect(inboxRouteInputFor(`/chats/dm/${CONVERSATION}`, {}, 'requests')).toEqual({
      box: 'requests',
      selectedId: CONVERSATION,
      selectedKind: 'dm',
      share: false,
    });
    expect(inboxRouteInputFor(`/chats/dm/to-${OTHER}`, {}, 'inbox')).toEqual({
      box: 'inbox',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
    expect(inboxRouteInputFor('/chats/requests/', {}, 'inbox')).toEqual({
      box: 'requests',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
    expect(inboxRouteInputFor('/chats/', {}, 'requests').box).toBe('inbox');
    expect(
      inboxRouteInputFor('/chats/dm/0189ABCD-0000-7000-8000-00000000300A', {}, 'inbox'),
    ).toEqual({
      box: 'inbox',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
  });

  it('a room is opened beside the chats, never beside the requests', () => {
    for (const kind of ['group', 'discussion'] as const) {
      expect(inboxRouteInputFor(`/chats/${kind}/${CONVERSATION}`, {}, 'requests')).toEqual({
        box: 'inbox',
        selectedId: CONVERSATION,
        selectedKind: kind,
        share: false,
      });
    }
    expect(inboxRouteInputFor('/chats/group/zz', {}, 'inbox').selectedId).toBeNull();
  });

  it('reads share=1 only', () => {
    expect(inboxRouteInputFor('/chats', { share: '1' }, 'inbox').share).toBe(true);
    expect(inboxRouteInputFor('/chats', { share: ['1'] }, 'inbox').share).toBe(true);
    expect(inboxRouteInputFor('/chats', { share: ['0', '1'] }, 'inbox').share).toBe(false);
    expect(inboxRouteInputFor('/chats', { share: '0' }, 'inbox').share).toBe(false);
    expect(inboxRouteInputFor('/chats', {}, 'inbox').share).toBe(false);
    expect(inboxRouteInputFor('/chats', { share: [] }, 'inbox').share).toBe(false);
  });
});

describe('conversationEntries', () => {
  it('entries dedupe and link', () => {
    const a = conversation(1, user(1));
    const b = conversation(2, user(2));
    const entries = conversationEntries([page([a, b], 'next'), page([b])]);
    expect(entries.map((entry) => entry.conversation.id)).toEqual([a.id, b.id]);
    expect(entries[0]?.href).toBe(`/chats/dm/${a.id}`);
    expect(entries[1]?.conversation).toBe(b);
  });

  it('is empty with no pages', () => {
    expect(conversationEntries(undefined)).toEqual([]);
    expect(conversationEntries([])).toEqual([]);
  });
});

describe('chatEntries', () => {
  it('links each chat by its kind', () => {
    const threads = (['dm', 'group', 'discussion'] as const).map((kind, n) => ({
      kind,
      id: id(300 + n),
      title: 'Fixture',
      subtitle: null,
      photo: null,
      activityAt: '2026-11-16T12:00:00.000Z',
      preview: null,
      unread: false,
      muted: false,
      subject: null,
    }));
    const entries = chatEntries({
      threads,
      nextCursor: null,
      asOf: '2026-11-16T12:00:00.000Z',
      addedByFollowsAt: null,
      joinsOpen: true,
      refreshSeconds: 60,
    });
    expect(entries.map(({ href }) => href)).toEqual([
      `/chats/dm/${id(300)}`,
      `/chats/group/${id(301)}`,
      `/chats/discussion/${id(302)}`,
    ]);
    for (const [index, { href }] of entries.entries()) {
      expect(chatOf(href)).toEqual({ kind: threads[index]?.kind, id: threads[index]?.id });
    }
    expect(chatEntries(undefined)).toEqual([]);
  });
});

describe('pagedStatus', () => {
  const base = {
    isPending: false,
    hasNextPage: true,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
  };

  it('paged status', () => {
    expect(pagedStatus({ ...base, isPending: true })).toBe('loading');
    expect(pagedStatus({ ...base, isFetchingNextPage: true })).toBe('loadingMore');
    expect(pagedStatus({ ...base, isFetchingNextPage: true, isFetchNextPageError: true })).toBe(
      'loadingMore',
    );
    expect(pagedStatus({ ...base, isFetchNextPageError: true })).toBe('moreFailed');
    expect(pagedStatus({ ...base, hasNextPage: false })).toBe('end');
    expect(pagedStatus(base)).toBe('ready');
  });
});

describe('userEntryFor', () => {
  it('user href follows the account link rule', () => {
    const claimed = fixtureUser({
      claimedPerson: { id: id(50), slug: 'zz-fixture-person' },
    });
    expect(userEntryFor(claimed)).toEqual({
      user: claimed,
      href: '/c/zz-fixture-person',
      onToggleFollow: null,
    });
    const plain = user(1);
    expect(userEntryFor(plain)).toEqual({
      user: plain,
      href: '/u/test_user_1',
      onToggleFollow: null,
    });
  });
});

describe('sharingRef', () => {
  it('sharing ref', () => {
    const post = fixturePost();
    const office = fixtureOfficeSummary();
    const shared = user(1);
    const person = fixtureFeedPerson(1);
    expect(sharingRef({ type: 'post', post })).toEqual({ type: 'post', id: post.id });
    expect(sharingRef({ type: 'office', office })).toEqual({ type: 'office', id: office.id });
    expect(sharingRef({ type: 'person', person })).toEqual({ type: 'person', id: person.id });
    expect(sharingRef({ type: 'user', user: shared })).toEqual({ type: 'user', id: shared.id });
  });

  it('answers null for nothing or nothing left', () => {
    expect(sharingRef(null)).toBeNull();
    expect(sharingRef({ type: 'post', post: null })).toBeNull();
    expect(sharingRef({ type: 'office', office: null })).toBeNull();
    expect(sharingRef({ type: 'person', person: null })).toBeNull();
    expect(sharingRef({ type: 'user', user: null })).toBeNull();
  });
});
