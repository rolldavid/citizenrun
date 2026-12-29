import { localDateTimeIn } from '@citizenrun/shared';
import type {
  ActivityOfficeRef,
  ActivityRoomRef,
  NotificationView,
  NotificationsPage,
  PersonSummary,
  UserSummary,
} from '@citizenrun/shared';

import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import {
  FIXTURE_BELL_ID,
  FIXTURE_DIAZ_ID,
  fixtureUser as socialUser,
} from '@/lib/view-models/__fixtures__/social';

import { buildActivity } from './activity.build';
import type { ClaimAction } from './activity.build';
import type { ActivityViewModel } from './activity.types';

// Invented rows for the Activity screen: offices titled Fixture in the state ZZ, users test_ames,
// test_bell, test_cruz and test_diaz, and the people Fixture Candidate Lee and Fixture Candidate Ortiz. Every date is relative to the day the module loads in the fixtures' zone,
// so a capture reads "Today" and "Yesterday" and a deadline is never in the past by accident.

const ZONE = 'America/New_York';
const DAY_MS = 86_400_000;

/** The local date `dayOffset` days from today in the fixtures' zone, as YYYY-MM-DD. */
function fixtureDate(dayOffset: number): string {
  const [year, month, day] = localDateTimeIn(ZONE, new Date()).date.split('-').map(Number);
  const midnight = Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1);
  return new Date(midnight + dayOffset * DAY_MS).toISOString().slice(0, 10);
}

function wallClockMs(date: string, time: string): number {
  const [year, month, day] = date.split('-').map(Number);
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  return Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1, hour, minute);
}

/** The ISO instant of the local time `hhmm` on the fixture day `dayOffset` in the fixtures' zone. */
function fixtureInstant(dayOffset: number, hhmm: string): string {
  const wall = wallClockMs(fixtureDate(dayOffset), hhmm);
  let guess = wall;
  // Two corrections settle the zone's offset, daylight saving included.
  for (let round = 0; round < 2; round += 1) {
    const local = localDateTimeIn(ZONE, new Date(guess));
    guess += wall - wallClockMs(local.date, local.time);
  }
  return new Date(guess).toISOString();
}

function fixtureId(n: number): string {
  return `01890000-0000-7000-8000-${String(1700 + n).padStart(12, '0')}`;
}

const ELECTION_ID = fixtureId(90);
const DECLARATION_ID = fixtureId(91);
const EXPORT_ID = fixtureId(92);

function fixtureUser(n: number, handle: string, name: string): UserSummary {
  return {
    id: fixtureId(50 + n),
    handle,
    name,
    avatar: null,
    claimedPerson: null,
    viewer: { following: false },
  };
}

const AMES = fixtureUser(1, 'test_ames', 'Ames Fixture');
const BELL = fixtureUser(2, 'test_bell', 'Bell Fixture');
const CRUZ = fixtureUser(3, 'test_cruz', 'Cruz Fixture');

const TREASURER: ActivityOfficeRef = {
  id: fixtureId(60),
  slug: 'fixture-county-treasurer',
  title: 'Fixture County Treasurer',
  jurisdictionName: 'Fixture County',
  officeTypeId: 'county-treasurer',
};

const SCHOOL_BOARD: ActivityOfficeRef = {
  id: fixtureId(61),
  slug: 'fixture-school-board-member',
  title: 'Fixture School Board Member',
  jurisdictionName: 'Fixture School District',
  officeTypeId: 'school-board',
};

type Common = Pick<
  NotificationView,
  'id' | 'createdAt' | 'read' | 'pinned' | 'count' | 'actors' | 'actorCount'
>;

function common(n: number, createdAt: string, read: boolean, actors: UserSummary[] = []): Common {
  return {
    id: fixtureId(n),
    createdAt,
    read,
    pinned: false,
    count: 1,
    actors,
    actorCount: actors.length,
  };
}

