import type { FieldMeta, OfficeSummary, PersonSummary, ResultView } from '@citizenrun/shared';
import type { CardContext, FeedCanvasOptions } from '../feed.ts';
import type { RunAgainstData } from '../model/run-against.ts';

// CARD-tests: the office fixtures of the run-against canvas and the office hero. Every person and
// place here is invented: place names start with "Fixture", and ZZ is no state.

/** The fixed instant every fixture is built at: 9 am on November 15, 2026 in the fixture county. */
export const FIXTURE_NOW = new Date('2026-11-15T17:00:00Z');
export const FIXTURE_CTX: CardContext = { locale: 'en', now: FIXTURE_NOW };
/** The options of a canvas with the photo slot off: every card draws the illustration. */
export const NO_PHOTO_OPTIONS: FeedCanvasOptions = {
  stickerAllowed: false,
  photoHrefFor: () => null,
};

const CHECKED_AT = '2026-11-09T15:00:00Z';

/** No source gives these invented people a party: "not known yet" (L-party-label). */
const UNKNOWN_PARTY: PersonSummary['partyLabel'] = {
  kind: 'unknown',
  key: null,
  name: null,
  lines: [],
  sourceUrl: null,
  asOf: null,
  stale: false,
  conflict: false,
};

const CAROL_WYNN: PersonSummary = {
  id: 'fixture-person-1',
  slug: 'fixture-carol-wynn',
  name: 'Carol Wynn',
  party: null,
  partyLabel: UNKNOWN_PARTY,
  photo: null,
  photoCredit: null,
  claimed: false,
  rosterOnly: false,
  retiredAt: null,
  viewer: { following: false },
};

const DANA_OKAFOR: PersonSummary = {
  ...CAROL_WYNN,
  id: 'fixture-person-2',
  slug: 'fixture-dana-okafor',
  name: 'Dana Okafor',
};

