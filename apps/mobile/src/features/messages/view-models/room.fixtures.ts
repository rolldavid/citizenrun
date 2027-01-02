import type { DiscussionState, SharedItem, UserSummary } from '@citizenrun/shared';

import { sealedFixtures } from '@/features/sealed/fixtures';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import {
  fixtureBlockFlow,
  fixtureReportFlow,
  fixtureUser,
} from '@/lib/view-models/__fixtures__/social';

import {
  AGENDA,
  CHOSEN_FILE,
  CHOSEN_VIDEO,
  HALL,
  WALK,
  fixtureAccess,
} from './__fixtures__/attachments';
import { edgeOf, replyOf } from './room.build';
import type {
  GroupChanges,
  GroupSomebody,
  RoomComposer,
  RoomEntry,
  RoomInvited,
  RoomMember,
  RoomMessageView,
  RoomOutside,
  RoomQuestion,
  RoomReady,
  RoomViewModel,
} from './room.types';
import type { ChosenAttachment } from './thread.types';

// Invented rooms: a school board and a ward of Cedar Bend in the state ZZ, a group of neighbors and
// people of the example domain. No real person, office or place appears.

const ZONE = 'America/New_York';

function fixtureId(n: number): string {
  return `01890000-0000-7000-8000-${String(7600 + n).padStart(12, '0')}`;
}

function person(n: number, handle: string, name: string | null): UserSummary {
  return fixtureUser({ id: fixtureId(n), handle, name, avatar: null });
}

const MORGAN = person(1, 'morgan.vale', 'Morgan Vale');
const LEE = person(2, 'test_lee', 'Lee Fixture');
const JO = person(3, 'test_jo', 'Jo Fixture');
const LONG_PERSON = person(4, LONG_TEXT.handle, LONG_TEXT.personName);

