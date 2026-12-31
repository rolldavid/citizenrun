import type { UserSummary } from '@citizenrun/shared';
import type { ConversationView } from '@citizenrun/shared/api';
import { describe, expect, it } from 'vitest';

import { fixtureOfficeSummary, personSummaryParty } from '@/lib/view-models/__fixtures__/civic';
import { fixturePost, fixtureUser } from '@/lib/view-models/__fixtures__/social';

import type { ConversationPage } from '../data/use-conversations';

import { chatOf } from './chat-paths';
import {
  chatEntries,
  askingEntries,
  inboxRouteInputFor,
  pagedStatus,
  withAsking,
  withAskingNear,
  sharingRef,
  userEntryFor,
} from './inbox.build';
import type { ChatEntry } from './inbox.types';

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
    const none = { selectedId: null, selectedKind: null, share: false };
    // The page of requests of before is the list of chats.
    for (const path of ['/chats', '/chats/', '/chats/requests']) {
      expect(inboxRouteInputFor(path, {}), path).toEqual(none);
    }
    for (const kind of ['dm', 'group', 'discussion'] as const) {
      expect(inboxRouteInputFor(`/chats/${kind}/${CONVERSATION}`, {})).toEqual({
        selectedId: CONVERSATION,
        selectedKind: kind,
        share: false,
      });
    }
    for (const path of [
      `/chats/dm/to-${OTHER}`,
      '/chats/dm/0189ABCD-0000-7000-8000-00000000300A',
      '/chats/group/zz',
    ]) {
      expect(inboxRouteInputFor(path, {}), path).toEqual(none);
    }
  });

  it('reads share=1 only', () => {
    expect(inboxRouteInputFor('/chats', { share: '1' }).share).toBe(true);
    expect(inboxRouteInputFor('/chats', { share: ['1'] }).share).toBe(true);
    expect(inboxRouteInputFor('/chats', { share: ['0', '1'] }).share).toBe(false);
    expect(inboxRouteInputFor('/chats', { share: '0' }).share).toBe(false);
    expect(inboxRouteInputFor('/chats', {}).share).toBe(false);
    expect(inboxRouteInputFor('/chats', { share: [] }).share).toBe(false);
  });
});

describe('askingEntries', () => {
  type Last = NonNullable<ConversationView['lastMessage']>;
  const words: Last = {
    id: id(90),
    isOwn: false,
    kind: 'text',
    sharedType: null,
    preview: 'A fixture line.',
    hidden: false,
    removed: false,
    createdAt: '2026-11-16T12:00:00.000Z',
  };
  const rowOf = (last: Last | null, unread = true) =>
    askingEntries([page([{ ...conversation(1, user(1)), unread, lastMessage: last }])]).rows[0];

  it('each stands once, with its link, and who asks beside them', () => {
    const [a, b] = [conversation(1, user(1)), conversation(2, user(2))];
    const { rows, askers } = askingEntries([page([a, b], 'next'), page([b])]);
    expect(rows.map(({ thread }) => thread.id)).toEqual([a.id, b.id]);
    expect(rows[0]?.href).toBe(`/chats/dm/${a.id}`);
    expect(rows[1]?.thread.personId).toBe(b.other.id);
    expect(askers).toEqual([a.other, b.other]);
    expect(askingEntries(undefined)).toEqual({ rows: [], askers: [] });
  });

  it('is a row like that of every other chat, with the words and what is new', () => {
    const row = rowOf(words);
    expect(row?.thread).toMatchObject({
      kind: 'dm',
      unread: true,
      activityAt: words.createdAt,
      preview: { text: 'A fixture line.', own: false, attachment: null, shared: false },
    });
    expect(row?.isHidden).toBeUndefined();
    expect(rowOf(words, false)?.thread.unread).toBe(false);
    expect(rowOf(null)?.thread.preview).toBeNull();
    expect(rowOf({ ...words, kind: 'photo' })?.thread.preview?.attachment).toBe('photo');
    expect(rowOf({ ...words, kind: 'shared' })?.thread.preview?.shared).toBe(true);
  });

  it('gives no words of a message that was taken away, and marks one kept from sight', () => {
    const gone = rowOf({ ...words, kind: 'photo', hidden: true, removed: true });
    expect(gone?.thread.preview).toMatchObject({ text: null, attachment: null, shared: false });
    expect(gone?.isHidden).toBeUndefined();
    expect(rowOf({ ...words, hidden: true })?.isHidden).toBe(true);
  });
});

describe('withAsking', () => {
  const at = (n: number, hour: number): ChatEntry => ({
    thread: {
      kind: 'dm',
      id: id(n),
      title: 'Fixture',
      subtitle: null,
      photo: null,
      activityAt: `2026-11-16T${String(hour)}:00:00.000Z`,
      preview: null,
      unread: false,
      muted: false,
      subject: null,
      personId: id(n + 50),
    },
    href: `/chats/dm/${id(n)}`,
  });
  const idsOf = (rows: readonly ChatEntry[]) => rows.map(({ thread }) => thread.id);
  const chats = [at(1, 15), at(2, 12)];

  it('stands by when each last moved, and once where the person has just said yes', () => {
    expect(idsOf(withAsking(chats, [at(3, 14), at(2, 13), at(4, 11)], false))).toEqual(
      [1, 3, 2, 4].map(id),
    );
    expect(withAsking(chats, [], false)).toBe(chats);
  });

  const many = Array.from({ length: 25 }, (_, n) => at(100 + n, 23));
  const asks = (n: number, hour: number): ChatEntry => ({ ...at(n, hour), asks: true });

  it('stands on the first page, however long ago somebody asked', () => {
    const rows = idsOf(withAsking(many, [asks(3, 11), asks(4, 12)], true));
    expect(rows).toHaveLength(27);
    expect(rows.slice(17, 21)).toEqual([117, 4, 3, 118].map(id));
    // With the private texts in it the list is sorted once more, and nothing moves.
    expect(idsOf(withAskingNear(withAsking(many, [asks(3, 11), asks(4, 12)], true)))).toEqual(rows);
  });

  it('leaves half of the first page to the chats, and the rest who ask to their time', () => {
    const asking = Array.from({ length: 12 }, (_, n) => asks(200 + n, 22 - n));
    const rows = idsOf(withAsking(many, asking, true));
    expect(rows.slice(10, 20)).toEqual(asking.slice(0, 10).map(({ thread }) => thread.id));
    // Older than all that was read: they wait for the chats around them.
    expect(rows).toHaveLength(35);
    expect(idsOf(withAsking(many, asking, false))).toHaveLength(37);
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
      personId: null,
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
    const person = personSummaryParty;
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
