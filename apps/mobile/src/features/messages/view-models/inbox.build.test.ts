import type { ConversationLookup, ConversationView, UserSummary } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { fixtureFeedPerson } from '@/lib/optimistic-feed.fixtures';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixturePost, fixtureUser } from '@/lib/view-models/__fixtures__/social';

import type { ConversationPage } from '../data/use-conversations';

import { chatOf } from './chat-paths';
import {
  PICKER_QUERY_MAX,
  RECENT_MAX,
  chatEntries,
  conversationEntries,
  inboxRouteInputFor,
  normalizePickerQuery,
  pagedStatus,
  pickOutcome,
  pickerResults,
  pickerStatus,
  recentRecipients,
  sharingRef,
  userEntryFor,
} from './inbox.build';

const VIEWER = '01890000-0000-7000-8000-000000003000';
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
): ConversationView {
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

function page(items: ConversationView[], nextCursor: string | null = null): ConversationPage {
  return { items, nextCursor };
}

describe('inboxRouteInputFor', () => {
  it('route input', () => {
    expect(inboxRouteInputFor('/messages', {}, 'requests')).toEqual({
      box: 'inbox',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
    expect(inboxRouteInputFor('/messages/requests', {}, 'inbox')).toEqual({
      box: 'requests',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
    expect(inboxRouteInputFor(`/messages/${CONVERSATION}`, {}, 'requests')).toEqual({
      box: 'requests',
      selectedId: CONVERSATION,
      selectedKind: 'dm',
      share: false,
    });
    expect(inboxRouteInputFor(`/messages/to-${OTHER}`, {}, 'inbox')).toEqual({
      box: 'inbox',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
    expect(inboxRouteInputFor('/messages/requests/', {}, 'inbox')).toEqual({
      box: 'requests',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
    expect(inboxRouteInputFor('/messages/', {}, 'requests').box).toBe('inbox');
    expect(
      inboxRouteInputFor('/messages/0189ABCD-0000-7000-8000-00000000300A', {}, 'inbox'),
    ).toEqual({
      box: 'inbox',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
  });

  it('a room is opened beside the chats, never beside the requests', () => {
    for (const kind of ['group', 'discussion'] as const) {
      expect(inboxRouteInputFor(`/messages/${kind}/${CONVERSATION}`, {}, 'requests')).toEqual({
        box: 'inbox',
        selectedId: CONVERSATION,
        selectedKind: kind,
        share: false,
      });
    }
    expect(inboxRouteInputFor('/messages/group/zz', {}, 'inbox').selectedId).toBeNull();
  });

  it('reads share=1 only', () => {
    expect(inboxRouteInputFor('/messages', { share: '1' }, 'inbox').share).toBe(true);
    expect(inboxRouteInputFor('/messages', { share: ['1'] }, 'inbox').share).toBe(true);
    expect(inboxRouteInputFor('/messages', { share: ['0', '1'] }, 'inbox').share).toBe(false);
    expect(inboxRouteInputFor('/messages', { share: '0' }, 'inbox').share).toBe(false);
    expect(inboxRouteInputFor('/messages', {}, 'inbox').share).toBe(false);
    expect(inboxRouteInputFor('/messages', { share: [] }, 'inbox').share).toBe(false);
  });
});

describe('conversationEntries', () => {
  it('entries dedupe and link', () => {
    const a = conversation(1, user(1));
    const b = conversation(2, user(2));
    const entries = conversationEntries([page([a, b], 'next'), page([b])]);
    expect(entries.map((entry) => entry.conversation.id)).toEqual([a.id, b.id]);
    expect(entries[0]?.href).toBe(`/messages/${a.id}`);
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
      refreshSeconds: 60,
    });
    expect(entries.map(({ href }) => href)).toEqual([
      `/messages/${id(300)}`,
      `/messages/group/${id(301)}`,
      `/messages/discussion/${id(302)}`,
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

describe('recentRecipients', () => {
  it('recent is the newest 10 active', () => {
    const items: ConversationView[] = [];
    for (let n = 1; n <= 14; n += 1) {
      const state = n % 3 === 0 ? 'request_outgoing' : 'active';
      items.push(conversation(n, user(n), state));
    }
    // A repeated other: the same user again in a later active conversation.
    items.splice(4, 0, conversation(40, user(1)));
    const recent = recentRecipients(
      [page(items.slice(0, 7), 'next'), page(items.slice(7))],
      VIEWER,
    );
    const active = items.filter((item) => item.state === 'active').slice(0, RECENT_MAX);
    const expected = [...new Set(active.map((item) => item.other.id))];
    expect(recent.map((entry) => entry.user.id)).toEqual(expected);
    expect(expected).toHaveLength(RECENT_MAX - 1);
    expect(recent.some((entry) => entry.user.id === user(3).id)).toBe(false);
    expect(recent[0]?.href).toBe('/u/test_user_1');
  });

  it('drops the viewer and answers nothing with no pages', () => {
    const self = fixtureUser({ id: VIEWER, avatar: null });
    expect(recentRecipients([page([conversation(1, self)])], VIEWER)).toEqual([]);
    expect(recentRecipients(undefined, VIEWER)).toEqual([]);
  });
});

describe('pickerResults', () => {
  it('results drop the viewer', () => {
    const self = fixtureUser({ id: VIEWER, avatar: null });
    const results = pickerResults([user(1), self, user(2)], VIEWER);
    expect(results.map((entry) => entry.user.id)).toEqual([user(1).id, user(2).id]);
    expect(results[1]).toEqual({ user: user(2), href: '/u/test_user_2', onToggleFollow: null });
  });
});

describe('normalizePickerQuery', () => {
  it('query normalising', () => {
    expect(normalizePickerQuery('  @da ')).toBe('da');
    expect(normalizePickerQuery('@d')).toBeNull();
    expect(normalizePickerQuery('d')).toBeNull();
    expect(normalizePickerQuery('')).toBeNull();
    expect(normalizePickerQuery('@ ')).toBeNull();
    expect(normalizePickerQuery('@@da')).toBe('@da');
    expect(normalizePickerQuery('a'.repeat(250))).toBe('a'.repeat(PICKER_QUERY_MAX));
    expect(normalizePickerQuery('👍👍')).toBe('👍👍');
    expect(normalizePickerQuery('👍')).toBeNull();
  });
});

describe('pickerStatus', () => {
  it('picker status', () => {
    expect(pickerStatus(null, 'ready', 3)).toBe('idle');
    expect(pickerStatus(null, 'loading', 0)).toBe('idle');
    expect(pickerStatus('da', 'loading', 0)).toBe('loading');
    expect(pickerStatus('da', 'error', 0)).toBe('idle');
    expect(pickerStatus('da', 'ready', 0)).toBe('empty');
    expect(pickerStatus('da', 'ready', 2)).toBe('ready');
    expect(pickerStatus('da', 'idle', 0)).toBe('idle');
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

describe('pickOutcome', () => {
  it('pick outcome', () => {
    const existing = conversation(1, user(1));
    const found: ConversationLookup = { conversation: existing, startMode: null };
    expect(pickOutcome(found, user(1).id)).toEqual({
      kind: 'open',
      href: `/messages/${existing.id}`,
      target: { conversationId: existing.id },
    });
    for (const startMode of ['active', 'request'] as const) {
      expect(pickOutcome({ conversation: null, startMode }, OTHER)).toEqual({
        kind: 'open',
        href: `/messages/to-${OTHER}`,
        target: { userId: OTHER },
      });
    }
    expect(pickOutcome({ conversation: null, startMode: 'not_allowed' }, OTHER)).toEqual({
      kind: 'refuse',
      code: 'messages_not_allowed',
    });
    expect(pickOutcome({ conversation: null, startMode: null }, OTHER)).toEqual({
      kind: 'refuse',
      code: 'not_found',
    });
  });
});
