import type { ConversationLastMessage, ConversationView, UserSummary } from '@citizenrun/shared';

import type { Paged } from '@/lib/view-models/common.types';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import { userEntryFor } from './inbox.build';
import type { ConversationEntry, InboxReady, InboxViewModel } from './inbox.types';

// Invented conversations for the inbox, Requests and the picker: the accounts dana.okafor,
// carol.wynn, test_jo, test_river, test_rivera and test_longname, and the fixture office in the state ZZ. No real
// person or official appears. Avatars are null, so the rows draw initials discs.

function fixtureId(n: number): string {
  return `01890000-0000-7000-8000-${String(2600 + n).padStart(12, '0')}`;
}

function person(n: number, handle: string, name: string | null): UserSummary {
  return fixtureUser({ id: fixtureId(n), handle, name, avatar: null });
}

const DANA = person(1, 'dana.okafor', 'Dana Okafor');
const CAROL = person(2, 'carol.wynn', 'Carol Wynn');
const JO = person(3, 'test_jo', 'Jo Fixture');
const RIVER = person(4, 'test_river', null);
const SAM = person(5, 'test_longname', 'Sam Fixture');
const ASHA = person(6, 'test_asha', 'Asha Fixture');
const BEN = person(7, 'test_ben', 'Ben Fixture');
const CLEO = person(8, 'test_cleo', null);
const RIVERA = person(9, 'test_rivera', 'Rivera Fixture');

const OFFICE = fixtureOfficeSummary();

const LONG_NAME = 'Maximiliana Featherstonehaugh-Montgomery Abernathy Wellingsy'; // 60 characters
const LONG_HANDLE = 'test_maximiliana_featherstone1'; // 30 characters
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
  return { conversation: item, href: `/messages/${item.id}` };
}

const INBOX_ROWS: readonly ConversationEntry[] = [
  entry(
    conversation(1, DANA, {
      unread: true,
      lastMessage: lastMessage(1, '2026-11-16T16:12:00.000Z', {
        preview: 'Are you still thinking about the water board seat? I can help with signatures.',
      }),
    }),
  ),
  entry(
    conversation(2, CAROL, {
      muted: true,
      lastMessage: lastMessage(2, '2026-11-16T09:40:00.000Z', {
        isOwn: true,
        preview: 'Thanks, I will read the filing guide tonight.',
      }),
    }),
  ),
  entry(
    conversation(3, JO, {
      lastMessage: lastMessage(3, '2026-11-15T18:05:00.000Z', { kind: 'photo' }),
    }),
  ),
  entry(
    conversation(4, RIVER, {
      lastMessage: lastMessage(4, '2026-11-12T13:30:00.000Z', {
        kind: 'shared',
        sharedType: 'office',
      }),
    }),
  ),
  entry(
    conversation(5, SAM, {
      state: 'request_outgoing',
      requestMessagesLeft: 2,
      linksClickable: false,
      lastMessage: lastMessage(5, '2026-11-10T11:00:00.000Z', {
        isOwn: true,
        preview: 'Hi Sam, I saw your post about the library board.',
      }),
    }),
  ),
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

const LONG_ROWS: readonly ConversationEntry[] = [
  entry(
    conversation(21, person(21, LONG_HANDLE, LONG_NAME), {
      unread: true,
      muted: true,
      lastMessage: lastMessage(21, '2026-11-16T16:00:00.000Z', {
        preview: LONG_PREVIEW,
      }),
    }),
  ),
  entry(
    conversation(22, person(22, 'test_maximiliana_featherstone2', null), {
      lastMessage: lastMessage(22, '2026-11-15T16:00:00.000Z', {
        isOwn: true,
        preview: LONG_PREVIEW,
      }),
    }),
  ),
  entry(
    conversation(23, person(23, 'test_longname', LONG_NAME), {
      lastMessage: lastMessage(23, '2026-11-14T16:00:00.000Z', {
        preview: LONG_PREVIEW,
      }),
    }),
  ),
];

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
  messages: LONG_NUMBERS.count,
  requests: LONG_NUMBERS.count,
};

function list(items: readonly ConversationEntry[], status: Paged<ConversationEntry>['status']) {
  return { items, status, onEndReached: noop, onRetryMore: noop };
}

