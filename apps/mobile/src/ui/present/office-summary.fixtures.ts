import type { FieldMeta, OfficeSummary } from '@citizenrun/shared';

import {
  fixtureWinLineCivic,
  fixtureWinLineLong,
  fixtureWinLineMoneyRecord,
} from '@/lib/view-models/__fixtures__/civic';

// The offices the presenter and component tests of the app share. Every place here is invented:
// place names start with "Fixture", and ZZ is no state. Only tests and gallery fixtures import this.

/** The fixed instant every fixture is read at: 9 am on November 15, 2026 in the fixtures' zone. */
export const FIXTURE_NOW = new Date('2026-11-15T17:00:00.000Z');

const ZONE = 'America/Los_Angeles';

/** A proof at high confidence, with its link. */
const HIGH_PROOF: FieldMeta = {
  sourceUrl: 'https://elections.wrencounty.example/budget-2026',
  quote: null,
  confidence: 'high',
  checkedAt: '2026-11-09T15:00:00Z',
  ruleCitation: null,
  asOf: '2026-11-09',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

/** The County Treasurer of Fixture Wren County, ZZ: the pay and the filing deadline are known. */
const KNOWN: OfficeSummary = {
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
    timezone: ZONE,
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
  votesEstimated: false,
  nextElection: {
    id: 'fixture-election-1',
    electionDate: '2027-04-06',
    kind: 'general',
    party: null,
  },
  nextVote: null,
  filingOpens: null,
  filingDeadline: { date: '2026-11-27', time: null, timezone: ZONE },
  filingStatus: 'open',
  headlineIssueId: 'property-taxes',
  issues: [
    { issueId: 'property-taxes', relevance: 3 },
    { issueId: 'public-money', relevance: 2 },
  ],
  featuredOfficeholder: null,
  featuredHolderSince: null,
  featuredHolderTermEnd: null,
  featuredHolderTermEndedOn: null,
  featuredHolderParty: null,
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
  fieldMeta: { payAnnualCents: HIGH_PROOF },
  retiredAt: null,
  endedOn: null,
  viewer: { following: false, bookmarked: false, running: false, declarationId: null },
};

/** Six invented offices, one per case a row, a row card and a thumbnail word differently. */
export const OFFICE_FIXTURES: Readonly<
  Record<
    'known' | 'noDeadline' | 'estimate' | 'allUnknown' | 'noElection' | 'closed',
    OfficeSummary
  >
> = {
  known: KNOWN,
  // No deadline and no election on record; the pay is known.
  noDeadline: {
    ...KNOWN,
    id: 'fixture-office-2',
    slug: 'fixture-city-council-ward-3',
    title: 'City Council, Ward 3',
    officeTypeId: 'city-council',
    level: 'local',
    jurisdiction: {
      ...KNOWN.jurisdiction,
      id: 'fixture-jurisdiction-2',
      name: 'Fixture Alder',
      kind: 'city',
    },
    payAnnualCents: 1840000,
    payAmountCents: 1840000,
    votesToWin: 640,
    votesLow: null,
    votesHigh: null,
    votesEstimated: true,
    nextElection: null,
    nextVote: null,
    filingOpens: null,
    filingDeadline: null,
    filingStatus: 'dates_not_known',
    headlineIssueId: 'wages-workers',
    issues: [{ issueId: 'wages-workers', relevance: 3 }],
  },
  // Pay not known; the votes to win are an estimate, and filing closes in five days.
  estimate: {
    ...KNOWN,
    id: 'fixture-office-3',
    slug: 'fixture-water-district-board',
    title: 'Water District Board',
    officeTypeId: 'water-district-board',
    jurisdiction: {
      ...KNOWN.jurisdiction,
      id: 'fixture-jurisdiction-3',
      name: 'Fixture Pike Landing',
    },
    payKind: null,
    payAnnualCents: null,
    payAmountCents: null,
    payPeriod: null,
    votesEstimated: true,
    filingDeadline: { date: '2026-11-20', time: null, timezone: ZONE },
    headlineIssueId: 'water-land',
    issues: [{ issueId: 'water-land', relevance: 3 }],
    fieldMeta: {},
  },
  // Every value that can be unknown is null.
  allUnknown: {
    ...KNOWN,
    id: 'fixture-office-4',
    slug: 'fixture-school-board',
    title: 'School Board',
    officeTypeId: 'school-board',
    level: 'local',
    jurisdiction: {
      ...KNOWN.jurisdiction,
      id: 'fixture-jurisdiction-2',
      name: 'Fixture Alder',
      kind: 'city',
    },
    partisan: null,
    seatsUpNext: null,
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
    nextElection: null,
    nextVote: null,
    filingOpens: null,
    filingDeadline: null,
    filingStatus: 'dates_not_known',
    headlineIssueId: null,
    issues: [],
    fieldMeta: {},
  },
  // No next election is known, so there is no deadline to name.
  noElection: {
    ...KNOWN,
    id: 'fixture-office-5',
    slug: 'fixture-county-clerk',
    title: 'County Clerk',
    officeTypeId: 'county-clerk',
    nextElection: null,
    nextVote: null,
    filingOpens: null,
    filingDeadline: null,
    filingStatus: 'no_election',
    headlineIssueId: 'voting-access',
    issues: [{ issueId: 'voting-access', relevance: 3 }],
  },
  // Filing closed nine days before the fixture instant.
  closed: {
    ...KNOWN,
    id: 'fixture-office-6',
    slug: 'fixture-county-assessor',
    title: 'County Assessor',
    officeTypeId: 'county-assessor',
    filingDeadline: { date: '2026-11-06', time: null, timezone: ZONE },
    filingStatus: 'closed',
  },
};

/** The newest general of the two offices below: November 5, 2024, certified. */
const RESULT_2024 = {
  electionDate: '2024-11-05',
  certified: true,
  sourceUrl: 'https://elections.wrencounty.example/results-2024',
  checkedAt: '2026-11-09T15:00:00Z',
  turnoutRate: null,
  turnoutBasis: null,
  turnoutDenominator: null,
  turnoutAsOf: null,
  turnoutPopulationYear: null,
  turnoutSourceUrl: null,
  turnoutConflict: null,
} as const;

/** The treasurer with a last general on record: won by a margin, and with one candidate. */
export const LAST_RESULT_FIXTURES: Readonly<Record<'wonBy' | 'unopposed', OfficeSummary>> = {
  // Won by 5,400 of 52,000 votes: 10.4 points.
  wonBy: {
    ...KNOWN,
    lastResult: {
      ...RESULT_2024,
      resultId: 'fixture-result-1',
      totalVotes: 52000,
      winnerVotes: 28700,
      marginVotes: 5400,
      marginPoints: 10.4,
      contested: true,
      nobodyElseRan: false,
    },
  },
  // Nobody lost, so there is no margin.
  unopposed: {
    ...KNOWN,
    lastResult: {
      ...RESULT_2024,
      resultId: 'fixture-result-2',
      totalVotes: 31250,
      winnerVotes: 31250,
      marginVotes: null,
      marginPoints: null,
      contested: false,
      nobodyElseRan: true,
    },
  },
};

/** The proof of a statutory pay maximum: a quoted code section, at high confidence. */
const PAY_MAX_PROOF: FieldMeta = {
  ...HIGH_PROOF,
  sourceUrl: 'https://elections.wrencounty.example/code-council-pay',
  quote: 'A council member may be paid up to $12,000 a year.',
};

/** The proof of a statutory pay minimum: a quoted code section, at high confidence. */
const PAY_MIN_PROOF: FieldMeta = {
  ...HIGH_PROOF,
  sourceUrl: 'https://elections.wrencounty.example/code-clerk-pay',
  quote: 'The salary of the clerk shall be not less than $30,000 a year.',
};

/** The depth cases of a row and a card: a pay known only as its legal limit, and the President. */
export const OFFICE_DEPTH_FIXTURES: Readonly<
  Record<'payUpTo' | 'payAtLeast' | 'president', OfficeSummary>
> = {
  // The pay itself not known; the most the law allows is $12,000 a year (D-317: never the pay).
  payUpTo: {
    ...KNOWN,
    id: 'fixture-office-7',
    slug: 'fixture-county-council-district-2',
    title: 'County Council, District 2',
    officeTypeId: 'county-council',
    payAnnualCents: null,
    payKind: null,
    payAmountCents: null,
    payPeriod: null,
    payMaxCents: 1200000,
    payMaxPeriod: 'year',
    payMaxAnnualCents: 1200000,
    paySort: { cents: 1200000, basis: 'up_to' },
    fieldMeta: { payMaxCents: PAY_MAX_PROOF },
  },
  // The pay itself not known; the least the law allows is $30,000 a year (D-1111).
  payAtLeast: {
    ...KNOWN,
    id: 'fixture-office-9',
    slug: 'fixture-county-clerk',
    title: 'County Clerk',
    officeTypeId: 'county-clerk',
    payAnnualCents: null,
    payKind: null,
    payAmountCents: null,
    payPeriod: null,
    payMinCents: 3000000,
    payMinPeriod: 'year',
    payMinAnnualCents: 3000000,
    paySort: { cents: null, basis: null },
    fieldMeta: { payMinCents: PAY_MIN_PROOF },
  },
  // Won by 270 of 538 electoral votes; paid $400,000 a year.
  president: {
    ...KNOWN,
    id: 'fixture-office-8',
    slug: 'fixture-president',
    title: 'President',
    officeTypeId: 'us-president',
    level: 'federal',
    state: 'US',
    jurisdiction: {
      id: 'fixture-jurisdiction-8',
      name: 'Fixture Nation',
      kind: 'nation',
      state: 'US',
      website: null,
      timezone: null,
    },
    district: {
      id: 'fixture-district-8',
      tileId: 8,
      name: 'Fixture Nation',
      level: 'federal',
      geometryQuality: 'exact',
    },
    partisan: true,
    payAnnualCents: 40000000,
    payAmountCents: 40000000,
    hoursPerWeek: null,
    fitsDayJob: 'no',
    fullTime: true,
    filingFeeCents: null,
    votesToWin: null,
    votesLow: null,
    votesHigh: null,
    votesEstimated: null,
    nextElection: {
      id: 'fixture-election-8',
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
    electoral: {
      electionDate: '2028-11-07',
      totalElectors: 538,
      electoralVotesToWin: 270,
      last: null,
    },
    fieldMeta: {
      payAnnualCents: {
        ...HIGH_PROOF,
        sourceUrl: 'https://example.test/fixture-federal/pay',
        quote: 'The President is paid $400,000 a year.',
      },
    },
  },
};

/**
 * The treasurer's card line (D-943, D-948): its civic clauses alone, with the holder's money and
 * record clauses, and every clause at its longest (three lines at 360 wide, the ballot clause the
 * last to go).
 */
export const WIN_LINE_FIXTURES: Readonly<Record<'civic' | 'moneyRecord' | 'long', OfficeSummary>> =
  {
    civic: { ...KNOWN, winLine: fixtureWinLineCivic },
    moneyRecord: { ...KNOWN, winLine: fixtureWinLineMoneyRecord },
    long: { ...KNOWN, winLine: fixtureWinLineLong },
  };
