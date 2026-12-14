import type { FeedCandidate } from '../candidate.ts';
import { FEED_CONSTANTS } from '../constants.ts';
import {
  SET_LOCATION_ITEM_KEY,
  SUGGESTIONS_ITEM_KEY,
  candidacyItemKey,
  deadlineItemKey,
  officeItemKey,
  postItemKey,
  spotlightItemKey,
} from '../item-key.ts';
import type { FeedUser } from '../terms.ts';

// The feed fixtures FX-1, FX-2 and FX-3. Issue and office type names are real ids; every office, post,
// election, candidacy, result and user is a fixture id.

const R = FEED_CONSTANTS.relationship;
const ID_HEX_DIGITS = 12;
const HEX = 16;

/** A fixture uuid: '00000000-0000-7000-8000-' and n in 12 lower-case hex digits. */
export function fxId(n: number): string {
  return `00000000-0000-7000-8000-${n.toString(HEX).padStart(ID_HEX_DIGITS, '0')}`;
}

/** A candidate with every field not given set to null, [] or false, and reasonRefs to three nulls. */
export function fxCandidate(
  c: Pick<FeedCandidate, 'key' | 'cardType' | 'source' | 'r'> & Partial<FeedCandidate>,
): FeedCandidate {
  return {
    issueIds: [],
    itemIssue: null,
    officeTypeId: null,
    officeLevel: null,
    officeIds: [],
    impact: null,
    ease: null,
    opportunity: null,
    daysToDeadline: null,
    ageHours: null,
    daysSinceChange: null,
    rankedLikes: null,
    rankedComments: null,
    rankedReposts: null,
    mediaCount: null,
    isVideo: null,
    authorFollowed: false,
    fromFollow: false,
    pin: null,
    postId: null,
    repostIds: [],
    officeId: null,
    personId: null,
    electionId: null,
    candidacyId: null,
    resultId: null,
    sleeper: null,
    trigger: null,
    scope: null,
    electionYear: null,
    states: [],
    storyOfficeIds: [],
    targets: [],
    reasonRefs: { follow: null, district: null, state: null },
    ...c,
  };
}

/** A key lookup by the fixture table's name; throws for a name the table does not hold. */
function keyLookup(keys: Readonly<Record<string, string>>): (name: string) => string {
  return (name) => {
    const key = keys[name];
    if (key === undefined) {
      throw new RangeError(`No fixture item is named ${name}.`);
    }
    return key;
  };
}

/** A single-office card's office fields: officeIds and officeId both the one office. */
function oneOffice(n: number): Pick<FeedCandidate, 'officeIds' | 'officeId'> {
  return { officeIds: [fxId(n)], officeId: fxId(n) };
}

/** One issue as both issueIds and itemIssue. */
function oneIssue(issue: string): Pick<FeedCandidate, 'issueIds' | 'itemIssue'> {
  return { issueIds: [issue], itemIssue: issue };
}

/** The ranked counters of a post. */
function ranked(
  likes: number,
  comments: number,
  reposts: number,
): Pick<FeedCandidate, 'rankedLikes' | 'rankedComments' | 'rankedReposts'> {
  return { rankedLikes: likes, rankedComments: comments, rankedReposts: reposts };
}

// FX-1: a new user with a location and no follows.
const FX1_KEYS = {
  'office:A': officeItemKey(fxId(1)),
  'office:B': officeItemKey(fxId(2)),
  'office:C': officeItemKey(fxId(3)),
  'office:D': officeItemKey(fxId(4)),
  'office:E': officeItemKey(fxId(5)),
  'deadline:F1': deadlineItemKey(fxId(16)),
  'candidacy:G1': candidacyItemKey(fxId(17)),
  'post:P1': postItemKey(fxId(18)),
  'post:P2': postItemKey(fxId(19)),
  'office:J': officeItemKey(fxId(10)),
  'spotlight:rent-housing': spotlightItemKey('rent-housing'),
  'spotlight:schools': spotlightItemKey('schools'),
  suggestions: SUGGESTIONS_ITEM_KEY,
} as const;

