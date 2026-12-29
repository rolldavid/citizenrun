import type { PartyLabel } from '../party/label.ts';
import type {
  CandidacyView,
  DeclarationView,
  ElectionView,
  ElectorContestView,
  FilingTrack,
  FormView,
  OfficeDetail,
  OfficeLastResult,
  OfficeSummary,
  OfficeWinLine,
  PersonDetail,
  PersonPosition,
  PersonSummary,
  PositionSummary,
  PublicDeclarationView,
  ResultView,
  RunPlan,
  RunPlanStep,
  WinPath,
} from './civic.ts';
import type { FieldMeta, NameProof } from './common.ts';
import type { UserSummary } from './users.ts';

// Made-up civic rows and users for the shape tests: the jurisdiction is a fixture in the state ZZ and
// the users' handles start with `test_`.

const OFFICE_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f60';
const JURISDICTION_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f61';
const DISTRICT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f62';
const ELECTION_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f63';
const TRACK_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f64';
const INCUMBENT_TRACK_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f65';
const DECLARATION_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f66';
const USER_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f67';
const FORM_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f68';
const PERSON_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f69';
const WON_BY_OFFICE_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f6a';
const WON_BY_RESULT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f6b';
const UNOPPOSED_OFFICE_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f6c';
const UNOPPOSED_RESULT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f6d';
const TERM_END_OFFICE_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f6e';
const RETENTION_RESULT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f6f';
const PARTY_PERSON_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f70';
const FUSION_CANDIDACY_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f71';
const ELECTORAL_OFFICE_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f72';
const ELECTOR_CONTEST_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f73';
const UP_TO_OFFICE_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f74';
const UP_TO_CONFLICT_OFFICE_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f75';
const AT_LEAST_OFFICE_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f7a';
const REGISTERED_TURNOUT_RESULT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f76';
const ADULT_TURNOUT_RESULT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f77';
const WIN_RESULT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f78';
const WIN_HOLDER_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f79';

export const FIXTURE_IDS = {
  office: OFFICE_ID,
  election: ELECTION_ID,
  declaration: DECLARATION_ID,
  user: USER_ID,
  form: FORM_ID,
  person: PERSON_ID,
} as const;

const SOURCE = {
  sourceUrl: 'https://example.test/fixture-calendar',
  quote: 'Fixture quote.',
  confidence: 'high',
  checkedAt: '2027-01-15T10:00:00.000Z',
  ruleCitation: null,
  asOf: '2027-01-15',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
} as const;

/** The win line with every part null and nothing shown known (D-943): the form of an office with no facts. */
export const winLineNotKnown: OfficeWinLine = {
  result: null,
  turnout: null,
  votes: null,
  ballot: null,
  money: null,
  record: null,
  notKnown: ['result', 'votes', 'ballot', 'money', 'record'],
};

/** The win path of an office with nothing known: every part not_known with no page to check (D-943). */
export const winPathNotKnown: WinPath = {
  result: {
    status: 'not_known',
    general: null,
    retention: null,
    turnout: null,
    conflict: false,
    checkUrl: null,
  },
  votes: {
    status: 'not_known',
    votesToWin: null,
    votesLow: null,
    votesHigh: null,
    estimated: null,
    basis: null,
    ease: null,
    easeConfidence: null,
    decidedIn: null,
    openSeat: null,
    electionDate: null,
    electionKind: null,
    proof: { sourceUrl: null, checkedAt: null },
    checkUrl: null,
  },
  money: { status: 'not_known', holders: [], benchmark: null, checkUrl: null },
  record: {
    status: 'not_known',
    personId: null,
    name: null,
    topics: [],
    recordHref: null,
    checkUrl: null,
  },
  ballot: {
    status: 'not_known',
    electionDate: null,
    electionKind: null,
    deadline: null,
    filingStatus: 'no_election',
    feeCents: null,
    signatures: null,
    whereToFile: null,
    conflict: false,
    proof: { sourceUrl: null, checkedAt: null },
    runPlanHref: null,
    obligations: [],
    support: [],
    checkUrl: null,
  },
};

/**
 * A win line with every part known: unopposed in 2024, 31.0% of adults, about 2,200 votes to win,
 * Fixture Holder's $1,520,000 against winners' $980,000, a yes vote on housing, and the filing
 * deadline 2027-03-03 with a $50 fee.
 */
export const officeWinLineFull: OfficeWinLine = {
  result: { kind: 'unopposed', year: 2024, nobodyElseRan: true, certified: true },
  turnout: { rateBp: 3100, baseKind: 'adults' },
  votes: { votesToWin: 2200, estimated: true },
  ballot: {
    deadline: { date: '2027-03-03', time: null, timezone: 'America/New_York' },
    feeCents: 5000,
    signatures: null,
  },
  money: {
    personId: WIN_HOLDER_ID,
    name: 'Fixture Holder',
    cycle: 2026,
    totalReceiptsCents: 152_000_000,
    largestKind: 'individuals',
    benchmarkCents: 98_000_000,
    proof: {
      sourceUrl: 'https://example.test/fixture-money-summary',
      checkedAt: '2027-01-15T10:00:00.000Z',
    },
  },
  record: {
    personId: WIN_HOLDER_ID,
    name: 'Fixture Holder',
    issueId: 'rent-housing',
    topicName: 'Housing costs',
    listedCount: 7,
    latest: {
      kind: 'vote',
      identifier: 'H.R. 1834',
      option: 'yes',
      date: '2026-01-08',
      itemUrl: 'https://example.test/fixture-roll-call',
    },
    proof: {
      sourceUrl: 'https://example.test/fixture-roll-call',
      checkedAt: '2027-01-15T10:00:00.000Z',
    },
  },
  notKnown: [],
};