function declared(
  n: number,
  createdAt: string,
  read: boolean,
  actor: UserSummary,
  office: ActivityOfficeRef,
): NotificationView {
  return {
    ...common(n, createdAt, read, [actor]),
    type: 'public_declaration',
    office,
    declarationId: fixtureId(100 + n),
  };
}

function reminder(
  n: number,
  createdAt: string,
  fields: {
    office: ActivityOfficeRef;
    declarationId: string | null;
    days: number;
    closesOn: string;
    closesTime: string | null;
    timezone: string | null;
    read?: boolean;
  },
): NotificationView {
  return {
    ...common(n, createdAt, fields.read ?? false),
    type: 'deadline_reminder',
    office: fields.office,
    electionId: ELECTION_ID,
    declarationId: fields.declarationId,
    days: fields.days,
    closesOn: fields.closesOn,
    closesTime: fields.closesTime,
    timezone: fields.timezone,
  };
}

// The social rows' actors and posts: the shared social fixtures' accounts and test patterns.
const S_AMES = socialUser();
const S_BELL = socialUser({
  id: FIXTURE_BELL_ID,
  handle: 'test_bell',
  name: 'Bell Fixture',
  avatar: null,
});
const S_CRUZ = socialUser({
  id: fixtureId(53),
  handle: 'test_cruz',
  name: 'Cruz Fixture',
});
const S_DIAZ = socialUser({
  id: FIXTURE_DIAZ_ID,
  handle: 'test_diaz',
  name: 'Diaz Fixture',
  avatar: null,
});

const NEIGHBORS: ActivityRoomRef = {
  id: fixtureId(70),
  kind: 'group',
  name: 'Fixture Neighbors',
  subject: null,
};

/** The discussion of an office. */
function discussionOf(office: ActivityOfficeRef): ActivityRoomRef {
  return {
    id: fixtureId(71),
    kind: 'discussion',
    name: null,
    subject: {
      kind: 'office',
      id: office.id,
      slug: office.slug,
      name: office.title,
      place: office.jurisdictionName,
    },
  };
}

/** A group of `count` rows by these actors, the newest first; `actorCount` the distinct actors. */
function social(
  n: number,
  createdAt: string,
  read: boolean,
  actors: UserSummary[],
  actorCount = actors.length,
): Common {
  return { ...common(n, createdAt, read, actors), count: actorCount, actorCount };
}

function answered(
  n: number,
  createdAt: string,
  read: boolean,
  room: ActivityRoomRef,
  actors: UserSummary[],
  actorCount = actors.length,
): NotificationView {
  return {
    ...social(n, createdAt, read, actors, actorCount),
    type: 'room_reply',
    room,
    messageId: fixtureId(100 + n),
    position: n,
  };
}

const GROUPED_REPLIES = answered(
  6,
  fixtureInstant(0, '07:50'),
  true,
  NEIGHBORS,
  [S_BELL, S_CRUZ],
  3,
);

const MIXED_ITEMS: NotificationView[] = [
  declared(1, fixtureInstant(0, '10:40'), false, AMES, TREASURER),
  declared(2, fixtureInstant(0, '09:15'), true, BELL, SCHOOL_BOARD),
  {
    ...common(3, fixtureInstant(0, '08:05'), true),
    type: 'account_notice',
    notice: 'export_ready',
    subjectType: 'export',
    subjectId: EXPORT_ID,
  },
  GROUPED_REPLIES,
  reminder(4, fixtureInstant(-1, '09:00'), {
    office: TREASURER,
    declarationId: DECLARATION_ID,
    days: 30,
    closesOn: fixtureDate(30),
    closesTime: null,
    timezone: 'America/New_York',
    read: true,
  }),
  declared(5, fixtureInstant(-1, '07:30'), true, CRUZ, SCHOOL_BOARD),
];

const SOCIAL_ITEMS: NotificationView[] = [
  { ...social(44, fixtureInstant(0, '08:30'), false, [S_AMES]), type: 'follow' },
  { ...social(45, fixtureInstant(-1, '18:00'), true, [S_BELL, S_CRUZ, S_DIAZ], 5), type: 'follow' },
  {
    ...common(46, fixtureInstant(-1, '12:00'), true),
    type: 'report_outcome',
    reportId: fixtureId(146),
    outcome: 'dismissed',
  },
  {
    ...common(47, fixtureInstant(-1, '10:00'), true),
    type: 'report_outcome',
    reportId: fixtureId(147),
    outcome: 'actioned',
  },
];