const PLACEHOLDER_URI = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3" viewBox="0 0 4 3">' +
    '<rect width="4" height="3" fill="#9aa5b1"/></svg>',
)}`;

let serial = 100;

function message(
  position: number | null,
  at: string,
  author: UserSummary | null,
  body: string | null,
  more: Partial<RoomMessageView> = {},
): RoomMessageView {
  serial += 1;
  return {
    id: fixtureId(serial),
    position,
    sendKey: null,
    author,
    own: false,
    sentAt: `2026-11-16T${at}:00.000Z`,
    status: 'sent',
    body,
    replyTo: null,
    attachment: null,
    shared: null,
    canRemove: false,
    ...more,
  };
}

function own(
  position: number | null,
  at: string,
  body: string | null,
  more: Partial<RoomMessageView> = {},
): RoomMessageView {
  return message(position, at, JO, body, { own: true, canRemove: true, ...more });
}

function entry(view: RoomMessageView, more: Partial<RoomEntry> = {}): RoomEntry {
  return {
    key: view.id,
    message: view,
    local: null,
    localAttachment: null,
    enter: null,
    ...more,
  };
}

const ACCESS = fixtureAccess({
  links: { [`${HALL.id}:full`]: PLACEHOLDER_URI, [`${WALK.id}:poster`]: PLACEHOLDER_URI },
});

const SHARED_WARD: SharedItem = {
  type: 'office',
  office: fixtureOfficeSummary({
    id: fixtureId(400),
    slug: 'zz-cedar-bend-ward-2',
    title: 'City Council, Ward 2',
  }),
};

const QUESTIONS = message(
  41,
  '15:35',
  MORGAN,
  'Can we collect questions for the school board meeting?',
);
const LIST = own(43, '15:42', "I'll bring a list. What should we ask first?", {
  replyTo: replyOf(QUESTIONS),
});

const TALK: readonly RoomEntry[] = [
  entry(message(38, '13:02', LEE, 'The board meets on Thursday at seven.')),
  entry(message(39, '13:03', LEE, 'The room is on the second floor.')),
  entry(QUESTIONS),
  entry(message(42, '15:37', MORGAN, 'I can type them up.')),
  entry(LIST),
  entry(message(44, '15:44', LEE, 'Is there an agenda yet?')),
];

const ROOM: RoomMember['room'] = {
  id: fixtureId(300),
  kind: 'discussion',
  title: 'School Board, District 3',
  subject: {
    kind: 'office',
    id: fixtureId(401),
    slug: 'zz-cedar-bend-school-board-3',
    name: 'School Board, District 3',
    place: 'Cedar Bend',
    photo: null,
    photoCredit: null,
    standing: 'current',
    officeTypeId: 'school-board',
  },
  movedTo: null,
  audience: 'any_member_signed_in',
  epoch: 1,
  role: 'member',
  muted: false,
  lastReadPosition: 44,
  latestPosition: 44,
  revision: 80,
  send: {
    can: true,
    attachments: ['photo', 'video', 'file'],
    links: true,
    slowModeSeconds: 0,
    nextAt: null,
  },
  memberCount: null,
};
const GROUP: RoomMember['room'] = {
  ...ROOM,
  id: fixtureId(301),
  kind: 'group',
  title: 'Neighbors for Cedar Bend',
  subject: null,
  audience: 'invited_members',
  role: 'owner',
  memberCount: 6,
};

const COMPOSER: RoomComposer = {
  closed: null,
  attach: ['photo', 'video', 'file'],
  nextAt: null,
  readDraft: () => '',
  onDraftChange: noop,
  replyTo: null,
  onReply: noop,
  sharing: null,
  attachment: null,
  dragging: false,
  onAttach: noop,
  onRetryAttachment: noop,
  onRemoveAttachment: noop,
  onSend: noop,
};

const roomMember: RoomMember = {
  access: 'member',
  room: ROOM,
  recordHref: '/office/zz-cedar-bend-school-board-3',
  entries: TALK,
  older: 'end',
  newer: edgeOf(false, 'idle'),
  onOlder: noop,
  onNewer: noop,
  newFrom: null,
  hasUnseen: false,
  show: { seq: 0, key: null },
  toEnd: 0,
  atEnd: true,
  attachments: ACCESS,
  onNewest: noop,
  onQuote: noop,
  onOpenAuthor: noop,
  onVisible: noop,
  onAtEnd: noop,
  composer: COMPOSER,
  onRetry: noop,
  onDiscard: noop,
  onCopy: noop,
  onRemove: noop,
  onReportMessage: noop,
  onReportRoom: null,
  onToggleMute: noop,
  onLeave: noop,
  leaving: false,
  onOpenGroup: null,
  onHandOver: null,
  group: null,
  onDiscuss: noop,
  discussing: false,
  report: fixtureReportFlow(),
  block: fixtureBlockFlow(),
};

function ready(
  data: RoomMember | RoomOutside | RoomInvited,
  more: Partial<Pick<RoomReady, 'toast'>> & { stale?: boolean } = {},
): RoomViewModel {
  const { stale = false, toast = null } = more;
  return {
    status: 'ready',
    data: { ...data, zone: ZONE, toast, onRefresh: noop },
    refreshing: false,
    stale,
  };
}

function member(fields: Partial<RoomMember>): RoomViewModel {
  return ready({ ...roomMember, ...fields });
}

function closed(
  reason: NonNullable<RoomComposer['closed']>['reason'],
  until: string | null = null,
  room: Partial<RoomMember['room']> = {},
): RoomViewModel {
  return member({
    room: { ...ROOM, ...room },
    composer: { ...COMPOSER, attach: [], closed: { reason, until } },
  });
}

export const roomDiscussion = member({});

/** Every kind of message, and one's own in each of its states. */
export const roomMessages = member({
  entries: [
    ...TALK,
    entry(message(45, '15:45', MORGAN, 'This is the last one.', { attachment: AGENDA })),
    entry(message(46, '15:46', MORGAN, null, { attachment: HALL })),
    entry(message(47, '15:47', LEE, null, { attachment: WALK })),
    entry(message(48, '15:48', LEE, null, { shared: SHARED_WARD })),
    entry(message(49, '15:49', null, null, { status: 'removed' })),
    entry(message(50, '15:50', null, 'I moved away, but good luck.')),
    entry(
      own(51, '15:51', 'Thank you both.', {
        replyTo: {
          messageId: fixtureId(99),
          position: null,
          author: null,
          text: null,
          attachment: null,
        },
      }),
    ),
    entry(own(null, '15:52', 'Here is a word that waits.', { status: 'held' })),
    entry(
      own(null, '15:53', null, {
        status: 'processing',
        attachment: { ...HALL, state: 'processing' },
      }),
    ),
    entry(own(null, '15:54', 'I will be there at seven.'), {
      local: { status: 'pending', errorCode: null, isReplyRefused: false },
    }),
    entry(own(null, '15:55', 'Can somebody bring chairs?'), {
      local: { status: 'failed', errorCode: null, isReplyRefused: false },
    }),
  ],
});

function chosen(attachment: ChosenAttachment): RoomViewModel {
  return member({ composer: { ...COMPOSER, attachment } });
}
export const roomFile = chosen(CHOSEN_FILE);
export const roomVideo = chosen(CHOSEN_VIDEO);
export const roomPreparing = chosen({ ...CHOSEN_VIDEO, status: 'preparing', progress: 0.3 });
/** No video and no file can be added: + opens the photos at once. */
export const roomPhotosOnly = ready({
  ...roomMember,
  room: {
    ...GROUP,
    send: { can: true, attachments: ['photo'], links: true, slowModeSeconds: 0, nextAt: null },
  },
  recordHref: null,
  composer: { ...COMPOSER, attach: ['photo'] },
});
export const roomUploading = chosen({ ...CHOSEN_FILE, status: 'uploading', progress: 0.6 });
export const roomWaiting = chosen({ ...CHOSEN_FILE, status: 'waiting' });
export const roomStopped = chosen({ ...CHOSEN_VIDEO, status: 'stopped' });
export const roomNotUploaded = chosen({
  ...CHOSEN_FILE,
  status: 'failed',
  problem: 'uploads_paused',
});
export const roomRefused = chosen({
  ...CHOSEN_FILE,
  name: `${LONG_TEXT.officeTitle}.pdf`,
  size: 31_000_000,
  status: 'refused',
  problem: 'tooLarge',
});

/** One's own that did not pass the check, and a file on its way. */
export const roomBlocked = member({
  entries: [
    ...TALK.slice(-2),
    entry(
      own(null, '15:56', 'The sign-up sheet.', {
        status: 'blocked',
        attachment: { ...AGENDA, state: 'blocked' },
      }),
    ),
    entry(own(null, '15:57', null, { attachment: { ...AGENDA, state: 'processing' } }), {
      local: { status: 'pending', errorCode: null, isReplyRefused: false },
    }),
  ],
});

/** It opens at what is new. */
export const roomNew = member({
  entries: [
    ...TALK,
    ...Array.from({ length: 14 }, (_, at) =>
      entry(
        message(
          45 + at,
          `16:${String(at + 10)}`,
          at % 3 === 0 ? LEE : MORGAN,
          `New line ${String(at + 1)} of the evening.`,
        ),
      ),
    ),
  ],
  newFrom: 44,
  hasUnseen: true,
  atEnd: false,
});

export const roomEmpty = member({ entries: [] });
export const roomGroup = member({
  room: GROUP,
  recordHref: null,
  onOpenGroup: noop,
  onReportRoom: noop,
  onHandOver: noop,
});
/** A video, a file and a photo in a group, somebody else's and one's own. */
export const roomGroupFiles = member({
  room: GROUP,
  recordHref: null,
  onOpenGroup: noop,
  onReportRoom: noop,
  entries: [
    entry(message(41, '15:41', LEE, 'The way to the hall.', { attachment: WALK })),
    entry(message(45, '15:45', MORGAN, 'This is the last one.', { attachment: AGENDA })),
    entry(own(46, '15:46', 'The hall, set up.', { attachment: HALL })),
    entry(own(47, '15:47', null, { attachment: AGENDA })),
  ],
});
export const roomMuted = member({ room: { ...ROOM, muted: true } });
export const roomReplying = member({ composer: { ...COMPOSER, replyTo: QUESTIONS } });
export const roomOlderLoading = member({ older: 'loading' });
export const roomOlderFailed = member({ older: 'failed' });
export const roomNewerFailed = member({ newer: 'failed', atEnd: false });
export const roomSlow = member({
  composer: {
    ...COMPOSER,
    readDraft: () => 'A second thought.',
    nextAt: '2026-11-16T17:00:14.000Z',
  },
});
export const roomPaused = closed('paused');
export const roomReadOnly = closed('read_only');
export const roomArchived = closed('archived');
export const roomRestricted = closed('restricted', '2026-11-20T15:00:00.000Z');
export const roomSuspended = closed('suspended');
export const roomMoved = closed('moved', null, {
  movedTo: {
    kind: 'office',
    id: fixtureId(402),
    slug: 'zz-cedar-bend-school-board',
    name: 'School Board',
    place: 'Cedar Bend',
  },
});

const LONG_FIRST = message(1, '15:35', LONG_PERSON, LONG_TEXT.message);
export const roomLongText = member({
  room: {
    ...ROOM,
    title: LONG_TEXT.officeTitle,
    subject: {
      kind: 'office',
      id: fixtureId(403),
      slug: 'zz-long',
      name: LONG_TEXT.officeTitle,
      place: LONG_TEXT.placeName,
      officeTypeId: 'school-board',
      photo: null,
      photoCredit: null,
      standing: 'current',
    },
  },
  entries: [
    entry(LONG_FIRST),
    entry(
      message(2, '15:36', LEE, LONG_TEXT.url, {
        replyTo: replyOf(LONG_FIRST),
        attachment: { ...AGENDA, name: `${LONG_TEXT.officeTitle}.pdf` },
      }),
    ),
    entry(own(3, '15:37', LONG_TEXT.message, { replyTo: replyOf(LONG_FIRST) })),
  ],
  composer: { ...COMPOSER, replyTo: LONG_FIRST },
});

/** As many messages as are ever held at once. */
export const roomMany = member({
  older: 'more',
  entries: Array.from({ length: 400 }, (_, at) => {
    const minute = 6 * 60 + at;
    const clock = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
    const words = 'words of a longer line '.repeat(1 + (at % 5));
    return entry(
      at % 7 === 0
        ? own(at + 1, clock, `Mine ${String(at)}`)
        : message(at + 1, clock, at % 3 === 0 ? LEE : MORGAN, `Line ${String(at)}, ${words}`),
    );
  }),
});

const SUBJECT = ROOM.subject;

function outside(state: DiscussionState, justLeft = false): RoomViewModel {
  if (SUBJECT === null) throw new Error('The room of the fixtures has a subject.');
  return ready({
    access: 'none',
    subject: SUBJECT,
    recordHref: '/office/zz-cedar-bend-school-board-3',
    state,
    justLeft,
    joining: false,
    onJoin: noop,
  });
}

export const roomOutside = outside('none');
export const roomLeft = outside('left');
export const roomJustLeft = outside('left', true);
export const roomPending = outside('pending');
export const roomFull = outside('full');
export const roomChatLimit = outside('chat_limit');
export const roomJoinsPaused = outside('paused');
export const roomClosed = outside('closed');
export const roomUnavailable = outside('unavailable');

export const roomStale = ready(roomMember, { stale: true });
export const roomLoading: RoomViewModel = { status: 'loading' };
export const roomOffline: RoomViewModel = { status: 'offline', onRetry: noop };
export const roomError: RoomViewModel = { status: 'error', code: 'internal', onRetry: noop };
export const roomNotFound: RoomViewModel = { status: 'error', code: 'not_found', onRetry: noop };
export const roomNoAccess: RoomViewModel = {
  status: 'error',
  code: 'not_found',
  onRetry: noop,
  wasMember: true,
};

const SEALED_GROUP = {
  room: GROUP,
  recordHref: null,
  onOpenGroup: noop,
  onHandOver: noop,
} satisfies Partial<RoomMember>;

export const roomSealed = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({
    notes: [
      {
        key: 'device',
        after: roomMember.entries.at(-1)?.message.id ?? null,
        kind: 'newDevice',
        name: 'Dana Okafor',
        onCompare: noop,
      },
    ],
    standing: Object.fromEntries(
      roomMember.entries
        .filter(({ message }) => message.own)
        .slice(-1)
        .map(({ message }) => [message.id, 'waiting'] as const),
    ),
  }),
});
export const roomSealedDetails = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({ details: sealedFixtures.details.group }),
});
export const roomSealedNotLinked = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({ shut: { reason: 'notLinked', onSync: noop } }),
});
export const roomSealedStopped = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({ shut: { reason: 'stopped' } }),
});
export const roomSealedReport = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({ report: sealedFixtures.reports.group }),
});

const NO_CHANGES: GroupChanges = {
  comeIn: [],
  admins: [],
  noAdmins: [],
  gone: [],
  back: [],
};

/** A question in the place of the message bar. */
function asked(
  changes: Partial<GroupChanges>,
  lead: RoomQuestion['lead'] = null,
  answering: RoomQuestion['answering'] = null,
): RoomViewModel {
  return member({
    ...SEALED_GROUP,
    room: { ...GROUP, role: 'member' },
    onHandOver: null,
    seal: sealedFixtures.sealIn({}),
    question: {
      key: 'question',
      viewer: person(0, 'test_viewer', 'Morgan Fixture'),
      lead,
      changes: { ...NO_CHANGES, ...changes },
      answering,
      onYes: noop,
      onNo: noop,
    },
  });
}
const SAM = person(5, 'sam.reed', 'Sam Reed');
const CAROL = person(6, 'carol.wynn', 'Carol Wynn');
const DANA = person(7, 'dana.okafor', 'Dana Okafor');
const RIVER = person(8, 'test_river', null);
const TO_CAROL = { now: DANA, next: CAROL } as const;

export const roomAskComesIn = asked({ comeIn: [SAM] });
export const roomAskComesInHandle = asked({ comeIn: [RIVER] });
export const roomAskComesInLong = asked({ comeIn: [LONG_PERSON] });
export const roomAskAnswering = asked({ comeIn: [SAM] }, null, 'yes');
export const roomAskComeIn = asked({ comeIn: [SAM, RIVER, LONG_PERSON] });
export const roomAskComeInAndRole = asked({ comeIn: [SAM, RIVER, LEE], admins: [SAM] });
/** So many that the list is searched by scrolling: it draws what is in view. */
export const roomAskComeInMany = asked({
  comeIn: Array.from({ length: 240 }, (_, n) =>
    person(1_000 + n, `test_${String(n + 1)}`, `Fixture ${String(n + 1)}`),
  ),
});
export const roomAskAdmin = asked({ admins: [SAM] });
export const roomAskAdminYou = asked({ admins: ['viewer'] });
export const roomAskNoAdmin = asked({ noAdmins: [SAM] });
export const roomAskRoles = asked({ admins: [SAM], noAdmins: [LEE] });
export const roomAskGoes = asked({ gone: [SAM] });
export const roomAskLeads = asked({}, TO_CAROL);
export const roomAskLeadsFromYou = asked({}, { now: 'viewer', next: CAROL });
export const roomAskLeadsYou = asked({}, { now: DANA, next: 'viewer' });
/** The yes takes somebody in as well, so the question says it. */
export const roomAskLeadsAndIn = asked({ comeIn: [SAM] }, TO_CAROL);
export const roomAskLeadsAndMore = asked(
  { comeIn: [SAM, JO, LEE], admins: [DANA, 'viewer'], noAdmins: [LONG_PERSON], gone: [null] },
  TO_CAROL,
);
const backOf = (...people: UserSummary[]): Partial<GroupChanges> => ({
  back: people.map((somebody) => ({ somebody, devices: [null] })),
});
export const roomAskBack = asked(backOf(SAM));
export const roomAskBackLong = asked(backOf(LONG_PERSON));
export const roomAskBackSeveral = asked(backOf(SAM, RIVER, LONG_PERSON));
/** The own devices have names here. */
export const roomAskBackYou = asked({
  back: [{ somebody: 'viewer', devices: ['Old iPhone', 'Library computer'] }],
});
const missingOf = (...people: GroupSomebody[]): GroupChanges['back'] =>
  people.map((somebody) => ({ somebody, devices: [] }));
export const roomAskMissing = asked({ back: missingOf(SAM) });
export const roomAskMissingYou = asked({ back: missingOf('viewer') });
export const roomAskMissingSeveral = asked({ back: missingOf(SAM, RIVER, LONG_PERSON) });
/** The graver one of the two makes the sentence. */
export const roomAskBackAndMissing = asked({
  back: [...missingOf(RIVER, 'viewer'), { somebody: SAM, devices: [null] }],
});
/** A yes would change nothing that can be said: nothing is asked. */
export const roomAskNothing = asked({});
export const roomAskLeadsAndBack = asked(backOf(SAM), TO_CAROL);
/** After a no to who leads. */
export const roomUndecided = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({ shut: { reason: 'undecided', onAsk: noop } }),
});

const AT_TOP = { key: 'encrypted', after: null, kind: 'encrypted' } as const;
/** As its members see it on most days. */
export const roomSealedOpen = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({ notes: [AT_TOP] }),
});
/** Just made, or just joined: what was written before is not here. */
export const roomSealedEmpty = member({
  ...SEALED_GROUP,
  entries: [],
  seal: sealedFixtures.sealIn({ notes: [AT_TOP] }),
});
/** The person said yes, and no device of the group has let this one in yet. */
export const roomSealedJoining = member({
  ...SEALED_GROUP,
  room: { ...GROUP, role: 'member' },
  onHandOver: null,
  entries: [],
  seal: sealedFixtures.sealIn({ notes: [AT_TOP], shut: { reason: 'joining' } }),
});
export const roomSealedLeaving = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({}),
  leaving: true,
});
/** Out of the group; the devices of the others have not all taken it in. */
export const roomSealedLeft = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({ shut: { reason: 'leaving' } }),
});
export const roomSealedWaiting = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({ notes: [AT_TOP], shut: { reason: 'waiting' } }),
});
const OUT = { room: { ...GROUP, role: 'member' }, onHandOver: null, onDelete: noop } as const;
/** Out of it, by their own press or by somebody else's: what was written up to then stays. */
export const roomSealedGone = member({
  ...SEALED_GROUP,
  ...OUT,
  seal: sealedFixtures.sealIn({ notes: [AT_TOP], shut: { reason: 'left' } }),
});
export const roomSealedTakenOut = member({
  ...SEALED_GROUP,
  ...OUT,
  seal: sealedFixtures.sealIn({ notes: [AT_TOP], shut: { reason: 'removed' } }),
});
export const roomSealedNoRoom = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({ shut: { reason: 'noRoom' } }),
});
/** The newest held here stand at once; what came since is read in behind them, a page at a time. */
export const roomSealedReadingOn = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({}),
  newer: 'loading',
  atEnd: false,
});
export const roomSealedOlder = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({}),
  older: 'loading',
});
/** What is answered is not on this device, or is not what the answer says it is: both read the same. */
export const roomSealedReplyGone = member({
  ...SEALED_GROUP,
  seal: sealedFixtures.sealIn({}),
  entries: [
    ...roomMember.entries,
    entry(
      message(9, '15:41', LEE, 'Yes, that one works for me.', {
        replyTo: {
          ...replyOf(QUESTIONS),
          position: null,
          author: null,
          text: null,
          attachment: null,
        },
      }),
    ),
  ],
});

function invitedTo(more: Partial<RoomInvited> = {}): RoomViewModel {
  return ready({
    access: 'invited',
    name: GROUP.title,
    inviter: DANA,
    people: 12,
    isFull: false,
    answering: null,
    onJoin: noop,
    onNotNow: noop,
    ...more,
  });
}
export const roomInvited = invitedTo();
export const roomInvitedJoining = invitedTo({ answering: 'join' });
/** Somebody else than the one who invited was faster to let this person in. */
export const roomInvitedLetIn = invitedTo({ letInBy: SAM });
export const roomInvitedFull = invitedTo({ people: 1_000, isFull: true });
export const roomInvitedLong = invitedTo({ name: LONG_TEXT.officeTitle, inviter: LONG_PERSON });