const WIN_PROOF = {
  sourceUrl: 'https://example.test/fixture-win-source',
  checkedAt: '2027-01-15T10:00:00.000Z',
} as const;

/**
 * A win path with every part known: won by 5,400 of 52,000 votes in 2024 with 118,000 registered;
 * about 2,200 votes to win and Ease 77; Fixture Holder's 2026 money by kind against 41 winners'
 * median; 7 recorded votes on housing; and the filing deadline 2027-03-03 at 12:00 with a $50 fee
 * and 50 signatures.
 */
export const winPathFull: WinPath = {
  result: {
    status: 'known',
    general: {
      resultId: WIN_RESULT_ID,
      electionDate: '2024-11-05',
      totalVotes: 52000,
      winnerVotes: 28700,
      marginVotes: 5400,
      marginPoints: 10.4,
      contested: true,
      nobodyElseRan: false,
      certified: true,
      sourceUrl: 'https://example.test/fixture-results',
      checkedAt: '2027-01-15T10:00:00.000Z',
      turnoutRate: 44.1,
      turnoutBasis: 'registered',
      turnoutDenominator: 118000,
      turnoutAsOf: '2024-10-15',
      turnoutPopulationYear: null,
      turnoutSourceUrl: 'https://example.test/fixture-registration',
      turnoutConflict: null,
    },
    retention: null,
    turnout: {
      ballots: 52000,
      base: 118000,
      baseKind: 'registered',
      rateBp: 4407,
      baseProof: {
        sourceUrl: 'https://example.test/fixture-registration',
        checkedAt: '2027-01-15T10:00:00.000Z',
      },
    },
    conflict: false,
    checkUrl: null,
  },
  votes: {
    status: 'known',
    votesToWin: 2200,
    votesLow: 1100,
    votesHigh: 3300,
    estimated: true,
    basis: 'estimate',
    ease: 77,
    easeConfidence: 'low',
    decidedIn: null,
    openSeat: null,
    electionDate: '2027-11-02',
    electionKind: 'general',
    proof: WIN_PROOF,
    checkUrl: null,
  },
  money: {
    status: 'known',
    holders: [
      {
        personId: WIN_HOLDER_ID,
        name: 'Fixture Holder',
        scope: 'federal',
        cycle: 2026,
        through: '2026-12-31',
        coverage: 'covered',
        kinds: {
          totalReceiptsCents: 152_000_000,
          smallDonorsCents: 31_000_000,
          itemisedIndividualsCents: 70_000_000,
          committees: [{ fecKind: 'N', cents: 40_000_000 }],
          partyCents: 1_000_000,
          candidateContributionsCents: 0,
          candidateLoansCents: 0,
          outside: [{ channel: 'ie_support', cents: 12_500_000 }],
          industries: null,
        },
        cashOnHandCents: null,
        cashAsOf: null,
        fundingHref: '/c/fixture-holder/funding',
        proof: WIN_PROOF,
      },
    ],
    benchmark: {
      medianReceiptsCents: 98_000_000,
      sample: 41,
      medianSpentCents: 91_000_000,
      spentSample: 38,
      cycles: [2024, 2022],
      groupLevel: 'state',
      checkedAt: '2027-01-15T10:00:00.000Z',
    },
    checkUrl: null,
  },
  record: {
    status: 'known',
    personId: WIN_HOLDER_ID,
    name: 'Fixture Holder',
    topics: [
      {
        issueId: 'rent-housing',
        topicName: 'Housing costs',
        stage: 'listed',
        counts: [],
        latest: [
          {
            kind: 'vote',
            date: '2026-01-08',
            identifier: 'H.R. 1834',
            title: 'A bill',
            option: 'yes',
            links: [
              {
                kind: 'roll_call',
                url: 'https://example.test/fixture-roll-call',
                host: 'example.test',
              },
            ],
            itemUrl: 'https://example.test/fixture-roll-call',
          },
        ],
        listedCount: 7,
        ownWords: null,
        votesHref: '/c/fixture-holder/record/rent-housing',
        positionSummary: null,
      },
    ],
    recordHref: '/c/fixture-holder/record',
    checkUrl: null,
  },
  ballot: {
    status: 'known',
    electionDate: '2027-11-02',
    electionKind: 'general',
    deadline: { date: '2027-03-03', time: '12:00', timezone: 'America/New_York' },
    filingStatus: 'open',
    feeCents: 5000,
    signatures: 50,
    whereToFile: null,
    conflict: false,
    proof: WIN_PROOF,
    runPlanHref: null,
    obligations: [],
    support: [],
    checkUrl: null,
  },
};