function newChat(
  n: number,
  createdAt: string,
  read: boolean,
  actor: UserSummary,
): NotificationView {
  return {
    ...social(n, createdAt, read, [actor]),
    type: 'new_chat',
    conversationId: fixtureId(170),
  };
}

function invited(
  n: number,
  createdAt: string,
  read: boolean,
  actor: UserSummary,
): NotificationView {
  return {
    ...social(n, createdAt, read, [actor]),
    type: 'group_invited',
    invitationId: fixtureId(171),
    groupName: 'Fixture Neighbors',
  };
}

function added(
  n: number,
  createdAt: string,
  read: boolean,
  discussionCount: number,
): NotificationView {
  return {
    ...common(n, createdAt, read),
    type: 'discussion_added',
    room: discussionOf(TREASURER),
    discussionCount,
  };
}

// What the chats tell: unread today, read yesterday, and each at its longest.
const CHAT_ITEMS: NotificationView[] = [
  invited(80, fixtureInstant(0, '11:30'), false, S_CRUZ),
  newChat(81, fixtureInstant(0, '10:50'), false, S_BELL),
  answered(82, fixtureInstant(0, '10:20'), false, discussionOf(TREASURER), [S_DIAZ]),
  added(83, fixtureInstant(0, '09:40'), true, 1),
  answered(84, fixtureInstant(-1, '17:00'), true, NEIGHBORS, [S_AMES, S_BELL], 6),
  added(85, fixtureInstant(-1, '16:00'), true, 4),
  ...[
    invited(86, fixtureInstant(-1, '12:00'), true, S_AMES),
    newChat(87, fixtureInstant(-1, '11:00'), true, S_DIAZ),
    answered(88, fixtureInstant(-1, '10:00'), true, discussionOf(TREASURER), [S_CRUZ]),
    added(89, fixtureInstant(-1, '09:00'), true, 1),
  ].map(longRow),
];

const FOLLOW_BACK_ITEMS: NotificationView[] = [
  {
    ...social(50, fixtureInstant(0, '10:00'), false, [{ ...S_AMES, viewer: { following: true } }]),
    type: 'follow',
  },
];

function notice(
  n: number,
  createdAt: string,
  kind: Extract<NotificationView, { type: 'account_notice' }>['notice'],
  subjectType: Extract<NotificationView, { type: 'account_notice' }>['subjectType'],
): NotificationView {
  return {
    // The suspension is the one unread row.
    ...common(n, createdAt, n !== 60),
    type: 'account_notice',
    notice: kind,
    subjectType,
    subjectId: fixtureId(100 + n),
  };
}

// The suspension's reason is not part of the row: the screen words it from the notice alone.
const ACCOUNT_NOTICE_ITEMS: NotificationView[] = [
  notice(60, fixtureInstant(0, '11:00'), 'suspended', 'user'),
  notice(61, fixtureInstant(0, '09:00'), 'restored', 'user'),
  notice(62, fixtureInstant(-1, '15:00'), 'content_removed', 'post'),
  notice(64, fixtureInstant(-1, '08:00'), 'profile_reset', 'user'),
];

function candidate(n: number, slug: string, name: string, claimed: boolean): PersonSummary {
  return {
    id: fixtureId(n),
    slug,
    name,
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
    claimed,
    rosterOnly: false,
    retiredAt: null,
    viewer: { following: false },
  };
}

const LEE = candidate(200, 'fixture-candidate-lee', 'Fixture Candidate Lee', true);
const ORTIZ = candidate(201, 'fixture-candidate-ortiz', 'Fixture Candidate Ortiz', false);
const LEE_CANDIDACY_ID = fixtureId(202);
const ORTIZ_CANDIDACY_ID = fixtureId(203);