export const FX1: { user: FeedUser; candidates: FeedCandidate[]; key: (name: string) => string } = {
  user: {
    issues: [
      { issueId: 'rent-housing', starred: true },
      { issueId: 'utility-bills', starred: false },
      { issueId: 'schools', starred: false },
    ],
    personalize: true,
    affinities: new Map(),
    hasDistricts: true,
  },
  candidates: [
    fxCandidate({
      key: FX1_KEYS['office:A'],
      cardType: 'run_against',
      source: 'office_cards',
      r: R.district,
      ...oneIssue('rent-housing'),
      officeTypeId: 'city-council',
      ...oneOffice(1),
      opportunity: 60,
      daysToDeadline: 40,
      daysSinceChange: 3,
    }),
    fxCandidate({
      key: FX1_KEYS['office:B'],
      cardType: 'run_against',
      source: 'office_cards',
      r: R.district,
      ...oneIssue('utility-bills'),
      officeTypeId: 'utility-commission',
      ...oneOffice(2),
      opportunity: 72,
      daysToDeadline: 12,
      daysSinceChange: 1,
    }),
    fxCandidate({
      key: FX1_KEYS['office:C'],
      cardType: 'sleeper_win',
      source: 'office_cards',
      r: R.district,
      ...oneIssue('schools'),
      officeTypeId: 'school-board',
      ...oneOffice(3),
      opportunity: 45,
      daysSinceChange: 10,
      resultId: fxId(21),
      sleeper: 'close',
    }),
    fxCandidate({
      key: FX1_KEYS['office:D'],
      cardType: 'run_against',
      source: 'office_cards',
      r: R.state,
      issueIds: ['rent-housing', 'utility-bills'],
      itemIssue: 'rent-housing',
      officeTypeId: 'county-commission',
      ...oneOffice(4),
      opportunity: 80,
      daysSinceChange: 0.5,
    }),
    fxCandidate({
      key: FX1_KEYS['office:E'],
      cardType: 'run_against',
      source: 'office_cards',
      r: R.nation,
      ...oneIssue('utility-bills'),
      officeTypeId: 'utility-commission',
      ...oneOffice(5),
      opportunity: 90,
      daysSinceChange: 2,
    }),
    fxCandidate({
      key: FX1_KEYS['deadline:F1'],
      cardType: 'deadline',
      source: 'deadline_cards',
      r: R.district,
      ...oneIssue('rent-housing'),
      officeTypeId: 'county-commission',
      ...oneOffice(6),
      opportunity: 50,
      daysToDeadline: 5,
      daysSinceChange: 6,
      electionId: fxId(16),
      trigger: 'closing',
    }),
    fxCandidate({
      key: FX1_KEYS['candidacy:G1'],
      cardType: 'new_filing',
      source: 'new_filing_cards',
      r: R.district,
      ...oneIssue('schools'),
      officeTypeId: 'school-board',
      ...oneOffice(7),
      opportunity: 30,
      daysToDeadline: 20,
      daysSinceChange: 0.2,
      candidacyId: fxId(17),
    }),
    fxCandidate({
      key: FX1_KEYS['post:P1'],
      cardType: 'post',
      source: 'issue_posts',
      r: R.district,
      ...oneIssue('rent-housing'),
      officeTypeId: 'city-council',
      ageHours: 5,
      ...ranked(10, 2, 1),
      postId: fxId(18),
    }),
    fxCandidate({
      key: FX1_KEYS['post:P2'],
      cardType: 'post',
      source: 'issue_posts',
      r: R.nation,
      ...oneIssue('schools'),
      officeTypeId: 'school-board',
      ageHours: 30,
      ...ranked(100, 20, 10),
      postId: fxId(19),
    }),
    fxCandidate({
      key: FX1_KEYS['office:J'],
      cardType: 'run_against',
      source: 'office_cards',
      r: R.state,
      officeTypeId: 'sheriff',
      ...oneOffice(10),
      opportunity: 20,
      daysSinceChange: 30,
    }),
    fxCandidate({
      key: FX1_KEYS['spotlight:rent-housing'],
      cardType: 'issue_spotlight',
      source: 'spotlights',
      r: R.district,
      ...oneIssue('rent-housing'),
      officeIds: [fxId(1), fxId(11), fxId(12), fxId(13)],
      daysSinceChange: 1,
      scope: 'districts',
    }),
    fxCandidate({
      key: FX1_KEYS['spotlight:schools'],
      cardType: 'issue_spotlight',
      source: 'spotlights',
      r: R.district,
      ...oneIssue('schools'),
      officeIds: [fxId(3), fxId(14), fxId(15)],
      daysSinceChange: 1,
      scope: 'districts',
    }),
    fxCandidate({
      key: FX1_KEYS.suggestions,
      cardType: 'suggested_follows',
      source: 'suggestions',
      r: R.nation,
      daysSinceChange: 0,
      targets: [{ type: 'user', id: fxId(20), reason: 'co_follow' }],
    }),
  ],
  key: keyLookup(FX1_KEYS),
};