const CLOSED_PICKER: InboxReady['picker'] = {
  open: false,
  sharing: null,
  recent: [],
  results: [],
  status: 'idle',
  onQueryChange: noop,
  onPick: noop,
  onClose: noop,
};

const READY_DATA: InboxReady = {
  box: 'inbox',
  conversations: list(INBOX_ROWS, 'end'),
  counts: { messages: 1, requests: 2 },
  dmsOpen: { enabled: true, message: null },
  selectedId: null,
  picker: CLOSED_PICKER,
  inboxHref: '/messages',
  requestsHref: '/messages/requests',
  onNewMessage: noop,
  onRefresh: noop,
  toast: null,
};

const REQUESTS_DATA: InboxReady = {
  ...READY_DATA,
  box: 'requests',
  conversations: list(REQUEST_ROWS, 'end'),
  counts: { messages: 1, requests: 2 },
};

function ready(data: InboxReady, stale = false): InboxViewModel {
  return { status: 'ready', data, refreshing: false, stale };
}

function withPicker(picker: Partial<InboxReady['picker']>): InboxViewModel {
  return ready({ ...READY_DATA, picker: { ...CLOSED_PICKER, open: true, ...picker } });
}

export const inboxLoading: InboxViewModel = { status: 'loading' };

export const inboxReady: InboxViewModel = ready(READY_DATA);

export const inboxEmpty: InboxViewModel = ready({
  ...READY_DATA,
  conversations: list([], 'end'),
  counts: { messages: 0, requests: 0 },
});

export const inboxPaused: InboxViewModel = ready({
  ...READY_DATA,
  dmsOpen: { enabled: false, message: null },
});

export const inboxPicker: InboxViewModel = withPicker({
  recent: [DANA, CAROL, JO].map(userEntryFor),
  results: [],
  status: 'idle',
});

export const inboxPickerSharing: InboxViewModel = withPicker({
  sharing: { type: 'office', id: OFFICE.id },
  recent: [DANA, CAROL, JO].map(userEntryFor),
  results: [DANA, CAROL].map(userEntryFor),
  status: 'ready',
});

export const inboxPickerLoading: InboxViewModel = withPicker({
  recent: [DANA, CAROL, JO].map(userEntryFor),
  status: 'loading',
});

export const inboxPickerEmpty: InboxViewModel = withPicker({
  recent: [DANA, CAROL, JO].map(userEntryFor),
  results: [],
  status: 'empty',
});

// An "I'll help" thread is an ordinary row: the viewer's fixed first message, no answer yet.
const HELP_ROW = entry(
  conversation(107, RIVERA, {
    canSend: false,
    linksClickable: false,
    unverifiedCandidate: true,
    createdAt: '2026-11-16T17:30:00.000Z',
    lastMessage: lastMessage(107, '2026-11-16T17:30:00.000Z', {
      isOwn: true,
      preview: "I'd like to help with your campaign",
    }),
  }),
);

export const inboxHelpThread: InboxViewModel = ready({
  ...READY_DATA,
  conversations: list([HELP_ROW, ...INBOX_ROWS], 'end'),
});

export const inboxExpanded: InboxViewModel = ready({
  ...READY_DATA,
  selectedId: INBOX_ROWS[0]?.conversation.id ?? null,
});

export const inboxLongNames: InboxViewModel = ready({
  ...READY_DATA,
  conversations: list(LONG_ROWS, 'end'),
});

// inboxReady with every name, handle, preview and count at its longest.
export const inboxLongText: InboxViewModel = ready({
  ...READY_DATA,
  conversations: list(INBOX_ROWS.map(longRow), 'end'),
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
  counts: { messages: 1, requests: 0 },
});

// requestsReady with every name, handle, preview and count at its longest.
export const requestsLongText: InboxViewModel = ready({
  ...REQUESTS_DATA,
  conversations: list(REQUEST_ROWS.map(longRow), 'end'),
  counts: LONG_COUNTS,
});

export const requestsError: InboxViewModel = { status: 'error', code: 'internal', onRetry: noop };

export const requestsOffline: InboxViewModel = { status: 'offline', onRetry: noop };

export const requestsStale: InboxViewModel = ready(REQUESTS_DATA, true);
