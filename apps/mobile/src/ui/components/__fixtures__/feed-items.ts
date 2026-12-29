import type {
  CandidacyView,
  ElectionView,
  FeedItem,
  FilingTrack,
  OfficeSummary,
  OfficeType,
  PersonSummary,
  PostView,
  RepostEntry,
  ResultView,
  UserSummary,
} from '@citizenrun/shared';

import { fixtureOffice, fixtureT } from './fixture-canvas';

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
  seat: null,
  noVote: null,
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

const CANDIDATE = { name: 'Fixture Runner', party: null, votes: 1108, winner: false };

/** The office's November 2026 general: contested, certified, three candidates. */
const CONTESTED_RESULT: ResultView = {
  id: fixtureUuid(402),
  electionDate: '2026-11-03',
  kind: 'general',
  party: null,
  seat: null,
  noVote: null,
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
  confirmLocation: 'Confirm your location',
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

// The items of the feed's other cards: a filing deadline, a new filing, the three sets and the two
// prompts. Each carries the reason the feed gives an item of its type.

/** The feed item of one card type. */
type Variant<T extends FeedItem['type']> = Extract<FeedItem, { type: T }>;

/** The first line of a card's header: why the item is shown, in English. */
export function fixtureReasonLine(item: FeedItem): string {
  if (item.type === 'confirm_districts') return FIXTURE_STRINGS.confirmLocation;
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(item.reason.params)) {
    if (value !== null) {
      values[name] = value;
    }
  }
  return fixtureT()(item.reason.labelKey, values);
}

const ZONE = 'America/Los_Angeles';
/** The day filing closes in the fixture county: twelve days after the fixtures' instant. */
const CLOSES_IN_TWELVE = '2026-11-27';
/** Five days after the fixtures' instant. */
const CLOSES_IN_FIVE = '2026-11-20';
/** A hundred days after it: a deadline shown because filing opened. */
const CLOSES_IN_A_HUNDRED = '2027-02-23';

/** An office title as long as a canvas has room for: it takes every line the canvas gives a title. */
export const FIXTURE_LONG_OFFICE_TITLE =
  'Fixture Regional Water and Sanitation District Board Member, Subdistrict 4';

/** A reason too long for one line of a header at large text. */
export const FIXTURE_LONG_REASON =
  'Add your location to see the offices on your own ballot and the deadlines to file for them';

/** One more invented office: the fixture office under another id, with some of its fields replaced. */
function officeNumbered(number: number, overrides: Partial<OfficeSummary>): OfficeSummary {
  return {
    ...KNOWN_OFFICE,
    id: fixtureUuid(number),
    slug: `fixture-office-${String(number)}`,
    ...overrides,
  };
}

/** The track whose closing date is the election's deadline: 25 signatures and a $50 fee. */
const DEADLINE_TRACK: FilingTrack = {
  id: fixtureUuid(701),
  track: 'nonpartisan',
  opensOn: '2026-10-01',
  openingBasis: null,
  closesOn: CLOSES_IN_TWELVE,
  closesTime: null,
  timezone: ZONE,
  petitionOpens: null,
  petitionDue: null,
  feeCents: 5000,
  signatures: 25,
  whereToFile: null,
  basis: 'scraped',
  sourceUrl: 'https://example.test/calendar',
  quote: null,
  ruleCitation: null,
  confidence: 'medium',
  checkedAt: CHECKED_AT,
  fieldMeta: {},
};

/** The fixture office's next election, whose filing closes twelve days after the fixtures' instant. */
const DEADLINE_ELECTION: ElectionView = {
  id: fixtureUuid(801),
  officeId: fixtureUuid(3),
  electionDate: '2027-04-06',
  electionDateMeta: null,
  kind: 'general',
  party: null,
  turnoutClass: 'spring_local',
  filingOpens: '2026-10-01',
  filingDeadline: { date: CLOSES_IN_TWELVE, time: null, timezone: ZONE },
  petitionDue: null,
  deadlineBasis: 'scraped',
  deadlineConflict: null,
  filingStatus: 'open',
  tracks: [DEADLINE_TRACK],
  candidatesCount: 0,
};