/** A proof at low confidence, which has no link and no quote. */
const LOW_PROOF: FieldMeta = {
  sourceUrl: null,
  quote: null,
  confidence: 'low',
  checkedAt: CHECKED_AT,
  ruleCitation: null,
  asOf: CHECKED_AT.slice(0, 10),
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

/** The proof of the pay: a quoted budget line, at high confidence. */
const PAY_PROOF: FieldMeta = {
  sourceUrl: 'https://elections.wrencounty.example/budget-2026',
  quote: 'The treasurer is paid $52,900 a year.',
  confidence: 'high',
  checkedAt: CHECKED_AT,
  ruleCitation: null,
  asOf: CHECKED_AT.slice(0, 10),
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

/** The 2023 election of the fixture office, which nobody contested. */
export const FIXTURE_RESULT: ResultView = {
  id: 'fixture-result-1',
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
  sourceUrl: 'https://elections.fixture.test/results-2023',
  checkedAt: CHECKED_AT,
  retention: null,
};

/** The County Treasurer of Fixture Wren County, ZZ: every act-on value known. */
export const FIXTURE_OFFICE: OfficeSummary = {
  id: 'fixture-office-1',
  slug: 'fixture-county-treasurer',
  title: 'County Treasurer',
  officeTypeId: 'county-treasurer',
  level: 'county',
  electorate: 'public',
  state: 'ZZ',
  jurisdiction: {
    id: 'fixture-jurisdiction-1',
    name: 'Fixture Wren County',
    kind: 'county',
    state: 'ZZ',
    website: null,
    timezone: 'America/Los_Angeles',
  },
  district: {
    id: 'fixture-district-1',
    tileId: 1,
    name: 'Fixture Wren County',
    level: 'county',
    geometryQuality: 'exact',
  },
  outline: null,
  placeholder: false,
  completeness: null,
  partisan: false,
  partySelection: null,
  seats: 1,
  seatsKnown: true,
  bodySize: null,
  seatsUpNext: 1,
  payAnnualCents: 5290000,
  payKind: 'salary',
  payAmountCents: 5290000,
  payPeriod: 'year',
  payMaxCents: null,
  payMaxPeriod: null,
  payMaxAnnualCents: null,
  payMinCents: null,
  payMinPeriod: null,
  payMinAnnualCents: null,
  paySort: { cents: null, basis: null },
  termPayCents: null,
  effectiveHourlyCents: null,
  hoursPerWeek: 20,
  fitsDayJob: 'likely',
  fullTime: false,
  signaturesRequired: null,
  filingFeeCents: 5000,
  costToRunCents: null,
  ease: null,
  easeConfidence: null,
  impact: null,
  impactMode: 'personal',
  impactIssueId: null,
  opportunity: null,
  overall: null,
  votesToWin: 2100,
  votesLow: 1800,
  votesHigh: 2400,
  votesEstimated: true,
  nextElection: {
    id: 'fixture-election-1',
    electionDate: '2027-04-06',
    kind: 'general',
    party: null,
  },
  nextVote: null,
  filingOpens: null,
  filingDeadline: { date: '2026-11-27', time: null, timezone: 'America/Los_Angeles' },
  filingStatus: 'open',
  headlineIssueId: 'property-taxes',
  issues: [
    { issueId: 'property-taxes', relevance: 3 },
    { issueId: 'public-money', relevance: 2 },
  ],
  featuredOfficeholder: CAROL_WYNN,
  featuredHolderSince: '2019-01-07',
  featuredHolderTermEnd: null,
  featuredHolderTermEndedOn: null,
  featuredHolderParty: CAROL_WYNN.partyLabel,
  openSeat: null,
  lastResult: null,
  electoral: null,
  winLine: {
    result: null,
    turnout: null,
    votes: null,
    ballot: null,
    money: null,
    record: null,
    notKnown: ['result', 'votes', 'ballot', 'money', 'record'],
  },
  fieldMeta: {
    payAnnualCents: PAY_PROOF,
    hoursPerWeek: LOW_PROOF,
    filingDeadline: {
      sourceUrl: 'https://elections.wrencounty.example/calendar',
      quote: 'Filing closes November 27.',
      confidence: 'medium',
      checkedAt: CHECKED_AT,
      ruleCitation: null,
      asOf: CHECKED_AT.slice(0, 10),
      stale: false,
      secondSourceUrl: null,
      conflict: null,
    },
  },
  retiredAt: null,
  endedOn: null,
  viewer: { following: false, bookmarked: false, running: false, declarationId: null },
};

/** The data of a canvas for an office: its featured officeholder is the holder shown. */
function dataFor(office: OfficeSummary): RunAgainstData {
  return { office, featuredPerson: office.featuredOfficeholder, lastResult: null };
}

/** The fixture office with no holder shown and no open-seat status: its canvas asks for the office itself. */
const NO_HOLDER_OFFICE: OfficeSummary = {
  ...FIXTURE_OFFICE,
  featuredOfficeholder: null,
  featuredHolderSince: null,
  featuredHolderTermEnd: null,
  featuredHolderTermEndedOn: null,
  featuredHolderParty: null,
  openSeat: null,
};

/** The run-against canvas: one fixture per state of the card. */
export const RUN_AGAINST_FIXTURES: Readonly<
  Record<
    | 'known'
    | 'allUnknown'
    | 'datesNotKnown'
    | 'lowConfidence'
    | 'longTitle'
    | 'titleNotDrawable'
    | 'noHolder'
    | 'noHolderNoIssue'
    | 'noHolderAmpersand'
    | 'openSeatNoHolder'
    | 'farDeadline',
    RunAgainstData
  >
> = {
  known: dataFor(FIXTURE_OFFICE),
  // Every act-on value null. The election stays, so the canvas keeps its election line.
  allUnknown: dataFor({
    ...FIXTURE_OFFICE,
    payAnnualCents: null,
    payKind: null,
    payAmountCents: null,
    payPeriod: null,
    hoursPerWeek: null,
    fitsDayJob: null,
    fullTime: null,
    filingFeeCents: null,
    votesToWin: null,
    votesLow: null,
    votesHigh: null,
    votesEstimated: null,
    filingDeadline: null,
    filingStatus: 'dates_not_known',
    featuredOfficeholder: null,
    featuredHolderSince: null,
    featuredHolderTermEnd: null,
    featuredHolderTermEndedOn: null,
    featuredHolderParty: null,
    headlineIssueId: null,
    issues: [],
    fieldMeta: {},
  }),
  // No election on record and no filing dates: the canvas draws no election line.
  datesNotKnown: dataFor({
    ...FIXTURE_OFFICE,
    nextElection: null,
    nextVote: null,
    filingOpens: null,
    filingDeadline: null,
    filingStatus: 'dates_not_known',
    fieldMeta: { payAnnualCents: PAY_PROOF },
  }),
  // The pay and the filing deadline at low confidence: each figure takes the estimate word.
  lowConfidence: dataFor({
    ...FIXTURE_OFFICE,
    fieldMeta: {
      ...FIXTURE_OFFICE.fieldMeta,
      payAnnualCents: LOW_PROOF,
      filingDeadline: LOW_PROOF,
    },
  }),
  // A 60-character title: four lines, the last one cut.
  longTitle: dataFor({
    ...FIXTURE_OFFICE,
    title: 'Fixture Regional Water and Sanitation District Board Members',
    officeTypeId: 'water-district-board',
  }),
  // A title with a character no face of a canvas has: the office type's short name is drawn.
  titleNotDrawable: dataFor({ ...FIXTURE_OFFICE, title: 'Fixture Treasurer of Kaʻū' }),
  // No holder shown: the issue's kicker stands, and the holder's place is empty.
  noHolder: dataFor(NO_HOLDER_OFFICE),
  // No holder and no lead issue: no tile, and the kicker says the office's level at the margin.
  noHolderNoIssue: dataFor({ ...NO_HOLDER_OFFICE, headlineIssueId: null, issues: [] }),
  // An ampersand in the title is drawn as it is written.
  noHolderAmpersand: dataFor({
    ...NO_HOLDER_OFFICE,
    title: 'Fixture Soil & Water District Supervisor',
    officeTypeId: 'soil-water-conservation-board',
  }),
  // No holder and an open seat: the open-seat lines take the holder's place.
  openSeatNoHolder: dataFor({ ...NO_HOLDER_OFFICE, openSeat: 'term_limited' }),
  // Filing closes in years: the fact is the date, with its month and year as the figure.
  farDeadline: dataFor({
    ...FIXTURE_OFFICE,
    filingDeadline: { date: '2029-08-27', time: null, timezone: 'America/Los_Angeles' },
    filingStatus: 'not_open_yet',
  }),
};

/** The office hero: its least height, a text column long enough to grow it, and an office with no holder shown. */
export const OFFICE_HERO_FIXTURES: Readonly<
  Record<'twoLineTitle' | 'growsWithHolder' | 'noHolder', RunAgainstData>
> = {
  twoLineTitle: dataFor(FIXTURE_OFFICE),
  growsWithHolder: dataFor({
    ...FIXTURE_OFFICE,
    title: 'Fixture Public Utility District Commissioner',
    officeTypeId: 'public-power-board',
    jurisdiction: {
      ...FIXTURE_OFFICE.jurisdiction,
      name: 'Fixture Alder Public Utility District',
      kind: 'special_district',
    },
    featuredOfficeholder: DANA_OKAFOR,
    featuredHolderSince: '2021-01-04',
    featuredHolderTermEnd: null,
    featuredHolderTermEndedOn: null,
    featuredHolderParty: DANA_OKAFOR.partyLabel,
  }),
  noHolder: RUN_AGAINST_FIXTURES.noHolder,
};

/** One run-against canvas as a feed item draws it. */
export type FeedRunAgainstFixture = {
  data: RunAgainstData;
  stickerAllowed: boolean;
  /** true: drawn with a photo in the slot, whatever the slot's switch says. */
  photo: boolean;
  /** The t the canvas is drawn with; the alt goldens are made in both locales whatever this is. */
  drawLocale: 'en' | 'pseudo';
};

/** A fixture drawn in English with no sticker allowed and no photo. */
function plain(data: RunAgainstData): FeedRunAgainstFixture {
  return { data, stickerAllowed: false, photo: false, drawLocale: 'en' };
}

/** Carol Wynn with a stored portrait: 400 by 500, a 4:5 rectangle the slot takes whole. */
const CAROL_WYNN_WITH_PHOTO: PersonSummary = {
  ...CAROL_WYNN,
  photo: {
    kind: 'image',
    key: 'people/fixture-person-1.jpg',
    url: 'https://media.fixture.test/people/fixture-person-1.jpg',
    width: 400,
    height: 500,
    blurhash: null,
    thumb: null,
    poster: null,
    durationMs: null,
  },
  photoCredit: 'Fixture Wren County',
};

/** Pay not known: every pay column null, and no proof of one. */
const PAY_UNKNOWN: Partial<OfficeSummary> = {
  payAnnualCents: null,
  payKind: null,
  payAmountCents: null,
  payPeriod: null,
};

/** The proofs of the fixture office without the proof of its pay. */
const FIELD_META_NO_PAY: OfficeSummary['fieldMeta'] = {
  hoursPerWeek: FIXTURE_OFFICE.fieldMeta.hoursPerWeek,
  filingDeadline: FIXTURE_OFFICE.fieldMeta.filingDeadline,
};

/** A filing deadline in the fixture county's zone, with no sourced closing hour. */
function closingOn(date: string): NonNullable<OfficeSummary['filingDeadline']> {
  return { date, time: null, timezone: 'America/Los_Angeles' };
}

/** Five days after the fixtures' instant: the deadline that carries the flag. */
export const FIXTURE_FIVE_DAYS = '2026-11-20';

/** The run-against canvas as a feed item: the sticker, the photo, and the states the fixtures above leave out. */
export const FEED_RUN_AGAINST_FIXTURES: Readonly<
  Record<
    | 'photo'
    | 'payUnknownFourLineTitle'
    | 'unpaidFlagWins'
    | 'stickerInHolderSlot'
    | 'perMeeting'
    | 'compactFigure'
    | 'daysBig'
    | 'filingClosed'
    | 'noElection'
    | 'noIssue'
    | 'placeholderArt'
    | 'holderGivesWay'
    | 'longestKickerAndSticker'
    | 'pseudoLocale',
    FeedRunAgainstFixture
  >
> = {
  // A holder with a portrait and a status: the photo in its slot, the name in the holder slot, no sticker.
  photo: {
    data: {
      office: { ...FIXTURE_OFFICE, featuredOfficeholder: CAROL_WYNN_WITH_PHOTO },
      featuredPerson: CAROL_WYNN_WITH_PHOTO,
      lastResult: FIXTURE_RESULT,
    },
    stickerAllowed: true,
    photo: true,
    drawLocale: 'en',
  },
  // Pay not known under a four-line title: votes take the figure tile, pay is the first fact, no holder block.
  payUnknownFourLineTitle: plain(
    dataFor({
      ...FIXTURE_OFFICE,
      ...PAY_UNKNOWN,
      title: 'Fixture Regional Water and Sanitation District Board Members',
      officeTypeId: 'water-district-board',
      fieldMeta: FIELD_META_NO_PAY,
    }),
  ),
  // Unpaid, an open seat and five days to file: the flag is the canvas's one coral block, so no sticker.
  unpaidFlagWins: {
    data: dataFor({
      ...FIXTURE_OFFICE,
      ...PAY_UNKNOWN,
      payKind: 'none',
      hoursPerWeek: 10,
      openSeat: 'not_running',
      filingDeadline: closingOn(FIXTURE_FIVE_DAYS),
      fieldMeta: FIELD_META_NO_PAY,
    }),
    stickerAllowed: true,
    photo: false,
    drawLocale: 'en',
  },
  // Nobody else ran in 2023, with the deadline thirty days away: the sticker stands in the holder slot.
  stickerInHolderSlot: {
    data: {
      office: { ...FIXTURE_OFFICE, filingDeadline: closingOn('2026-12-15') },
      featuredPerson: CAROL_WYNN,
      lastResult: FIXTURE_RESULT,
    },
    stickerAllowed: true,
    photo: false,
    drawLocale: 'en',
  },
  // Paid by the meeting, never annualised, with the hours at low confidence.
  perMeeting: plain(
    dataFor({
      ...FIXTURE_OFFICE,
      payAnnualCents: null,
      payKind: 'per_meeting',
      payAmountCents: 10000,
      payPeriod: 'meeting',
      hoursPerWeek: 8,
      fieldMeta: {
        payAmountCents: PAY_PROOF,
        hoursPerWeek: LOW_PROOF,
        filingDeadline: FIXTURE_OFFICE.fieldMeta.filingDeadline,
      },
    }),
  ),
  // A pay too wide for the figure tile after its estimate word: it arrives compact.
  compactFigure: plain(
    dataFor({
      ...FIXTURE_OFFICE,
      payAnnualCents: 250000000,
      payAmountCents: 250000000,
      fieldMeta: { ...FIXTURE_OFFICE.fieldMeta, payAnnualCents: LOW_PROOF },
    }),
  ),
  // Neither pay nor votes known: the day count takes the figure tile, with its date in the caption.
  daysBig: plain(
    dataFor({
      ...FIXTURE_OFFICE,
      ...PAY_UNKNOWN,
      votesToWin: null,
      votesLow: null,
      votesHigh: null,
      votesEstimated: null,
      fieldMeta: FIELD_META_NO_PAY,
    }),
  ),
  // Filing has closed and no election is ahead.
  filingClosed: plain(
    dataFor({
      ...FIXTURE_OFFICE,
      nextElection: null,
      nextVote: null,
      filingOpens: null,
      filingDeadline: null,
      filingStatus: 'closed',
      fieldMeta: { payAnnualCents: PAY_PROOF, hoursPerWeek: LOW_PROOF },
    }),
  ),
  // No next election is known for the office.
  noElection: plain(
    dataFor({
      ...FIXTURE_OFFICE,
      nextElection: null,
      nextVote: null,
      filingOpens: null,
      filingDeadline: null,
      filingStatus: 'no_election',
      fieldMeta: { payAnnualCents: PAY_PROOF, hoursPerWeek: LOW_PROOF },
    }),
  ),
  // No lead issue: the level label alone, with no tile.
  noIssue: plain(dataFor({ ...FIXTURE_OFFICE, headlineIssueId: null, issues: [] })),
  // An office type whose drawing is still a copy of a relative's.
  placeholderArt: plain(
    dataFor({
      ...FIXTURE_OFFICE,
      title: 'District Attorney',
      officeTypeId: 'district-attorney',
    }),
  ),
  // A three-line title and a two-line place push the holder block down: the name stays, its second line gives way.
  holderGivesWay: plain(
    dataFor({
      ...FIXTURE_OFFICE,
      title: 'Community College Board of Trustees',
      officeTypeId: 'community-college-board',
      jurisdiction: {
        ...FIXTURE_OFFICE.jurisdiction,
        name: 'Fixture Alder College District',
        kind: 'special_district',
      },
      featuredOfficeholder: DANA_OKAFOR,
      featuredHolderSince: '2021-01-04',
      featuredHolderParty: DANA_OKAFOR.partyLabel,
    }),
  ),
  // The longest issue name in the kicker, and a status of exactly eighteen characters in the sticker.
  longestKickerAndSticker: {
    data: {
      office: {
        ...FIXTURE_OFFICE,
        headlineIssueId: 'corporate-subsidies',
        issues: [{ issueId: 'corporate-subsidies', relevance: 3 }],
      },
      featuredPerson: CAROL_WYNN,
      lastResult: {
        ...FIXTURE_RESULT,
        id: 'fixture-result-2',
        totalVotes: 300000,
        winnerVotes: 154999,
        marginVotes: 9999,
        contested: true,
      },
    },
    stickerAllowed: true,
    photo: false,
    drawLocale: 'en',
  },
  // The known office drawn with every catalog string lengthened.
  pseudoLocale: { ...plain(RUN_AGAINST_FIXTURES.known), drawLocale: 'pseudo' },
};

// The depth cases of the run-against canvas (D-944): the holder's party on a partisan and a
// nonpartisan seat, a pay known only as its maximum, and the President.

/** Carol Wynn's party as a roster of the fixture county gives it. */
const DEMOCRATIC_PARTY: PersonSummary['partyLabel'] = {
  kind: 'party',
  key: 'democratic',
  name: 'Democratic',
  lines: [],
  sourceUrl: 'https://elections.wrencounty.example/roster',
  asOf: CHECKED_AT.slice(0, 10),
  stale: false,
  conflict: false,
};

/** A seat on a nonpartisan ballot: the label says so whatever the holder's party. */
const NONPARTISAN_SEAT: PersonSummary['partyLabel'] = {
  kind: 'nonpartisan',
  key: null,
  name: null,
  lines: [],
  sourceUrl: 'https://elections.wrencounty.example/calendar',
  asOf: CHECKED_AT.slice(0, 10),
  stale: false,
  conflict: false,
};

const CAROL_WYNN_DEMOCRATIC: PersonSummary = {
  ...CAROL_WYNN,
  party: 'democratic',
  partyLabel: DEMOCRATIC_PARTY,
};

/** A partisan seat whose holder's party is known: "Democratic · holder since 2019". */
export const runAgainstHolderParty: RunAgainstData = dataFor({
  ...FIXTURE_OFFICE,
  partisan: true,
  featuredOfficeholder: CAROL_WYNN_DEMOCRATIC,
  featuredHolderParty: DEMOCRATIC_PARTY,
});

/** A nonpartisan seat: "Nonpartisan · holder since 2019". */
export const runAgainstHolderNonpartisan: RunAgainstData = dataFor({
  ...FIXTURE_OFFICE,
  partisan: false,
  featuredOfficeholder: CAROL_WYNN_DEMOCRATIC,
  featuredHolderParty: NONPARTISAN_SEAT,
});

/** The pay not known and its maximum $12,000 a year: "up to $12,000" (D-317). */
export const runAgainstPayUpTo: RunAgainstData = dataFor({
  ...FIXTURE_OFFICE,
  payAnnualCents: null,
  payKind: null,
  payAmountCents: null,
  payPeriod: null,
  payMaxCents: 1200000,
  payMaxPeriod: 'year',
  payMaxAnnualCents: 1200000,
  paySort: { cents: 1200000, basis: 'up_to' },
  // The proofs of FIXTURE_OFFICE but the pay's, which is not known here.
  fieldMeta: {
    hoursPerWeek: LOW_PROOF,
    ...(FIXTURE_OFFICE.fieldMeta.filingDeadline === undefined
      ? {}
      : { filingDeadline: FIXTURE_OFFICE.fieldMeta.filingDeadline }),
    payMaxCents: {
      ...PAY_PROOF,
      sourceUrl: 'https://elections.wrencounty.example/code-treasurer-pay',
      quote: 'The treasurer may be paid up to $12,000 a year.',
    },
  },
});

/**
 * The pay not known and the least the law allows $30,000 a year, in an office whose number of seats
 * is not known: the votes keep the figure tile, and the minimum is the first fact (D-1111).
 */
export const runAgainstPayAtLeast: RunAgainstData = dataFor({
  ...FIXTURE_OFFICE,
  seatsKnown: false,
  payAnnualCents: null,
  payKind: null,
  payAmountCents: null,
  payPeriod: null,
  payMinCents: 3000000,
  payMinPeriod: 'year',
  payMinAnnualCents: 3000000,
  paySort: { cents: null, basis: null },
  fieldMeta: {
    hoursPerWeek: LOW_PROOF,
    ...(FIXTURE_OFFICE.fieldMeta.filingDeadline === undefined
      ? {}
      : { filingDeadline: FIXTURE_OFFICE.fieldMeta.filingDeadline }),
    payMinCents: {
      ...PAY_PROOF,
      sourceUrl: 'https://elections.wrencounty.example/code-treasurer-pay',
      quote: 'The salary of the treasurer shall be not less than $30,000 a year.',
    },
  },
});

/** The President: "270 electoral votes win it", paid $400,000 a year, no holder shown. */
export const runAgainstPresident: RunAgainstData = dataFor({
  ...FIXTURE_OFFICE,
  id: 'fixture-office-president',
  slug: 'fixture-president',
  title: 'President',
  officeTypeId: 'us-president',
  level: 'federal',
  state: 'US',
  jurisdiction: {
    id: 'fixture-jurisdiction-nation',
    name: 'Fixture Nation',
    kind: 'nation',
    state: 'US',
    website: null,
    timezone: null,
  },
  district: {
    id: 'fixture-district-nation',
    tileId: 2,
    name: 'Fixture Nation',
    level: 'federal',
    geometryQuality: 'exact',
  },
  partisan: true,
  payAnnualCents: 40000000,
  payAmountCents: 40000000,
  hoursPerWeek: null,
  fullTime: true,
  filingFeeCents: null,
  votesToWin: null,
  votesLow: null,
  votesHigh: null,
  votesEstimated: null,
  nextElection: {
    id: 'fixture-election-president',
    electionDate: '2028-11-07',
    kind: 'general',
    party: null,
  },
  nextVote: null,
  filingOpens: null,
  filingDeadline: null,
  filingStatus: 'dates_not_known',
  headlineIssueId: null,
  issues: [],
  featuredOfficeholder: null,
  featuredHolderSince: null,
  featuredHolderTermEnd: null,
  featuredHolderTermEndedOn: null,
  featuredHolderParty: null,
  electoral: {
    electionDate: '2028-11-07',
    totalElectors: 538,
    electoralVotesToWin: 270,
    last: null,
  },
  fieldMeta: {
    payAnnualCents: {
      ...PAY_PROOF,
      sourceUrl: 'https://example.test/fixture-federal/pay',
      quote: 'The President is paid $400,000 a year.',
    },
  },
});