/** A model summary of the holder's record on the first topic (D-943): two sentences with their cites. */
export const positionSummaryFixture: PositionSummary = {
  sentences: [
    {
      text: 'Voted yes on H.R. 1834 on January 8, 2026.',
      cites: [
        {
          itemUrl: '/c/fixture-holder/record/rent-housing?vote=fixture-roll-call',
          label: 'H.R. 1834',
        },
      ],
    },
    {
      text: 'Said "Fixture words on housing costs." on the official site.',
      cites: [
        {
          itemUrl: '/c/fixture-holder/record/rent-housing?quote=fixture-quote',
          label: 'example.test',
        },
      ],
    },
  ],
  tier: 1,
  modelTier: 'haiku',
  generatedAt: '2027-01-15T10:00:00.000Z',
  quotes: [
    { quote: 'Fixture words on housing costs.', sourceUrl: 'https://example.test/fixture-words' },
  ],
};

/** winPathFull with a stored, servable position summary on its one record topic. */
export const winPathWithSummary: WinPath = {
  ...winPathFull,
  record: {
    ...winPathFull.record,
    topics: winPathFull.record.topics.map((topic) => ({
      ...topic,
      positionSummary: positionSummaryFixture,
    })),
  },
};

/** The positions of a holder on one issue with a servable model summary (D-949 item 4). */
export const personPositionsModel: PersonPosition[] = [
  {
    issueId: 'rent-housing',
    topicName: 'Fixture housing topic',
    method: 'model',
    summary: positionSummaryFixture,
    facts: {
      listedCount: 4,
      latest: {
        kind: 'vote',
        identifier: 'H.R. 1834',
        title: 'Fixture Housing Act',
        option: 'yes',
        date: '2026-01-08',
        itemUrl: '/c/fixture-holder/record/rent-housing?vote=fixture-roll-call',
      },
      ownWords: {
        quote: 'Fixture words on housing costs.',
        sourceUrl: 'https://example.test/fixture-words',
        sourceDomain: 'example.test',
        pageDate: '2026-11-02',
      },
    },
    basis: { votes: 4, bills: 0, statements: 1 },
    recordHref: '/c/fixture-holder/record/rent-housing',
  },
];

/** The same holder with no servable summary: the facts L-win-path's record sentences render. */
export const personPositionsTemplate: PersonPosition[] = [
  {
    issueId: 'rent-housing',
    topicName: 'Fixture housing topic',
    method: 'template',
    summary: null,
    facts: {
      listedCount: 1,
      latest: {
        kind: 'sponsored',
        identifier: 'ZZ SB 12',
        title: 'Fixture Rental Notice Act',
        option: null,
        date: '2025-02-03',
        itemUrl: '/measures/zz-sb-12?label=1',
      },
      ownWords: null,
    },
    basis: { votes: 0, bills: 1, statements: 0 },
    recordHref: '/c/fixture-holder/record/rent-housing',
  },
];

/** A person whose Record section shows with nothing on the chosen issues. */
export const personPositionsNone: PersonPosition[] = [];

export const officeSummaryFixture: OfficeSummary = {
  id: OFFICE_ID,
  slug: 'fixture-county-treasurer',
  title: 'Treasurer',
  officeTypeId: 'county-treasurer',
  level: 'county',
  electorate: 'public',
  state: 'ZZ',
  jurisdiction: {
    id: JURISDICTION_ID,
    name: 'Fixture County',
    kind: 'county',
    state: 'ZZ',
    website: null,
    timezone: 'America/Chicago',
  },
  district: {
    id: DISTRICT_ID,
    tileId: 1,
    name: 'Fixture County',
    level: 'county',
    geometryQuality: 'exact',
  },
  outline: null,
  placeholder: false,
  completeness: null,
  partisan: true,
  partySelection: null,
  seats: 1,
  seatsKnown: true,
  bodySize: null,
  seatsUpNext: null,
  payAnnualCents: null,
  payKind: null,
  payAmountCents: null,
  payPeriod: null,
  payMaxCents: null,
  payMaxPeriod: null,
  payMaxAnnualCents: null,
  payMinCents: null,
  payMinPeriod: null,
  payMinAnnualCents: null,
  paySort: { cents: null, basis: null },
  termPayCents: null,
  effectiveHourlyCents: null,
  hoursPerWeek: null,
  fitsDayJob: null,
  fullTime: null,
  signaturesRequired: null,
  filingFeeCents: null,
  costToRunCents: null,
  ease: null,
  easeConfidence: null,
  impact: null,
  impactMode: 'single_issue',
  impactIssueId: null,
  opportunity: null,
  overall: null,
  votesToWin: null,
  votesLow: null,
  votesHigh: null,
  votesEstimated: null,
  nextElection: null,
  nextVote: null,
  filingOpens: null,
  filingDeadline: null,
  filingStatus: 'no_election',
  headlineIssueId: null,
  issues: [],
  featuredOfficeholder: null,
  featuredHolderSince: null,
  featuredHolderTermEnd: null,
  featuredHolderTermEndedOn: null,
  featuredHolderParty: null,
  openSeat: null,
  lastResult: null,
  electoral: null,
  winLine: winLineNotKnown,
  fieldMeta: {},
  retiredAt: null,
  endedOn: null,
  viewer: { following: false, bookmarked: false, running: true, declarationId: DECLARATION_ID },
};