/** A deadline item for the fixture office, whose filing closes on `date`; null when no date is on record. */
function deadlineItem(
  position: number,
  number: number,
  date: string | null,
  overrides: {
    trigger?: 'closing' | 'opened';
    office?: Partial<OfficeSummary>;
    track?: Partial<FilingTrack>;
  } = {},
): Variant<'deadline'> {
  const filingDeadline = date === null ? null : { date, time: null, timezone: ZONE };
  const office: OfficeSummary = {
    ...(date === null ? fixtureOffice('allUnknown') : KNOWN_OFFICE),
    id: fixtureUuid(3),
    filingDeadline,
    ...overrides.office,
  };
  return {
    ...fixtureItemCommon(position, `deadline:${fixtureUuid(number)}`, {
      code: 'deadline',
      labelKey: 'feed:why.deadline',
      params: { ...NO_PARAMS, office: office.title },
    }),
    type: 'deadline',
    office,
    election: {
      ...DEADLINE_ELECTION,
      filingDeadline,
      filingStatus: date === null ? 'dates_not_known' : 'open',
      tracks: date === null ? [] : [{ ...DEADLINE_TRACK, closesOn: date, ...overrides.track }],
    },
    trigger: overrides.trigger ?? 'closing',
    pinned: false,
  };
}

/** Filing for the fixture office closes in twelve days. */
export const deadlineClosing: Variant<'deadline'> = deadlineItem(3, 501, CLOSES_IN_TWELVE);

/** Filing closes in five days: the count on its flag. */
export const deadlineSoon: Variant<'deadline'> = deadlineItem(4, 502, CLOSES_IN_FIVE);

/** Filing opened, and closes in a hundred days. */
export const deadlineOpened: Variant<'deadline'> = deadlineItem(5, 503, CLOSES_IN_A_HUNDRED, {
  trigger: 'opened',
});

/** No deadline is on record, so nothing counts down: the item shows the office itself, with nothing known. */
export const deadlineUnknown: Variant<'deadline'> = deadlineItem(6, 504, null);

/** A signature count read at low confidence: the canvas says "about". */
export const deadlineAbout: Variant<'deadline'> = deadlineItem(7, 505, CLOSES_IN_TWELVE, {
  track: {
    confidence: 'low',
    fieldMeta: {
      signatures: {
        sourceUrl: null,
        quote: null,
        confidence: 'low',
        checkedAt: CHECKED_AT,
        ruleCitation: null,
        asOf: CHECKED_AT.slice(0, 10),
        stale: false,
        secondSourceUrl: null,
        conflict: null,
      },
    },
  },
});

/** A deadline for an office whose title takes every line the canvas gives it. */
export const deadlineLongName: Variant<'deadline'> = deadlineItem(8, 506, CLOSES_IN_TWELVE, {
  office: { title: FIXTURE_LONG_OFFICE_TITLE, officeTypeId: 'water-district-board' },
});

/** No source gives an invented person a party: "not known yet". */
const NO_PARTY: PersonSummary['partyLabel'] = {
  kind: 'unknown',
  key: null,
  name: null,
  lines: [],
  sourceUrl: null,
  asOf: null,
  stale: false,
  conflict: false,
};

/** Luis Marrero, the invented person who filed in the reference mockups. */
export const FIXTURE_FILER: PersonSummary = {
  id: fixtureUuid(111),
  slug: 'fixture-luis-marrero',
  name: 'Luis Marrero',
  party: null,
  partyLabel: NO_PARTY,
  photo: null,
  photoCredit: null,
  claimed: false,
  rosterOnly: false,
  retiredAt: null,
  viewer: { following: false },
};

