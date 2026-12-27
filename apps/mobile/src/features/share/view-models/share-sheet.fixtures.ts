import { LIMITS } from '@citizenrun/shared';
import type { SharedThing, SharePerson } from '@citizenrun/shared';

import { noop } from '@/lib/view-models/__fixtures__/common';
import { FIXTURE_PHOTO_1X1 } from '@/ui/components/__fixtures__/media';
import { FIXTURE_NOW, OFFICE_FIXTURES } from '@/ui/present/office-summary.fixtures';

import type { ShareSheetViewModel } from './share-sheet.types';

// The states of the share window, for its previews and tests. Every person and place is invented,
// and every callback does nothing.

/** The moment the fixtures are read at. */
export const SHARE_FIXTURE_NOW = FIXTURE_NOW;

const CHECKED_AT = '2026-11-09T15:00:00Z';
const SOURCE = {
  url: 'https://records.example.test/fixture',
  domain: 'records.example.test',
  checkedAt: CHECKED_AT,
  confidence: 'high',
} as const;

const { known } = OFFICE_FIXTURES;

const PERSON: SharePerson = {
  id: '01890000-0000-7000-8000-000000000811',
  slug: 'fixture-holder',
  name: 'Fixture Holder',
  avatar: {
    kind: 'image',
    ...FIXTURE_PHOTO_1X1,
    thumb: null,
    poster: null,
    durationMs: null,
  },
  avatarCredit: 'Fixture State Photo Office',
  party: {
    kind: 'nonpartisan',
    key: null,
    name: null,
    lines: [],
    sourceUrl: null,
    asOf: null,
    stale: false,
    conflict: false,
  },
  standing: 'holds',
  office: {
    id: '01890000-0000-7000-8000-000000000812',
    slug: 'fixture-state-senate-12',
    title: 'State Senator, District 12',
    officeTypeId: 'state-senate',
    level: 'state',
    place: 'Fixture State',
    state: 'ZZ',
  },
  since: '2023-01-10',
  until: null,
  electionDate: null,
};
const PERSON_SUBJECT = { name: PERSON.name, place: 'Fixture State' };

export const sharedOffice = {
  type: 'office',
  key: known.id,
  state: 'ok',
  href: '/office/fixture-county-treasurer',
  subject: { name: known.title, place: known.jurisdiction.name },
  statement: {
    template: 'share.office_filing',
    values: {
      office: known.title,
      place: known.jurisdiction.name,
      state: 'ZZ',
      closesOn: '2026-11-27',
      confidence: 'high',
    },
  },
  details: { office: known },
  source: SOURCE,
} satisfies SharedThing;

export const sharedPerson = {
  type: 'person',
  key: PERSON.id,
  state: 'ok',
  href: '/c/fixture-holder',
  subject: PERSON_SUBJECT,
  statement: {
    template: 'share.person_holds',
    values: {
      name: PERSON.name,
      office: 'State Senator, District 12',
      place: 'Fixture State',
      since: '2023-01-10',
    },
  },
  details: { person: PERSON },
  source: null,
} satisfies SharedThing;

export const sharedVote = {
  type: 'vote',
  key: `fixture:2026:s112|${PERSON.id}`,
  state: 'ok',
  href: '/c/fixture-holder/record/votes?vote=fixture%3A2026%3As112',
  subject: PERSON_SUBJECT,
  statement: {
    template: 'share.vote',
    values: { name: PERSON.name, option: 'yes', identifier: 'SB 12' },
  },
  details: {
    person: PERSON,
    vote: {
      option: 'yes',
      date: '2026-10-18',
      body: 'Fixture State Senate',
      measure: {
        slug: 'fixture-sb-12',
        identifier: 'SB 12',
        title: 'Fixture bridge repair fund',
      },
      issueId: 'transit',
      motion: 'Third reading and final passage',
      yesMeant: null,
      result: 'Passed',
    },
  },
  source: SOURCE,
} satisfies SharedThing;

