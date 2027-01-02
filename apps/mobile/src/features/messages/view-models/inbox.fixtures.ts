import type { UserSummary } from '@citizenrun/shared';

import { sealedFixtures } from '@/features/sealed/fixtures';
import type { Paged } from '@/lib/view-models/common.types';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import type { ChatThread, ChatsFilter } from '../data/chat-types';

import { chatPath } from './chat-paths';
import type { ChatEntry, InboxReady, InboxViewModel, InvitationsViewModel } from './inbox.types';

// Invented conversations for the inbox: the accounts dana.okafor,
// carol.wynn, test_jo, test_river, test_rivera and test_longname, and the fixture office in the state ZZ. No real
// person or official appears. Avatars are null, so the rows draw initials discs.

function fixtureId(n: number): string {
  return `01890000-0000-7000-8000-${String(2600 + n).padStart(12, '0')}`;
}

function person(n: number, handle: string, name: string | null): UserSummary {
  return fixtureUser({ id: fixtureId(n), handle, name, avatar: null });
}

const RIVERA = person(9, 'test_rivera', 'Rivera Fixture');

const LONG_NAME = 'Maximiliana Featherstonehaugh-Montgomery Abernathy Wellingsy'; // 60 characters
/** 140 code points. */
const LONG_PREVIEW = 'Fixture message with a long line of words that wraps across the row. '
  .repeat(3)
  .slice(0, 140);

type Subject = NonNullable<ChatThread['subject']>;

function subject(n: number, kind: Subject['kind'], name: string, type: string | null): Subject {
  return {
    kind,
    id: fixtureId(400 + n),
    slug: `zz-fixture-${String(n)}`,
    name,
    place: 'Cedar Bend',
    photo: null,
    photoCredit: null,
    standing: 'current',
    officeTypeId: type,
  };
}

function chat(
  n: number,
  kind: ChatThread['kind'],
  title: string,
  activityAt: string,
  fields: Partial<ChatThread> = {},
): ChatEntry {
  const id = fixtureId(200 + n);
  return {
    thread: {
      kind,
      id,
      title,
      subtitle: kind === 'discussion' ? 'Cedar Bend' : null,
      photo: null,
      activityAt,
      preview: null,
      unread: false,
      muted: false,
      subject: null,
      personId: kind === 'dm' ? fixtureId(300 + n) : null,
      ...fields,
    },
    href: chatPath(kind, id),
  };
}

function said(
  text: string | null,
  author: string | null = null,
  more: Partial<NonNullable<ChatThread['preview']>> = {},
): ChatThread['preview'] {
  return { author, own: false, text, attachment: null, shared: false, ...more };
}

/** The open discussion of an office, two people, two groups and two more discussions. */
const CHAT_ROWS: readonly ChatEntry[] = [
  chat(1, 'discussion', 'School Board, District 3', '2026-11-16T16:42:00.000Z', {
    preview: said('Is there an agenda yet?', 'Lee'),
    subject: subject(1, 'office', 'School Board, District 3', 'school-board'),
  }),
  chat(2, 'dm', 'Dana Okafor', '2026-11-16T16:12:00.000Z', {
    unread: true,
    preview: said('Are you still thinking about the water board seat? I can help with signatures.'),
  }),
  chat(3, 'group', 'Neighbors for Cedar Bend', '2026-11-16T14:30:00.000Z', {
    unread: true,
    preview: said('I can bring copies.', 'Jo'),
  }),
  chat(4, 'dm', 'Carol Wynn', '2026-11-16T13:40:00.000Z', {
    muted: true,
    preview: said('Thanks, I will read the filing guide tonight.', null, { own: true }),
  }),
  chat(5, 'discussion', 'Lee Fixture', '2026-11-15T18:05:00.000Z', {
    subtitle: 'Officeholder',
    subject: subject(5, 'person', 'Lee Fixture', 'city-council'),
  }),
  chat(6, 'group', 'Library petition', '2026-11-13T13:30:00.000Z', {
    preview: said(null, 'Sam', { attachment: 'file' }),
  }),
  chat(7, 'discussion', 'City Council, Ward 2', '2026-11-02T13:30:00.000Z', {
    subtitle: null,
    subject: subject(7, 'office', 'City Council, Ward 2', null),
  }),
];

/** Two people who have written for the first time: one's words are kept from sight. */
const ASKING_ROWS: readonly ChatEntry[] = [
  chat(11, 'dm', 'Asha Fixture', '2026-11-16T14:20:00.000Z', {
    unread: true,
    preview: said('Hello, are you the one running for the school board here?'),
  }),
  { ...chat(12, 'dm', 'Ben Fixture', '2026-11-14T10:00:00.000Z'), isHidden: true },
];