function claimPrompt(n: number, createdAt: string, read: boolean): NotificationView {
  return {
    ...common(n, createdAt, read),
    pinned: true,
    type: 'claim_prompt',
    office: TREASURER,
    person: ORTIZ,
    candidacyId: ORTIZ_CANDIDACY_ID,
  };
}

function claimDecision(
  n: number,
  createdAt: string,
  person: PersonSummary,
  decision: 'approved' | 'rejected' | 'revoked',
): NotificationView {
  return {
    ...common(n, createdAt, true),
    type: 'claim_decision',
    person,
    claimId: fixtureId(100 + n),
    decision,
  };
}

function linksNotice(
  n: number,
  createdAt: string,
  kind: 'links_approved' | 'links_rejected',
): NotificationView {
  return {
    ...common(n, createdAt, true),
    type: 'account_notice',
    notice: kind,
    subjectType: 'person',
    subjectId: LEE.id,
  };
}

// Filings, claims, help offers and the links notices over two days; the new filing and the
// grouped help offer are unread, and the opened claim prompt is listed in its day.
const CANDIDATE_ITEMS: NotificationView[] = [
  {
    ...common(210, fixtureInstant(0, '11:10'), false),
    type: 'new_filing',
    office: TREASURER,
    person: LEE,
    candidacyId: LEE_CANDIDACY_ID,
    electionDate: null,
  },
  {
    ...common(211, fixtureInstant(0, '10:30'), false, [AMES, BELL, CRUZ]),
    count: 3,
    type: 'help_offer',
  },
  claimDecision(212, fixtureInstant(0, '09:45'), LEE, 'approved'),
  linksNotice(213, fixtureInstant(0, '09:00'), 'links_approved'),
  { ...common(214, fixtureInstant(0, '08:15'), true, [BELL]), type: 'help_offer' },
  claimDecision(215, fixtureInstant(-1, '17:00'), ORTIZ, 'rejected'),
  claimPrompt(216, fixtureInstant(-1, '14:00'), true),
  claimDecision(217, fixtureInstant(-1, '11:00'), ORTIZ, 'revoked'),
  linksNotice(218, fixtureInstant(-1, '09:30'), 'links_rejected'),
];

const PINNED_ITEMS: NotificationView[] = [
  {
    ...common(10, fixtureInstant(0, '11:20'), false),
    pinned: true,
    type: 'deadline_changed',
    office: TREASURER,
    electionId: ELECTION_ID,
    declarationId: DECLARATION_ID,
    changedFields: ['closes_on'],
  },
  {
    ...common(11, fixtureInstant(-1, '16:45'), false),
    pinned: true,
    type: 'deadline_changed',
    office: SCHOOL_BOARD,
    electionId: null,
    declarationId: fixtureId(111),
    changedFields: ['fee_cents', 'signatures'],
  },
  // The API lists the changed deadlines first, so the prompt stands after them whatever its time.
  claimPrompt(219, fixtureInstant(0, '11:40'), false),
];

function governmentEnds(
  n: number,
  createdAt: string,
  read: boolean,
  office: ActivityOfficeRef,
  days: number,
): NotificationView {
  return {
    ...common(n, createdAt, read),
    pinned: true,
    type: 'government_ends',
    office,
    declarationId: fixtureId(n + 100),
    endsOn: fixtureDate(days),
    timezone: 'America/Chicago',
    sourceUrl: 'https://laws.example.test/fixture-order',
  };
}

const GOVERNMENT_ENDS_PINNED: NotificationView[] = [
  governmentEnds(240, fixtureInstant(0, '11:00'), false, TREASURER, 200),
];

const GOVERNMENT_ENDS_ITEMS: NotificationView[] = [
  governmentEnds(241, fixtureInstant(-1, '10:00'), true, SCHOOL_BOARD, 90),
  governmentEnds(242, fixtureInstant(-1, '09:00'), true, TREASURER, -5),
  governmentEnds(243, fixtureInstant(-1, '08:00'), true, longOffice(TREASURER), 90),
];

