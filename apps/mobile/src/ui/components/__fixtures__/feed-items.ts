import type {
  CandidacyView,
  ElectionView,
  FeedItem,
  FilingTrack,
  OfficeSummary,
  PersonSummary,
  ResultView,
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
  position: '2 of 6',
} as const;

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

// The items of the feed's other cards: a filing deadline, a new filing, the three sets and the two
// prompts. Each carries the reason the feed gives an item of its type.

/** The feed item of one card type. */
type Variant<T extends FeedItem['type']> = Extract<FeedItem, { type: T }>;

const ZONE = 'America/Los_Angeles';
/** The day filing closes in the fixture county: twelve days after the fixtures' instant. */
const CLOSES_IN_TWELVE = '2026-11-27';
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

/** No deadline is on record, so nothing counts down: the item shows the office itself, with nothing known. */
export const deadlineUnknown: Variant<'deadline'> = deadlineItem(6, 504, null);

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