// FX-2: follows, pins and affinities. Every post has fromFollow and authorFollowed true except post:N1.
const FX2_KEYS = {
  'post:F1': postItemKey(fxId(38)),
  'post:F2': postItemKey(fxId(39)),
  'post:F3': postItemKey(fxId(40)),
  'post:F4': postItemKey(fxId(41)),
  'deadline:X1': deadlineItemKey(fxId(35)),
  'deadline:Y1': deadlineItemKey(fxId(36)),
  'deadline:Z1': deadlineItemKey(fxId(37)),
  'office:Q': officeItemKey(fxId(34)),
  'office:X': officeItemKey(fxId(31)),
  'post:N1': postItemKey(fxId(42)),
} as const;

const FOLLOWED_POST = {
  cardType: 'post',
  source: 'follow_posts',
  r: R.followedAccount,
  fromFollow: true,
  authorFollowed: true,
} as const;

export const FX2: { user: FeedUser; candidates: FeedCandidate[]; key: (name: string) => string } = {
  user: {
    issues: [
      { issueId: 'utility-bills', starred: true },
      { issueId: 'climate', starred: false },
    ],
    personalize: true,
    affinities: new Map([
      ['issue:climate', 0.12],
      ['card_type:post', 0.2],
      ['office_type:utility-commission', -0.45],
    ]),
    hasDistricts: true,
  },
  candidates: [
    fxCandidate({
      key: FX2_KEYS['post:F1'],
      ...FOLLOWED_POST,
      ageHours: 2,
      ...ranked(3, 0, 0),
      postId: fxId(38),
    }),
    fxCandidate({
      key: FX2_KEYS['post:F2'],
      ...FOLLOWED_POST,
      ...oneIssue('climate'),
      officeTypeId: 'city-council',
      ageHours: 10,
      ...ranked(40, 5, 2),
      postId: fxId(39),
    }),
    fxCandidate({
      key: FX2_KEYS['post:F3'],
      ...FOLLOWED_POST,
      ageHours: 50,
      ...ranked(0, 0, 0),
      postId: fxId(40),
    }),
    fxCandidate({
      key: FX2_KEYS['post:F4'],
      ...FOLLOWED_POST,
      ...oneIssue('utility-bills'),
      officeTypeId: 'utility-commission',
      ageHours: 100,
      ...ranked(2, 1, 0),
      postId: fxId(41),
    }),
    fxCandidate({
      key: FX2_KEYS['deadline:X1'],
      cardType: 'deadline',
      source: 'deadline_cards',
      r: R.followedOffice,
      ...oneIssue('utility-bills'),
      officeTypeId: 'utility-commission',
      ...oneOffice(31),
      opportunity: 55,
      daysToDeadline: 3,
      daysSinceChange: 4,
      electionId: fxId(35),
      trigger: 'closing',
      pin: { relation: 'declared', daysLeft: 3 },
    }),
    fxCandidate({
      key: FX2_KEYS['deadline:Y1'],
      cardType: 'deadline',
      source: 'deadline_cards',
      r: R.followedOffice,
      ...oneIssue('climate'),
      officeTypeId: 'county-commission',
      ...oneOffice(32),
      opportunity: 40,
      daysToDeadline: 6,
      daysSinceChange: 2,
      electionId: fxId(36),
      trigger: 'closing',
      pin: { relation: 'bookmarked', daysLeft: 6 },
    }),
    fxCandidate({
      key: FX2_KEYS['deadline:Z1'],
      cardType: 'deadline',
      source: 'deadline_cards',
      r: R.followedOffice,
      ...oneIssue('climate'),
      officeTypeId: 'transit-board',
      ...oneOffice(33),
      opportunity: 35,
      daysToDeadline: 2,
      daysSinceChange: 1,
      electionId: fxId(37),
      trigger: 'closing',
      pin: { relation: 'followed', daysLeft: 2 },
    }),
    fxCandidate({
      key: FX2_KEYS['office:Q'],
      cardType: 'run_against',
      source: 'office_cards',
      r: R.district,
      ...oneIssue('utility-bills'),
      officeTypeId: 'public-power-board',
      ...oneOffice(34),
      opportunity: 70,
      daysToDeadline: 10,
      daysSinceChange: 5,
    }),
    fxCandidate({
      key: FX2_KEYS['office:X'],
      cardType: 'run_against',
      source: 'office_cards',
      r: R.district,
      ...oneIssue('utility-bills'),
      officeTypeId: 'utility-commission',
      ...oneOffice(31),
      opportunity: 55,
      daysToDeadline: 3,
      daysSinceChange: 4,
    }),
    fxCandidate({
      key: FX2_KEYS['post:N1'],
      cardType: 'post',
      source: 'issue_posts',
      r: R.state,
      ...oneIssue('climate'),
      officeTypeId: 'county-commission',
      ageHours: 20,
      ...ranked(5, 0, 0),
      postId: fxId(42),
    }),
  ],
  key: keyLookup(FX2_KEYS),
};

