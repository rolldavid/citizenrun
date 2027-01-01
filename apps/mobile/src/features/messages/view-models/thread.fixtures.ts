import type {
  ConversationView,
  Media,
  MessageView,
  OfficeSummary,
  PersonSummary,
  SharedItem,
  UserSummary,
} from '@citizenrun/shared';

import {
  fixtureSharePost,
  sharedHeld,
  sharedMoney,
  sharedOffice,
  sharedPerson,
  sharedVote,
} from '@/ui/present/shared-thing.fixtures';
import type { ChatNote } from '@/features/sealed';
import { sealedFixtures } from '@/features/sealed/fixtures';
import type { FileOpening, FileView } from '@/lib/private-files';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import {
  fixtureBlockFlow,
  fixturePost,
  fixtureReportFlow,
  fixtureUser,
} from '@/lib/view-models/__fixtures__/social';

import {
  CHOSEN_VIDEO,
  AGENDA,
  HALL,
  WALK,
  fixtureAccess,
  fixtureChosen,
} from './__fixtures__/attachments';
import { withFile } from './sealed-files.build';
import { userEntryFor } from './inbox.build';
import { composerState, seenMessageIdFor, threadMessages } from './thread.build';
import type { ThreadBinders } from './thread.build';
import type { ThreadMessage, ThreadReady, ThreadViewModel } from './thread.types';

// Invented threads for SCR-messages-id: the viewer test_jo ("Jo Fixture") with dana.okafor,
// carol.wynn, test_longname, test_rivera and test_ames, and an invented office in the state ZZ. No real person or official
// appears. Message ids are version 7 UUIDs that hold their times, on 2026-11-16 in UTC.

const ZONE = 'America/New_York';

function fixtureId(n: number): string {
  return `01890000-0000-7000-8000-${String(2600 + n).padStart(12, '0')}`;
}

