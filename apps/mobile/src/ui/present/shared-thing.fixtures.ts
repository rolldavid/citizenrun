import type { PostView, SharedThing, SharePerson } from '@citizenrun/shared';

import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import { FIXTURE_PHOTO_1X1 } from '@/ui/components/__fixtures__/media';

import { OFFICE_FIXTURES } from './office-summary.fixtures';

// Things somebody shared, for the previews and tests of every place that draws one. Every person
// and place is invented.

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

/** A vote being checked: the card says so and nothing else. */
export const sharedHeld = {
  ...sharedVote,
  state: 'under_review',
  statement: null,
  details: null,
  source: null,
} satisfies SharedThing;

/** The post that shares a thing, for the fixtures of the pages people read it on. */
export function fixtureSharePost(
  id: string,
  shared: SharedThing,
  overrides: Partial<PostView> = {},
): PostView {
  return fixturePost({
    id,
    kind: 'share',
    media: [],
    mediaCount: 0,
    tags: [],
    shared,
    ...overrides,
  });
}