const REPRESENTATIVE: ActivityOfficeRef = {
  id: fixtureId(62),
  slug: 'fixture-us-house-district-7',
  title: 'U.S. Representative, Fixture District 7',
  jurisdictionName: 'Fixture State',
  officeTypeId: 'us-house',
};

function newVote(
  n: number,
  createdAt: string,
  read: boolean,
  fields: { person: PersonSummary; option: string; rollCallCount?: number },
): NotificationView {
  return {
    ...common(n, createdAt, read),
    type: 'new_vote',
    office: REPRESENTATIVE,
    person: fields.person,
    voteDate: fixtureDate(-3),
    rollCallCount: fields.rollCallCount ?? 1,
    issueIds: [],
    vote: {
      measureNumber: 'H.R. 7001',
      measureTitle: 'Fixture Housing Supply Act',
      voteBasis: 'named',
      option: fields.option,
      itemUrl: 'https://rolls.example.test/fixture/7001',
    },
  };
}

function newMoney(
  n: number,
  createdAt: string,
  read: boolean,
  fields: { person: PersonSummary; cents: number; beforeCents?: number; people?: number },
): NotificationView {
  return {
    ...common(n, createdAt, read),
    count: fields.people ?? 1,
    type: 'new_money',
    office: REPRESENTATIVE,
    person: fields.person,
    scope: 'federal',
    cycle: 2026,
    totalReceiptsCents: fields.cents,
    asOf: fixtureDate(-20),
    before:
      fields.beforeCents === undefined
        ? null
        : { totalReceiptsCents: fields.beforeCents, asOf: fixtureDate(-110) },
    sourceUrl: 'https://filings.example.test/fixture/6',
  };
}

function registered(
  n: number,
  createdAt: string,
  read: boolean,
  person: PersonSummary,
): NotificationView {
  return {
    ...common(n, createdAt, read),
    type: 'new_registration',
    office: REPRESENTATIVE,
    person,
    candidacyId: fixtureId(n + 100),
    electionDate: null,
  };
}

// The news of an office the viewer follows, one unread row of each kind today; yesterday a holder
// who missed a vote, and each kind at its longest.
const ALERT_ITEMS: NotificationView[] = [
  newVote(250, fixtureInstant(0, '11:00'), false, { person: LEE, option: 'no' }),
  newMoney(251, fixtureInstant(0, '10:30'), false, {
    person: ORTIZ,
    cents: 15_200_000,
    beforeCents: 11_840_000,
  }),
  registered(252, fixtureInstant(0, '10:00'), false, ORTIZ),
  newVote(253, fixtureInstant(-1, '12:00'), true, { person: LEE, option: 'not_voting' }),
  ...[
    newVote(254, fixtureInstant(-1, '11:00'), true, {
      person: LEE,
      option: 'yes',
      rollCallCount: 4,
    }),
    newMoney(255, fixtureInstant(-1, '10:00'), true, {
      person: ORTIZ,
      cents: LONG_NUMBERS.moneyCents,
      people: 3,
    }),
    registered(256, fixtureInstant(-1, '09:00'), true, ORTIZ),
  ].map(longRow),
];

function resultCertified(
  n: number,
  createdAt: string,
  read: boolean,
  officeCount = 1,
  person: PersonSummary | null = null,
): NotificationView {
  return {
    ...common(n, createdAt, read),
    type: 'result_certified',
    office: REPRESENTATIVE,
    person,
    electionDate: fixtureDate(-30),
    officeCount,
    sourceUrl: 'https://results.example.test/fixture',
  };
}

function holderChanged(
  n: number,
  createdAt: string,
  read: boolean,
  moreCount: number,
  officeCount = 1,
): NotificationView {
  return {
    ...common(n, createdAt, read),
    type: 'holder_changed',
    office: moreCount === 0 ? TREASURER : SCHOOL_BOARD,
    person: LEE,
    since: fixtureDate(-4),
    moreCount,
    officeCount,
    sourceUrl: 'https://council.example.test/fixture',
  };
}