/** A fixture national office: 538 electors in the target election and a last election won with 300 of them. */
export const officeSummaryElectoral: OfficeSummary = {
  ...officeSummaryFixture,
  id: ELECTORAL_OFFICE_ID,
  slug: 'fixture-national-office',
  title: 'Fixture National Office',
  officeTypeId: 'us-president',
  level: 'federal',
  state: 'US',
  electoral: {
    electionDate: '2028-11-07',
    totalElectors: 538,
    electoralVotesToWin: 270,
    last: {
      electionDate: '2024-11-05',
      winnerName: 'Fixture Candidate A',
      winnerParty: 'fixture',
      winnerElectoralVotes: 300,
      totalElectoralVotes: 538,
      sourceUrl: 'https://example.test/fixture-electoral',
      checkedAt: '2027-01-15T10:00:00.000Z',
    },
  },
};

// The proof of a statutory pay maximum (D-942).
const PAY_MAX_PROOF: FieldMeta = {
  sourceUrl: 'https://example.test/fixture-statute',
  quote: 'Fixture statute quote.',
  confidence: 'high',
  checkedAt: '2027-01-15T10:00:00.000Z',
  ruleCitation: null,
  asOf: '2027-01-15',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

/** A board seat a statute lets the body pay up to 10,000 cents a meeting, at most 240,000 cents a year. */
export const officeSummaryUpTo: OfficeSummary = {
  ...officeSummaryFixture,
  id: UP_TO_OFFICE_ID,
  slug: 'fixture-county-board-seat',
  title: 'Board Member',
  officeTypeId: 'county-commission',
  seats: 5,
  bodySize: 5,
  payMaxCents: 10000,
  payMaxPeriod: 'meeting',
  payMaxAnnualCents: 240000,
  // L-pay-rank: no pay is known, so the pay sorts read the yearly maximum, marked.
  paySort: { cents: 240000, basis: 'up_to' },
  fieldMeta: { payMaxCents: PAY_MAX_PROOF },
};

/** An office whose number of seats is not known and whose pay is known only as the law's minimum (D-1111). */
export const officeSummaryAtLeast: OfficeSummary = {
  ...officeSummaryFixture,
  id: AT_LEAST_OFFICE_ID,
  slug: 'fixture-county-reeve',
  title: 'Reeve',
  seatsKnown: false,
  payMinCents: 3000000,
  payMinPeriod: 'year',
  payMinAnnualCents: 3000000,
  fieldMeta: { payMinCents: PAY_MAX_PROOF },
};

/** The same maximum where a second source states another one; both are kept (D-944). */
export const officeSummaryUpToConflict: OfficeSummary = {
  ...officeSummaryUpTo,
  id: UP_TO_CONFLICT_OFFICE_ID,
  slug: 'fixture-county-board-seat-2',
  fieldMeta: {
    payMaxCents: {
      ...PAY_MAX_PROOF,
      confidence: 'medium',
      conflict: [
        {
          value: '7500',
          sourceUrl: 'https://example.test/fixture-agency-table',
          checkedAt: '2027-01-14T10:00:00.000Z',
        },
      ],
    },
  },
};

/** A fixture state contest of the fixture national office: 10 electors, won by 2,000 of 100,000 votes. */
export const electorContestViewFixture: ElectorContestView = {
  id: ELECTOR_CONTEST_ID,
  electionDate: '2024-11-05',
  state: 'ZZ',
  unit: 'state',
  allocation: 'statewide',
  electoralVotes: 10,
  totalVotes: 100000,
  marginVotes: 2000,
  marginPoints: 2,
  candidates: [
    {
      name: 'Fixture Candidate A',
      party: 'fixture',
      votes: 51000,
      electoralVotes: 10,
      winner: true,
    },
    { name: 'Fixture Candidate B', party: null, votes: 49000, electoralVotes: 0, winner: false },
  ],
  certified: true,
  ballotAccess: null,
  sourceUrl: 'https://example.test/fixture-electoral',
  checkedAt: '2027-01-15T10:00:00.000Z',
  fieldMeta: { electoralVotes: SOURCE, candidates: SOURCE },
};

/** An office whose last general (2024) was won by 5,400 of 52,000 votes. */
export const officeSummaryWonBy: OfficeSummary = {
  ...officeSummaryFixture,
  id: WON_BY_OFFICE_ID,
  slug: 'fixture-county-assessor',
  title: 'Assessor',
  lastResult: {
    resultId: WON_BY_RESULT_ID,
    electionDate: '2024-11-05',
    totalVotes: 52000,
    winnerVotes: 28700,
    marginVotes: 5400,
    marginPoints: 10.4,
    contested: true,
    nobodyElseRan: false,
    certified: true,
    sourceUrl: 'https://example.test/fixture-results',
    checkedAt: '2027-01-15T10:00:00.000Z',
    turnoutRate: null,
    turnoutBasis: null,
    turnoutDenominator: null,
    turnoutAsOf: null,
    turnoutPopulationYear: null,
    turnoutSourceUrl: null,
    turnoutConflict: null,
  },
};

/** An office whose last general (2024) had one candidate: nobody lost, so there is no margin. */
export const officeSummaryUnopposed: OfficeSummary = {
  ...officeSummaryFixture,
  id: UNOPPOSED_OFFICE_ID,
  slug: 'fixture-county-recorder',
  title: 'Recorder',
  lastResult: {
    resultId: UNOPPOSED_RESULT_ID,
    electionDate: '2024-11-05',
    totalVotes: 31250,
    winnerVotes: 31250,
    marginVotes: null,
    marginPoints: null,
    contested: false,
    nobodyElseRan: true,
    certified: true,
    sourceUrl: 'https://example.test/fixture-results',
    checkedAt: '2027-01-15T10:00:00.000Z',
    turnoutRate: null,
    turnoutBasis: null,
    turnoutDenominator: null,
    turnoutAsOf: null,
    turnoutPopulationYear: null,
    turnoutSourceUrl: null,
    turnoutConflict: null,
  },
};

/** A last general (2024) of 12,400 votes with 31,000 registered as of 2024-10-15: turnout 40.0%. */
export const lastResultRegisteredTurnout: OfficeLastResult = {
  resultId: REGISTERED_TURNOUT_RESULT_ID,
  electionDate: '2024-11-05',
  totalVotes: 12400,
  winnerVotes: 7000,
  marginVotes: 1600,
  marginPoints: 12.9,
  contested: true,
  nobodyElseRan: false,
  certified: true,
  sourceUrl: 'https://example.test/fixture-results',
  checkedAt: '2027-01-15T10:00:00.000Z',
  turnoutRate: 40,
  turnoutBasis: 'registered',
  turnoutDenominator: 31000,
  turnoutAsOf: '2024-10-15',
  turnoutPopulationYear: null,
  turnoutSourceUrl: 'https://example.test/fixture-registration',
  turnoutConflict: null,
};

/** A last general (2024) of 9,300 votes where no registration count is known: 24,000 adults (2023), turnout 38.8%. */
export const lastResultAdultTurnout: OfficeLastResult = {
  resultId: ADULT_TURNOUT_RESULT_ID,
  electionDate: '2024-11-05',
  totalVotes: 9300,
  winnerVotes: 5000,
  marginVotes: 700,
  marginPoints: 7.5,
  contested: true,
  nobodyElseRan: false,
  certified: true,
  sourceUrl: 'https://example.test/fixture-results',
  checkedAt: '2027-01-15T10:00:00.000Z',
  turnoutRate: 38.8,
  turnoutBasis: 'adults',
  turnoutDenominator: 24000,
  turnoutAsOf: null,
  turnoutPopulationYear: 2023,
  turnoutSourceUrl: 'https://example.test/fixture-population',
  turnoutConflict: null,
};

export const filingTrackFixture: FilingTrack = {
  id: TRACK_ID,
  track: 'party_primary',
  opensOn: '2027-02-01',
  openingBasis: null,
  closesOn: '2027-03-05',
  closesTime: '12:00',
  timezone: 'America/Chicago',
  petitionOpens: null,
  petitionDue: '2027-03-05',
  feeCents: 5000,
  signatures: 500,
  whereToFile: 'Fixture County Clerk',
  basis: 'scraped',
  sourceUrl: SOURCE.sourceUrl,
  quote: SOURCE.quote,
  ruleCitation: null,
  confidence: 'high',
  checkedAt: SOURCE.checkedAt,
  fieldMeta: { closesOn: SOURCE },
};

export const incumbentTrackFixture: FilingTrack = {
  ...filingTrackFixture,
  id: INCUMBENT_TRACK_ID,
  track: 'incumbent',
};

export const electionViewFixture: ElectionView = {
  id: ELECTION_ID,
  officeId: OFFICE_ID,
  electionDate: '2027-05-04',
  electionDateMeta: null,
  kind: 'primary',
  party: 'democratic',
  turnoutClass: 'primary',
  filingOpens: '2027-02-01',
  filingDeadline: { date: '2027-03-05', time: '12:00', timezone: 'America/Chicago' },
  petitionDue: '2027-03-05',
  deadlineBasis: 'scraped',
  deadlineConflict: null,
  filingStatus: 'open',
  tracks: [filingTrackFixture, incumbentTrackFixture],
  candidatesCount: 0,
};

export const userSummaryFixture: UserSummary = {
  id: USER_ID,
  handle: 'test_runner',
  name: 'Test Runner',
  avatar: null,
  claimedPerson: null,
  viewer: { following: false },
};

export const userSummaryWithAvatarFixture: UserSummary = {
  ...userSummaryFixture,
  avatar: {
    kind: 'image',
    key: 'avatars/fixture.jpg',
    url: 'https://example.test/avatars/fixture.jpg',
    width: 320,
    height: 320,
    blurhash: null,
    thumb: null,
    poster: null,
    durationMs: null,
  },
  claimedPerson: { id: PERSON_ID, slug: 'fixture-person' },
  viewer: { following: true },
};

/** The label of a person no source gives a party: "not known yet" (L-party-label). */
export const partyLabelUnknownFixture: PartyLabel = {
  kind: 'unknown',
  key: null,
  name: null,
  lines: [],
  sourceUrl: null,
  asOf: null,
  stale: false,
  conflict: false,
};

/** A party read on a fixture roster, which a second fixture source disagrees with (D-944). */
export const partyLabelPartyFixture: PartyLabel = {
  kind: 'party',
  key: 'democratic',
  name: 'Fixture Democratic Party',
  lines: [],
  sourceUrl: 'https://example.test/fixture-roster',
  asOf: '2027-01-15',
  stale: false,
  conflict: true,
};

/** A holder of a nonpartisan office, with the proof of the office's `partisan`. */
export const partyLabelNonpartisanFixture: PartyLabel = {
  kind: 'nonpartisan',
  key: null,
  name: null,
  lines: [],
  sourceUrl: 'https://example.test/fixture-charter',
  asOf: '2027-01-14',
  stale: false,
  conflict: false,
};

export const personSummaryFixture: PersonSummary = {
  id: PERSON_ID,
  slug: 'fixture-person',
  name: 'Fixture Person',
  party: null,
  partyLabel: partyLabelUnknownFixture,
  photo: null,
  photoCredit: null,
  claimed: false,
  rosterOnly: false,
  retiredAt: null,
  viewer: { following: false },
};

// The proof of a holder's dates: the dataset and the cited term-start rule agree (D-944).
const HOLDER_PROOF: FieldMeta = {
  sourceUrl: 'https://example.test/fixture-roster',
  quote: 'Fixture roster quote.',
  confidence: 'high',
  checkedAt: '2027-01-15T10:00:00.000Z',
  ruleCitation: null,
  asOf: '2027-01-15',
  stale: true,
  secondSourceUrl: 'https://example.test/fixture-constitution',
  conflict: null,
};

// Where the holder's name was read: no quote is ever part of it (D-1140).
const NAME_PROOF: NameProof = {
  sourceUrl: 'https://example.test/fixture-roster',
  confidence: 'high',
  checkedAt: '2027-01-15T10:00:00.000Z',
  stale: true,
  derivedRule: null,
  cadence: null,
  sourceWithheld: false,
  disputed: false,
  statedOn: null,
  statedBy: null,
};

// The term end disagrees with a second source, which is kept beside it (D-944).
const TERM_END_PROOF: FieldMeta = {
  ...HOLDER_PROOF,
  confidence: 'medium',
  secondSourceUrl: null,
  conflict: [
    {
      value: '2029-01-08',
      sourceUrl: 'https://example.test/fixture-constitution',
      checkedAt: '2027-01-14T10:00:00.000Z',
    },
  ],
};

/** A person with a party whose sources disagree. */
export const personSummaryWithPartyFixture: PersonSummary = {
  ...personSummaryFixture,
  id: PARTY_PERSON_ID,
  slug: 'fixture-party-person',
  name: 'Fixture Party Person',
  party: 'democratic',
  partyLabel: partyLabelPartyFixture,
};

/** The proof of that party, with the value of the source that disagrees (D-944). */
const PARTY_PROOF: FieldMeta = {
  sourceUrl: 'https://example.test/fixture-roster',
  quote: 'Fixture roster party quote.',
  confidence: 'medium',
  checkedAt: '2027-01-15T10:00:00.000Z',
  ruleCitation: null,
  asOf: '2027-01-15',
  stale: false,
  secondSourceUrl: null,
  conflict: [
    {
      value: 'working_families',
      sourceUrl: 'https://example.test/fixture-results',
      checkedAt: '2027-01-10T10:00:00.000Z',
    },
  ],
};

/** A fusion candidate on two lines of one election, the earlier filed first. */
export const candidacyViewFusionFixture: CandidacyView = {
  id: FUSION_CANDIDACY_ID,
  person: personSummaryWithPartyFixture,
  office: {
    id: OFFICE_ID,
    slug: 'fixture-county-treasurer',
    title: 'Treasurer',
    state: 'ZZ',
    jurisdictionName: 'Fixture County',
    retiredAt: null,
  },
  electionId: ELECTION_ID,
  electionDate: '2027-11-02',
  electionKind: 'general',
  electionParty: null,
  party: 'democratic',
  partyLabel: {
    kind: 'party',
    key: 'democratic',
    name: 'Fixture Democratic Party',
    lines: [
      { key: 'democratic', name: 'Fixture Democratic Party' },
      { key: 'working_families', name: 'Fixture Working Families Party' },
    ],
    sourceUrl: 'https://example.test/fixture-list',
    asOf: '2027-01-15',
    stale: true,
    conflict: false,
  },
  status: 'filed',
  statusHistory: [
    {
      status: 'filed',
      on: '2027-01-12',
      dayKnown: true,
      sourceUrl: 'https://example.test/fixture-list',
    },
  ],
  filedOn: '2027-01-12',
  sourceUrl: 'https://example.test/fixture-list',
  campaignLinks: [],
};

/** The person page of that person: the proof of party, and a seat on a nonpartisan board. */
export const personDetailWithPartyFixture: PersonDetail = {
  ...personSummaryWithPartyFixture,
  nameAsFiled: null,
  photoLicense: null,
  photoSourceUrl: null,
  profilePhoto: null,
  photoSource: null,
  origin: 'bundle',
  website: null,
  donateUrl: null,
  volunteerUrl: null,
  pendingLinks: null,
  fieldMeta: { party: PARTY_PROOF },
  seats: [
    {
      office: {
        id: TERM_END_OFFICE_ID,
        slug: 'fixture-school-board',
        title: 'School board member',
        state: 'ZZ',
        jurisdictionName: 'Fixture County',
        retiredAt: null,
      },
      jurisdictionKind: 'school_district',
      seatLabel: 'Seat 2',
      since: '2023-01-02',
      until: null,
      termEnd: null,
      timezone: 'America/New_York',
      termEndedOn: null,
      governmentEndedOn: null,
      fieldMeta: {},
      nameProof: null,
      roles: [],
      current: true,
      partyLabel: partyLabelNonpartisanFixture,
    },
  ],
  candidacies: [{ ...candidacyViewFusionFixture, resultOnFile: false }],
  campaignLinks: [],
  facts: [],
  record: null,
  funding: null,
  positions: null,
  trackRecord: {
    votes: { status: 'not_known', bodies: [] },
    funding: { status: 'not_known', period: null },
  },
  claimedBy: null,
  followerCount: 0,
  tools: { claims: false, links: false, help: false },
  help: null,
  viewer: {
    following: false,
    isOwner: false,
    claimStatus: null,
    photoPending: false,
    pendingClaim: null,
  },
};

/** A single-seat office whose holder took office on 2023-01-02 and whose term ends on 2027-01-04. */
export const officeDetailWithTermEnd: OfficeDetail = {
  ...officeSummaryFixture,
  id: TERM_END_OFFICE_ID,
  slug: 'fixture-county-clerk',
  title: 'Clerk',
  payYears: [],
  pastHolders: { items: [], count: 0, nextCursor: null },
  featuredOfficeholder: personSummaryFixture,
  featuredHolderSince: '2023-01-02',
  featuredHolderTermEnd: '2027-01-04',
  featuredHolderTermEndedOn: null,
  featuredHolderParty: partyLabelUnknownFixture,
  officeTypeName: 'County clerk',
  termYears: 4,
  termLimitTerms: null,
  electorateCount: null,
  benefits: null,
  meetingTimes: null,
  payChangeNote: null,
  termPayCents: null,
  effectiveHourlyCents: null,
  bodyPageUrl: null,
  contactUrl: null,
  voterInfoUrl: null,
  contactPoints: null,
  electionOffice: null,
  whereToFile: null,
  partySelection: null,
  eligibility: null,
  budget: { cents: null, year: null, meta: null },
  powers: [],
  issueRelevance: [],
  headlineIssue: null,
  impactInputs: {
    issues: [],
    scale: null,
    pivot: null,
    termFactor: null,
    population: null,
    populationSource: null,
    label: null,
  },
  easeInputs: null,
  rankInputs: {
    payFactor: null,
    paySort: { cents: null, basis: null },
    relevanceBasis: null,
    confidenceFactor: null,
    turnout: null,
    retentionOnly: null,
  },
  entrenched: null,
  decidedIn: null,
  lean: { points: null, basis: null, approximate: false },
  votesBasis: null,
  effort: null,
  nextElectionDetail: null,
  upcomingElections: [],
  results: [],
  electorContests: [],
  officeholders: [
    {
      person: personSummaryFixture,
      partyLabel: partyLabelUnknownFixture,
      seatLabel: null,
      since: '2023-01-02',
      until: null,
      termEnd: '2027-01-04',
      termEndedOn: null,
      fieldMeta: { since: HOLDER_PROOF, termEnd: TERM_END_PROOF },
      nameProof: NAME_PROOF,
      seatUpNext: null,
      termLimited: null,
      notRunning: null,
      leaving: null,
      cashOnHandCents: null,
      cashAsOf: null,
      cashSourceUrl: null,
      roles: [],
      recordPointer: null,
      fundingPointer: null,
      positions: null,
      trackRecord: {
        votes: { status: 'not_known', bodies: [] },
        funding: { status: 'not_known', period: null },
      },
    },
  ],
  holdersNotKnown: 0,
  unnamedSeats: null,
  noDate: null,
  incomingWinners: null,
  lastBallot: null,
  raceOutside: {
    status: 'not_known',
    candidates: [],
    support: null,
    oppose: null,
    counted: null,
    sourceUrl: null,
  },
  raceCampaigns: { status: 'not_known', measure: 'raised', campaigns: [], unread: 0 },
  seatCampaigns: { measure: 'raised', races: [] },
  boardControl: null,
  candidates: [],
  candidatesCount: 0,
  declaredRunners: [],
  declaredRunnersCount: 0,
  financeReports: [],
  ended: null,
  winPath: winPathNotKnown,
  changedAt: '2027-01-15T10:00:00.000Z',
  fieldMeta: { termYears: SOURCE },
};

/** A judge's retention vote: 61,000 yes and 39,000 no, retained. */
export const resultRetention: ResultView = {
  id: RETENTION_RESULT_ID,
  electionDate: '2026-11-03',
  kind: 'retention',
  party: null,
  seat: null,
  noVote: null,
  turnoutClass: 'midterm_general',
  totalVotes: 100000,
  turnoutPct: null,
  winnerVotes: null,
  marginVotes: null,
  contested: null,
  candidates: null,
  certified: true,
  sourceUrl: 'https://example.test/fixture-results',
  checkedAt: '2027-01-15T10:00:00.000Z',
  retention: { yesVotes: 61000, noVotes: 39000, yesPct: 61, retained: true },
};

export const publicDeclarationViewFixture: PublicDeclarationView = {
  id: DECLARATION_ID,
  user: userSummaryFixture,
  office: {
    id: OFFICE_ID,
    slug: 'fixture-county-treasurer',
    title: 'Treasurer',
    state: 'ZZ',
    jurisdictionName: 'Fixture County',
    retiredAt: null,
  },
  declaredAt: '2027-01-20T10:00:00.000Z',
};

export const declarationViewFixture: DeclarationView = {
  id: DECLARATION_ID,
  office: officeSummaryFixture,
  electionId: ELECTION_ID,
  electionDate: '2026-11-03',
  ballotLine: 'party:democratic',
  isPublic: true,
  nameInAlerts: false,
  announcedAt: '2027-01-20T10:00:00.000Z',
  hiddenAt: null,
  endedAt: null,
  candidacyId: null,
  createdAt: '2027-01-16T10:00:00.000Z',
  stepsDone: 2,
  petition: { collected: 120, updatedAt: '2027-01-21T10:00:00.000Z' },
  filed: false,
  publicListed: true,
};

/** Every nullable key of the owner's view null. */
export const declarationViewNullsFixture: DeclarationView = {
  ...declarationViewFixture,
  electionId: null,
  electionDate: null,
  ballotLine: null,
  isPublic: false,
  announcedAt: null,
  stepsDone: 0,
  petition: null,
  publicListed: false,
};

const STEP_IDS = [
  'check_eligibility',
  'choose_ballot_line',
  'register_committee',
  'gather_signatures',
  'file_paperwork',
  'pay_fee',
  'confirm_ballot',
] as const;

function step(id: string, order: number): RunPlanStep {
  return {
    id,
    order,
    deadline: null,
    deadlineSource: null,
    passed: false,
    done: false,
    doneAt: null,
    formKinds: [],
    note: null,
  };
}

/** A plan with seven steps, an incumbent track, no next election known and no training links. */
export const runPlanFixture: RunPlan = {
  declarationId: DECLARATION_ID,
  generatedAt: '2027-01-21T10:00:00.000Z',
  state: 'ZZ',
  ballotLine: 'party:democratic',
  ballotLineOptions: [
    { line: 'party:democratic', electionId: ELECTION_ID, available: true },
    { line: 'independent', electionId: null, available: false },
  ],
  election: null,
  track: null,
  incumbentTrack: incumbentTrackFixture,
  phase: 'no_election',
  eligibility: {
    checks: [
      {
        kind: 'min_age',
        value: '18',
        quote: SOURCE.quote,
        sourceUrl: SOURCE.sourceUrl,
        confidence: 'high',
      },
    ],
    hatchActNotice: true,
  },
  steps: STEP_IDS.map((id, index) => step(id, index + 1)).map((item, index) =>
    index === 4
      ? {
          ...item,
          deadline: { date: '2027-03-05', time: '12:00', timezone: 'America/Chicago' },
          deadlineSource: { field: 'closes_on', meta: SOURCE },
          formKinds: ['declaration', 'finance_registration'],
          note: { quote: SOURCE.quote, sourceUrl: SOURCE.sourceUrl, ruleCitation: 'ZZ Code 1-2' },
        }
      : item,
  ),
  governmentEndsOn: { value: null, meta: null },
  whereToFile: { value: 'Fixture County Clerk', meta: SOURCE },
  electionOffice: {
    desk: 'elections',
    place: { name: 'Fixture County', kind: 'county', state: 'ZZ' },
    phone: '(336) 555-2368',
    pageUrl: null,
    sourceUrl: 'https://county.example.test/elections',
    checkedOn: '2026-12-20',
  },
  fee: { value: 5000, meta: SOURCE },
  signatures: { required: { value: 500, meta: SOURCE }, rowsPerSheet: 10, sheetsToPrint: 63 },
  petition: { required: 500, collected: 120, updatedAt: '2027-01-21T10:00:00.000Z', due: null },
  costToRun: {
    filingFeeCents: 5000,
    effort: null,
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  },
  winNumber: {
    votesToWin: null,
    votesLow: null,
    votesHigh: null,
    votesEstimated: null,
    decidedIn: null,
  },
  trainingLinks: [],
  deadlineConflict: null,
  lowestConfidence: 'high',
  noticeKey: 'common:confirmBeforeFiling',
  filed: false,
  financeReports: [],
};

export const fillableFormFixture: FormView = {
  id: FORM_ID,
  kind: 'declaration',
  title: 'Fixture Form 1',
  status: 'fillable',
  checkByHand: false,
  sourceUrl: 'https://example.test/fixture-form.pdf',
  checkedAt: '2027-01-15T10:00:00.000Z',
  preparedOn: '2027-01-15',
  sha256: 'a'.repeat(64),
  file: { key: `civic/forms/${'a'.repeat(64)}.pdf`, url: 'https://example.test/fixture-signed' },
  fieldMap: {
    fields: [
      {
        pdfName: 'FixtureName',
        type: 'text',
        source: 'name',
        optionValue: null,
        maxLength: null,
        note: null,
      },
    ],
    neverFill: ['FixtureSignature'],
    flatten: true,
    rowsPerSheet: null,
  },
  ballotLine: null,
  jurisdictionId: JURISDICTION_ID,
  officeTypeId: 'county-treasurer',
  sheetsToPrint: null,
};

export const linkOnlyFormFixture: FormView = {
  ...fillableFormFixture,
  kind: 'petition',
  status: 'link_only',
  fieldMap: null,
  ballotLine: 'independent',
  jurisdictionId: null,
  officeTypeId: null,
  sheetsToPrint: 63,
};