const LONG_CHATS: readonly ChatEntry[] = [
  chat(21, 'dm', LONG_NAME, '2026-11-16T16:00:00.000Z', {
    unread: true,
    muted: true,
    preview: said(LONG_PREVIEW),
  }),
  chat(22, 'group', `${LONG_NAME} and everyone near her`, '2026-11-15T16:00:00.000Z', {
    preview: said(LONG_PREVIEW, null, { own: true }),
  }),
  chat(23, 'discussion', LONG_TEXT.officeTitle, '2026-11-11T16:00:00.000Z', {
    subtitle: LONG_TEXT.placeName,
    preview: said(LONG_PREVIEW, LONG_NAME),
  }),
];

/** The chat with its name, its place and its words at their longest; what is null stays null. */
function longChat({ thread, href }: ChatEntry): ChatEntry {
  const { preview } = thread;
  return {
    href,
    thread: {
      ...thread,
      title: thread.kind === 'discussion' ? LONG_TEXT.officeTitle : LONG_TEXT.personName,
      subtitle: thread.subtitle === null ? null : LONG_TEXT.placeName,
      preview:
        preview === null ? null : { ...preview, text: preview.text === null ? null : LONG_PREVIEW },
    },
  };
}

function list<T>(items: readonly T[], status: Paged<T>['status']): Paged<T> {
  return { items, status, onEndReached: noop, onRetryMore: noop };
}

/** The inbox with these chats, where one kind is chosen with those of that kind. */
function inbox(
  rows: readonly ChatEntry[],
  filter: ChatsFilter = 'all',
  status: Paged<ChatEntry>['status'] = 'end',
): InboxReady['chats'] {
  const shown = filter === 'all' ? rows : rows.filter(({ thread }) => thread.kind === filter);
  return { filter, onFilter: noop, list: list(shown, status) };
}

const READY_DATA: InboxReady = {
  chats: inbox(CHAT_ROWS),
  askers: [],
  invitations: null,
  rooms: 'open',
  invited: 0,
  zone: 'America/New_York',
  selectedId: null,
  inboxHref: '/chats',
  exploreHref: '/explore',
  onRefresh: noop,
  toast: null,
};

const INVITED: InvitationsViewModel = {
  items: [
    {
      id: fixtureId(140),
      groupName: 'Neighbors for Cedar Bend',
      inviter: RIVERA,
      ...{ roomId: null, people: null, isFull: null },
      createdAt: '2026-11-16T16:20:00.000Z',
      expiresAt: '2026-12-16T16:20:00.000Z',
    },
    {
      id: fixtureId(141),
      groupName: 'Library hours',
      inviter: { ...RIVERA, name: null },
      ...{ roomId: null, people: null, isFull: null },
      createdAt: '2026-11-14T16:20:00.000Z',
      expiresAt: '2026-12-14T16:20:00.000Z',
    },
  ],
  status: 'ready',
  more: null,
  answering: null,
  onAccept: noop,
  onDecline: noop,
  onMore: noop,
  onRetry: noop,
  toast: null,
};

function ready(data: InboxReady, stale = false): InboxViewModel {
  return { status: 'ready', data, refreshing: false, stale };
}

export const inboxLoading: InboxViewModel = { status: 'loading' };

export const inboxReady: InboxViewModel = ready(READY_DATA);

export const inboxEmpty: InboxViewModel = ready({
  ...READY_DATA,
  chats: inbox([]),
});

export const inboxDms: InboxViewModel = ready({ ...READY_DATA, chats: inbox(CHAT_ROWS, 'dm') });

export const inboxGroupsEmpty: InboxViewModel = ready({ ...READY_DATA, chats: inbox([], 'group') });

export const inboxDiscussionsEmpty: InboxViewModel = ready({
  ...READY_DATA,
  chats: inbox([], 'discussion'),
});

// A kind that nothing is known of yet, and one whose list did not come.
export const inboxFilterLoading: InboxViewModel = ready({
  ...READY_DATA,
  chats: inbox([], 'group', 'loading'),
});

export const inboxFilterFailed: InboxViewModel = ready({
  ...READY_DATA,
  chats: inbox([], 'group', 'moreFailed'),
});

// An "I'll help" thread is an ordinary row: the viewer's fixed first message, no answer yet.
const HELP_ROW = chat(107, 'dm', RIVERA.name ?? RIVERA.handle, '2026-11-16T17:30:00.000Z', {
  preview: said("I'd like to help with your campaign", null, { own: true }),
});

export const inboxHelpThread: InboxViewModel = ready({
  ...READY_DATA,
  chats: inbox([HELP_ROW, ...CHAT_ROWS]),
});

export const inboxExpanded: InboxViewModel = ready({
  ...READY_DATA,
  selectedId: CHAT_ROWS[1]?.thread.id ?? null,
});

// Groups and discussions let nobody in yet, and there are none in the list.
const DMS_ALONE = CHAT_ROWS.filter(({ thread: { kind } }) => kind === 'dm');
export const inboxSoon: InboxViewModel = ready({
  ...READY_DATA,
  rooms: 'soon',
  chats: inbox(DMS_ALONE),
});
export const inboxSoonEmpty: InboxViewModel = ready({
  ...READY_DATA,
  rooms: 'soon',
  chats: inbox([]),
});
export const inboxSoonGroups: InboxViewModel = ready({
  ...READY_DATA,
  rooms: 'soon',
  chats: inbox([], 'group'),
});
export const inboxSoonDiscussions: InboxViewModel = ready({
  ...READY_DATA,
  rooms: 'soon',
  chats: inbox([], 'discussion'),
});
export const inboxJoinsPaused: InboxViewModel = ready({ ...READY_DATA, rooms: 'paused' });

