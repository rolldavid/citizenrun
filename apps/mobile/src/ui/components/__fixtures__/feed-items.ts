import type {
  FeedItem,
  OfficeSummary,
  PostView,
  RepostEntry,
  ResultView,
  UserSummary,
} from '@citizenrun/shared';

import { fixtureOffice } from './fixture-canvas';

// The feed items the card fixtures draw, in the shape the feed sends them. Every person, place,
// post and result here is invented: place names start with "Fixture", ZZ is no state, handles start
// with "test_", every id is a fixture id and every link is on a reserved test host.

export { FIXTURE_NOW } from './fixture-canvas';

/** The fixed snapshot every fixture item belongs to. */
const SNAPSHOT_ID = '00000000-0000-4000-8000-0000000000f0';

/** An invented id in the form the feed's ids take. */
export function fixtureUuid(number: number): string {
  return `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
}

type Common = Pick<FeedItem, 'id' | 'key' | 'position' | 'snapshotId' | 'reason' | 'explore'>;
type Reason = FeedItem['reason'];

const NO_PARAMS: Reason['params'] = {
  name: null,
  office: null,
  place: null,
  state: null,
  issue: null,
};

/** The keys every item carries: the item at `position` of the fixed snapshot, with why it is shown. */
export function fixtureItemCommon(position: number, key: string, reason: Reason): Common {
  return {
    id: `${SNAPSHOT_ID}:${String(position)}`,
    key,
    position,
    snapshotId: SNAPSHOT_ID,
    reason,
    explore: false,
  };
}

const KNOWN_OFFICE = fixtureOffice('known');

/** Shown because the office is in one of the viewer's districts. */
export const FIXTURE_DISTRICT_REASON: Reason = {
  code: 'district',
  labelKey: 'feed:why.district',
  params: { ...NO_PARAMS, place: KNOWN_OFFICE.district.name },
};

/** An invented district's outline: a seven-cornered shape on the 1,000-unit box an outline is drawn in. */
const FIXTURE_OUTLINE: NonNullable<OfficeSummary['outline']> = {
  svg: 'M150 90 L610 0 L1000 250 L900 700 L540 1000 L170 870 L0 430 Z',
  bbox: [0, 0, 1000, 1000],
};

/** The County Treasurer of Fixture Wren County, ZZ, as a poster shows it: with its district's outline. */
export const FIXTURE_POSTER_OFFICE: OfficeSummary = {
  ...KNOWN_OFFICE,
  id: fixtureUuid(1),
  outline: FIXTURE_OUTLINE,
};

const CHECKED_AT = '2026-11-09T15:00:00Z';

/** The office's November 2023 general: nobody ran against the winner. */
const UNCONTESTED_RESULT: ResultView = {
  id: fixtureUuid(401),
  electionDate: '2023-11-07',
  kind: 'general',
  party: null,
  turnoutClass: 'odd_year_general',
  totalVotes: 3900,
  turnoutPct: null,
  winnerVotes: 3900,
  marginVotes: null,
  contested: false,
  candidates: null,
  certified: true,
  sourceUrl: 'https://example.test/results-2023',
  checkedAt: CHECKED_AT,
  retention: null,
};

const CANDIDATE = { name: 'Fixture Candidate', party: null, votes: 1108, winner: false };

/** The office's November 2026 general: contested, certified, three candidates. */
const CONTESTED_RESULT: ResultView = {
  id: fixtureUuid(402),
  electionDate: '2026-11-03',
  kind: 'general',
  party: null,
  turnoutClass: 'midterm_general',
  totalVotes: 9800,
  turnoutPct: 23,
  winnerVotes: 4502,
  marginVotes: 312,
  contested: true,
  candidates: [
    { ...CANDIDATE, name: 'Carol Wynn', votes: 4502, winner: true },
    { ...CANDIDATE, votes: 4190 },
    CANDIDATE,
  ],
  certified: true,
  sourceUrl: 'https://example.test/results-2026',
  checkedAt: CHECKED_AT,
  retention: null,
};

/** Dana Okafor, one of the invented people of the reference mockups. */
export const FIXTURE_DANA: UserSummary = {
  id: fixtureUuid(101),
  handle: 'test_dana_okafor',
  name: 'Dana Okafor',
  avatar: null,
  claimedPerson: null,
  viewer: { following: true },
};

/** Renee Castillo, who reposts in the fixtures. */
export const FIXTURE_RENEE: UserSummary = {
  ...FIXTURE_DANA,
  id: fixtureUuid(102),
  handle: 'test_renee_castillo',
  name: 'Renee Castillo',
};

/** A name as long as one may be: 60 characters. */
export const FIXTURE_LONG_NAME = 'Alexandrina Montgomery-Fitzgerald of the Riverbend Neighbors';

/** A person whose name is as long as one may be. */
export const FIXTURE_LONG_NAMED: UserSummary = {
  ...FIXTURE_DANA,
  id: fixtureUuid(103),
  handle: 'test_alexandrina_montgomery',
  name: FIXTURE_LONG_NAME,
};

/** One repost by `author`, with no note. */
function repostBy(author: UserSummary, number: number): RepostEntry {
  return { id: fixtureUuid(number), author, note: null, createdAt: '2026-11-15T01:00:00Z' };
}

/** The reposts a repost item shows, newest first: Renee Castillo's, then Dana Okafor's. */
export const FIXTURE_REPOSTS: readonly RepostEntry[] = [
  repostBy(FIXTURE_RENEE, 301),
  repostBy(FIXTURE_DANA, 302),
];

/** The same when the newest is by the person with the long name. */
export const FIXTURE_LONG_NAME_REPOSTS: readonly RepostEntry[] = [
  repostBy(FIXTURE_LONG_NAMED, 303),
  repostBy(FIXTURE_DANA, 302),
];

/** What Dana Okafor wrote over the office she shared: two lines under a card. */
export const FIXTURE_SHARE_NOTE =
  'Nobody ran for this seat last time. Filing closes Fri, Nov 27, and the fee is $50.';

/** A note as long as one may be: 280 characters. */
export const FIXTURE_LONG_NOTE =
  'Nobody ran for this seat in 2023, so one person has decided how the county bills and collects every property tax since. Filing closes Fri, Nov 27 and the fee is $50. If you have ever wondered who checks the numbers on your tax bills, this is that office, and it is open to us all.';

/**
 * The English strings the fixtures of the feed's cards show. The lines of a header and a title
 * page's button are built by the card builders in each fixtures file; the tests read them here.
 */
export const FIXTURE_STRINGS = {
  seeOffices: 'See the 5 offices',
  seeStates: 'See the states',
  useMyLocation: 'Use my location',
  typeAddress: 'Type an address',
  repostedOne: 'Reposted by Renee Castillo',
  repostedTwo: 'Reposted by Renee Castillo and Dana Okafor',
  repostedMore: 'Reposted by Renee Castillo and 2 others',
  sharedOffice: 'Dana Okafor shared an office',
  position: '2 of 6',
} as const;

/** Dana Okafor's share of the fixture office, with her note. */
export const FIXTURE_OFFICE_SHARE_POST: PostView = {
  id: fixtureUuid(202),
  kind: 'office_share',
  author: FIXTURE_DANA,
  caption: FIXTURE_SHARE_NOTE,
  media: [],
  mediaCount: 0,
  tags: [],
  status: 'live',
  counts: { likes: 0, comments: 0, reposts: 0 },
  createdAt: '2026-11-14T18:00:00Z',
  repostOf: null,
  sharedOffice: { ...KNOWN_OFFICE, id: fixtureUuid(2) },
  viewer: { liked: false, reposted: false, isAuthor: false },
};

/** A sleeper win: nobody ran for the office last time. */
export const sleeperWin: FeedItem = {
  ...fixtureItemCommon(0, `result:${UNCONTESTED_RESULT.id}`, FIXTURE_DISTRICT_REASON),
  type: 'sleeper_win',
  office: FIXTURE_POSTER_OFFICE,
  sleeper: 'uncontested',
  result: UNCONTESTED_RESULT,
};

/** The results of the office's last election. */
export const results: FeedItem = {
  ...fixtureItemCommon(1, `result:${CONTESTED_RESULT.id}`, FIXTURE_DISTRICT_REASON),
  type: 'results',
  office: FIXTURE_POSTER_OFFICE,
  result: CONTESTED_RESULT,
};

/** An office a person the viewer follows shared, with a two-line note. */
export const officeShare: FeedItem = {
  ...fixtureItemCommon(2, `share:${FIXTURE_OFFICE_SHARE_POST.id}`, {
    code: 'follow',
    labelKey: 'feed:why.followUser',
    params: { ...NO_PARAMS, name: FIXTURE_DANA.name },
  }),
  type: 'office_share',
  post: FIXTURE_OFFICE_SHARE_POST,
};