/** A version 7 id whose first 48 bits are the instant, as the app's newId() makes them. */
function messageIdAt(instant: string, serial: number): string {
  const hex = Date.parse(instant).toString(16).padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7000-8000-${String(4800 + serial).padStart(12, '0')}`;
}

function person(n: number, handle: string, name: string | null): UserSummary {
  return fixtureUser({ id: fixtureId(n), handle, name, avatar: null });
}

const DANA = person(1, 'dana.okafor', 'Dana Okafor');
const CAROL = person(2, 'carol.wynn', 'Carol Wynn');
const JO = person(3, 'test_jo', 'Jo Fixture');
const SAM = person(5, 'test_longname', 'Sam Fixture');
const LONG_PERSON = person(21, LONG_TEXT.handle, LONG_TEXT.personName);
const RIVERA = person(9, 'test_rivera', 'Rivera Fixture');
const AMES = person(10, 'test_ames', 'Ames Fixture');

const BASE_OFFICE = fixtureOfficeSummary();
const WARD_3 = fixtureOfficeSummary({
  id: fixtureId(400),
  slug: 'zz-city-of-alder-city-council-ward-3',
  title: 'City Council, Ward 3',
  officeTypeId: 'city-council',
  level: 'local',
  jurisdiction: { ...BASE_OFFICE.jurisdiction, name: 'City of Alder', kind: 'city' },
  district: { ...BASE_OFFICE.district, name: 'Ward 3', level: 'local' },
  partisan: false,
  openSeat: 'not_running',
  payAnnualCents: 1_840_000,
  payAmountCents: 1_840_000,
  filingDeadline: { date: '2026-11-20', time: null, timezone: ZONE },
  fieldMeta: {},
  lastResult: null,
});

const CRUZ: PersonSummary = {
  id: fixtureId(410),
  slug: 'cruz-fixture',
  name: 'Cruz Fixture',
  party: null,
  partyLabel: {
    kind: 'unknown',
    key: null,
    name: null,
    lines: [],
    sourceUrl: null,
    asOf: null,
    stale: false,
    conflict: false,
  },
  photo: null,
  photoCredit: null,
  claimed: false,
  rosterOnly: false,
  retiredAt: null,
  viewer: { following: false },
};

const PLACEHOLDER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="5" viewBox="0 0 4 5">' +
  '<rect width="4" height="5" fill="#9aa5b1"/></svg>';
/** A 4 by 5 flat placeholder; no person, no real photo, no file. */
const PLACEHOLDER_URI = `data:image/svg+xml;utf8,${encodeURIComponent(PLACEHOLDER_SVG)}`;

function photoMedia(key: string, width: number, height: number): Media {
  return {
    kind: 'image',
    key,
    url: PLACEHOLDER_URI,
    width,
    height,
    blurhash: null,
    thumb: null,
    poster: null,
    durationMs: null,
  };
}

const NOOP_BIND: ThreadBinders = {
  reveal: noop,
  remove: noop,
  report: noop,
};

/** What stands at the top of a chat that only its two can read. */
const ENCRYPTED: ChatNote = { key: 'encrypted', after: null, kind: 'encrypted' };
const ACTIVE_ID = fixtureId(300);

function conversation(
  id: string,
  other: UserSummary,
  fields: Partial<ConversationView> = {},
): ConversationView {
  return {
    id,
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
    lastMessage: null,
    createdAt: '2026-11-16T13:55:00.000Z',
    ...fields,
  };
}

type MessageFields = Partial<Omit<MessageView, 'id' | 'createdAt' | 'senderId' | 'isOwn'>>;

function message(
  conversationId: string,
  at: string,
  serial: number,
  from: UserSummary,
  fields: MessageFields,
): MessageView {
  const isOwn = from.id === JO.id;
  return {
    id: messageIdAt(at, serial),
    conversationId,
    senderId: from.id,
    isOwn,
    status: 'sent',
    collapsed: false,
    removed: false,
    body: null,
    photo: null,
    attachment: null,
    shared: null,
    createdAt: at,
    ...fields,
  };
}

function texted(
  conversationId: string,
  at: string,
  serial: number,
  from: UserSummary,
  body: string | null,
) {
  return message(conversationId, at, serial, from, { body });
}

/** The thread's messages as a ready view-model hands them over: history, so nothing animates. */
function entries(
  confirmed: readonly MessageView[],
  options: { revealed?: ReadonlySet<string> } = {},
): ThreadMessage[] {
  return threadMessages({
    confirmed,
    revealed: options.revealed ?? new Set(),
    bind: NOOP_BIND,
  });
}

const ACCESS = fixtureAccess({ links: { [`${WALK.id}:poster`]: PLACEHOLDER_URI } });

const OPEN_COMPOSER: ThreadReady['composer'] = {
  mode: 'open',
  closedReason: null,
  canAttach: true,
  linksAllowed: true,
  readDraft: () => '',
  attachment: null,
  dragging: false,
  sharing: null,
  onDraftChange: noop,
  onAttach: noop,
  onRetryAttachment: noop,
  onRemoveAttachment: noop,
  onSend: noop,
  onAccept: noop,
  answering: null,
};

const CLOSED_COMPOSER: ThreadReady['composer'] = {
  ...OPEN_COMPOSER,
  mode: 'closed',
  canAttach: false,
};

function data(
  thread: ConversationView | null,
  other: UserSummary,
  confirmed: readonly MessageView[],
  fields: Partial<ThreadReady> = {},
): ThreadReady {
  return {
    conversation: thread,
    other: userEntryFor(other),
    startMode: null,
    messages: { items: entries(confirmed), status: 'end', onEndReached: noop, onRetryMore: noop },
    attachments: ACCESS,
    seenMessageId: seenMessageIdFor(thread, confirmed),
    composer: OPEN_COMPOSER,
    // Only a private chat has a field.
    seal: sealedFixtures.sealIn({ notes: [ENCRYPTED] }),
    muted: thread?.muted ?? false,
    unverifiedCandidate: false,
    zone: ZONE,
    onToggleMute: noop,
    onDeleteConversation: noop,
    onVisibleChange: noop,
    toast: null,
    report: fixtureReportFlow(),
    block: fixtureBlockFlow(),
    onRefresh: noop,
    ...fields,
  };
}

function ready(ready: ThreadReady, stale = false): ThreadViewModel {
  return { status: 'ready', data: ready, refreshing: false, stale };
}

// The reference thread: two stamps (the first message is more than 30 minutes before the second),
// a shared office, and "Seen" under Jo's last message.
const ACTIVE_MESSAGES: readonly MessageView[] = [
  texted(
    ACTIVE_ID,
    '2026-11-16T14:02:00.000Z',
    1,
    DANA,
    'Hi Jo. I saw you bookmarked Ward 3. Are you thinking of running?',
  ),
  texted(
    ACTIVE_ID,
    '2026-11-16T16:05:00.000Z',
    2,
    JO,
    'Thinking about it. How many signatures did you need?',
  ),
  texted(
    ACTIVE_ID,
    '2026-11-16T16:08:00.000Z',
    3,
    DANA,
    '85, and the clerk checks every line. Start here:',
  ),
  message(ACTIVE_ID, '2026-11-16T16:08:30.000Z', 4, DANA, {
    shared: { type: 'office', office: WARD_3 },
  }),
  texted(
    ACTIVE_ID,
    '2026-11-16T16:10:00.000Z',
    5,
    DANA,
    'Bring ID and the filing form. It took me ten minutes.',
  ),
  texted(ACTIVE_ID, '2026-11-16T16:12:00.000Z', 6, JO, 'Thanks. I will go to the clerk on Monday.'),
];
const LAST_ACTIVE_ID = messageIdAt('2026-11-16T16:12:00.000Z', 6);
const ACTIVE = conversation(ACTIVE_ID, DANA, {
  lastReadId: messageIdAt('2026-11-16T16:10:00.000Z', 5),
  otherLastReadId: LAST_ACTIVE_ID,
});
const ACTIVE_DATA = data(ACTIVE, DANA, ACTIVE_MESSAGES);

/** An office's facts when no source gives any of them. */
const UNKNOWN_FACTS = {
  completeness: null,
  partisan: null,
  payAnnualCents: null,
  payKind: null,
  payAmountCents: null,
  payPeriod: null,
  paySort: { cents: null, basis: null },
  hoursPerWeek: null,
  fitsDayJob: null,
  fullTime: null,
  filingFeeCents: null,
  ease: null,
  easeConfidence: null,
  impact: null,
  opportunity: null,
  overall: null,
  nextElection: null,
  filingDeadline: null,
  filingStatus: 'dates_not_known',
  headlineIssueId: null,
  issues: [],
  openSeat: null,
  lastResult: null,
  fieldMeta: {},
} satisfies Partial<OfficeSummary>;

// The reference thread with an office nobody has any fact of as its shared card.
export const threadAllUnknown: ThreadViewModel = ready(
  data(
    ACTIVE,
    DANA,
    ACTIVE_MESSAGES.map((each) =>
      each.shared?.type === 'office'
        ? {
            ...each,
            shared: { type: 'office' as const, office: { ...WARD_3, ...UNKNOWN_FACTS } },
          }
        : each,
    ),
  ),
);

/** The reference thread with messages under it that have not reached the server. */
function withUnsent(...unsent: readonly ThreadMessage[]): ThreadReady {
  return {
    ...ACTIVE_DATA,
    messages: { ...ACTIVE_DATA.messages, items: [...entries(ACTIVE_MESSAGES), ...unsent] },
  };
}

function unsentText(
  at: string,
  serial: number,
  body: string,
  { local, failureCode = null }: Pick<ThreadMessage, 'local'> & Partial<ThreadMessage>,
): ThreadMessage[] {
  const isFailed = local === 'failed';
  return entries([texted(ACTIVE_ID, at, serial, JO, body)]).map((entry) => ({
    ...entry,
    local,
    failureCode,
    enter: isFailed ? null : 'sent',
    onRetry: isFailed ? noop : null,
    onDiscard: isFailed ? noop : null,
    onRemove: null,
  }));
}

export const threadLoading: ThreadViewModel = { status: 'loading' };

export const threadActive: ThreadViewModel = ready(ACTIVE_DATA);

export const threadNew: ThreadViewModel = ready(
  data(null, CAROL, [], {
    startMode: 'request',
    composer: { ...OPEN_COMPOSER, canAttach: false, linksAllowed: false },
    seenMessageId: null,
  }),
);

export const threadNewActive: ThreadViewModel = ready(
  data(null, CAROL, [], { startMode: 'active', seenMessageId: null }),
);

const INCOMING_ID = fixtureId(301);
const INCOMING_MESSAGES: readonly MessageView[] = [
  texted(
    INCOMING_ID,
    '2026-11-16T15:20:00.000Z',
    11,
    SAM,
    'Hello, are you the one running for the school board here?',
  ),
  texted(
    INCOMING_ID,
    '2026-11-16T15:21:00.000Z',
    12,
    SAM,
    'The meeting notes are at https://example.test/a if you want them.',
  ),
  message(INCOMING_ID, '2026-11-16T15:22:00.000Z', 13, SAM, {
    body: 'A fixture message the filter held back.',
    collapsed: true,
  }),
];
const INCOMING = conversation(INCOMING_ID, SAM, {
  state: 'request_incoming',
  unread: true,
  canSend: false,
  linksClickable: false,
});

export const threadRequestIncoming: ThreadViewModel = ready(
  data(INCOMING, SAM, INCOMING_MESSAGES, {
    composer: { ...OPEN_COMPOSER, canAttach: false, linksAllowed: false },
    seal: sealedFixtures.sealIn({ notes: [ENCRYPTED], asks: true }),
  }),
);

const OUTGOING_ID = fixtureId(302);
const OUTGOING_MESSAGES: readonly MessageView[] = [
  texted(
    OUTGOING_ID,
    '2026-11-16T11:00:00.000Z',
    21,
    JO,
    'Hi Carol, I saw your post about the library board.',
  ),
  texted(OUTGOING_ID, '2026-11-16T11:02:00.000Z', 22, JO, 'Did you run for it last year?'),
];
const OUTGOING = conversation(OUTGOING_ID, CAROL, {
  state: 'request_outgoing',
  requestMessagesLeft: 1,
  linksClickable: false,
});

export const threadRequestOutgoing: ThreadViewModel = ready(
  data(OUTGOING, CAROL, OUTGOING_MESSAGES, {
    composer: { ...OPEN_COMPOSER, canAttach: false, linksAllowed: false },
  }),
);

const AWAITING_MESSAGES: readonly MessageView[] = [
  ...OUTGOING_MESSAGES,
  texted(
    OUTGOING_ID,
    '2026-11-16T11:05:00.000Z',
    23,
    JO,
    'Either way, I would like to hear how the filing went.',
  ),
];

export const threadAwaitingReply: ThreadViewModel = ready(
  data({ ...OUTGOING, canSend: false, requestMessagesLeft: 0 }, CAROL, AWAITING_MESSAGES, {
    composer: { ...CLOSED_COMPOSER, closedReason: 'awaiting_reply', linksAllowed: false },
  }),
);

export const threadBlocked: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  composer: { ...CLOSED_COMPOSER, closedReason: 'not_allowed' },
});

export const threadSuspended: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  composer: { ...CLOSED_COMPOSER, closedReason: 'suspended' },
});

export const threadPending: ThreadViewModel = ready(
  withUnsent(
    ...unsentText('2026-11-16T16:14:00.000Z', 31, 'I will bring the form back on Tuesday.', {
      local: 'pending',
    }),
  ),
);

export const threadFailed: ThreadViewModel = ready(
  withUnsent(
    ...unsentText('2026-11-16T16:14:00.000Z', 32, 'One more question about the signatures.', {
      local: 'failed',
      failureCode: 'awaiting_reply',
    }),
    ...unsentText('2026-11-16T16:15:00.000Z', 33, 'Are you there?', { local: 'failed' }),
  ),
);

const PHOTO_ID = fixtureId(303);
const PHOTO_THREAD = conversation(PHOTO_ID, DANA);
const PHOTO_OPENING = texted(
  PHOTO_ID,
  '2026-11-16T17:00:00.000Z',
  41,
  DANA,
  'Send me a picture of the form when you have it.',
);

export const threadPhotoProcessing: ThreadViewModel = ready(
  data(PHOTO_THREAD, DANA, [
    PHOTO_OPENING,
    message(PHOTO_ID, '2026-11-16T17:04:00.000Z', 42, JO, { status: 'processing', photo: null }),
  ]),
);

export const threadPhotoBlocked: ThreadViewModel = ready(
  data(PHOTO_THREAD, DANA, [
    PHOTO_OPENING,
    message(PHOTO_ID, '2026-11-16T17:04:00.000Z', 43, JO, { status: 'blocked', photo: null }),
  ]),
);

export const threadPhoto: ThreadViewModel = ready(
  data(PHOTO_THREAD, DANA, [
    message(PHOTO_ID, '2026-11-16T17:02:00.000Z', 44, DANA, {
      body: 'The form, page 2.',
      photo: {
        thumb: photoMedia('fixture-message-portrait-thumb', 320, 400),
        full: photoMedia('fixture-message-portrait', 1080, 1350),
      },
    }),
    message(PHOTO_ID, '2026-11-16T17:06:00.000Z', 45, JO, {
      photo: {
        thumb: photoMedia('fixture-message-square-thumb', 320, 320),
        full: photoMedia('fixture-message-square', 1080, 1080),
      },
    }),
  ]),
);

export const threadRemoved: ThreadViewModel = ready(
  data(PHOTO_THREAD, DANA, [
    PHOTO_OPENING,
    message(PHOTO_ID, '2026-11-16T17:03:00.000Z', 46, JO, { removed: true }),
    message(PHOTO_ID, '2026-11-16T17:05:00.000Z', 47, DANA, { removed: true }),
  ]),
);

/** A video and files between two people, one of them on its way to the check. */
export const threadFiles: ThreadViewModel = ready(
  data(PHOTO_THREAD, DANA, [
    PHOTO_OPENING,
    message(PHOTO_ID, '2026-11-16T17:03:00.000Z', 48, DANA, {
      body: 'The way to the hall.',
      attachment: WALK,
    }),
    message(PHOTO_ID, '2026-11-16T17:05:00.000Z', 49, DANA, { attachment: AGENDA }),
    message(PHOTO_ID, '2026-11-16T17:06:00.000Z', 50, JO, {
      status: 'processing',
      attachment: { ...AGENDA, state: 'processing' },
    }),
  ]),
);

const COLLAPSED_MESSAGES: readonly MessageView[] = [
  message(INCOMING_ID, '2026-11-16T15:22:00.000Z', 13, SAM, {
    body: 'A fixture message the filter held back.',
    collapsed: true,
  }),
];
const COLLAPSED_DATA = data(INCOMING, SAM, COLLAPSED_MESSAGES, {
  composer: { ...OPEN_COMPOSER, mode: 'request', canAttach: false, linksAllowed: false },
});

export const threadCollapsed: ThreadViewModel = ready(COLLAPSED_DATA);

export const threadRevealed: ThreadViewModel = ready({
  ...COLLAPSED_DATA,
  messages: {
    ...COLLAPSED_DATA.messages,
    items: entries(COLLAPSED_MESSAGES, {
      revealed: new Set(COLLAPSED_MESSAGES.map((each) => each.id)),
    }),
  },
});

const SHARED_ID = fixtureId(304);
const SHARED_ITEMS: readonly SharedItem[] = [
  { type: 'post', post: fixturePost() },
  { type: 'person', person: CRUZ },
  { type: 'user', user: CAROL },
  { type: 'office', office: WARD_3 },
];

export const threadSharedKinds: ThreadViewModel = ready(
  data(
    conversation(SHARED_ID, DANA),
    DANA,
    SHARED_ITEMS.map((shared, index) =>
      message(
        SHARED_ID,
        `2026-11-16T18:0${String(index)}:00.000Z`,
        51 + index,
        index % 2 === 0 ? DANA : JO,
        {
          shared,
        },
      ),
    ),
  ),
);

/** Posts that share a thing: each is the thing's own words and picture. */
export const threadShares: ThreadViewModel = ready(
  data(
    conversation(SHARED_ID, DANA),
    DANA,
    [sharedVote, sharedMoney, sharedPerson, sharedOffice, sharedHeld].map((shared, index) =>
      message(
        SHARED_ID,
        `2026-11-16T18:2${String(index)}:00.000Z`,
        81 + index,
        index % 2 === 0 ? DANA : JO,
        {
          shared: { type: 'post', post: fixtureSharePost(fixtureId(470 + index), shared) },
        },
      ),
    ),
  ),
);

export const threadSharedUnavailable: ThreadViewModel = ready(
  data(conversation(SHARED_ID, DANA), DANA, [
    message(SHARED_ID, '2026-11-16T18:10:00.000Z', 55, DANA, {
      shared: { type: 'post', post: null },
    }),
  ]),
);

export const threadSharing: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  composer: { ...OPEN_COMPOSER, sharing: { type: 'office', office: WARD_3 } },
});

/** A photo in the bar, as large as a phone's photo is once it is made ready. */
const PICKED = fixtureChosen({ previewUri: PLACEHOLDER_URI });

export const threadAttachment: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  composer: { ...OPEN_COMPOSER, attachment: PICKED },
});

// A photo with words: the arrow sends both.
export const threadAttachmentWords: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  composer: { ...OPEN_COMPOSER, readDraft: () => 'The sign-up sheet.', attachment: PICKED },
});

export const threadAttachmentUploading: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  composer: {
    ...OPEN_COMPOSER,
    attachment: { ...PICKED, status: 'uploading', progress: 0.4 },
  },
});

export const threadAttachmentFailed: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  composer: { ...OPEN_COMPOSER, attachment: { ...PICKED, status: 'failed' } },
  toast: { seq: 1, kind: 'attachment', notice: 'onlyOne' },
});

// Words that wait to be sent: the arrow is there.
export const threadDraft: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  composer: { ...OPEN_COMPOSER, readDraft: () => 'I can share the agenda.' },
});

// More lines than the field grows to: the rest scrolls inside it.
export const threadLongDraft: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  composer: {
    ...OPEN_COMPOSER,
    readDraft: () =>
      [
        'Mill Road, tomorrow:',
        '5:30 pm at the door',
        '6:00 pm sign-up closes',
        '6:15 pm the board sits',
        '7:00 pm public comment',
        '3 minutes each',
        'Bring photos of the water.',
      ].join('\n'),
  },
});

const LINKS_ID = fixtureId(305);

/** A long history, so the thread scrolls in every window. */
const MANY_LINES = ['Is the sign-up sheet at the door?', 'Yes, from 5:30 pm.', 'I will be there.'];
export const threadMany: ThreadViewModel = ready(
  data(
    ACTIVE,
    DANA,
    Array.from({ length: 60 }, (_, at) =>
      texted(
        ACTIVE_ID,
        new Date(Date.parse('2026-11-16T14:00:00.000Z') + at * 60_000).toISOString(),
        400 + at,
        at % 3 === 1 ? DANA : JO,
        `${String(at + 1)}. ${MANY_LINES[at % MANY_LINES.length] ?? ''}`,
      ),
    ),
  ),
);

export const threadLinks: ThreadViewModel = ready(
  data(conversation(LINKS_ID, DANA), DANA, [
    texted(
      LINKS_ID,
      '2026-11-16T19:00:00.000Z',
      61,
      DANA,
      'The filing form is at https://example.test/filing for this ward.',
    ),
    texted(
      LINKS_ID,
      '2026-11-16T19:02:00.000Z',
      62,
      JO,
      'Got it: https://example.test/filing. Thank you.',
    ),
  ]),
);

export const threadMuted: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  conversation: { ...ACTIVE, muted: true },
  muted: true,
});

export const threadOlderLoading: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  messages: { ...ACTIVE_DATA.messages, status: 'loadingMore' },
});

export const threadOlderFailed: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  messages: { ...ACTIVE_DATA.messages, status: 'moreFailed' },
});

const LONG_ID = fixtureId(306);
/** 2,000 code points: the longest message the API takes. */
const LONG_BODY =
  'Fixture words for a message as long as a message can be, wrapping line after line. '
    .repeat(30)
    .slice(0, 2_000);

/** The office with its name, its places and its known pay at their longest. */
function longOffice(office: OfficeSummary): OfficeSummary {
  return {
    ...office,
    title: LONG_TEXT.officeTitle,
    jurisdiction: { ...office.jurisdiction, name: LONG_TEXT.placeName },
    district: { ...office.district, name: LONG_TEXT.placeName },
    payAnnualCents: LONG_NUMBERS.moneyCents,
    payAmountCents: LONG_NUMBERS.moneyCents,
  };
}

// A name and a handle at their limits, the longest message both ways, a long link and an office
// card with every name and figure at its longest.
export const threadLongText: ThreadViewModel = ready(
  data(conversation(LONG_ID, LONG_PERSON), LONG_PERSON, [
    texted(LONG_ID, '2026-11-16T20:00:00.000Z', 71, LONG_PERSON, LONG_BODY),
    texted(LONG_ID, '2026-11-16T20:05:00.000Z', 72, JO, LONG_BODY),
    texted(LONG_ID, '2026-11-16T20:06:00.000Z', 73, LONG_PERSON, LONG_TEXT.url),
    message(LONG_ID, '2026-11-16T20:07:00.000Z', 74, LONG_PERSON, {
      shared: { type: 'office', office: longOffice(WARD_3) },
    }),
  ]),
);

export const threadNotFound: ThreadViewModel = {
  status: 'error',
  code: 'not_found',
  onRetry: noop,
};

export const threadError: ThreadViewModel = { status: 'error', code: 'internal', onRetry: noop };

export const threadOffline: ThreadViewModel = { status: 'offline', onRetry: noop };

export const threadStale: ThreadViewModel = ready(ACTIVE_DATA, true);

// "I'll help" threads. The fixed first message, as the API stores it in the offerer's
// language.
const HELP_MESSAGE = "I'd like to help with your campaign";

/** The composer the rules give a thread, with the viewer able to send and upload. */
function composerFor(thread: ConversationView): ThreadReady['composer'] {
  return {
    ...OPEN_COMPOSER,
    ...composerState({
      suspended: false,
      uploadsOpen: true,
      conversation: thread,
      startMode: null,
      refusal: null,
    }),
  };
}

function helpData(
  thread: ConversationView,
  other: UserSummary,
  confirmed: readonly MessageView[],
): ThreadReady {
  return data(thread, other, confirmed, {
    composer: composerFor(thread),
    unverifiedCandidate: thread.unverifiedCandidate,
  });
}

// The offerer's side: the candidate has no approved claim, and has not answered yet.
const HELP_ID = fixtureId(307);
const HELP_OPENING = texted(HELP_ID, '2026-11-16T17:30:00.000Z', 71, JO, HELP_MESSAGE);
const HELP_WAITING = conversation(HELP_ID, RIVERA, {
  canSend: false,
  linksClickable: false,
  unverifiedCandidate: true,
  createdAt: '2026-11-16T17:30:00.000Z',
});

export const threadHelpWaiting: ThreadViewModel = ready(
  helpData(HELP_WAITING, RIVERA, [HELP_OPENING]),
);

// The candidate answered with a link, still drawn as text: the candidate is not verified.
const HELP_REPLY = texted(
  HELP_ID,
  '2026-11-16T18:05:00.000Z',
  72,
  RIVERA,
  'Thank you. The sign-up sheet is at https://example.test/volunteer',
);

export const threadHelpReplied: ThreadViewModel = ready(
  helpData(
    {
      ...HELP_WAITING,
      canSend: true,
      lastReadId: HELP_REPLY.id,
      otherLastReadId: HELP_OPENING.id,
    },
    RIVERA,
    [HELP_OPENING, HELP_REPLY],
  ),
);

// The candidate's side: the offer arrives as an ordinary message from test_ames.
const HELP_CANDIDATE_ID = fixtureId(308);
const HELP_INCOMING = texted(HELP_CANDIDATE_ID, '2026-11-16T17:30:00.000Z', 73, AMES, HELP_MESSAGE);

export const threadHelpCandidate: ThreadViewModel = ready(
  helpData(
    conversation(HELP_CANDIDATE_ID, AMES, {
      unread: true,
      linksClickable: true,
      unverifiedCandidate: false,
      createdAt: '2026-11-16T17:30:00.000Z',
    }),
    AMES,
    [HELP_INCOMING],
  ),
);

const SEALED_DATA: ThreadReady = ACTIVE_DATA;
const [FIRST_ACTIVE, SECOND_ACTIVE] = ACTIVE_MESSAGES.map(({ id }) => id);

/** A protected chat looks as any other. */
export const threadSealed: ThreadViewModel = ready(SEALED_DATA);

/** One that waited too long to go by itself. */
export const threadSealedNotSent: ThreadViewModel = ready(
  withUnsent(
    ...unsentText('2026-11-16T16:15:00.000Z', 34, 'Is the office open on Monday?', {
      local: 'failed',
    }),
  ),
);

/** What the two wrote before their chat was private, and what came after. */
export const threadSealedOld: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  seenMessageId: null,
  seal: sealedFixtures.sealIn({
    notes: [{ key: 'old', after: ACTIVE_MESSAGES[4]?.id ?? null, kind: 'old' }],
  }),
});

/**
 * Pages of a private chat: an office, a person and an account with their names, and a person of a message
 * from an earlier version, whose name is in the words.
 */
const SHARED_PAGES = [
  {
    page: { kind: 'office', id: WARD_3.id, title: WARD_3.title, slug: WARD_3.slug },
    href: `/office/${WARD_3.id}`,
  },
  {
    page: { kind: 'person', id: CRUZ.id, title: CRUZ.name, slug: CRUZ.slug },
    href: `/c/${CRUZ.id}`,
  },
  {
    page: { kind: 'user', id: CAROL.id, title: CAROL.name, slug: CAROL.handle },
    href: `/u/${CAROL.handle}`,
  },
  { page: { kind: 'person', id: CRUZ.id, title: null, slug: null }, href: `/c/${CRUZ.id}` },
] as const;
export const threadSealedShares: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  messages: {
    ...ACTIVE_DATA.messages,
    items: entries([
      texted(ACTIVE_ID, '2026-11-16T16:14:00.000Z', 35, DANA, null),
      texted(ACTIVE_ID, '2026-11-16T16:16:00.000Z', 36, JO, 'Do you know her?'),
      texted(ACTIVE_ID, '2026-11-16T16:17:00.000Z', 37, DANA, null),
      texted(ACTIVE_ID, '2026-11-16T16:18:00.000Z', 38, DANA, CRUZ.name),
    ]).map((entry, at) => {
      const shared = SHARED_PAGES[at];
      return shared === undefined
        ? entry
        : { ...entry, sharedPage: shared.page, sharedHref: shared.href };
    }),
  },
});

const NO_FILE_PRESSES = { discard: noop, retry: noop, open: noop, stop: noop };
const fileOf = (
  { kind, name, contentType, sizeBytes, width, height, durationMs }: typeof AGENDA,
  more: Partial<FileView> = {},
): FileView => ({
  ...{
    kind,
    name,
    contentType,
    bytes: sizeBytes,
    width,
    height,
    durationMs,
    hasSmall: false,
    way: null,
  },
  ...more,
});
type FileLine = [from: UserSummary, file: FileView, opening?: FileOpening, words?: string];

/** Messages of a private chat with a photo, a video or a file each. The pictures of all are open. */
function filesData(lines: readonly FileLine[], more: Partial<ThreadReady> = {}): ThreadReady {
  const items = lines.map(([from, file, opening = null, words], at) => {
    const time = `2026-11-16T17:${String(at * 6).padStart(2, '0')}:00.000Z`;
    const plain = message(ACTIVE_ID, time, 90 + at, from, { body: words ?? null });
    return entries([plain]).map((entry) => withFile(entry, file, opening, null, NO_FILE_PRESSES));
  });
  const messages = items.flat();
  const links = messages.flatMap(({ message: { id } }) => [
    [`${id}:full`, PLACEHOLDER_URI],
    [`${id}:poster`, PLACEHOLDER_URI],
  ]);
  return {
    ...ACTIVE_DATA,
    seenMessageId: null,
    messages: { ...ACTIVE_DATA.messages, items: messages },
    attachments: fixtureAccess({ isPrivate: () => true, links: Object.fromEntries(links) }),
    ...more,
  };
}
const SETUP = fileOf(AGENDA, {
  name: 'setup.exe',
  contentType: 'application/octet-stream',
  bytes: 4_100_000,
});

/** On their way: made ready, going up, and waiting for a connection. */
export const threadSealedFilesSending: ThreadViewModel = ready(
  filesData([
    [JO, fileOf(HALL, { way: { step: 'sealing', share: 0.2 } }), null, 'The hall last night.'],
    [JO, fileOf(AGENDA, { way: { step: 'sending', share: 0.64 } })],
    [JO, fileOf(AGENDA, { name: LONG_TEXT.officeTitle, way: { step: 'waiting' } })],
  ]),
);
export const threadSealedFilesFailed: ThreadViewModel = ready(
  filesData([
    [JO, fileOf(HALL, { way: { step: 'failed', problem: 'too_large' } })],
    [JO, fileOf(AGENDA, { way: { step: 'failed', problem: 'daily_limit' } })],
    [JO, fileOf(AGENDA, { way: { step: 'failed', problem: 'not_here' } })],
  ]),
);
/** A video that could not be emptied of what it tells. */
export const threadSealedFilesNotPlain: ThreadViewModel = ready(
  filesData([[DANA, fileOf(HALL)]], {
    composer: {
      ...ACTIVE_DATA.composer,
      attachment: { ...CHOSEN_VIDEO, status: 'refused', problem: 'notPlain' },
    },
  }),
);
/** What came: nothing says that anybody has checked it. */
export const threadSealedFiles: ThreadViewModel = ready(
  filesData([
    [DANA, fileOf(HALL), null, 'Here is the room.'],
    [DANA, fileOf(AGENDA)],
    [DANA, SETUP],
    [JO, fileOf(AGENDA)],
  ]),
);
/** A video that is being opened, and what cannot be had. */
export const threadSealedFilesOpening: ThreadViewModel = ready(
  filesData([
    [DANA, fileOf(HALL), { state: 'gone' }],
    [DANA, fileOf(AGENDA), { state: 'gone' }],
    [DANA, fileOf(AGENDA), { state: 'damaged' }],
    [JO, fileOf(AGENDA), { state: 'no_connection' }],
    [DANA, SETUP, { state: 'opening', share: 0.4 }],
  ]),
);
export const threadSealedFilesAsk: ThreadViewModel = ready(
  filesData([[DANA, SETUP]], {
    seal: sealedFixtures.sealIn({ saving: { name: 'setup.exe', onConfirm: noop, onClose: noop } }),
  }),
);

/** Where private chats are not open: one can read, and nothing else. */
export const threadOnlyRead: ThreadViewModel = ready({
  ...ACTIVE_DATA,
  seal: undefined,
  composer: { ...CLOSED_COMPOSER, closedReason: 'unavailable' },
});
export const threadNewUnavailable: ThreadViewModel = ready({
  ...data(null, CAROL, [], { startMode: 'active', seenMessageId: null }),
  seal: undefined,
  composer: { ...CLOSED_COMPOSER, closedReason: 'unavailable' },
});

/** Its quiet lines, and every word a message of it may have. */
export const threadSealedLines: ThreadViewModel = ready({
  ...SEALED_DATA,
  seenMessageId: null,
  seal: sealedFixtures.sealIn({
    notes: [
      ENCRYPTED,
      {
        key: 'missed',
        after: FIRST_ACTIVE ?? null,
        kind: 'missed',
        from: '2026-05-03T10:00:00.000Z',
        to: '2026-06-09T10:00:00.000Z',
      },
      {
        key: 'device',
        after: SECOND_ACTIVE ?? null,
        kind: 'newDevice',
        name: 'Dana Okafor',
        onCompare: noop,
      },
      { key: 'reach', after: SECOND_ACTIVE ?? null, kind: 'unreachable' },
    ],
    standing: Object.fromEntries([
      ...ACTIVE_MESSAGES.filter(({ senderId }) => senderId === DANA.id)
        .slice(-1)
        .map(({ id }) => [id, 'unreadable'] as const),
      ...ACTIVE_MESSAGES.filter(({ senderId }) => senderId !== DANA.id)
        .slice(-1)
        .map(({ id }) => [id, 'waiting'] as const),
    ]),
  }),
});

function sealedDetails(
  details: ReturnType<typeof sealedFixtures.sealIn>['details'],
): ThreadViewModel {
  return ready({ ...SEALED_DATA, seal: sealedFixtures.sealIn({ details }) });
}
export const threadSealedDetails = sealedDetails(sealedFixtures.details.never);
export const threadSealedDetailsBrowser = sealedDetails(sealedFixtures.details.same);
export const threadSealedDetailsChanged = sealedDetails(sealedFixtures.details.changed);
export const threadSealedCompare = sealedDetails(sealedFixtures.details.compare);
export const threadSealedCompareScan = sealedDetails(sealedFixtures.details.compareScan);
export const threadSealedComparing = sealedDetails(sealedFixtures.details.comparing);
export const threadSealedDiffers = sealedDetails(sealedFixtures.details.differs);

export const threadSealedNotLinked: ThreadViewModel = ready({
  ...SEALED_DATA,
  seal: sealedFixtures.sealIn({ shut: { reason: 'notLinked', onSync: noop } }),
});
export const threadSealedLocked: ThreadViewModel = ready({
  ...SEALED_DATA,
  seal: sealedFixtures.sealIn({ shut: { reason: 'locked', state: 'resting', onOpen: noop } }),
});
export const threadSealedFirst: ThreadViewModel = ready({
  ...SEALED_DATA,
  seal: sealedFixtures.sealIn({
    shut: { reason: 'locked', isFirst: true, state: 'resting', onOpen: noop },
  }),
});
export const threadSealedStopped: ThreadViewModel = ready({
  ...SEALED_DATA,
  seal: sealedFixtures.sealIn({ shut: { reason: 'stopped' } }),
});
export const threadSealedNotInChat: ThreadViewModel = ready({
  ...SEALED_DATA,
  seal: sealedFixtures.sealIn({ shut: { reason: 'notInChat' } }),
});
export const threadSealedOutdated: ThreadViewModel = ready({
  ...SEALED_DATA,
  seal: sealedFixtures.sealIn({ shut: { reason: 'outdated' } }),
});

export const threadSealedReport: ThreadViewModel = ready({
  ...SEALED_DATA,
  seal: sealedFixtures.sealIn({ report: sealedFixtures.reports.person }),
});
export const threadSealedReportFailed: ThreadViewModel = ready({
  ...SEALED_DATA,
  seal: sealedFixtures.sealIn({ report: sealedFixtures.reports.failed }),
});

/** The first message of somebody unknown. */
export const threadSealedRequest: ThreadViewModel = ready({
  ...data(INCOMING, SAM, INCOMING_MESSAGES.slice(0, 1), {
    composer: { ...OPEN_COMPOSER, canAttach: false, linksAllowed: false },
  }),
  seal: sealedFixtures.sealIn({ notes: [ENCRYPTED], asks: true }),
});

/** Somebody unknown with the longest name there is. */
export const threadSealedRequestLongName: ThreadViewModel = ready({
  ...data(
    { ...INCOMING, other: LONG_PERSON },
    LONG_PERSON,
    [texted(INCOMING_ID, '2026-11-16T15:58:00.000Z', 19, LONG_PERSON, LONG_BODY)],
    { composer: { ...OPEN_COMPOSER, canAttach: false, linksAllowed: false } },
  ),
  seal: sealedFixtures.sealIn({ notes: [ENCRYPTED], asks: true }),
});