// Certified results and new holders of followed offices: unread today, one row each for many
// offices, and each at its longest.
const OFFICE_NEWS_ITEMS: NotificationView[] = [
  resultCertified(265, fixtureInstant(0, '11:30'), false, 12),
  holderChanged(266, fixtureInstant(0, '11:15'), true, 0, 7),
  resultCertified(260, fixtureInstant(0, '11:00'), false),
  holderChanged(261, fixtureInstant(0, '10:30'), false, 0),
  holderChanged(262, fixtureInstant(0, '10:00'), true, 2),
  ...[
    resultCertified(263, fixtureInstant(-1, '11:00'), true),
    holderChanged(264, fixtureInstant(-1, '10:00'), true, 2),
  ].map(longRow),
];

const REMINDER_ITEMS: NotificationView[] = [
  reminder(20, fixtureInstant(0, '09:00'), {
    office: TREASURER,
    declarationId: DECLARATION_ID,
    days: 12,
    closesOn: fixtureDate(12),
    closesTime: '17:00',
    timezone: 'America/Chicago',
  }),
  reminder(21, fixtureInstant(0, '08:30'), {
    office: SCHOOL_BOARD,
    declarationId: null,
    days: 3,
    closesOn: fixtureDate(3),
    closesTime: null,
    timezone: 'America/New_York',
  }),
  reminder(22, fixtureInstant(0, '08:00'), {
    office: SCHOOL_BOARD,
    declarationId: fixtureId(122),
    days: 0,
    closesOn: fixtureDate(-2),
    closesTime: null,
    timezone: 'America/New_York',
  }),
];

function filed(
  n: number,
  createdAt: string,
  read: boolean,
  person: PersonSummary,
): NotificationView {
  return {
    ...common(n, createdAt, read),
    type: 'new_filing',
    office: TREASURER,
    person,
    candidacyId: LEE_CANDIDACY_ID,
    electionDate: fixtureDate(120),
  };
}

function candidacyChanged(
  n: number,
  createdAt: string,
  read: boolean,
  person: PersonSummary,
  news: Extract<NotificationView, { type: 'candidacy_changed' }>['news'],
): NotificationView {
  return {
    ...common(n, createdAt, read),
    type: 'candidacy_changed',
    office: TREASURER,
    person,
    candidacyId: ORTIZ_CANDIDACY_ID,
    news,
    electionDate: fixtureDate(120),
  };
}

// The news of the races a person follows: who files, what a list changes about a candidate, and the
// results of a race somebody they follow was in.
const RACE_ITEMS: NotificationView[] = [
  filed(270, fixtureInstant(0, '11:20'), false, LEE),
  candidacyChanged(271, fixtureInstant(0, '11:00'), false, ORTIZ, 'withdrawn'),
  candidacyChanged(272, fixtureInstant(0, '10:40'), false, LEE, 'on_ballot'),
  resultCertified(273, fixtureInstant(0, '09:30'), true, 1, LEE),
  candidacyChanged(274, fixtureInstant(-1, '18:00'), true, ORTIZ, 'again'),
  candidacyChanged(275, fixtureInstant(-1, '17:00'), true, LEE, 'qualified'),
  candidacyChanged(276, fixtureInstant(-1, '16:00'), true, LEE, 'advanced'),
  candidacyChanged(277, fixtureInstant(-1, '15:00'), true, ORTIZ, 'disqualified'),
  longRow(candidacyChanged(278, fixtureInstant(-1, '14:00'), true, ORTIZ, 'withdrawn')),
];

/** The user with a name and a handle at their limits; one with no name keeps none. */
function longUser(user: UserSummary): UserSummary {
  return {
    ...user,
    name: user.name === null ? null : LONG_TEXT.personName,
    handle: LONG_TEXT.handle,
  };
}

function longOffice(office: ActivityOfficeRef): ActivityOfficeRef {
  return { ...office, title: LONG_TEXT.officeTitle, jurisdictionName: LONG_TEXT.placeName };
}

