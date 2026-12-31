import type { ConversationLastMessage, ConversationView, UserSummary } from '@citizenrun/shared';

import { sealedFixtures } from '@/features/sealed/fixtures';
import type { Paged } from '@/lib/view-models/common.types';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import type { ChatThread, ChatsFilter } from '../data/chat-types';

import { chatPath } from './chat-paths';
import type {
  ChatEntry,
  ConversationEntry,
  InboxReady,
  InboxViewModel,
  InvitationsViewModel,
} from './inbox.types';

// Invented conversations for the inbox and Requests: the accounts dana.okafor,
// carol.wynn, test_jo, test_river, test_rivera and test_longname, and the fixture office in the state ZZ. No real
// person or official appears. Avatars are null, so the rows draw initials discs.

function fixtureId(n: number): string {
  return `01890000-0000-7000-8000-${String(2600 + n).padStart(12, '0')}`;
}

function person(n: number, handle: string, name: string | null): UserSummary {
  return fixtureUser({ id: fixtureId(n), handle, name, avatar: null });
}

const ASHA = person(6, 'test_asha', 'Asha Fixture');
const BEN = person(7, 'test_ben', 'Ben Fixture');
const CLEO = person(8, 'test_cleo', null);
const RIVERA = person(9, 'test_rivera', 'Rivera Fixture');

const LONG_NAME = 'Maximiliana Featherstonehaugh-Montgomery Abernathy Wellingsy'; // 60 characters
/** 140 code points. */
const LONG_PREVIEW = 'Fixture message with a long line of words that wraps across the row. '
  .repeat(3)
  .slice(0, 140);

function lastMessage(
  n: number,
  createdAt: string,
  fields: Partial<ConversationLastMessage>,
): ConversationLastMessage {
  return {
    id: fixtureId(100 + n),
    isOwn: false,
    kind: 'text',
    sharedType: null,
    preview: null,
    hidden: false,
    removed: false,
    createdAt,
    ...fields,
  };
}

function conversation(
  n: number,
  other: UserSummary,
  fields: Partial<ConversationView> & { lastMessage: ConversationLastMessage | null },
): ConversationView {
  return {
    id: fixtureId(200 + n),
    other,
    state: 'active',
    muted: false,
    unread: false,
    lastReadId: null,
    otherLastReadId: null,
    canSend: true,
    requestMessagesLeft: null,
    linksClickable: true,
    unverifiedCandidate: false,
    createdAt: '2026-11-01T15:00:00.000Z',
    ...fields,
  };
}

function entry(item: ConversationView): ConversationEntry {
  return { conversation: item, href: `/chats/dm/${item.id}` };
}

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