// FX-3: no location, a notice and exploration.
const FX3_OFFICE_COUNT = 8;
const FX3_FIRST_OFFICE = 51;
const FX3_TOP_OPPORTUNITY = 80;
const FX3_OPPORTUNITY_STEP = 5;

const FX3_KEYS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    Array.from({ length: FX3_OFFICE_COUNT }, (_, k) => [
      `office:S${String(k)}`,
      officeItemKey(fxId(FX3_FIRST_OFFICE + k)),
    ]),
  ),
  'post:T1': postItemKey(fxId(59)),
  'post:T2': postItemKey(fxId(60)),
  set_location: SET_LOCATION_ITEM_KEY,
};

export const FX3: {
  user: FeedUser;
  candidates: FeedCandidate[];
  notice: FeedCandidate;
  key: (name: string) => string;
  constants: { exploreMinRank: 6; exploreEvery: 4 };
  rngValues: readonly [0.5, 0.0];
} = {
  user: {
    issues: [{ issueId: 'schools', starred: true }],
    personalize: true,
    affinities: new Map(),
    hasDistricts: false,
  },
  candidates: [
    ...Array.from({ length: FX3_OFFICE_COUNT }, (_, k) =>
      fxCandidate({
        key: officeItemKey(fxId(FX3_FIRST_OFFICE + k)),
        cardType: 'run_against',
        source: 'office_cards',
        r: R.nation,
        ...oneIssue('schools'),
        ...oneOffice(FX3_FIRST_OFFICE + k),
        opportunity: FX3_TOP_OPPORTUNITY - FX3_OPPORTUNITY_STEP * k,
        daysSinceChange: 1,
      }),
    ),
    fxCandidate({
      key: postItemKey(fxId(59)),
      cardType: 'post',
      source: 'issue_posts',
      r: R.nation,
      ageHours: 1,
      ...ranked(0, 0, 0),
      postId: fxId(59),
    }),
    fxCandidate({
      key: postItemKey(fxId(60)),
      cardType: 'post',
      source: 'issue_posts',
      r: R.nation,
      ageHours: 60,
      ...ranked(0, 0, 0),
      postId: fxId(60),
    }),
  ],
  notice: fxCandidate({
    key: SET_LOCATION_ITEM_KEY,
    cardType: 'set_location',
    source: 'notice',
    r: R.nation,
  }),
  key: keyLookup(FX3_KEYS),
  constants: { exploreMinRank: 6, exploreEvery: 4 },
  rngValues: [0.5, 0.0],
};