const FILED_OFFICE = officeNumbered(4, { slug: KNOWN_OFFICE.slug });

/** The filer's candidacy for the fixture office, filed on November 12. */
function candidacyOf(overrides: Partial<CandidacyView>): CandidacyView {
  return {
    id: fixtureUuid(601),
    person: FIXTURE_FILER,
    office: {
      id: FILED_OFFICE.id,
      slug: FILED_OFFICE.slug,
      title: FILED_OFFICE.title,
      state: FILED_OFFICE.state,
      jurisdictionName: FILED_OFFICE.jurisdiction.name,
      retiredAt: null,
    },
    electionId: fixtureUuid(801),
    electionDate: '2027-04-06',
    electionKind: 'general',
    electionParty: null,
    party: null,
    partyLabel: NO_PARTY,
    status: 'filed',
    statusHistory: [
      { status: 'filed', on: '2026-11-12', dayKnown: true, sourceUrl: 'https://example.test/filings' },
    ],
    filedOn: '2026-11-12',
    sourceUrl: 'https://example.test/filings',
    campaignLinks: [],
    ...overrides,
  };
}

/** Someone filed for the fixture office: the second to file for its election. */
export const newFiling: Variant<'new_filing'> = {
  ...fixtureItemCommon(9, `candidacy:${fixtureUuid(601)}`, FIXTURE_DISTRICT_REASON),
  type: 'new_filing',
  office: FILED_OFFICE,
  candidacy: candidacyOf({}),
  filedCount: 2,
};

/** A filing with no count of filers, for an office with no deadline on record. */
export const newFilingUnknown: Variant<'new_filing'> = {
  ...fixtureItemCommon(10, `candidacy:${fixtureUuid(602)}`, FIXTURE_DISTRICT_REASON),
  type: 'new_filing',
  office: { ...FILED_OFFICE, filingDeadline: null, filingStatus: 'dates_not_known' },
  candidacy: candidacyOf({ id: fixtureUuid(602) }),
  filedCount: null,
};

const DATA_CENTERS: Pick<OfficeSummary, 'headlineIssueId' | 'issues'> = {
  headlineIssueId: 'data-centers-ai',
  issues: [{ issueId: 'data-centers-ai', relevance: 3 }],
};

/** Five offices near Fixture Alder that decide data center deals. */
const SPOTLIGHT_OFFICES: OfficeSummary[] = [
  officeNumbered(11, {
    ...DATA_CENTERS,
    title: 'County Commissioner, District 2',
    officeTypeId: 'county-commission',
  }),
  officeNumbered(12, {
    ...DATA_CENTERS,
    title: 'City Council, Ward 3',
    officeTypeId: 'city-council',
    level: 'local',
    jurisdiction: { ...KNOWN_OFFICE.jurisdiction, name: 'Fixture Alder', kind: 'city' },
  }),
  officeNumbered(13, {
    ...DATA_CENTERS,
    title: 'Public Utility District Commissioner',
    officeTypeId: 'public-power-board',
    level: 'special',
  }),
  officeNumbered(14, {
    ...DATA_CENTERS,
    title: 'Water District Board Member',
    officeTypeId: 'water-district-board',
    level: 'special',
  }),
  officeNumbered(15, { ...DATA_CENTERS, title: 'County Assessor', officeTypeId: 'county-assessor' }),
];

/** Five offices in the viewer's districts that decide one of the viewer's issues. */
export const issueSpotlight: Variant<'issue_spotlight'> = {
  ...fixtureItemCommon(11, 'spotlight:data-centers-ai', {
    code: 'issue',
    labelKey: 'feed:why.issue',
    params: { ...NO_PARAMS, issue: 'Data centers' },
  }),
  type: 'issue_spotlight',
  issueId: 'data-centers-ai',
  scope: 'districts',
  offices: SPOTLIGHT_OFFICES,
};