function longRoom(room: ActivityRoomRef): ActivityRoomRef {
  return {
    ...room,
    name: room.name === null ? null : LONG_TEXT.officeTitle,
    subject: room.subject === null ? null : { ...room.subject, name: LONG_TEXT.officeTitle },
  };
}

/** The row with every name, handle and count of people it holds at its longest. */
function longRow(n: NotificationView): NotificationView {
  const row: NotificationView = {
    ...n,
    actors: n.actors.map(longUser),
    ...(n.actorCount > 1 ? { count: LONG_NUMBERS.count, actorCount: LONG_NUMBERS.count } : {}),
  };
  switch (row.type) {
    case 'group_invited':
      return { ...row, groupName: LONG_TEXT.officeTitle };
    case 'discussion_added':
    case 'room_reply':
      return { ...row, room: longRoom(row.room) };
    case 'public_declaration':
    case 'deadline_reminder':
    case 'deadline_unsettled':
    case 'deadline_changed':
    case 'government_ends':
    case 'result_certified':
      return { ...row, office: longOffice(row.office) };
    case 'new_vote':
      return {
        ...row,
        office: longOffice(row.office),
        person: { ...row.person, name: LONG_TEXT.personName },
        vote: row.vote === null ? null : { ...row.vote, measureTitle: LONG_TEXT.caption },
      };
    case 'new_filing':
    case 'claim_prompt':
    case 'new_registration':
    case 'candidacy_changed':
    case 'new_money':
    case 'holder_changed':
      return {
        ...row,
        office: longOffice(row.office),
        person: { ...row.person, name: LONG_TEXT.personName },
      };
    case 'claim_decision':
      return { ...row, person: { ...row.person, name: LONG_TEXT.personName } };
    case 'like':
    case 'comment':
    case 'reply':
    case 'repost':
    case 'follow':
    case 'tag':
    case 'help_offer':
    case 'report_outcome':
    case 'account_notice':
    case 'new_chat':
      return row;
  }
}