export const inboxLongNames: InboxViewModel = ready({
  ...READY_DATA,
  chats: inbox(LONG_CHATS),
});

// inboxReady with every name, handle, preview and count at its longest.
export const inboxLongText: InboxViewModel = ready({
  ...READY_DATA,
  chats: inbox(CHAT_ROWS.map(longChat)),
});

export const inboxError: InboxViewModel = { status: 'error', code: 'internal', onRetry: noop };

export const inboxOffline: InboxViewModel = { status: 'offline', onRetry: noop };

export const inboxStale: InboxViewModel = ready(READY_DATA, true);

// Somebody new stands in the list like everybody else.
export const inboxAsked: InboxViewModel = ready({
  ...READY_DATA,
  chats: inbox(
    [...CHAT_ROWS, ...ASKING_ROWS].sort((a, b) =>
      a.thread.activityAt < b.thread.activityAt ? 1 : -1,
    ),
  ),
});

const INVITED_DATA: InboxReady = { ...READY_DATA, invited: 2, invitations: INVITED };

export const inboxInvited: InboxViewModel = ready(INVITED_DATA);

export const inboxInvitedAnswering: InboxViewModel = ready({
  ...INVITED_DATA,
  chats: inbox([], 'group'),
  invitations: { ...INVITED, more: 'idle', answering: { id: fixtureId(140), way: 'accept' } },
});

export const inboxInvitedLoading: InboxViewModel = ready({
  ...INVITED_DATA,
  invitations: { ...INVITED, items: [], status: 'loading' },
});

export const inboxInvitedFailed: InboxViewModel = ready({
  ...INVITED_DATA,
  invitations: { ...INVITED, items: [], status: 'failed' },
});

// inboxInvited with every name and preview at its longest.
export const inboxInvitedLongText: InboxViewModel = ready({
  ...INVITED_DATA,
  chats: inbox(CHAT_ROWS.map(longChat)),
  invitations: {
    ...INVITED,
    items: INVITED.items.map((item) => ({
      ...item,
      groupName: LONG_TEXT.officeTitle,
      inviter: { ...item.inviter, name: LONG_TEXT.personName },
    })),
  },
});

function withSeal(seal: InboxReady['seal']): InboxViewModel {
  return ready(seal === undefined ? READY_DATA : { ...READY_DATA, seal });
}
export const inboxSealSync = withSeal(sealedFixtures.over.sync);
export const inboxSealAsks = withSeal(sealedFixtures.over.asks);
export const inboxSealAsksBusy = withSeal(sealedFixtures.over.asksBusy);
export const inboxSealAsksFailed = withSeal(sealedFixtures.over.asksFailed);
export const inboxSealAsksTwice = withSeal(sealedFixtures.over.asksTwice);
export const inboxSealAsksRefused = withSeal(sealedFixtures.over.asksRefused);
export const inboxSealAsksRefusedFailed = withSeal(sealedFixtures.over.asksRefusedFailed);
export const inboxSealAdded = withSeal(sealedFixtures.over.added);
export const inboxSealAddedPhone = withSeal(sealedFixtures.over.addedPhone);
export const inboxSealAddedRemoving = withSeal(sealedFixtures.over.addedRemoving);
export const inboxSealAddedRemoved = withSeal(sealedFixtures.over.addedRemoved);
export const inboxSealAddedLeaving = withSeal(sealedFixtures.over.addedLeaving);
export const inboxSealAddedLeavingHour = withSeal(sealedFixtures.over.addedLeavingHour);
export const inboxSealAddedLeavingNow = withSeal(sealedFixtures.over.addedLeavingNow);
export const inboxSealReplaced = withSeal(sealedFixtures.over.replaced);
export const inboxSealTwoLists = withSeal(sealedFixtures.over.twoLists);
export const inboxSealWasReplaced = withSeal(sealedFixtures.over.wasReplaced);
export const inboxSealArriving = withSeal(sealedFixtures.over.arriving);
export const inboxSealArrivingFirst = ready({
  ...READY_DATA,
  chats: inbox([], 'all'),
  seal: sealedFixtures.over.arriving,
});
export const inboxSealStartsOver = withSeal(sealedFixtures.over.startsOver);
export const inboxSealMissing = withSeal(sealedFixtures.over.missing);
export const inboxSealNotBackedUp = withSeal(sealedFixtures.over.notBackedUp);
export const inboxFresh = withSeal(sealedFixtures.asking(sealedFixtures.fresh.asked));
export const inboxFreshBusy = withSeal(sealedFixtures.asking(sealedFixtures.fresh.busy));
export const inboxFreshBroken = withSeal(sealedFixtures.asking(sealedFixtures.fresh.broken));