/** The same set when nothing to act on is known of its first office. */
export const issueSpotlightUnknown: Variant<'issue_spotlight'> = {
  ...issueSpotlight,
  ...fixtureItemCommon(12, 'spotlight:data-centers-ai', issueSpotlight.reason),
  offices: [
    {
      ...fixtureOffice('allUnknown'),
      ...DATA_CENTERS,
      id: fixtureUuid(16),
      slug: 'fixture-office-16',
      title: 'County Commissioner, District 2',
      officeTypeId: 'county-commission',
    },
    ...SPOTLIGHT_OFFICES.slice(1),
  ],
};

/** A year of pay in cents, on each key that says it. */
function paid(cents: number): Pick<OfficeSummary, 'payAnnualCents' | 'payAmountCents'> {
  return { payAnnualCents: cents, payAmountCents: cents };
}

/** Three offices of the viewer's state that pay $40,000 a year or more. */
export const paidOffices: Variant<'paid_offices'> = {
  ...fixtureItemCommon(13, 'paid:state', {
    code: 'state',
    labelKey: 'feed:why.state',
    params: { ...NO_PARAMS, state: KNOWN_OFFICE.state },
  }),
  type: 'paid_offices',
  scope: 'state',
  thresholdCents: 4000000,
  offices: [
    officeNumbered(21, { ...paid(9800000), title: 'County Sheriff', officeTypeId: 'sheriff' }),
    officeNumbered(22, { ...paid(7400000), title: 'County Clerk', officeTypeId: 'county-clerk' }),
    officeNumbered(23, {
      ...paid(6100000),
      title: 'County Assessor',
      officeTypeId: 'county-assessor',
    }),
  ],
};

const UTILITY_COMMISSION: OfficeType = {
  id: 'utility-commission',
  name: 'Fixture utility commission',
  level: 'state',
  illustration: 'utility-commission',
  electorate: 'public',
};

/** One utility regulator's seat in an invented state. */
function regulator(number: number, state: string): OfficeSummary {
  return officeNumbered(number, {
    title: 'Public Utility Commissioner',
    officeTypeId: 'utility-commission',
    level: 'state',
    state,
    jurisdiction: {
      ...KNOWN_OFFICE.jurisdiction,
      name: `Fixture State ${state}`,
      kind: 'state',
      state,
    },
    headlineIssueId: 'utility-bills',
    issues: [{ issueId: 'utility-bills', relevance: 3 }],
  });
}

/** Utility regulators on the ballot in eleven invented states, with one seat from each of four. */
export const nationwideStory: Variant<'nationwide_story'> = {
  ...fixtureItemCommon(14, 'story:utility-commission:2026', {
    code: 'popular',
    labelKey: 'feed:why.popular',
    params: NO_PARAMS,
  }),
  type: 'nationwide_story',
  officeType: UTILITY_COMMISSION,
  electionYear: 2026,
  // Eleven invented codes: none is a state.
  states: ['ZA', 'ZB', 'ZC', 'ZD', 'ZE', 'ZF', 'ZG', 'ZH', 'ZI', 'ZJ', 'ZK'],
  offices: [regulator(41, 'ZA'), regulator(42, 'ZB'), regulator(43, 'ZC'), regulator(44, 'ZD')],
  seatsUp: 34,
  unfiledSeats: 9,
};

/** What a prompt for the viewer's place is shown for. */
const PROMPT_REASON: Reason = {
  code: 'district',
  labelKey: 'feed:why.setLocation',
  params: NO_PARAMS,
};

/** The first item of a feed that has no location. */
export const setLocation: Variant<'set_location'> = {
  ...fixtureItemCommon(15, 'set_location', PROMPT_REASON),
  type: 'set_location',
};

/** District lines changed near the viewer. */
export const confirmDistricts: Variant<'confirm_districts'> = {
  ...fixtureItemCommon(16, 'confirm_districts', PROMPT_REASON),
  type: 'confirm_districts',
};