const REQUEST_ROWS: readonly ConversationEntry[] = [
  entry(
    conversation(11, ASHA, {
      state: 'request_incoming',
      unread: true,
      canSend: false,
      linksClickable: false,
      lastMessage: lastMessage(11, '2026-11-16T14:20:00.000Z', {
        preview: 'Hello, are you the one running for the school board here?',
      }),
    }),
  ),
  entry(
    conversation(12, BEN, {
      state: 'request_incoming',
      canSend: false,
      linksClickable: false,
      lastMessage: lastMessage(12, '2026-11-14T10:00:00.000Z', { hidden: true }),
    }),
  ),
  entry(
    conversation(13, CLEO, {
      state: 'request_incoming',
      canSend: false,
      linksClickable: false,
      lastMessage: lastMessage(13, '2026-11-13T08:45:00.000Z', {
        preview: 'The meeting notes are at https://example.test/a if you want them.',
      }),
    }),
  ),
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

/** The row with its name, handle and preview at their longest; what is null in it stays null. */
function longRow({ conversation: item, href }: ConversationEntry): ConversationEntry {
  const { other, lastMessage: last } = item;
  return {
    href,
    conversation: {
      ...item,
      other: {
        ...other,
        name: other.name === null ? null : LONG_TEXT.personName,
        handle: LONG_TEXT.handle,
      },
      lastMessage:
        last === null ? null : { ...last, preview: last.preview === null ? null : LONG_PREVIEW },
    },
  };
}

const LONG_COUNTS: InboxReady['counts'] = {
  requests: LONG_NUMBERS.count,
  invitations: 0,
};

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
  box: 'inbox',
  chats: inbox(CHAT_ROWS),
  conversations: list([], 'end'),
  invitations: null,
  added: null,
  rooms: 'open',
  counts: { requests: 2, invitations: 0 },
  zone: 'America/New_York',
  dmsOpen: { enabled: true, message: null },
  selectedId: null,
  inboxHref: '/chats',
  requestsHref: '/chats/requests',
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
      createdAt: '2026-11-16T16:20:00.000Z',
      expiresAt: '2026-12-16T16:20:00.000Z',
    },
    {
      id: fixtureId(141),
      groupName: 'Library hours',
      inviter: { ...RIVERA, name: null },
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

const REQUESTS_DATA: InboxReady = {
  ...READY_DATA,
  box: 'requests',
  conversations: list(REQUEST_ROWS, 'end'),
  invitations: { ...INVITED, items: [] },
};

function ready(data: InboxReady, stale = false): InboxViewModel {
  return { status: 'ready', data, refreshing: false, stale };
}

export const inboxLoading: InboxViewModel = { status: 'loading' };

export const inboxReady: InboxViewModel = ready(READY_DATA);

export const inboxEmpty: InboxViewModel = ready({
  ...READY_DATA,
  chats: inbox([]),
  counts: { requests: 0, invitations: 0 },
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

export const inboxPaused: InboxViewModel = ready({
  ...READY_DATA,
  dmsOpen: { enabled: false, message: null },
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

export const inboxAdded: InboxViewModel = ready({ ...READY_DATA, added: { onClose: noop } });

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
  counts: { requests: 0, invitations: 0 },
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
  counts: LONG_COUNTS,
});

export const inboxError: InboxViewModel = { status: 'error', code: 'internal', onRetry: noop };

export const inboxOffline: InboxViewModel = { status: 'offline', onRetry: noop };

export const inboxStale: InboxViewModel = ready(READY_DATA, true);

export const requestsLoading: InboxViewModel = { status: 'loading' };

export const requestsReady: InboxViewModel = ready(REQUESTS_DATA);

export const requestsEmpty: InboxViewModel = ready({
  ...REQUESTS_DATA,
  conversations: list([], 'end'),
  counts: { requests: 0, invitations: 0 },
});

export const requestsInvited: InboxViewModel = ready({ ...REQUESTS_DATA, invitations: INVITED });

/** Two private groups, one of them with no room at the moment. */
export const requestsInvitedPrivate: InboxViewModel = ready({
  ...REQUESTS_DATA,
  conversations: list([], 'end'),
  invitations: {
    ...INVITED,
    items: INVITED.items.map((item, at) => ({
      ...item,
      seal: { people: at === 0 ? 12 : 1_000, isFull: at === 1 },
    })),
  },
});

export const requestsInvitedOnly: InboxViewModel = ready({
  ...REQUESTS_DATA,
  conversations: list([], 'end'),
  invitations: {
    ...INVITED,
    more: 'idle',
    answering: { id: fixtureId(140), way: 'accept' },
  },
});

export const requestsInvitedLoading: InboxViewModel = ready({
  ...REQUESTS_DATA,
  conversations: list([], 'end'),
  invitations: { ...INVITED, items: [], status: 'loading' },
});

export const requestsInvitedFailed: InboxViewModel = ready({
  ...REQUESTS_DATA,
  invitations: { ...INVITED, items: [], status: 'failed' },
});

// requestsReady with every name, handle, preview and count at its longest.
export const requestsLongText: InboxViewModel = ready({
  ...REQUESTS_DATA,
  conversations: list(REQUEST_ROWS.map(longRow), 'end'),
  invitations: {
    ...INVITED,
    items: INVITED.items.map((item) => ({
      ...item,
      groupName: LONG_TEXT.officeTitle,
      inviter: { ...item.inviter, name: LONG_TEXT.personName },
    })),
  },
  counts: LONG_COUNTS,
});

export const requestsError: InboxViewModel = { status: 'error', code: 'internal', onRetry: noop };

export const requestsOffline: InboxViewModel = { status: 'offline', onRetry: noop };

export const requestsStale: InboxViewModel = ready(REQUESTS_DATA, true);

function withSeal(seal: InboxReady['seal']): InboxViewModel {
  return ready(seal === undefined ? READY_DATA : { ...READY_DATA, seal });
}
export const inboxSealSync = withSeal(sealedFixtures.over.sync);
export const inboxSealAdded = withSeal(sealedFixtures.over.added);
export const inboxSealReplaced = withSeal(sealedFixtures.over.replaced);
export const inboxSealArriving = withSeal(sealedFixtures.over.arriving);
export const inboxSealArrivingFirst = ready({
  ...READY_DATA,
  chats: inbox([], 'all'),
  seal: sealedFixtures.over.arriving,
});
export const inboxSealRecovery = withSeal(sealedFixtures.over.recovery);
export const inboxSyncCode = withSeal(sealedFixtures.syncing(sealedFixtures.sync.code));
export const inboxSyncCodePasskey = withSeal(
  sealedFixtures.syncing(sealedFixtures.sync.codePasskey),
);
export const inboxSyncCodeMaking = withSeal(sealedFixtures.syncing(sealedFixtures.sync.codeMaking));
export const inboxSyncRefused = withSeal(sealedFixtures.syncing(sealedFixtures.sync.refused));
export const inboxSyncBroken = withSeal(sealedFixtures.syncing(sealedFixtures.sync.broken));
export const inboxSyncConnected = withSeal(sealedFixtures.syncing(sealedFixtures.sync.connected));
export const inboxSyncConnectedBrowser = withSeal(
  sealedFixtures.syncing(sealedFixtures.sync.connectedBrowser),
);
export const inboxSyncFresh = withSeal(sealedFixtures.syncing(sealedFixtures.sync.fresh));
export const inboxSyncFreshBusy = withSeal(sealedFixtures.syncing(sealedFixtures.sync.freshBusy));