export const sharedMoney = {
  type: 'money',
  key: `${PERSON.id}|ZZ|2026`,
  state: 'ok',
  href: '/c/fixture-holder/funding',
  subject: PERSON_SUBJECT,
  statement: {
    template: 'share.money',
    values: {
      name: PERSON.name,
      raisedCents: 4_820_000,
      cycle: 2026,
      level: 'state',
      through: '2026-09-30',
    },
  },
  details: {
    person: PERSON,
    money: {
      scope: 'ZZ',
      level: 'state',
      scopeName: null,
      campaign: null,
      cycle: 2026,
      from: '2025-01-01',
      through: '2026-09-30',
      raisedCents: 4_820_000,
      smallDonorShareBp: 3_100,
    },
  },
  source: SOURCE,
} satisfies SharedThing;

const sharedHeld = {
  ...sharedVote,
  state: 'under_review',
  statement: null,
  details: null,
  source: null,
} satisfies SharedThing;

const EARLIER_ID = '01890000-0000-7000-8000-000000000821';
const NOTE = 'She answers every letter. Worth a look before the next meeting.';

const BASE = {
  open: true,
  onClose: noop,
  card: { status: 'ready', shared: sharedOffice },
  step: 'share',
  note: '',
  onNote: noop,
  refusal: null,
  earlier: null,
  sending: false,
  problem: null,
  onShare: noop,
  onSeeEarlier: noop,
  onMessage: noop,
  onCopy: noop,
  onMore: noop,
  onAccount: noop,
  onAccountBack: noop,
} satisfies ShareSheetViewModel;

/** Every state of the share window. */
export const shareSheetFixtures = {
  office: BASE,
  person: { ...BASE, card: { status: 'ready', shared: sharedPerson } },
  vote: { ...BASE, card: { status: 'ready', shared: sharedVote }, onMessage: null },
  money: { ...BASE, card: { status: 'ready', shared: sharedMoney }, onMessage: null },
  withWords: { ...BASE, card: { status: 'ready', shared: sharedPerson }, note: NOTE },
  sending: { ...BASE, card: { status: 'ready', shared: sharedPerson }, note: NOTE, sending: true },
  /** Shared on the Tuesday before: the window leads to it, and the words stay. */
  earlier: {
    ...BASE,
    card: { status: 'ready', shared: sharedPerson },
    note: NOTE,
    earlier: {
      postId: EARLIER_ID,
      createdAt: '2026-11-10T18:00:00Z',
      note: null,
      replaceable: false,
    },
  },
  replaces: {
    ...BASE,
    earlier: {
      postId: EARLIER_ID,
      createdAt: '2026-10-21T18:00:00Z',
      note: 'The deadline is close.',
      replaceable: true,
    },
  },
  /** Shared already, with other words than the ones written now. */
  otherWords: {
    ...BASE,
    card: { status: 'ready', shared: sharedPerson },
    note: NOTE,
    earlier: {
      postId: EARLIER_ID,
      createdAt: '2026-11-10T18:00:00Z',
      note: 'She answers every letter.',
      replaceable: false,
    },
  },
  /** Every letter a note may have: the field scrolls. */
  longWords: { ...BASE, note: `${NOTE} `.repeat(5).slice(0, LIMITS.repostNoteChars) },
  underReview: {
    ...BASE,
    card: { status: 'ready', shared: sharedHeld },
    refusal: 'under_review',
    onMessage: null,
  },
  /** Refused by an answer that holds no card, opened from a page that knew none. */
  notShareable: {
    ...BASE,
    card: { status: 'none' },
    refusal: 'not_shareable',
    onMessage: null,
  },
  notFound: {
    ...BASE,
    card: { status: 'none' },
    refusal: 'not_found',
    onMessage: null,
    onCopy: null,
    onMore: null,
  },
  paused: { ...BASE, refusal: 'paused' },
  offline: { ...BASE, note: NOTE, problem: 'offline' },
  /** No answer came in time. */
  unknown: { ...BASE, note: NOTE, problem: 'unknown' },
  failed: { ...BASE, note: NOTE, problem: 'rate_limited' },
  loading: { ...BASE, card: { status: 'loading' }, onMessage: null },
  cardFailed: { ...BASE, card: { status: 'failed', onRetry: noop }, onMessage: null },
  visitor: { ...BASE, onMessage: null },
  account: { ...BASE, note: NOTE, step: 'account', onMessage: null },
  /** Closed: the preview screen shows the controls that open the real window. */
  closed: { ...BASE, open: false },
  /** A phone's app: its own share window holds Copy, so the row has two ways. */
  phoneApp: { ...BASE, onCopy: null },
} satisfies Record<string, ShareSheetViewModel>;