/** The newest row first, as the API lists them. */
function newestFirst(items: readonly NotificationView[]): NotificationView[] {
  return [...items].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

// activityMixed's rows, and a decision that names a candidate.
const LONG_ITEMS: NotificationView[] = newestFirst([
  ...MIXED_ITEMS,
  ...CANDIDATE_ITEMS.filter((n) => n.type === 'claim_decision' && n.decision === 'approved'),
]).map(longRow);

const NAMELESS = { ...AMES, name: null };

// Deadline rows with no closing time, zone, election or plan known, and rows about an account with
// no name.
const UNKNOWN_ITEMS: NotificationView[] = [
  reminder(230, fixtureInstant(0, '09:00'), {
    office: TREASURER,
    declarationId: null,
    days: 12,
    closesOn: fixtureDate(12),
    closesTime: null,
    timezone: null,
  }),
  declared(231, fixtureInstant(0, '08:30'), true, NAMELESS, SCHOOL_BOARD),
  {
    ...social(232, fixtureInstant(0, '08:00'), true, [NAMELESS]),
    type: 'follow',
  },
  reminder(233, fixtureInstant(-1, '09:00'), {
    office: SCHOOL_BOARD,
    declarationId: null,
    days: 0,
    closesOn: fixtureDate(-2),
    closesTime: null,
    timezone: null,
    read: true,
  }),
];

const UNKNOWN_PINNED: NotificationView[] = [
  {
    ...common(234, fixtureInstant(0, '10:15'), false),
    pinned: true,
    type: 'deadline_changed',
    office: TREASURER,
    electionId: null,
    declarationId: DECLARATION_ID,
    changedFields: ['closes_on'],
  },
];

function page(items: NotificationView[], pinned: NotificationView[] = []): NotificationsPage {
  return { items, nextCursor: null, pinned };
}

type Ready = Extract<ActivityViewModel, { status: 'ready' }>;
type ReadyData = Ready['data'];
type PushState = ReadyData['push'];

const PUSH_ON: PushState = {
  supported: true,
  permission: 'granted',
  onEnable: noop,
  onOpenSettings: noop,
};

function ready(
  pageValue: NotificationsPage,
  overrides: {
    push?: Partial<PushState>;
    list?: ReadyData['list']['status'];
    stale?: boolean;
    claim?: ClaimAction['status'];
  } = {},
): Ready {
  const claim: ClaimAction = { kind: 'claim', status: overrides.claim ?? 'idle', onPress: noop };
  const { pinned, days } = buildActivity({
    pages: [pageValue],
    zone: ZONE,
    onOpen: noop,
    onToggleFollow: noop,
    claimAction: () => claim,
  });
  return {
    status: 'ready',
    data: {
      pinned,
      days,
      list: { status: overrides.list ?? 'end', onEndReached: noop, onRetryMore: noop },
      push: { ...PUSH_ON, ...overrides.push },
      exploreHref: '/explore',
      zone: ZONE,
      onRefresh: noop,
      onMarkAllRead: pageValue.items.some((n) => !n.read) && overrides.stale !== true ? noop : null,
    },
    refreshing: false,
    stale: overrides.stale ?? false,
  };
}

export const activityLoading = { status: 'loading' } satisfies ActivityViewModel;

export const activityError = {
  status: 'error',
  code: 'unavailable',
  onRetry: noop,
} satisfies ActivityViewModel;

export const activityOffline = { status: 'offline', onRetry: noop } satisfies ActivityViewModel;

export const activityMixed = ready(page(MIXED_ITEMS)) satisfies ActivityViewModel;

export const activityStale = ready(page(MIXED_ITEMS), {
  stale: true,
}) satisfies ActivityViewModel;

export const activityPinned = ready(page(MIXED_ITEMS, PINNED_ITEMS)) satisfies ActivityViewModel;

export const activityClaimSent = ready(page(MIXED_ITEMS, PINNED_ITEMS), {
  claim: 'sent',
}) satisfies ActivityViewModel;

export const activityCandidates = ready(page(CANDIDATE_ITEMS)) satisfies ActivityViewModel;

export const activityReminders = ready(page(REMINDER_ITEMS)) satisfies ActivityViewModel;

export const activityEmpty = ready(page([])) satisfies ActivityViewModel;

export const activityPushOff = ready(page(MIXED_ITEMS), {
  push: { permission: 'denied' },
}) satisfies ActivityViewModel;

export const activityPushBlocked = ready(page(MIXED_ITEMS), {
  push: { permission: 'blocked' },
}) satisfies ActivityViewModel;

export const activityLoadingMore = ready(page(MIXED_ITEMS), {
  list: 'loadingMore',
}) satisfies ActivityViewModel;

export const activityMoreFailed = ready(page(MIXED_ITEMS), {
  list: 'moreFailed',
}) satisfies ActivityViewModel;

export const activityAllUnknown = ready(
  page(UNKNOWN_ITEMS, UNKNOWN_PINNED),
) satisfies ActivityViewModel;

export const activityLongText = ready(
  page(LONG_ITEMS, PINNED_ITEMS.map(longRow)),
) satisfies ActivityViewModel;

export const activitySocial = ready(page(SOCIAL_ITEMS)) satisfies ActivityViewModel;

export const activityChats = ready(page(CHAT_ITEMS)) satisfies ActivityViewModel;

export const activityRaces = ready(page(RACE_ITEMS)) satisfies ActivityViewModel;

export const activityFollowBack = ready(page(FOLLOW_BACK_ITEMS)) satisfies ActivityViewModel;

export const activityAccountNotices = ready(page(ACCOUNT_NOTICE_ITEMS)) satisfies ActivityViewModel;

export const activityAlerts = ready(page(ALERT_ITEMS)) satisfies ActivityViewModel;

export const activityOfficeNews = ready(page(OFFICE_NEWS_ITEMS)) satisfies ActivityViewModel;

export const activityGovernmentEnds = ready(
  page(GOVERNMENT_ENDS_ITEMS, GOVERNMENT_ENDS_PINNED),
) satisfies ActivityViewModel;
