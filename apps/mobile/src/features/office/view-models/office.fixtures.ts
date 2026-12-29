import { FIXTURE_LIVE_STYLE_URL } from '@/lib/view-models/__fixtures__/district-map';
import { officeDepthOf } from '@/lib/view-models/depth';
import { toPartyLabel } from '@citizenrun/shared';
import type {
  ContactPointView,
  OfficeCandidateView,
  ElectionView,
  FieldMeta,
  FilingTrack,
  HolderRoleView,
  OfficeDetail,
  OfficeLastResult,
  PastHolderView,
  PersonPosition,
  PersonSummary,
  PostView,
  PublicDeclarationView,
  ResultView,
  TrackRecord,
  UserSummary,
} from '@citizenrun/shared';

import {
  fixtureBlockFlow,
  fixtureItemMenu,
  fixturePhotoMedia,
  fixturePost,
  fixtureReportFlow,
  fixtureShareMenu,
} from '@/lib/view-models/__fixtures__/social';
import {
  fixtureCampaignLinks,
  fixtureFinanceReports,
  fixturePositionModel,
  fixturePositionTemplate,
  fixtureWinLineMoneyRecord,
  fixtureWinPathAllKnown,
  fixtureWinPathSomeUnknown,
  fixtureWinPathSwitchedOff,
  fixtureWinLineNotKnown,
  fixtureWinPathNotKnown,
} from '@/lib/view-models/__fixtures__/civic';
import {
  RACE_KNOWN,
  RACE_MANY,
  RACE_NOT_KNOWN,
  TRACK_KNOWN,
  TRACK_NOT_KNOWN,
  TRACK_STATE,
} from '@/lib/view-models/__fixtures__/track-record';
import {
  CAMPAIGNS_KNOWN,
  CAMPAIGNS_MIXED,
  CAMPAIGNS_NOT_KNOWN,
  SEAT_KNOWN,
  SEAT_UNPROVEN,
} from '@/lib/view-models/__fixtures__/race-campaigns';
import { runStateFor } from '@/lib/view-models/run-state';

import type { PublicPageChrome } from '@/features/nudges';
import type { RepostFlow } from '@/features/post';

import {
  buildCandidates,
  declaredRunnerEntry,
  firstPastHolders,
  officeWinOf,
  rolesByHolder,
} from './office.build';
import type { OfficeOpenState } from './office.build';
import { officeContactOf } from './office-contact';
import { officeSectionsOf } from './office-sections';
import type { OfficeFieldReport, OfficeReadyData, OfficeViewModel } from './office.types';

// SCR-office-slug's states. Every office, place and person here is invented: the County Treasurer
// of Fixture Wren County in the state ZZ, its holder Carol Wynn and the candidates Dana Okafor and
// Luis Marrero. The screens render them at 2026-11-15T17:00:00.000Z, so day counts stay fixed.
const OFFICE_NOW = new Date('2026-11-15T17:00:00.000Z');

const noop = (): void => undefined;

const OFFICE_ID = '01890000-0000-7000-8000-000000000101';
const JURISDICTION_ID = '01890000-0000-7000-8000-000000000102';
const DISTRICT_ID = '01890000-0000-7000-8000-000000000103';
const ELECTION_ID = '01890000-0000-7000-8000-000000000104';
const TRACK_ID = '01890000-0000-7000-8000-000000000105';

const CHECKED_AT = '2026-11-09T15:00:00.000Z';
const PAY_SOURCE = 'https://wrencounty.example/budget-2026';
const FILING_SOURCE = 'https://wrencounty.example/elections/filing';
const BUDGET_SOURCE = 'https://wrencounty.example/budget-2024';
const CODE_SOURCE = 'https://wrencounty.example/code/treasurer';
// The scores' proofs: every one an invented page on example.test.
const RESULTS_SOURCE = 'https://example.test/fixture-results-2024';
const CASH_SOURCE = 'https://example.test/fixture-campaign-finance';
const BALLOT_SOURCE = 'https://example.test/fixture-filing-rules';
const LEAN_SOURCE = 'https://example.test/fixture-precinct-results';
const CASH_AS_OF = '2026-10-01';

function proof(
  sourceUrl: string,
  quote: string,
  confidence: 'high' | 'medium' = 'high',
): FieldMeta {
  return {
    sourceUrl,
    quote,
    confidence,
    checkedAt: CHECKED_AT,
    ruleCitation: null,
    asOf: CHECKED_AT.slice(0, 10),
    stale: false,
    secondSourceUrl: null,
    conflict: null,
  };
}

/** A proof at low confidence with no link and no quote. */
const LOW_NO_LINK: FieldMeta = {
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

function person(id: string, slug: string, name: string, party: string | null): PersonSummary {
  return {
    id,
    slug,
    name,
    party,
    // No source or name is given for these invented people's parties.
    partyLabel: toPartyLabel({
      partyKey: party,
      officePartisan: undefined,
      names: new Map(),
      proof: { sourceUrl: null, checkedAt: null, conflict: false },
      now: OFFICE_NOW,
    }),
    photo: null,
    photoCredit: null,
    claimed: false,
    rosterOnly: false,
    retiredAt: null,
    viewer: { following: false },
  };
}

const CAROL_WYNN = person(
  '01890000-0000-7000-8000-000000000111',
  'carol-wynn',
  'Carol Wynn',
  'democratic',
);
const DANA_OKAFOR = person(
  '01890000-0000-7000-8000-000000000112',
  'dana-okafor',
  'Dana Okafor',
  null,
);
const LUIS_MARRERO = person(
  '01890000-0000-7000-8000-000000000113',
  'luis-marrero',
  'Luis Marrero',
  'republican',
);
const ADA_FERREIRA = person(
  '01890000-0000-7000-8000-000000000114',
  'ada-ferreira',
  'Ada Ferreira',
  'republican',
);
const BEN_HOLLOWAY = person(
  '01890000-0000-7000-8000-000000000115',
  'ben-holloway',
  'Ben Holloway',
  'democratic',
);

type Officeholder = OfficeDetail['officeholders'][number];

function holder(who: PersonSummary, since: string | null): Officeholder {
  return {
    person: who,
    partyLabel: who.partyLabel,
    seatLabel: null,
    since,
    until: null,
    termEnd: null,
    termEndedOn: null,
    fieldMeta: {},
    nameProof: null,
    seatUpNext: true,
    termLimited: null,
    notRunning: null,
    leaving: null,
    cashOnHandCents: null,
    cashAsOf: null,
    cashSourceUrl: null,
    roles: [],
    fundingPointer: null,
    recordPointer: null,
    positions: null,
    trackRecord: {
      votes: { status: 'not_known', bodies: [] },
      funding: { status: 'not_known', period: null },
    },
  };
}

/** The holder of the fixtures with the cash on hand of her last campaign report. */
function holderWithCash(since: string): Officeholder {
  return {
    ...holder(CAROL_WYNN, since),
    cashOnHandCents: 1250000,
    cashAsOf: CASH_AS_OF,
    cashSourceUrl: CASH_SOURCE,
  };
}

const CAROL_HOLDER = holderWithCash('2019-01-01');

/** The last two general elections of the office: one contested, one with a single candidate. */
function pastResults(contested: boolean): ResultView[] {
  return [
    {
      id: '01890000-0000-7000-8000-000000000131',
      electionDate: '2024-11-05',
      kind: 'general',
      party: null,
      seat: null,
      noVote: null,
      turnoutClass: 'presidential_general',
      totalVotes: contested ? 34505 : 18204,
      turnoutPct: null,
      winnerVotes: 18204,
      marginVotes: contested ? 1903 : null,
      contested,
      candidates: contested
        ? [
            { name: 'Fixture Holder', party: 'democratic', votes: 18204, winner: true },
            { name: 'Fixture Challenger', party: 'republican', votes: 16301, winner: false },
          ]
        : [{ name: 'Fixture Holder', party: 'democratic', votes: 18204, winner: true }],
      certified: true,
      sourceUrl: RESULTS_SOURCE,
      checkedAt: CHECKED_AT,
      retention: null,
    },
    {
      id: '01890000-0000-7000-8000-000000000132',
      electionDate: '2020-11-03',
      kind: 'general',
      party: null,
      seat: null,
      noVote: null,
      turnoutClass: 'presidential_general',
      totalVotes: 30112,
      turnoutPct: null,
      winnerVotes: 30112,
      marginVotes: null,
      contested: false,
      candidates: [{ name: 'Fixture Holder', party: 'democratic', votes: 30112, winner: true }],
      certified: true,
      sourceUrl: 'https://example.test/fixture-results-2020',
      checkedAt: CHECKED_AT,
      retention: null,
    },
  ];
}

/** The eight Ease inputs of the hand-worked Ease example E3, with invented proofs. */
const EASE_INPUTS: NonNullable<OfficeDetail['easeInputs']> = [
  {
    key: 'votes_to_win',
    value: 4523,
    known: true,
    sourceUrl: RESULTS_SOURCE,
    checkedAt: CHECKED_AT,
    contribution: -0.7209692465,
    note: null,
  },
  {
    key: 'uncontested',
    value: 0,
    known: true,
    sourceUrl: RESULTS_SOURCE,
    checkedAt: CHECKED_AT,
    contribution: 0,
    note: null,
  },
  {
    key: 'open_seat',
    value: 0,
    known: true,
    sourceUrl: null,
    checkedAt: null,
    contribution: 0,
    note: null,
  },
  {
    key: 'margin_pct',
    value: 8,
    known: true,
    sourceUrl: RESULTS_SOURCE,
    checkedAt: CHECKED_AT,
    contribution: 0.3666666667,
    note: null,
  },
  {
    key: 'incumbent_cash',
    value: 12500000,
    known: true,
    sourceUrl: CASH_SOURCE,
    checkedAt: `${CASH_AS_OF}T00:00:00.000Z`,
    contribution: -0.3397942325,
    note: null,
  },
  {
    key: 'ballot_cost',
    value: 0.75,
    known: true,
    sourceUrl: BALLOT_SOURCE,
    checkedAt: CHECKED_AT,
    contribution: -0.375,
    note: null,
  },
  {
    key: 'deadline_pressure',
    value: 0.5,
    known: true,
    sourceUrl: BALLOT_SOURCE,
    checkedAt: CHECKED_AT,
    contribution: -0.3,
    note: null,
  },
  {
    key: 'lean',
    value: 4.2,
    known: true,
    sourceUrl: LEAN_SOURCE,
    checkedAt: CHECKED_AT,
    contribution: 0,
    note: null,
  },
];

const DEADLINE: NonNullable<OfficeDetail['filingDeadline']> = {
  date: '2026-11-27',
  time: '17:00',
  timezone: 'America/New_York',
};

const TRACK: FilingTrack = {
  id: TRACK_ID,
  track: 'nonpartisan',
  opensOn: '2026-11-02',
  openingBasis: null,
  closesOn: '2026-11-27',
  closesTime: '17:00',
  timezone: 'America/New_York',
  petitionOpens: null,
  petitionDue: null,
  feeCents: 5000,
  signatures: 25,
  whereToFile: 'File in person at the county clerk.',
  basis: 'both',
  sourceUrl: FILING_SOURCE,
  quote: 'Filing opens November 2 and closes at 5:00 pm on November 27.',
  ruleCitation: 'Fixture Code 10-1',
  confidence: 'high',
  checkedAt: CHECKED_AT,
  fieldMeta: {
    opensOn: proof(FILING_SOURCE, 'Filing opens November 2.'),
    closesOn: proof(FILING_SOURCE, 'Filing closes at 5:00 pm on November 27.'),
    closesTime: proof(FILING_SOURCE, 'Filing closes at 5:00 pm on November 27.'),
    feeCents: proof(FILING_SOURCE, 'The filing fee is $50.'),
    signatures: proof(FILING_SOURCE, 'A candidate files 25 signatures.'),
    whereToFile: proof(FILING_SOURCE, 'File in person at the county clerk.'),
  },
};

const ELECTION: ElectionView = {
  id: ELECTION_ID,
  officeId: OFFICE_ID,
  electionDate: '2027-04-06',
  electionDateMeta: proof(FILING_SOURCE, 'The general election is April 6, 2027.'),
  kind: 'general',
  party: null,
  turnoutClass: 'spring_local',
  filingOpens: '2026-11-02',
  filingDeadline: DEADLINE,
  petitionDue: null,
  deadlineBasis: 'both',
  deadlineConflict: null,
  filingStatus: 'open',
  tracks: [TRACK],
  candidatesCount: 0,
};

const OFFICE: OfficeDetail = {
  id: OFFICE_ID,
  slug: 'county-treasurer-wren',
  title: 'County Treasurer',
  payYears: [],
  pastHolders: { items: [], count: 0, nextCursor: null },
  officeTypeId: 'county-treasurer',
  level: 'county',
  electorate: 'public',
  state: 'ZZ',
  jurisdiction: {
    id: JURISDICTION_ID,
    name: 'Fixture Wren County',
    kind: 'county',
    state: 'ZZ',
    website: 'https://wrencounty.example',
    timezone: 'America/New_York',
  },
  district: {
    id: DISTRICT_ID,
    tileId: 101,
    name: 'Fixture Wren County',
    level: 'county',
    geometryQuality: 'exact',
  },
  outline: {
    // A county's shape spanning its square box, as PIPE-geometry writes one.
    svg: 'M180 0 L720 40 L1000 260 L930 690 L640 1000 L210 930 L0 560 L60 190 Z',
    bbox: [-8800000, 4200000, -8780000, 4220000],
  },
  placeholder: false,
  completeness: null,
  partisan: true,
  seats: 1,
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
  paySort: { cents: 5290000, basis: 'annual' },
  hoursPerWeek: 20,
  fitsDayJob: 'likely',
  fullTime: false,
  signaturesRequired: 25,
  filingFeeCents: 5000,
  costToRunCents: 692760,
  ease: 64,
  easeConfidence: 'medium',
  impact: 72,
  impactMode: 'personal',
  impactIssueId: null,
  opportunity: 46,
  overall: 37,
  votesToWin: 2100,
  votesLow: 1050,
  votesHigh: 3150,
  votesEstimated: true,
  nextElection: { id: ELECTION_ID, electionDate: '2027-04-06', kind: 'general', party: null },
  nextVote: null,
  filingOpens: null,
  filingDeadline: DEADLINE,
  filingStatus: 'open',
  headlineIssueId: 'property-taxes',
  issues: [
    { issueId: 'property-taxes', relevance: 3 },
    { issueId: 'public-money', relevance: 2 },
    { issueId: 'corporate-subsidies', relevance: 1 },
  ],
  featuredOfficeholder: CAROL_WYNN,
  featuredHolderSince: '2019-01-01',
  featuredHolderTermEnd: null,
  featuredHolderTermEndedOn: null,
  featuredHolderParty: CAROL_WYNN.partyLabel,
  openSeat: null,
  lastResult: null,
  electoral: null,
  winLine: fixtureWinLineNotKnown,
  retiredAt: null,
  endedOn: null,
  viewer: { following: false, bookmarked: false, running: false, declarationId: null },
  officeTypeName: 'County Treasurer',
  termYears: 4,
  termLimitTerms: null,
  electorateCount: null,
  seatsKnown: true,
  benefits: ['health', 'retirement'],
  meetingTimes: ['daytime'],
  payChangeNote: null,
  termPayCents: 21160000,
  effectiveHourlyCents: 5087,
  bodyPageUrl: null,
  contactUrl: null,
  voterInfoUrl: 'https://example.test/fixture-where-to-vote',
  contactPoints: null,
  electionOffice: null,
  whereToFile: 'File in person at the county clerk.',
  partySelection: null,
  eligibility: [
    {
      kind: 'min_age',
      value: '18',
      quote: 'A person elected to a county office must be at least 18 years of age.',
      sourceUrl: CODE_SOURCE,
      confidence: 'medium',
    },
    {
      kind: 'residency',
      value: 'resident of the county for one year before the election',
      quote: 'and must have resided in the county for one year before the election.',
      sourceUrl: CODE_SOURCE,
      confidence: 'medium',
    },
    {
      kind: 'other',
      value: 'bonded before taking office',
      quote: 'The treasurer shall give bond before entering on the duties of the office.',
      sourceUrl: CODE_SOURCE,
      confidence: 'low',
    },
  ],
  budget: {
    cents: 8400000000,
    year: 2024,
    meta: proof(BUDGET_SOURCE, 'The adopted budget for 2024 is $84,000,000.'),
  },
  powers: [
    {
      powerId: 'collect-property-taxes',
      name: 'Collects property taxes',
      description: 'Sends the tax bills and collects what is owed on every parcel in the county.',
      relevance: 3,
      quote: 'The treasurer shall collect all taxes levied on real property.',
      sourceUrl: CODE_SOURCE,
      sourceWithheld: false,
      confidence: 'high',
      checkedAt: CHECKED_AT,
      issueIds: ['property-taxes'],
    },
    {
      powerId: 'invest-county-funds',
      name: 'Invests county funds',
      description: 'Decides with the board where county money is held until it is spent.',
      relevance: 2,
      quote: 'The treasurer, with the board, shall invest funds not needed for current use.',
      sourceUrl: CODE_SOURCE,
      sourceWithheld: false,
      confidence: 'high',
      checkedAt: CHECKED_AT,
      issueIds: ['public-money'],
    },
    {
      powerId: 'report-tax-abatements',
      name: 'Reports tax abatements',
      description: 'Publishes the taxes forgiven under each abatement the board approves.',
      relevance: 1,
      quote: 'The treasurer shall report each abatement in the annual statement.',
      sourceUrl: CODE_SOURCE,
      sourceWithheld: false,
      confidence: 'medium',
      checkedAt: CHECKED_AT,
      issueIds: ['corporate-subsidies'],
    },
  ],
  issueRelevance: [
    { issueId: 'property-taxes', relevance: 3 },
    { issueId: 'public-money', relevance: 2 },
    { issueId: 'corporate-subsidies', relevance: 1 },
  ],
  headlineIssue: {
    issueId: 'property-taxes',
    a: 1,
    relevance: 3,
    impact: 72,
    impactLabel: 'high',
    powerId: 'fixture-power-tax-rate',
    powerName: 'Sets the property tax rate',
  },
  impactInputs: {
    issues: [
      { issueId: 'property-taxes', starred: true, a: 0.9, relevance: 3, relevanceBasis: 'quoted' },
      {
        issueId: 'corporate-subsidies',
        starred: false,
        a: 0.7,
        relevance: 1,
        relevanceBasis: 'default',
      },
      { issueId: 'rent-housing', starred: false, a: 0.7, relevance: 0, relevanceBasis: 'default' },
    ],
    scale: 0.75,
    pivot: 1,
    termFactor: 1,
    population: 100000,
    populationSource: 'acs',
    label: 'high',
  },
  easeInputs: EASE_INPUTS,
  rankInputs: {
    payFactor: 0.9455547707284595,
    paySort: { cents: 5290000, basis: 'annual' },
    relevanceBasis: 'default',
    confidenceFactor: 0.85,
    turnout: { rateBp: 1000, baseKind: 'adults', measured: false },
    retentionOnly: false,
  },
  entrenched: false,
  decidedIn: 'general',
  lean: { points: 4.2, basis: 'precinct', approximate: false },
  votesBasis: 'estimate',
  effort: {
    hours: 1151,
    costCents: 692760,
    assumptions: [
      { key: 'conversations_per_vote', value: 3, unit: 'conversations' },
      { key: 'conversations_per_hour', value: 12, unit: 'conversations_per_hour' },
      { key: 'paperwork_hours', value: 20, unit: 'hours' },
      { key: 'dollars_per_vote', value: 120, unit: 'cents' },
      { key: 'dollars_floor', value: 20000, unit: 'cents' },
      { key: 'filing_fee', value: 150000, unit: 'cents' },
    ],
  },
  nextElectionDetail: ELECTION,
  upcomingElections: [ELECTION],
  results: pastResults(true),
  electorContests: [],
  officeholders: [CAROL_HOLDER],
  holdersNotKnown: 0,
  unnamedSeats: null,
  noDate: null,
  incomingWinners: null,
  lastBallot: null,
  raceCampaigns: { status: 'not_known', measure: 'raised', campaigns: [], unread: 0 },
  seatCampaigns: { measure: 'raised', races: [] },
  raceOutside: {
    status: 'not_known',
    candidates: [],
    support: null,
    oppose: null,
    counted: null,
    sourceUrl: null,
  },
  boardControl: null,
  candidates: [],
  candidatesCount: 0,
  declaredRunners: [],
  declaredRunnersCount: 0,
  financeReports: [],
  ended: null,
  winPath: fixtureWinPathNotKnown,
  changedAt: CHECKED_AT,
  fieldMeta: {
    payAnnualCents: proof(PAY_SOURCE, 'The treasurer is paid $52,900 a year.'),
    payKind: proof(PAY_SOURCE, 'The treasurer is paid a salary.'),
    payAmountCents: proof(PAY_SOURCE, 'The treasurer is paid $52,900 a year.'),
    payPeriod: proof(PAY_SOURCE, 'The treasurer is paid $52,900 a year.'),
    benefits: proof(PAY_SOURCE, 'The treasurer takes part in the health and retirement plans.'),
    hoursPerWeek: {
      sourceUrl: PAY_SOURCE,
      quote: null,
      confidence: 'low',
      checkedAt: CHECKED_AT,
      ruleCitation: null,
      asOf: CHECKED_AT.slice(0, 10),
      stale: false,
      secondSourceUrl: null,
      conflict: null,
    },
    fullTime: proof(PAY_SOURCE, 'The position is part time.', 'medium'),
    meetingTimes: proof(PAY_SOURCE, 'The office is open on weekdays.', 'medium'),
    filingFeeCents: proof(FILING_SOURCE, 'The filing fee is $50.'),
    signaturesRequired: proof(FILING_SOURCE, 'A candidate files 25 signatures.'),
    whereToFile: proof(FILING_SOURCE, 'File in person at the county clerk.'),
    seats: proof(FILING_SOURCE, 'One treasurer is elected.'),
    seatsUpNext: proof(FILING_SOURCE, 'The office is on the 2027 ballot.'),
    termYears: proof(PAY_SOURCE, 'The term of office is four years.'),
    partisan: proof(FILING_SOURCE, 'Candidates are nominated by party.', 'medium'),
    filingDeadline: proof(FILING_SOURCE, 'Filing closes at 5:00 pm on November 27.'),
  },
};
/** Where the fixture's office is: its state, the kind of seat and its district. */
const PLACE = {
  state: OFFICE.state,
  officeTypeId: OFFICE.officeTypeId,
  district: OFFICE.district,
};

const DECLARATION_ID = '01890000-0000-7000-8000-000000000141';
const CRUZ_PERSON_ID = '01890000-0000-7000-8000-000000000142';
/** Noon in New York on the day the fixtures are written for. */
const FIXTURE_DAY = OFFICE_NOW.getTime();
const DAY_MS = 24 * 60 * 60 * 1000;

/** The same time of day, this many days before the fixture day. */
function dayBefore(days: number): string {
  return new Date(FIXTURE_DAY - days * DAY_MS).toISOString();
}

/** An invented account with no avatar and no claimed person. */
function fixtureUser(n: number, handle: string, name: string | null): UserSummary {
  return {
    id: `01890000-0000-7000-8000-${String(1600 + n).padStart(12, '0')}`,
    handle,
    name,
    avatar: null,
    claimedPerson: null,
    viewer: { following: false },
  };
}

/** A public declaration for the fixtures' office. */
function declaration(n: number, user: UserSummary, declaredAt: string): PublicDeclarationView {
  return {
    id: `01890000-0000-7000-8000-${String(1500 + n).padStart(12, '0')}`,
    user,
    office: {
      id: OFFICE.id,
      slug: OFFICE.slug,
      title: OFFICE.title,
      state: OFFICE.state,
      jurisdictionName: OFFICE.jurisdiction.name,
      retiredAt: null,
    },
    declaredAt,
  };
}

const FIELD_REPORT_IDLE: OfficeFieldReport = {
  status: 'idle',
  errorCode: null,
  onSubmit: noop,
  onReset: noop,
};

// The office-share dialog, closed.
const REPOST_CLOSED: RepostFlow = {
  target: null,
  status: 'idle',
  errorCode: null,
  notice: null,
  onOpen: noop,
  onConfirm: noop,
  onClose: noop,
};

/** The ready data every fixture but the generic states starts from. */
// ready() builds these again from the fixture's own office, issues and candidates.
const officeDepth = officeDepthOf(OFFICE);
const officeWinPath = officeWinOf({
  office: OFFICE,
  issues: [],
  candidates: [],
  open: { part: null, person: null },
  onTogglePart: noop,
  onTogglePerson: noop,
});

const officeReadyData: OfficeReadyData = {
  office: OFFICE,
  depth: officeDepth,
  ...officeWinPath,
  contact: null,
  roles: {},
  pastHolders: firstPastHolders(OFFICE),
  sections: officeSectionsOf({
    office: OFFICE,
    depth: officeDepth,
    win: officeWinPath.win,
    run: officeWinPath.run,
    now: OFFICE_NOW,
  }),
  actions: {
    ...runStateFor(OFFICE, true),
    following: false,
    bookmarked: false,
    onRun: noop,
    onToggleFollow: noop,
    onToggleBookmark: noop,
  },
  issues: [
    {
      id: 'property-taxes',
      name: 'Property taxes and fair assessment',
      icon: 'property-taxes',
      sort: 6,
    },
    {
      id: 'corporate-subsidies',
      name: 'Corporate tax breaks and subsidies',
      icon: 'corporate-subsidies',
      sort: 5,
    },
    { id: 'public-money', name: 'Public money and divestment', icon: 'public-money', sort: 17 },
    { id: 'rent-housing', name: 'Rent and housing costs', icon: 'rent-housing', sort: 1 },
  ],
  signedIn: true,
  singleIssue: null,
  candidates: { entries: [], total: 0, onShowAll: null },
  declaredRunners: { entries: [], total: 0, onShowAll: null },
  officeholders: [
    {
      holder: CAROL_HOLDER,
      entry: { person: CAROL_WYNN, href: '/c/carol-wynn', onToggleFollow: null },
    },
  ],
  posts: null,
  where: { ...PLACE, outline: OFFICE.outline, style: null, onOpen: noop },
  fieldReport: FIELD_REPORT_IDLE,
  onSignInToReport: null,
  reportWaits: false,
  share: noop,
  shareMenu: fixtureShareMenu(),
  menu: fixtureItemMenu({ onShare: noop }),
  report: fixtureReportFlow(),
  block: fixtureBlockFlow(),
  repostFlow: REPOST_CLOSED,
  publicPage: null,
  userContentPending: false,
  onOpenSource: noop,
  onOpenContact: () => Promise.resolve('opened'),
  onRefresh: noop,
};

/** A ready state whose Run slot is what runStateFor answers for its office. */
function ready(data: OfficeReadyData, stale = false, still = false): OfficeViewModel {
  const { outline, district } = data.office;
  const where = {
    state: data.office.state,
    officeTypeId: data.office.officeTypeId,
    district,
    outline,
    onOpen: outline === null ? null : noop,
    style:
      still || stale || outline === null
        ? null
        : { styleUrl: FIXTURE_LIVE_STYLE_URL, styleUrlDark: FIXTURE_LIVE_STYLE_URL, sources: [] },
  };
  const open: OfficeOpenState = { part: data.win.openPart, person: data.openPerson.id };
  const depth = officeDepthOf(data.office);
  const winPath = officeWinOf({
    office: data.office,
    issues: data.issues,
    candidates: data.candidates.entries.map((entry) => entry.candidacy),
    open,
    onTogglePart: noop,
    onTogglePerson: noop,
  });
  return {
    status: 'ready',
    data: {
      ...data,
      // The depth facts, the win block and the rows' positions and links are always those of the
      // fixture's own office, as the page builds them.
      depth,
      contact: officeContactOf(data.office, OFFICE_NOW),
      roles: rolesByHolder(data.office),
      pastHolders: data.pastHolders.total > 0 ? data.pastHolders : firstPastHolders(data.office),
      ...winPath,
      sections: officeSectionsOf({
        office: data.office,
        depth,
        win: winPath.win,
        run: winPath.run,
        now: OFFICE_NOW,
      }),
      where,
      actions: { ...data.actions, ...runStateFor(data.office, true) },
    },
    refreshing: false,
    stale,
  };
}

/** The ready data with the office changed. */
function withOffice(office: Partial<OfficeDetail>): OfficeReadyData {
  return { ...officeReadyData, office: { ...OFFICE, ...office } };
}

/** A proof map without the named entries. */
function without<T extends object>(map: T, keys: readonly (keyof T)[]): T {
  return Object.fromEntries(
    Object.entries(map).filter(([key]) => !keys.some((each) => each === key)),
  ) as T; // the entries of T less some keys, all of them optional
}

/** The office's proofs without the named ones. */
function fieldMetaWithout(...keys: (keyof OfficeDetail['fieldMeta'])[]): OfficeDetail['fieldMeta'] {
  return without(OFFICE.fieldMeta, keys);
}

/** The election, its track and the office's deadline moved to new filing dates. */
function filingDates(input: {
  opens: string;
  closes: string;
  status: OfficeDetail['filingStatus'];
}): Partial<OfficeDetail> {
  const deadline = { ...DEADLINE, date: input.closes };
  const election: ElectionView = {
    ...ELECTION,
    filingOpens: input.opens,
    filingDeadline: deadline,
    filingStatus: input.status,
    tracks: [{ ...TRACK, opensOn: input.opens, closesOn: input.closes }],
  };
  return {
    filingDeadline: deadline,
    filingStatus: input.status,
    nextElectionDetail: election,
    upcomingElections: [election],
  };
}

const PAY_UNKNOWN: Partial<OfficeDetail> = {
  payKind: null,
  payAmountCents: null,
  payAnnualCents: null,
  payPeriod: null,
  termPayCents: null,
  effectiveHourlyCents: null,
};

const NO_ELECTION: Partial<OfficeDetail> = {
  nextElection: null,
  nextVote: null,
  filingOpens: null,
  filingDeadline: null,
  nextElectionDetail: null,
  upcomingElections: [],
  filingStatus: 'no_election',
};

function candidacy(
  id: string,
  who: PersonSummary,
  status: OfficeCandidateView['status'],
  on: string,
  filedOn: string | null,
): OfficeCandidateView {
  return {
    id,
    person: who,
    office: {
      id: OFFICE_ID,
      slug: OFFICE.slug,
      title: OFFICE.title,
      state: 'ZZ',
      jurisdictionName: OFFICE.jurisdiction.name,
      retiredAt: null,
    },
    electionId: ELECTION_ID,
    electionDate: '2027-04-06',
    electionKind: 'general',
    electionParty: null,
    party: who.party,
    partyLabel: who.partyLabel,
    status,
    statusHistory: [
      { status, on, dayKnown: status === 'filed' && on === filedOn, sourceUrl: FILING_SOURCE },
    ],
    filedOn,
    sourceUrl: FILING_SOURCE,
    campaignLinks: [],
    fundingPointer: null,
    recordPointer: null,
    positions: null,
    trackRecord: {
      votes: { status: 'not_known', bodies: [] },
      funding: { status: 'not_known', period: null },
    },
  };
}

const LUIS_FILED = candidacy(
  '01890000-0000-7000-8000-000000000121',
  LUIS_MARRERO,
  'filed',
  '2026-11-12',
  '2026-11-12',
);
const DANA_COMMITTEE = candidacy(
  '01890000-0000-7000-8000-000000000122',
  DANA_OKAFOR,
  'committee_registered',
  '2026-10-28',
  null,
);

const LONG_TITLE =
  'Treasurer and Ex Officio Collector of Taxes, Fees and Assessments for the Consolidated Fixture County of Wren, Townships';
const LONG_PLACE = 'Fixture Consolidated County of Wren and the Lower Alder Vale';
const LONG_HOLDER = person(
  '01890000-0000-7000-8000-000000000116',
  'carolina-wynn-abernathy',
  'Carolina Wynn-Abernathy Featherstonehaugh de las Montgomerie',
  'democratic',
);
const LONG_WHERE_TO_FILE =
  'File in person at the office of the county clerk, on the second floor of the county building, ' +
  'between eight in the morning and five in the afternoon on any weekday while filing is open. Bring the ' +
  'signed declaration of candidacy, the petition with its signatures and the fee by check or a money order.';

const longNameData: OfficeReadyData = {
  ...withOffice({
    title: LONG_TITLE,
    jurisdiction: { ...OFFICE.jurisdiction, name: LONG_PLACE },
    district: { ...OFFICE.district, name: LONG_PLACE },
    featuredOfficeholder: LONG_HOLDER,
    featuredHolderParty: LONG_HOLDER.partyLabel,
    officeholders: [holder(LONG_HOLDER, '2019-01-01')],
    whereToFile: LONG_WHERE_TO_FILE,
  }),
  officeholders: [
    {
      holder: holder(LONG_HOLDER, '2019-01-01'),
      entry: { person: LONG_HOLDER, href: '/c/carolina-wynn-abernathy', onToggleFollow: null },
    },
  ],
};

function dataOf(vm: OfficeViewModel): OfficeReadyData {
  if (vm.status !== 'ready') {
    throw new Error('expected a ready fixture');
  }
  return vm.data;
}

/** The ready office with no filed candidate and these public declared runners. */
function withDeclaredRunners(
  declarations: readonly PublicDeclarationView[],
  total: number,
  onShowAll: (() => void) | null,
): OfficeViewModel {
  return ready({
    ...withOffice({ declaredRunners: [...declarations], declaredRunnersCount: total }),
    declaredRunners: { entries: declarations.map(declaredRunnerEntry), total, onShowAll },
  });
}

function withReport(report: Partial<OfficeFieldReport>): OfficeViewModel {
  return ready({ ...officeReadyData, fieldReport: { ...FIELD_REPORT_IDLE, ...report } });
}

const BOARD_HOLDERS = [
  {
    ...holder(CAROL_WYNN, '2019-01-01'),
    seatLabel: 'Seat 1',
    termEnd: '2027-01-04',
    termEndedOn: null,
    fieldMeta: {
      termEnd: proof(
        'https://wrencounty.example/board/roster',
        'Seat 1 runs through January 4, 2027.',
      ),
    },
  },
  { ...holder(ADA_FERREIRA, '2021-01-01'), seatLabel: 'Seat 2', termEnd: '2029-01-02' },
  holder(BEN_HOLLOWAY, '2023-01-01'),
];

export const officeLoading: OfficeViewModel = { status: 'loading' };

export const officeError: OfficeViewModel = { status: 'error', code: 'internal', onRetry: noop };

export const officeOffline: OfficeViewModel = { status: 'offline', onRetry: noop };

export const officeStale: OfficeViewModel = ready(officeReadyData, true);

export const officeNotFound: OfficeViewModel = {
  status: 'error',
  code: 'not_found',
  onRetry: noop,
};

export const officeReady: OfficeViewModel = ready(officeReadyData);

export const officeSignedOut: OfficeViewModel = ready({
  ...withOffice({
    viewer: { following: false, bookmarked: false, running: false, declarationId: null },
  }),
  signedIn: false,
  fieldReport: null,
  onSignInToReport: noop,
  reportWaits: false,
  repostFlow: null,
});

export const officeAllUnknown: OfficeViewModel = ready({
  ...withOffice({
    ...PAY_UNKNOWN,
    ...NO_ELECTION,
    filingStatus: 'dates_not_known',
    jurisdiction: { ...OFFICE.jurisdiction, website: null, timezone: null },
    outline: null,
    partisan: null,
    seatsUpNext: null,
    hoursPerWeek: null,
    fitsDayJob: null,
    fullTime: null,
    termYears: null,
    termLimitTerms: null,
    benefits: null,
    meetingTimes: null,
    payChangeNote: null,
    filingFeeCents: null,
    signaturesRequired: null,
    whereToFile: null,
    eligibility: null,
    electorateCount: null,
    seatsKnown: true,
    headlineIssueId: null,
    featuredOfficeholder: null,
    featuredHolderSince: null,
    featuredHolderTermEnd: null,
    featuredHolderTermEndedOn: null,
    featuredHolderParty: null,
    budget: { cents: null, year: null, meta: null },
    powers: [],
    officeholders: [],
    fieldMeta: {},
    impact: null,
    ease: null,
    easeConfidence: null,
    opportunity: null,
    overall: null,
    votesToWin: null,
    votesLow: null,
    votesHigh: null,
    votesEstimated: null,
    votesBasis: null,
    costToRunCents: null,
    headlineIssue: null,
    easeInputs: null,
    entrenched: null,
    decidedIn: null,
    effort: null,
    impactInputs: {
      issues: [],
      scale: null,
      pivot: null,
      termFactor: null,
      population: null,
      populationSource: null,
      label: null,
    },
    lean: { points: null, basis: null, approximate: false },
    results: [],
  }),
  officeholders: [],
  where: { ...PLACE, outline: null, style: null, onOpen: null },
});

/** A record with real gaps: the votes, the term and the filing window held, most of the rest not. */
export const officeGaps: OfficeViewModel = ready({
  ...withOffice({
    ...PAY_UNKNOWN,
    completeness: 'minimal',
    hoursPerWeek: null,
    fitsDayJob: null,
    fullTime: null,
    termLimitTerms: null,
    benefits: null,
    meetingTimes: null,
    payChangeNote: null,
    filingFeeCents: null,
    signaturesRequired: 0,
    whereToFile: null,
    votesEstimated: true,
    votesBasis: 'estimate',
    partisan: true,
    lean: { points: -31, basis: 'precinct', approximate: false },
    seats: 1,
    bodySize: 3,
    seatsUpNext: null,
    holdersNotKnown: 0,
    incomingWinners: null,
    lastBallot: null,
    boardControl: { seats: 1, bodySize: null, seatsUpNext: null, majority: null, partySplit: null },
    budget: { cents: null, year: null, meta: null },
    powers: [],
    results: [],
    fieldMeta: fieldMetaWithout(
      'payKind',
      'payAmountCents',
      'payAnnualCents',
      'payPeriod',
      'benefits',
      'hoursPerWeek',
      'fullTime',
      'meetingTimes',
      'filingFeeCents',
      'whereToFile',
    ),
  }),
});

export const officePayNotKnown: OfficeViewModel = ready(
  withOffice({
    ...PAY_UNKNOWN,
    fieldMeta: fieldMetaWithout('payKind', 'payAmountCents', 'payAnnualCents', 'payPeriod'),
  }),
);

export const officeDeadlineNotKnown: OfficeViewModel = (() => {
  const trackMeta = without(TRACK.fieldMeta, ['opensOn', 'closesOn', 'closesTime']);
  const election: ElectionView = {
    ...ELECTION,
    filingOpens: null,
    filingDeadline: null,
    filingStatus: 'dates_not_known',
    tracks: [{ ...TRACK, opensOn: null, closesOn: null, closesTime: null, fieldMeta: trackMeta }],
  };
  return ready(
    withOffice({
      filingDeadline: null,
      filingStatus: 'dates_not_known',
      nextElectionDetail: election,
      upcomingElections: [election],
      fieldMeta: fieldMetaWithout('filingDeadline'),
    }),
  );
})();

export const officeLowConfidence: OfficeViewModel = ready(
  withOffice({
    easeConfidence: 'low',
    votesEstimated: true,
    fieldMeta: {
      ...OFFICE.fieldMeta,
      payAnnualCents: LOW_NO_LINK,
      payAmountCents: LOW_NO_LINK,
      filingFeeCents: LOW_NO_LINK,
    },
  }),
);

export const officeDeadlineConflict: OfficeViewModel = ready(
  withOffice({
    nextElectionDetail: {
      ...ELECTION,
      deadlineConflict: [
        {
          track: 'nonpartisan',
          field: 'closes_on',
          computed: { value: '2026-11-27', ruleCitation: 'Fixture Code 10-2' },
          scraped: {
            value: '2026-11-30',
            sourceUrl: 'https://elections.wrencounty.example/calendar',
            quote: 'Candidate filing closes November 30.',
            checkedAt: CHECKED_AT,
          },
        },
      ],
    },
  }),
);

export const officeDeadlineSoon: OfficeViewModel = ready(
  withOffice(filingDates({ opens: '2026-11-02', closes: '2026-11-20', status: 'open' })),
);

export const officeNotOpenYet: OfficeViewModel = ready(
  withOffice(filingDates({ opens: '2026-12-01', closes: '2026-12-15', status: 'not_open_yet' })),
);

export const officeClosed: OfficeViewModel = ready(
  withOffice(filingDates({ opens: '2026-10-19', closes: '2026-11-02', status: 'closed' })),
);

export const officeNoElection: OfficeViewModel = ready(
  withOffice({ ...NO_ELECTION, fieldMeta: fieldMetaWithout('filingDeadline') }),
);

/** The day is not known, and the law says when in the year the vote is. */
export const officeNoDateWindow: OfficeViewModel = ready(
  withOffice({
    ...NO_ELECTION,
    noDate: { reason: 'window', from: '01-01', to: '02-29' },
    fieldMeta: {
      ...fieldMetaWithout('filingDeadline'),
      noDate: {
        ...proof(
          'https://legislature.example/statutes/district-meetings',
          'An annual meeting of the electors of the district shall be held in the month of January or February.',
        ),
        ruleCitation: 'Fixture Code 2-1907',
      },
    },
  }),
);

export const officePlaceholder: OfficeViewModel = (() => {
  const election: ElectionView = {
    ...ELECTION,
    filingOpens: null,
    filingDeadline: null,
    filingStatus: 'dates_not_known',
    tracks: [],
  };
  return ready(
    withOffice({
      ...PAY_UNKNOWN,
      placeholder: true,
      // The loader labels every placeholder minimal.
      completeness: 'minimal',
      hoursPerWeek: null,
      fitsDayJob: null,
      fullTime: null,
      benefits: null,
      meetingTimes: null,
      filingFeeCents: null,
      signaturesRequired: null,
      whereToFile: null,
      filingDeadline: null,
      filingStatus: 'dates_not_known',
      nextElectionDetail: election,
      upcomingElections: [election],
      powers: [],
      fieldMeta: fieldMetaWithout(
        'payKind',
        'payAmountCents',
        'payAnnualCents',
        'payPeriod',
        'benefits',
        'hoursPerWeek',
        'fullTime',
        'meetingTimes',
        'filingFeeCents',
        'signaturesRequired',
        'whereToFile',
        'filingDeadline',
      ),
    }),
  );
})();

// A minimal record: of the five act-on values only the filing deadline is known.
export const officeMinimal: OfficeViewModel = ready(
  withOffice({
    ...PAY_UNKNOWN,
    completeness: 'minimal',
    placeholder: false,
    filingFeeCents: null,
    signaturesRequired: null,
    whereToFile: null,
    fieldMeta: fieldMetaWithout(
      'payKind',
      'payAmountCents',
      'payAnnualCents',
      'payPeriod',
      'filingFeeCents',
      'signaturesRequired',
      'whereToFile',
    ),
  }),
);

// A complete record: the five act-on values known, each with a proof at high confidence.
export const officeRecordComplete: OfficeViewModel = ready(
  withOffice({ completeness: 'complete' }),
);

// A partial record: pay, the filing fee and the filing deadline known; the other two not.
export const officeRecordPartial: OfficeViewModel = ready(
  withOffice({
    completeness: 'partial',
    signaturesRequired: null,
    whereToFile: null,
    fieldMeta: fieldMetaWithout('signaturesRequired', 'whereToFile'),
  }),
);

export const officeRetired: OfficeViewModel = ready(
  withOffice({ retiredAt: '2026-10-01T00:00:00.000Z' }),
);

const LAST_DAY = '2026-06-30';
const MERGER_ACT = 'https://www.wrentown.example/merger-act';
const VILLAGE = { ...OFFICE.jurisdiction, name: 'Fixture Harbor Village', kind: 'city' as const };

/** An office whose government ended (D-1111): its holder left that day, and no run is offered. */
function endedData(office: Partial<OfficeDetail>): OfficeReadyData {
  const last: Officeholder = { ...CAROL_HOLDER, until: LAST_DAY };
  return {
    ...withOffice({
      ...NO_ELECTION,
      jurisdiction: VILLAGE,
      endedOn: LAST_DAY,
      retiredAt: '2026-07-01T11:10:00.000Z',
      ended: {
        on: LAST_DAY,
        successor: {
          name: 'Fixture Wren town',
          kind: 'city',
          state: 'ZZ',
          office: { slug: 'select-board-member-wren-zz', title: 'Select Board Member' },
        },
        fieldMeta: {
          on: proof(MERGER_ACT, 'The village shall cease to exist after June 30, 2026.'),
          successor: proof(MERGER_ACT, 'The town succeeds to all rights of the village.'),
        },
      },
      officeholders: [last],
      featuredOfficeholder: null,
      featuredHolderSince: null,
      entrenched: null,
      candidates: [],
      candidatesCount: 0,
      declaredRunners: [],
      declaredRunnersCount: 0,
      fieldMeta: fieldMetaWithout('filingDeadline'),
      ...office,
    }),
    candidates: { ...officeReadyData.candidates, entries: [], total: 0 },
    declaredRunners: { entries: [], total: 0, onShowAll: null },
    fieldReport: null,
    officeholders: [
      { holder: last, entry: { person: CAROL_WYNN, href: '/c/carol-wynn', onToggleFollow: null } },
    ],
  };
}

export const officeEnded: OfficeViewModel = ready(endedData({}));

/** The same for a person who follows it, saved it and runs for it: each stays theirs to undo. */
export const officeEndedFollowed: OfficeViewModel = (() => {
  const data = endedData({
    viewer: { following: true, bookmarked: true, running: true, declarationId: DECLARATION_ID },
  });
  return ready({ ...data, actions: { ...data.actions, following: true, bookmarked: true } });
})();

/** A government whose successor no source names, with no result and nothing else on record. */
export const officeEndedNoSuccessor: OfficeViewModel = ready(
  endedData({
    results: [],
    ended: {
      on: LAST_DAY,
      successor: null,
      fieldMeta: { on: proof(MERGER_ACT, 'The village shall cease to exist after June 30, 2026.') },
    },
  }),
);

export const officeBoard: OfficeViewModel = ready({
  ...withOffice({
    seats: 1,
    bodySize: 7,
    seatsUpNext: 3,
    holdersNotKnown: 0,
    incomingWinners: null,
    lastBallot: null,
    boardControl: {
      seats: 1,
      bodySize: 7,
      seatsUpNext: 3,
      majority: 4,
      partySplit: [
        { party: 'democratic', count: 4 },
        { party: 'republican', count: 3 },
      ],
    },
    officeholders: BOARD_HOLDERS,
  }),
  officeholders: BOARD_HOLDERS.map((each) => ({
    holder: each,
    entry: { person: each.person, href: `/c/${each.person.slug}`, onToggleFollow: null },
  })),
});

/** The same board where nobody can say how many of its seats this office is (D-1111). */
export const officeSeatsNotKnown: OfficeViewModel = ready({
  ...withOffice({
    seatsKnown: false,
    bodySize: 7,
    seatsUpNext: 3,
    holdersNotKnown: 0,
    incomingWinners: null,
    lastBallot: null,
    boardControl: {
      seats: null,
      bodySize: 7,
      seatsUpNext: 3,
      majority: 4,
      partySplit: null,
    },
  }),
});

const TOWN_PAGE = 'https://www.wrentown.example/select-board';
const TOWN_CONTACT = 'https://www.wrentown.example/contact';
const TOWN = { ...OFFICE.jurisdiction, name: 'Fixture Wren town', kind: 'city' as const };

/** A holder whose term is over with no successor on file, on a town's office with its two pages. */
export const officeTermEnded: OfficeViewModel = (() => {
  const ended: Officeholder = {
    ...CAROL_HOLDER,
    termEnd: '2026-11-01',
    termEndedOn: '2026-10-31',
    fieldMeta: { termEndedOn: proof(TOWN_PAGE, 'The term runs through October 31, 2026.') },
  };
  return ready({
    ...withOffice({
      jurisdiction: TOWN,
      officeholders: [ended],
      bodyPageUrl: TOWN_PAGE,
      contactUrl: TOWN_CONTACT,
      fieldMeta: {
        ...OFFICE.fieldMeta,
        bodyPageUrl: proof(TOWN_PAGE, 'Select Board'),
        contactUrl: proof(TOWN_CONTACT, 'Contact us'),
      },
    }),
    officeholders: [
      {
        holder: ended,
        entry: { person: CAROL_WYNN, href: '/c/carol-wynn', onToggleFollow: null },
      },
    ],
  });
})();

const townContact = (point: Partial<ContactPointView>): ContactPointView => ({
  ownerKind: 'unit',
  kind: 'phone',
  value: '(336) 555-2368',
  desk: 'main_office',
  alsoElections: false,
  sourceUrl: TOWN_CONTACT,
  checkedOn: '2026-11-10',
  ...point,
});

const townOffice = (contactPoints: readonly ContactPointView[]): OfficeViewModel =>
  ready(withOffice({ jurisdiction: TOWN, contactPoints: [...contactPoints] }));

/**
 * Every kind of contact point: the council's own number and clerk before the town's, whose water
 * office was last checked more than a year ago.
 */
export const officeContactPoints: OfficeViewModel = townOffice([
  townContact({
    ownerKind: 'office',
    kind: 'office_mailbox',
    value: 'clerk@wrentown.example',
    desk: 'clerk',
  }),
  townContact({ ownerKind: 'body', value: '(336) 555-7001', desk: 'council_office' }),
  townContact({ desk: 'water', checkedOn: '2025-11-01' }),
  townContact({
    kind: 'postal_address',
    value: 'PO Box 12, Fixture Wren, NC 27000',
    desk: 'mailing_address',
  }),
  townContact({
    kind: 'hours',
    value: 'Monday - Thursday 8:00 AM - 5:00 PM; Friday 8:00 AM - 12:00 PM',
    desk: 'main_office',
  }),
  townContact({ kind: 'contact_page', value: TOWN_CONTACT, desk: 'main_office' }),
  townContact({
    kind: 'meeting_link',
    value: 'https://www.wrentown.example/agendas',
    desk: 'main_office',
  }),
  townContact({
    kind: 'social_account',
    value: 'https://www.facebook.com/fixturewrentown',
    desk: 'main_office',
  }),
]);

/** Contact points of three owners read on several pages, some long, and the town's own contact link. */
export const officeContactMany: OfficeViewModel = ready(
  withOffice({
    jurisdiction: TOWN,
    contactUrl: TOWN_CONTACT,
    fieldMeta: { ...OFFICE.fieldMeta, contactUrl: proof(TOWN_CONTACT, 'Contact us') },
    contactPoints: [
      townContact({
        ownerKind: 'office',
        value: '(336) 555-7010',
        sourceUrl: TOWN_PAGE,
        checkedOn: '2025-10-30',
      }),
      townContact({
        ownerKind: 'body',
        kind: 'office_mailbox',
        value: 'select-board-and-elections-office@wrentown.example',
        desk: 'elections',
        sourceUrl: TOWN_PAGE,
        checkedOn: '2026-10-30',
      }),
      townContact({}),
      townContact({
        value: '(336) 555-7044',
        desk: 'dispatch_non_emergency',
        checkedOn: '2025-10-30',
      }),
      townContact({ value: '(336) 555-7055', desk: 'clerk' }),
      townContact({
        kind: 'postal_address',
        value: '1200 North Main Street, Fl 2, Ste 210, PO Box 1200, Fixture Wren, NC 27000-0012',
        desk: 'street_address',
      }),
      townContact({
        kind: 'hours',
        value: 'Monday - Thursday 8:00 AM - 5:00 PM; Friday 8:00 AM - 12:00 PM; by appointment',
      }),
      townContact({
        kind: 'meeting_link',
        value: 'https://www.wrentown.example/agendas',
        sourceUrl: 'https://www.wrentown.example/agendas',
      }),
    ],
  }),
);

/** Only the town's own number is known. */
export const officeContactPhoneOnly: OfficeViewModel = townOffice([townContact({})]);

/** Only the town's contact page is known. */
export const officeContactLinkOnly: OfficeViewModel = townOffice([
  townContact({
    kind: 'contact_page',
    value: TOWN_CONTACT,
    desk: 'main_office',
  }),
]);

/** No contact point is known. */
export const officeContactNotKnown: OfficeViewModel = townOffice([]);

/** One seat, past the days its last holder is named: nobody is listed, and who holds it is not known. */
export const officeNobodyKnown: OfficeViewModel = ready({
  ...withOffice({
    officeholders: [],
    featuredOfficeholder: null,
    featuredHolderSince: null,
    holdersNotKnown: 1,
    entrenched: null,
  }),
  officeholders: [],
});

/** A board with one seat past its term, one whose term simply ran out, and two nobody is known to hold. */
export const officeHoldersNotKnown: OfficeViewModel = (() => {
  const [first, ...others] = BOARD_HOLDERS;
  if (first === undefined) {
    throw new Error('The board has holders.');
  }
  const holders: Officeholder[] = [
    { ...first, termEnd: '2026-11-01', termEndedOn: '2026-10-31' },
    ...others.map((each) => ({ ...each, termEnd: '2026-11-01' })),
  ];
  return ready({
    ...withOffice({
      seats: 5,
      bodySize: 5,
      holdersNotKnown: 2,
      officeholders: holders,
      bodyPageUrl: TOWN_PAGE,
    }),
    officeholders: holders.map((each) => ({
      holder: each,
      entry: { person: each.person, href: `/c/${each.person.slug}`, onToggleFollow: null },
    })),
  });
})();

// Where the names below were read. The first is the page of the whole board.
const COUNCIL_PAGE = 'https://www.wrencounty.example/council/members';
type HolderName = NonNullable<Officeholder['nameProof']>;
const READ_ON_THE_DAY: HolderName = {
  sourceUrl: COUNCIL_PAGE,
  confidence: 'high',
  checkedAt: '2026-11-15T09:00:00.000Z',
  stale: false,
  derivedRule: null,
  cadence: null,
  sourceWithheld: false,
  disputed: false,
  statedOn: null,
  statedBy: null,
};
const READ_LONG_AGO: HolderName = {
  ...READ_ON_THE_DAY,
  checkedAt: '2026-10-12T09:00:00.000Z',
  stale: true,
};

function heldBy(holders: Officeholder[], office: Partial<OfficeDetail> = {}): OfficeViewModel {
  return ready({
    ...withOffice({ ...office, officeholders: holders }),
    officeholders: holders.map((each) => ({
      holder: each,
      entry: { person: each.person, href: `/c/${each.person.slug}`, onToggleFollow: null },
    })),
  });
}

/** The holder's name was read on the office's current day. */
export const officeNameChecked: OfficeViewModel = heldBy([
  { ...CAROL_HOLDER, nameProof: READ_ON_THE_DAY },
]);

/** The holder's name was read longer ago than its target. */
export const officeNameAged: OfficeViewModel = heldBy([
  { ...CAROL_HOLDER, nameProof: READ_LONG_AGO },
]);

/** The holder's name was worked out from who won: no page names them as the holder. */
export const officeNameResult: OfficeViewModel = heldBy([
  {
    ...CAROL_HOLDER,
    nameProof: {
      sourceUrl: 'https://results.example.test/fixture-wren-2022',
      confidence: 'low',
      checkedAt: '2026-11-13T09:00:00.000Z',
      stale: false,
      derivedRule: 'result_winner',
      sourceWithheld: false,
      disputed: false,
      statedOn: null,
      statedBy: null,
      cadence: null,
    },
  },
]);

const COUNCIL_FIRST = ['Ines', 'Marek', 'Odile', 'Tomas', 'Yara', 'Piers'];
const COUNCIL_LAST = ['Abara', 'Lindqvist', 'Moreau', 'Osei', 'Tanaka'];
const COUNCIL = COUNCIL_LAST.flatMap((last, row) =>
  COUNCIL_FIRST.map((first, column): Officeholder => {
    const place = row * COUNCIL_FIRST.length + column + 1;
    const name = `${first} ${last}`;
    return {
      ...holder(
        person(
          `01890000-0000-7000-8000-0000000003${String(place).padStart(2, '0')}`,
          name.toLowerCase().replace(' ', '-'),
          name,
          place % 2 === 0 ? 'democratic' : 'republican',
        ),
        place % 3 === 0 ? '2021-01-01' : '2023-01-01',
      ),
      seatLabel: `District ${String(place)}`,
      nameProof: READ_ON_THE_DAY,
    };
  }),
);

/** A council of 33 with 30 names read from one page on one day, and three seats with no name. */
export const officeCouncil: OfficeViewModel = heldBy(COUNCIL, {
  title: 'County Council',
  seats: 33,
  bodySize: 33,
  seatsUpNext: 11,
  holdersNotKnown: 3,
  entrenched: null,
});

/** The day a name of a council was read: its rows are refreshed on three different days. */
const readOn = (place: number): HolderName => ({
  ...READ_ON_THE_DAY,
  checkedAt: `2026-11-${['15', '14', '13'][place % 3] ?? '15'}T09:00:00.000Z`,
});

/** The council of thirty with votes and money on file for two of them. */
export const officeCouncilFigures: OfficeViewModel = heldBy(
  COUNCIL.map((each, place) => ({
    ...each,
    trackRecord: place < 2 ? TRACK_KNOWN : TRACK_NOT_KNOWN,
  })),
  { title: 'County Council', seats: 30, bodySize: 30, seatsUpNext: 10, entrenched: null },
);

/** The same council of 33, its names read from one page on three days. */
export const officeCouncilDays: OfficeViewModel = heldBy(
  COUNCIL.map((each, place) => ({ ...each, nameProof: readOn(place) })),
  {
    title: 'County Council',
    seats: 33,
    bodySize: 33,
    seatsUpNext: 11,
    holdersNotKnown: 3,
    entrenched: null,
  },
);

/** A board of six from one page: five names read on three days, and one past its target. */
export const officeBoardDays: OfficeViewModel = heldBy(
  COUNCIL.slice(0, 6).map((each, place) => ({
    ...each,
    nameProof: place === 3 ? READ_LONG_AGO : readOn(place),
  })),
  { title: 'County Board', seats: 6, bodySize: 6, seatsUpNext: 3, entrenched: null },
);

/**
 * A council of seven: four names from one page, one from another, one with no source, one seat with
 * no name, and a winner who does not sit yet.
 */
export const officeCouncilMixed: OfficeViewModel = heldBy(
  COUNCIL.slice(0, 6).map((each, place) => ({
    ...each,
    nameProof:
      place === 2
        ? {
            ...READ_LONG_AGO,
            sourceUrl: 'https://moreau.example.test/about',
            confidence: 'medium' as const,
          }
        : place === 4
          ? null
          : READ_ON_THE_DAY,
  })),
  {
    title: 'County Council',
    seats: 7,
    bodySize: 7,
    seatsUpNext: 3,
    holdersNotKnown: 1,
    entrenched: null,
    incomingWinners: {
      names: ['Fern Okafor'],
      takesOfficeOn: '2027-01-05',
      electionDate: '2026-11-03',
      sourceUrl: 'https://results.example.test/fixture-wren-2026',
      checkedAt: CHECKED_AT,
      earlier: [],
    },
  },
);

const RESULT_PAGE = 'https://results.example.test/fixture-wren-2026';

type UnnamedSeat = NonNullable<OfficeDetail['unnamedSeats']>[number];
const VACANT: UnnamedSeat = {
  seatLabel: null,
  seats: 1,
  reason: 'vacant',
  asOf: '2026-11-10',
  since: '2026-09-30',
  otherOffice: null,
  sourceUrl: 'https://www.wrencounty.example/council/minutes',
  sourceWithheld: false,
  publisher: null,
  quote: 'The Clerk reports that the seat remains vacant since September 30, 2026.',
  confidence: 'high',
  checkedAt: '2026-11-15T09:00:00.000Z',
};

/** One seat nobody holds, and the notice that says so. */
export const officeVacant: OfficeViewModel = ready({
  ...withOffice({
    officeholders: [],
    featuredOfficeholder: null,
    featuredHolderSince: null,
    unnamedSeats: [VACANT],
    entrenched: null,
  }),
  officeholders: [],
});

/** The same, where the words and the address of the source can name somebody and are withheld. */
export const officeVacantNoQuote: OfficeViewModel = ready({
  ...withOffice({
    officeholders: [],
    featuredOfficeholder: null,
    featuredHolderSince: null,
    unnamedSeats: [
      {
        ...VACANT,
        sourceUrl: null,
        sourceWithheld: true,
        publisher: 'wrencounty.example',
        quote: null,
      },
    ],
    entrenched: null,
  }),
  officeholders: [],
});

const COUNTY_ELECTIONS: NonNullable<OfficeDetail['electionOffice']> = {
  desk: 'elections',
  place: { name: 'Fixture Wren County', kind: 'county', state: 'NC' },
  phone: '(336) 555-2368',
  pageUrl: null,
  sourceUrl: 'https://www.wrencounty.example/elections',
  checkedOn: '2026-11-09',
};

/**
 * A council of eight whose names stand on a list of last year, checked today: one seat of it is
 * vacant, for one nobody filed, and one has no name and no answer.
 * The county's elections office stands under its deadline.
 */
export const officeCouncilListed: OfficeViewModel = heldBy(
  COUNCIL.slice(0, 5).map((each) => ({
    ...each,
    nameProof: { ...READ_ON_THE_DAY, statedOn: '2025-10-20', statedBy: 'printed' as const },
  })),
  {
    title: 'County Council',
    seats: 8,
    bodySize: 8,
    seatsUpNext: 3,
    holdersNotKnown: 1,
    electionOffice: COUNTY_ELECTIONS,
    entrenched: null,
    unnamedSeats: [
      { ...VACANT, seatLabel: 'District 6' },
      {
        ...VACANT,
        seatLabel: 'District 7',
        reason: 'too_few_filed',
        asOf: '2026-11-03',
        since: null,
        sourceUrl: RESULT_PAGE,
        quote: 'District 7: no candidate filed.',
      },
    ],
  },
);

const ELECTED = {
  names: ['Fern Okafor'],
  takesOfficeOn: '2027-01-05',
  electionDate: '2026-11-03',
  sourceUrl: RESULT_PAGE,
  checkedAt: CHECKED_AT,
  earlier: [],
};

/** Someone else than the holder was elected, and the first day is still ahead. */
export const officeIncoming: OfficeViewModel = ready(withOffice({ incomingWinners: ELECTED }));

/** The same after the first day: the winner is not among the holders yet. */
export const officeIncomingBegan: OfficeViewModel = ready(
  withOffice({ incomingWinners: { ...ELECTED, takesOfficeOn: '2026-11-09' } }),
);

/** A board with three winners who do not sit on it yet, and no first day on file. */
export const officeIncomingBoard: OfficeViewModel = ready({
  ...withOffice({
    seats: 7,
    bodySize: 7,
    seatsUpNext: 3,
    officeholders: BOARD_HOLDERS,
    incomingWinners: {
      ...ELECTED,
      names: ['Fern Okafor', 'Maximiliana Featherstonehaugh-Villanueva', 'Teodoro Reyes Jr.'],
      takesOfficeOn: null,
    },
  }),
  officeholders: BOARD_HOLDERS.map((each) => ({
    holder: each,
    entry: { person: each.person, href: `/c/${each.person.slug}`, onToggleFollow: null },
  })),
});

/** One seat of the board was won in the general and another in the runoff after it, on another page. */
export const officeIncomingRunoff: OfficeViewModel = ready({
  ...withOffice({
    seats: 7,
    bodySize: 7,
    seatsUpNext: 3,
    officeholders: BOARD_HOLDERS,
    incomingWinners: {
      names: ['Teodoro Reyes Jr.'],
      takesOfficeOn: null,
      electionDate: '2026-12-01',
      sourceUrl: 'https://runoff.example.test/fixture-wren-2026',
      checkedAt: CHECKED_AT,
      earlier: [
        {
          names: ['Fern Okafor'],
          takesOfficeOn: '2027-01-05',
          electionDate: '2026-11-03',
          sourceUrl: RESULT_PAGE,
          checkedAt: CHECKED_AT,
        },
      ],
    },
  }),
  officeholders: BOARD_HOLDERS.map((each) => ({
    holder: each,
    entry: { person: each.person, href: `/c/${each.person.slug}`, onToggleFollow: null },
  })),
});

/**
 * Three races with one name each: the law declared the first winner without a vote, the second has no
 * count on file and no such law, and the third was voted on.
 */
export const officeNoVoteHeld: OfficeViewModel = ready(
  withOffice({
    results: pastResults(true)
      .slice(1, 2)
      .flatMap((result) => {
        const uncounted = {
          ...result,
          totalVotes: null,
          winnerVotes: null,
          marginVotes: null,
          candidates: [{ name: 'Fixture Holder', party: 'democratic', votes: 0, winner: true }],
        };
        return [
          {
            ...uncounted,
            id: '01890000-0000-7000-8000-000000000197',
            electionDate: '2026-11-03',
            sourceUrl: 'https://clerk.example.test/fixture-declared-elected-2026',
            noVote: {
              seats: 1,
              law: 'Fixture Election Code 10.515',
              lawUrl: 'https://law.example.test/fixture-election-code-10-515',
            },
          },
          {
            ...uncounted,
            id: '01890000-0000-7000-8000-000000000198',
            electionDate: '2024-11-05',
          },
          result,
        ];
      }),
  }),
);

/** A board that filled several seats on one day, each in a contest of its own. */
export const officeResultSeats: OfficeViewModel = ready(
  withOffice({
    seats: 7,
    bodySize: 7,
    seatsUpNext: 3,
    partisan: false,
    results: [
      { seat: 'ward-1', name: 'Fern Okafor' },
      { seat: 'ward-2', name: 'Maximiliana Featherstonehaugh-Villanueva', certified: false },
      { seat: 'position-3-short-term', name: 'Teodoro Reyes Jr.' },
      // A name of a seat that the page has no words for.
      { seat: 'chancellor', name: 'Ada Lund' },
      { seat: null, name: 'Gus Marrow', electionDate: '2022-11-08' },
    ].flatMap(({ name, ...own }, index) =>
      pastResults(true)
        .slice(0, 1)
        .map((result) => ({
          ...result,
          ...own,
          id: `01890000-0000-7000-8000-00000000019${String(index)}`,
          candidates: [
            { name, party: null, votes: 18204, winner: true },
            { name: 'Fixture Challenger', party: null, votes: 16301, winner: false },
          ],
        })),
    ),
  }),
);

/** Nobody is on file as the holder, and the winner is known. */
export const officeIncomingAlone: OfficeViewModel = ready({
  ...withOffice({
    officeholders: [],
    featuredOfficeholder: null,
    featuredHolderSince: null,
    entrenched: null,
    incomingWinners: ELECTED,
  }),
  officeholders: [],
});

export const officeApproximate: OfficeViewModel = ready(
  withOffice({ district: { ...OFFICE.district, geometryQuality: 'county_approx' } }),
);

export const officeMembersOnly: OfficeViewModel = ready(
  withOffice({
    title: 'Cooperative Board Trustee',
    officeTypeId: 'coop-board',
    officeTypeName: 'Cooperative Board Trustee',
    partisan: false,
    electorate: 'members',
    electorateCount: 31000,
    seatsKnown: true,
    jurisdiction: {
      ...OFFICE.jurisdiction,
      name: 'Fixture Wren Electric Cooperative',
      kind: 'coop',
    },
  }),
);

export const officePartySelection: OfficeViewModel = ready(
  withOffice({
    ...NO_ELECTION,
    title: 'Precinct Committee Member',
    officeTypeId: 'party-precinct-committee',
    officeTypeName: 'Precinct Committee Member',
    electorate: 'party',
    partySelection: 'caucus',
    fieldMeta: {
      ...fieldMetaWithout('filingDeadline'),
      partySelection: proof(FILING_SOURCE, 'Precinct committee members are chosen at the caucus.'),
    },
  }),
);

/** Two of the office's three candidacies sent, no follow on the rows: the base of the pointer fixtures. */
const twoOfThreeCandidatesData: OfficeReadyData = {
  ...withOffice({
    candidates: [LUIS_FILED, DANA_COMMITTEE].map((each) => ({ ...each, fundingPointer: null })),
    candidatesCount: 3,
    nextElectionDetail: { ...ELECTION, candidatesCount: 3 },
    upcomingElections: [{ ...ELECTION, candidatesCount: 3 }],
  }),
  candidates: {
    entries: [LUIS_FILED, DANA_COMMITTEE].map((each) => ({
      candidacy: each,
      entry: { person: each.person, href: `/c/${each.person.slug}`, onToggleFollow: null },
    })),
    total: 3,
    onShowAll: noop,
  },
};

export const officeRunning: OfficeViewModel = ready({
  ...withOffice({
    viewer: { following: true, bookmarked: false, running: true, declarationId: DECLARATION_ID },
  }),
  actions: { ...officeReadyData.actions, following: true },
});

export const officeDeclaredRunners: OfficeViewModel = withDeclaredRunners(
  [
    declaration(1, fixtureUser(1, 'test_ames', 'Ames Fixture'), dayBefore(2)),
    declaration(2, fixtureUser(2, 'test_bell', null), dayBefore(9)),
  ],
  2,
  null,
);

export const officeDeclaredRunnersMany: OfficeViewModel = withDeclaredRunners(
  Array.from({ length: 20 }, (_each, index) => {
    const n = String(index + 1).padStart(2, '0');
    return declaration(
      10 + index,
      fixtureUser(10 + index, `test_r${n}`, `Runner ${n} Fixture`),
      dayBefore(index + 1),
    );
  }),
  23,
  noop,
);

export const officeCandidatesAndDeclared: OfficeViewModel = (() => {
  const cruz = declaration(
    3,
    {
      ...fixtureUser(3, 'test_cruz', 'Cruz Fixture'),
      claimedPerson: { id: CRUZ_PERSON_ID, slug: 'cruz-fixture' },
    },
    dayBefore(4),
  );
  const data = twoOfThreeCandidatesData;
  return ready({
    ...data,
    office: {
      ...data.office,
      candidates: [{ ...LUIS_FILED, fundingPointer: null }],
      candidatesCount: 1,
      nextElectionDetail: { ...ELECTION, candidatesCount: 1 },
      upcomingElections: [{ ...ELECTION, candidatesCount: 1 }],
      declaredRunners: [cruz],
      declaredRunnersCount: 1,
    },
    candidates: {
      entries: [
        {
          candidacy: LUIS_FILED,
          entry: {
            person: LUIS_FILED.person,
            href: `/c/${LUIS_FILED.person.slug}`,
            onToggleFollow: null,
          },
        },
      ],
      total: 1,
      onShowAll: null,
    },
    declaredRunners: { entries: [declaredRunnerEntry(cruz)], total: 1, onShowAll: null },
  });
})();

// Block 15 with filed candidates from public filings: invented people on the reference office.
const FILINGS_SOURCE = 'https://example.test/filings';

/** A fixture candidate, with no party, photo or source of their own. */
function fixtureCandidate(n: number, name: string, claimed = false): PersonSummary {
  const slug = name.toLowerCase().replaceAll(' ', '-');
  return {
    ...person(`01890000-0000-7000-8000-${String(150 + n).padStart(12, '0')}`, slug, name, null),
    claimed,
  };
}

/** A candidacy for the reference office's next election, as the filings recorded it. */
function filedCandidacy(
  n: number,
  who: PersonSummary,
  status: OfficeCandidateView['status'],
  filedOn: string | null,
  statusHistory: OfficeCandidateView['statusHistory'],
): OfficeCandidateView {
  return {
    ...candidacy(
      `01890000-0000-7000-8000-${String(160 + n).padStart(12, '0')}`,
      who,
      status,
      filedOn ?? '2027-01-01',
      filedOn,
    ),
    // The history as the filings recorded it, in place of the helper's one entry.
    statusHistory,
    sourceUrl: FILINGS_SOURCE,
  };
}

const LEE_FILED = filedCandidacy(
  1,
  fixtureCandidate(1, 'Fixture Candidate Lee', true),
  'filed',
  '2027-03-02',
  [{ status: 'filed', on: '2027-03-02', dayKnown: true, sourceUrl: FILINGS_SOURCE }],
);
const ORTIZ_QUALIFIED = filedCandidacy(
  2,
  fixtureCandidate(2, 'Fixture Candidate Ortiz'),
  'qualified',
  '2027-02-20',
  [
    { status: 'filed', on: '2027-02-20', dayKnown: true, sourceUrl: FILINGS_SOURCE },
    { status: 'qualified', on: '2027-03-01', dayKnown: false, sourceUrl: FILINGS_SOURCE },
  ],
);
const PARK_COMMITTEE = filedCandidacy(
  3,
  fixtureCandidate(3, 'Fixture Candidate Park'),
  'committee_registered',
  null,
  [],
);
const REYES_WITHDRAWN = filedCandidacy(
  4,
  fixtureCandidate(4, 'Fixture Candidate Reyes'),
  'withdrawn',
  '2027-02-25',
  [
    { status: 'filed', on: '2027-02-25', dayKnown: true, sourceUrl: FILINGS_SOURCE },
    { status: 'withdrawn', on: '2027-03-05', dayKnown: false, sourceUrl: FILINGS_SOURCE },
  ],
);
const SHAW_NO_DATE = filedCandidacy(
  5,
  fixtureCandidate(5, 'Fixture Candidate Shaw'),
  'filed',
  null,
  [],
);
const FOUR_FILED = [LEE_FILED, ORTIZ_QUALIFIED, PARK_COMMITTEE, REYES_WITHDRAWN];
// A runner who declared in the app, listed under the filed candidates.
const AMES_RUNNING = declaration(1, fixtureUser(1, 'test_ames', 'Ames Fixture'), dayBefore(2));

/** The ready office with these candidacies sent of `count`, built as the page builds block 15. */
function withCandidates(
  list: readonly OfficeCandidateView[],
  count: number,
  runners: readonly PublicDeclarationView[] = [],
  signedIn = true,
): OfficeReadyData {
  const office: OfficeDetail = {
    ...OFFICE,
    candidates: [...list],
    candidatesCount: count,
    nextElectionDetail: { ...ELECTION, candidatesCount: count },
    upcomingElections: [{ ...ELECTION, candidatesCount: count }],
    declaredRunners: [...runners],
    declaredRunnersCount: runners.length,
  };
  return {
    ...officeReadyData,
    office,
    candidates: buildCandidates({
      office,
      allPages: null,
      signedIn,
      onToggleFollowPerson: noop,
      onShowAll: noop,
    }),
    declaredRunners: {
      entries: runners.map(declaredRunnerEntry),
      total: runners.length,
      onShowAll: null,
    },
  };
}

export const officeCandidates: OfficeViewModel = ready(
  withCandidates(FOUR_FILED, 4, [AMES_RUNNING]),
);

/** A person of the ballot of November 3, 2026. */
function ranOnBallot(
  n: number,
  name: string,
  party: string,
): NonNullable<OfficeDetail['lastBallot']>['people'][number] {
  const { id, person: who } = filedCandidacy(n, fixtureCandidate(n, name), 'on_ballot', null, []);
  return {
    candidacyId: id,
    person: who,
    party,
    partyLabel: {
      kind: 'party',
      key: party,
      name: null,
      lines: [],
      sourceUrl: FILINGS_SOURCE,
      asOf: '2026-10-20',
      stale: false,
      conflict: false,
    },
    electionParty: null,
    status: 'on_ballot',
    sourceUrl: FILINGS_SOURCE,
    checkedAt: '2026-10-20T08:00:00.000Z',
  };
}

// Twelve days after the vote: filing has closed, no result is on file, and a runoff may follow.
export const officeLastBallot: OfficeViewModel = ready(
  withOffice({
    ...NO_ELECTION,
    filingStatus: 'closed',
    partisan: true,
    upcomingElections: [
      {
        ...ELECTION,
        id: '01890000-0000-7000-8000-000000000190',
        kind: 'general_runoff',
        electionDate: '2026-12-01',
        electionDateMeta: proof(
          FILING_SOURCE,
          'A runoff, where one is needed, is December 1, 2026.',
        ),
        filingOpens: null,
        filingDeadline: null,
        filingStatus: 'closed',
        tracks: [],
      },
    ],
    lastBallot: {
      electionDate: '2026-11-03',
      electionDateMeta: proof(FILING_SOURCE, 'The general election is November 3, 2026.'),
      people: [
        ranOnBallot(71, 'Fixture Candidate Abbott', 'republican'),
        ranOnBallot(72, 'Fixture Candidate Boyd', 'democratic'),
        ranOnBallot(73, 'Fixture Candidate Cole', 'libertarian'),
        ranOnBallot(74, 'Fixture Candidate Dunn', 'independent'),
        ranOnBallot(75, 'Fixture Candidate Ennis', 'democratic'),
        ranOnBallot(76, 'Fixture Candidate Frye', 'republican'),
      ],
      otherDateMetas: [],
      peopleCount: 6,
    },
  }),
);

export const officeCandidatesCommittee: OfficeViewModel = ready(
  withCandidates([PARK_COMMITTEE], 1),
);

export const officeCandidateNoDate: OfficeViewModel = ready(withCandidates([SHAW_NO_DATE], 1));

export const officeCandidatesShowAll: OfficeViewModel = ready(
  withCandidates(FOUR_FILED, 27, [AMES_RUNNING]),
);

// The report sheet open on Lee's filing match, chosen from the candidate's row.
export const officeCandidateReport: OfficeViewModel = ready({
  ...withCandidates(FOUR_FILED, 4, [AMES_RUNNING]),
  report: fixtureReportFlow({ target: { type: 'candidacy', id: LEE_FILED.id }, status: 'idle' }),
});

// A visitor: no follow and no report control on the rows, no field report; the page's menu is
// Share alone, as for every viewer.
export const officeCandidatesSignedOut: OfficeViewModel = ready({
  ...withCandidates(FOUR_FILED, 4, [AMES_RUNNING], false),
  signedIn: false,
  fieldReport: null,
  onSignInToReport: noop,
  reportWaits: false,
  repostFlow: null,
});

export const officeSingleIssue: OfficeViewModel = ready({
  ...withOffice({
    impactMode: 'single_issue',
    impactIssueId: 'property-taxes',
    impactInputs: {
      ...OFFICE.impactInputs,
      issues: [
        {
          issueId: 'property-taxes',
          starred: false,
          a: 0.9,
          relevance: 3,
          relevanceBasis: 'quoted',
        },
      ],
    },
  }),
  singleIssue: { issueId: 'property-taxes', onSelect: noop },
});

/** Six live posts that tag the fixture office, each with one photo. */
const OFFICE_POSTS: readonly PostView[] = Array.from({ length: 6 }, (_each, index) =>
  fixturePost({
    id: `01890000-0000-7000-8000-${String(1860 + index).padStart(12, '0')}`,
    media: [fixturePhotoMedia(index)],
    tags: [
      {
        targetType: 'office',
        id: OFFICE.id,
        label: OFFICE.title,
        slug: OFFICE.slug,
        handle: null,
      },
    ],
  }),
);

// Block 16 with its first page of six and more to load.
export const officePosts: OfficeViewModel = ready({
  ...officeReadyData,
  posts: {
    items: OFFICE_POSTS.map((post) => ({ post, href: `/p/${post.id}` })),
    status: 'ready',
    onEndReached: noop,
    onRetryMore: noop,
  },
});

/** The public footer of a web visitor with no session; the store records are not known yet. */
const loggedOutChrome = (path: string): PublicPageChrome => ({
  signUpHref: '/sign-in?next=' + encodeURIComponent(path),
  onOpenInApp: () => {},
  qr: {
    open: false,
    matrix: null,
    appStoreUrl: null,
    playStoreUrl: null,
    onOpenStore: () => {},
    onClose: () => {},
  },
  onReady: () => {},
});

const SINGLE_ISSUE_DATA = dataOf(officeSingleIssue);

const LOGGED_OUT_RUNNERS: readonly PublicDeclarationView[] = [
  declaration(1, fixtureUser(1, 'test_ames', 'Ames Fixture'), dayBefore(2)),
  declaration(2, fixtureUser(2, 'test_bell', null), dayBefore(9)),
];

/** The page a web visitor with no session sees: single-issue mode, the public footer, the runners and posts. */
const loggedOutData: OfficeReadyData = {
  ...SINGLE_ISSUE_DATA,
  office: {
    ...SINGLE_ISSUE_DATA.office,
    viewer: { following: false, bookmarked: false, running: false, declarationId: null },
    declaredRunners: [...LOGGED_OUT_RUNNERS],
    declaredRunnersCount: LOGGED_OUT_RUNNERS.length,
  },
  actions: { ...SINGLE_ISSUE_DATA.actions, following: false, bookmarked: false },
  signedIn: false,
  fieldReport: null,
  onSignInToReport: noop,
  reportWaits: false,
  repostFlow: null,
  declaredRunners: {
    entries: LOGGED_OUT_RUNNERS.map(declaredRunnerEntry),
    total: LOGGED_OUT_RUNNERS.length,
    onShowAll: null,
  },
  posts: {
    items: OFFICE_POSTS.map((post) => ({ post, href: `/p/${post.id}` })),
    status: 'ready',
    onEndReached: noop,
    onRetryMore: noop,
  },
  publicPage: loggedOutChrome(`/office/${OFFICE.slug}`),
  userContentPending: false,
};

// Web, no session: the public footer in place of the action row, the runners and the posts grid.
export const officeLoggedOut: OfficeViewModel = ready(loggedOutData);

// Web, no session, before the request answers: the page's own data, the declared runners waiting.
export const officeLoggedOutPlaceholder: OfficeViewModel = {
  status: 'ready',
  data: dataOf(
    ready({
      ...loggedOutData,
      office: { ...loggedOutData.office, declaredRunners: [], declaredRunnersCount: 0 },
      declaredRunners: { entries: [], total: 0, onShowAll: null },
      userContentPending: true,
    }),
  ),
  refreshing: true,
  stale: false,
};

// The report sheet open on a declared runner, chosen from the runner's row.
export const officeReportSheet: OfficeViewModel = (() => {
  const data = dataOf(officeDeclaredRunners);
  const [first] = data.declaredRunners.entries;
  if (first === undefined) {
    throw new Error('expected a declared runner');
  }
  return ready({
    ...data,
    report: fixtureReportFlow({ target: { type: 'declaration', id: first.declaration.id } }),
  });
})();

export const officeLongName: OfficeViewModel = ready(longNameData);

export const officeTextScale: OfficeViewModel = ready(longNameData);

export const officeReportSending: OfficeViewModel = withReport({ status: 'sending' });

export const officeReportSent: OfficeViewModel = withReport({ status: 'sent' });

export const officeReportError: OfficeViewModel = withReport({
  status: 'error',
  errorCode: 'account_too_new',
});

export const officeReportLinkInvalid: OfficeViewModel = withReport({
  status: 'error',
  errorCode: 'link_invalid',
});

export const officePrimaryDecides: OfficeViewModel = ready(
  withOffice({
    partisan: true,
    lean: { points: 17, basis: 'precinct_2020_county_swing', approximate: true },
    decidedIn: 'primary',
  }),
);

/** The holder since twelve years before the fixtures' time, and no contested race since. */
const LONG_HOLDER_SINCE = '2014-11-15';

export const officeEntrenched: OfficeViewModel = ready({
  ...withOffice({
    entrenched: true,
    results: pastResults(false),
    featuredHolderSince: LONG_HOLDER_SINCE,
    featuredHolderTermEnd: null,
    featuredHolderTermEndedOn: null,
    officeholders: [holderWithCash(LONG_HOLDER_SINCE)],
  }),
  officeholders: [
    {
      holder: holderWithCash(LONG_HOLDER_SINCE),
      entry: { person: CAROL_WYNN, href: '/c/carol-wynn', onToggleFollow: null },
    },
  ],
});

/** The same Funding pointer on every listed person: the server sends one object for each. */
const POINTER = { cycle: 2026 };

const POINTED_HOLDER: Officeholder = {
  ...holder(CAROL_WYNN, '2019-01-01'),
  fundingPointer: POINTER,
};
const POINTED_CANDIDATES = [
  { ...LUIS_FILED, fundingPointer: POINTER },
  { ...DANA_COMMITTEE, status: 'filed' as const, filedOn: '2026-10-30', fundingPointer: POINTER },
];

// A federal office with Funding on: an incumbent and two filed candidates, one identical pointer
// line under each.
export const officeFundingPointers: OfficeViewModel = ready({
  ...withOffice({
    title: 'U.S. Representative',
    officeTypeId: 'us-house',
    level: 'federal',
    officeholders: [POINTED_HOLDER],
    candidates: POINTED_CANDIDATES,
    candidatesCount: 2,
    nextElectionDetail: { ...ELECTION, candidatesCount: 2 },
    upcomingElections: [{ ...ELECTION, candidatesCount: 2 }],
  }),
  officeholders: [
    {
      holder: POINTED_HOLDER,
      entry: { person: CAROL_WYNN, href: '/c/carol-wynn', onToggleFollow: null },
    },
  ],
  candidates: {
    entries: POINTED_CANDIDATES.map((candidacy) => ({
      candidacy,
      entry: {
        person: candidacy.person,
        href: `/c/${candidacy.person.slug}`,
        onToggleFollow: null,
      },
    })),
    total: 2,
    onShowAll: null,
  },
});

// Funding off: every pointer null, the page as before.
export const officePointersOff: OfficeViewModel = ready(twoOfThreeCandidatesData);

/** The incumbent's record line: her votes counted on the topics the viewer follows. */
const RECORD_POINTER = { countedVotes: 48, issuesCounted: 3 };

/** The federal office of the Funding pointers, its incumbent carrying the record pointer given. */
function withRecordPointer(pointer: Officeholder['recordPointer']): OfficeViewModel {
  const base = dataOf(officeFundingPointers);
  const holder: Officeholder = { ...POINTED_HOLDER, recordPointer: pointer };
  return ready({
    ...base,
    office: { ...base.office, officeholders: [holder] },
    officeholders: [
      { holder, entry: { person: CAROL_WYNN, href: '/c/carol-wynn', onToggleFollow: null } },
    ],
  });
}

// Records on: the incumbent's record line above her funding line; the two filed candidates have no
// record line and the same funding line.
export const officeRecordPointer: OfficeViewModel = withRecordPointer(RECORD_POINTER);

// A viewer with no issue picks: the record line without the count of issues.
export const officeRecordPointerNoIssues: OfficeViewModel = withRecordPointer({
  ...RECORD_POINTER,
  issuesCounted: null,
});

/** The federal office of the pointers with track records and the race's outside spending as given. */
function withDepth(
  tracks: readonly TrackRecord[],
  raceOutside: OfficeDetail['raceOutside'],
): OfficeViewModel {
  const base = dataOf(officeFundingPointers);
  const trackOf = (at: number): TrackRecord => tracks[at] ?? TRACK_NOT_KNOWN;
  const holder: Officeholder = { ...POINTED_HOLDER, trackRecord: trackOf(0) };
  const candidates = POINTED_CANDIDATES.map((candidacy, index) => ({
    ...candidacy,
    trackRecord: trackOf(index + 1),
  }));
  return ready({
    ...base,
    office: { ...base.office, officeholders: [holder], candidates, raceOutside },
    officeholders: base.officeholders.map((entry) => ({ ...entry, holder })),
    candidates: {
      ...base.candidates,
      entries: base.candidates.entries.map((entry, index) => ({
        ...entry,
        candidacy: candidates[index] ?? entry.candidacy,
      })),
    },
  });
}

const RACE_NONE = OFFICE.raceOutside;

// The holder with votes in two offices, a candidate with an earlier one, and one nothing is known
// of: the same two figures under each.
export const officeTrackRecords: OfficeViewModel = withDepth(
  [TRACK_KNOWN, TRACK_STATE, TRACK_NOT_KNOWN],
  RACE_NONE,
);
export const officeRaceOutside: OfficeViewModel = withDepth([TRACK_KNOWN, TRACK_STATE], RACE_KNOWN);
export const officeRaceOutsideMany: OfficeViewModel = withDepth([TRACK_KNOWN], RACE_MANY);
export const officeRaceOutsideNotKnown: OfficeViewModel = withDepth([], RACE_NOT_KNOWN);

/** The same office with the campaign money of its race and of its last races as given. */
function withCampaigns(
  base: OfficeViewModel,
  raceCampaigns: OfficeDetail['raceCampaigns'],
  seatCampaigns: OfficeDetail['seatCampaigns'],
): OfficeViewModel {
  const data = dataOf(base);
  // The people of the race are those the page lists, under the ids it knows them by.
  const known = [CAROL_WYNN, LUIS_MARRERO, DANA_OKAFOR];
  const campaigns = raceCampaigns.campaigns.map((each) => ({
    ...each,
    personId: known.find(({ name }) => name === each.name)?.id ?? each.personId,
  }));
  return ready({
    ...data,
    office: { ...data.office, raceCampaigns: { ...raceCampaigns, campaigns }, seatCampaigns },
  });
}

// Everyone in the race side by side, what others spent under it, and what the last races cost; then
// a race nothing is known of, where one line speaks for both.
export const officeRaceMoney: OfficeViewModel = withCampaigns(
  officeRaceOutside,
  CAMPAIGNS_KNOWN,
  SEAT_KNOWN,
);
/** Money that is not of this race alone, people who no longer run, and no known last winner. */
export const officeRaceMoneyMixed: OfficeViewModel = withCampaigns(
  officeRaceOutside,
  CAMPAIGNS_MIXED,
  SEAT_UNPROVEN,
);
export const officeRaceMoneyNotKnown: OfficeViewModel = withCampaigns(
  officeRaceOutsideNotKnown,
  CAMPAIGNS_NOT_KNOWN,
  { measure: 'raised', races: [] },
);

export const officeMapStill = ready(officeReadyData, false, true);
export const officeMapApproximate = ready(
  withOffice({ district: { ...OFFICE.district, geometryQuality: 'county_approx' } }),
);
export const officeMapNoOutline = ready(withOffice({ outline: null }));
export const officeMapSpecial = ready(
  withOffice({
    district: { ...OFFICE.district, level: 'special', name: 'Fixture Wren Water District' },
  }),
);
export const officeMapLongName = ready(
  withOffice({
    district: {
      ...OFFICE.district,
      name: 'Fixture Wren County Regional Water and Soil Conservation District',
    },
  }),
);

export const officeShareDialog: OfficeViewModel = ready({
  ...officeReadyData,
  repostFlow: { ...REPOST_CLOSED, target: { kind: 'office', officeId: OFFICE.id } },
});

export const officeShareMenu: OfficeViewModel = ready({
  ...officeReadyData,
  shareMenu: {
    open: true,
    items: ['shareImage', 'shareLink', 'copyLink', 'downloadImage'],
    extraItems: [
      { id: 'shareToFollowers', onSelect: noop },
      { id: 'sendInMessage', onSelect: noop },
    ],
    notice: null,
    onSelect: noop,
    onClose: noop,
  },
});

// The depth states (D-944, D-943 item 5): the holder's party and term, the pay's maximum, results
// with their turnout and retention votes, the two national offices, judges and a party's precinct
// seat. Every person, place and source is invented, as above.

const ROSTER_SOURCE = 'https://wrencounty.example/officials/roster';
const BUDGET_CENSUS_SOURCE = 'https://example.test/fixture-census-of-governments-2022';
const PAY_CODE_SOURCE = 'https://wrencounty.example/code/treasurer-pay';
const TURNOUT_SOURCE = 'https://example.test/fixture-registration-2024';
/** The day the stale facts were last checked: past the target of a value checked daily. */
const STALE_CHECKED_AT = '2026-03-02T15:00:00.000Z';

/** A proof with some of its parts changed. */
function proofWith(base: FieldMeta, over: Partial<FieldMeta>): FieldMeta {
  return { ...base, ...over };
}

/** A value worked out by a stated rule: a derived value is held at low confidence (D-942 O-A). */
function derivedProof(rule: NonNullable<FieldMeta['derived']>['rule']): FieldMeta {
  return {
    sourceUrl: RESULTS_SOURCE,
    quote: null,
    confidence: 'low',
    checkedAt: CHECKED_AT,
    ruleCitation: null,
    asOf: CHECKED_AT.slice(0, 10),
    stale: false,
    secondSourceUrl: null,
    conflict: null,
    derived: { rule, inputCount: 1 },
  };
}

/** A party label as the county's roster gives it, in this office's context. */
function rosterLabel(over: Partial<PersonSummary['partyLabel']>): PersonSummary['partyLabel'] {
  return {
    kind: 'party',
    key: null,
    name: null,
    lines: [],
    sourceUrl: ROSTER_SOURCE,
    asOf: CHECKED_AT.slice(0, 10),
    stale: false,
    conflict: false,
    ...over,
  };
}

const DEMOCRATIC_ROSTER = rosterLabel({ key: 'democratic', name: 'Democratic' });

/** Carol Wynn holding the seat since 2019, her term ending January 4, 2027. */
const DEPTH_HOLDER: Officeholder = {
  ...CAROL_HOLDER,
  partyLabel: DEMOCRATIC_ROSTER,
  termEnd: '2027-01-04',
  termEndedOn: null,
  fieldMeta: {
    since: proof(ROSTER_SOURCE, 'Carol Wynn, County Treasurer, took office January 1, 2019.'),
    termEnd: proof(ROSTER_SOURCE, 'The present term ends January 4, 2027.'),
  },
};

/** The 2024 general's turnout: 34,505 votes of 111,300 registered voters, 31.0%. */
const LAST_RESULT_REGISTERED: OfficeLastResult = {
  resultId: '01890000-0000-7000-8000-000000000131',
  electionDate: '2024-11-05',
  totalVotes: 34505,
  winnerVotes: 18204,
  marginVotes: 1903,
  marginPoints: 5.5,
  contested: true,
  nobodyElseRan: false,
  certified: true,
  sourceUrl: RESULTS_SOURCE,
  checkedAt: CHECKED_AT,
  turnoutRate: 31,
  turnoutBasis: 'registered',
  turnoutDenominator: 111300,
  turnoutAsOf: '2024-10-15',
  turnoutPopulationYear: null,
  turnoutSourceUrl: TURNOUT_SOURCE,
  turnoutConflict: null,
};

/** The office with every depth fact known, each with its proof. */
const DEPTH_OFFICE: OfficeDetail = {
  ...OFFICE,
  featuredHolderTermEnd: '2027-01-04',
  featuredHolderTermEndedOn: null,
  featuredHolderParty: DEMOCRATIC_ROSTER,
  payMaxCents: 6000000,
  payMaxPeriod: 'year',
  payMaxAnnualCents: 6000000,
  // Meeting times are sent as the parts of the day the office meets in.
  meetingTimes: ['evenings'],
  budget: {
    cents: 8400000000,
    year: 2022,
    meta: proof(BUDGET_CENSUS_SOURCE, 'Total expenditure, Fixture Wren County, 2022: $84,000,000.'),
  },
  lastResult: LAST_RESULT_REGISTERED,
  officeholders: [DEPTH_HOLDER],
  candidates: [LUIS_FILED, DANA_COMMITTEE],
  candidatesCount: 2,
  nextElectionDetail: { ...ELECTION, candidatesCount: 2 },
  upcomingElections: [{ ...ELECTION, candidatesCount: 2 }],
  fieldMeta: {
    ...OFFICE.fieldMeta,
    payMaxCents: proof(PAY_CODE_SOURCE, 'The treasurer may be paid up to $60,000 a year.'),
    payMaxPeriod: proof(PAY_CODE_SOURCE, 'The treasurer may be paid up to $60,000 a year.'),
    meetingTimes: proof(PAY_CODE_SOURCE, 'The board meets on the first and third Tuesday at 7 pm.'),
  },
};

/** The ready data of an office, its holder and candidate rows built from the office as the page builds them. */
function depthData(office: OfficeDetail): OfficeReadyData {
  return {
    ...officeReadyData,
    office,
    officeholders: office.officeholders.map((each) => ({
      holder: each,
      entry: { person: each.person, href: `/c/${each.person.slug}`, onToggleFollow: null },
    })),
    candidates: buildCandidates({
      office,
      allPages: null,
      signedIn: true,
      onToggleFollowPerson: noop,
      onShowAll: noop,
    }),
  };
}

/** DEPTH_OFFICE with its one holder changed. */
function withDepthHolder(over: Partial<Officeholder>): OfficeDetail {
  const each = { ...DEPTH_HOLDER, ...over };
  return {
    ...DEPTH_OFFICE,
    officeholders: [each],
    featuredOfficeholder: each.person,
    featuredHolderParty: each.partyLabel,
  };
}

export const officeDepthReady: OfficeViewModel = ready(depthData(DEPTH_OFFICE));

// The pay of earlier years, one of them also stated for a meeting.
const PAY_YEAR = {
  period: 'year',
  basis: 'statute',
  sourceUrl: 'https://code.example.test/pay',
  checkedAt: '2026-10-28T12:00:00.000Z',
} as const;
export const officePayYears: OfficeViewModel = ready(
  depthData({
    ...DEPTH_OFFICE,
    payYears: [
      { ...PAY_YEAR, year: 2026, amountCents: 6_000_000 },
      { ...PAY_YEAR, year: 2026, period: 'meeting', amountCents: 15_000 },
      { ...PAY_YEAR, year: 2025, amountCents: 5_800_000 },
      {
        ...PAY_YEAR,
        year: 2024,
        amountCents: 5_612_345,
        basis: 'register',
        sourceUrl: 'https://pay.example.test/2024',
      },
    ],
  }),
);

// The pay not known; the most the law allows is $12,000 a year (D-317: never the pay itself).
export const officePayUpTo: OfficeViewModel = ready(
  depthData({
    ...DEPTH_OFFICE,
    ...PAY_UNKNOWN,
    payMaxCents: 1200000,
    payMaxPeriod: 'year',
    payMaxAnnualCents: 1200000,
    paySort: { cents: 1200000, basis: 'up_to' },
    fieldMeta: {
      ...without(DEPTH_OFFICE.fieldMeta, [
        'payKind',
        'payAmountCents',
        'payAnnualCents',
        'payPeriod',
      ]),
      payMaxCents: proof(PAY_CODE_SOURCE, 'The treasurer may be paid up to $12,000 a year.'),
      payMaxPeriod: proof(PAY_CODE_SOURCE, 'The treasurer may be paid up to $12,000 a year.'),
    },
  }),
);

const PAY_FLOOR = 'The salary of the treasurer shall be not less than $30,000 a year.';

// The pay not known; the least the law allows is $30,000 a year (D-1111: never the pay itself).
export const officePayAtLeast: OfficeViewModel = ready(
  depthData({
    ...DEPTH_OFFICE,
    ...PAY_UNKNOWN,
    payMaxCents: null,
    payMaxPeriod: null,
    payMaxAnnualCents: null,
    payMinCents: 3000000,
    payMinPeriod: 'year',
    payMinAnnualCents: 3000000,
    paySort: { cents: null, basis: null },
    fieldMeta: {
      ...without(DEPTH_OFFICE.fieldMeta, [
        'payKind',
        'payAmountCents',
        'payAnnualCents',
        'payPeriod',
        'payMaxCents',
        'payMaxPeriod',
      ]),
      payMinCents: proof(PAY_CODE_SOURCE, PAY_FLOOR),
    },
  }),
);

// Two sources give the holder's party differently; the office page is sent only that they differ.
export const officePartyConflict: OfficeViewModel = ready(
  depthData(withDepthHolder({ partyLabel: { ...DEMOCRATIC_ROSTER, conflict: true } })),
);

// The holder ran on two party lines, the main line first.
export const officeFusion: OfficeViewModel = ready(
  depthData(
    withDepthHolder({
      partyLabel: rosterLabel({
        key: 'democratic',
        name: 'Democratic',
        lines: [
          { key: 'democratic', name: 'Democratic' },
          { key: 'working_families', name: 'Working Families' },
        ],
      }),
    }),
  ),
);

// The holder's dates worked out from the 2024 result; she is not running again, worked out from
// the candidate list once filing closed.
export const officeDerivedFacts: OfficeViewModel = ready(
  depthData({
    ...withDepthHolder({
      since: '2025-01-06',
      termEnd: '2029-01-01',
      termEndedOn: null,
      notRunning: true,
      leaving: { reason: 'not_running', meta: derivedProof('no_filing_after_close') },
      fieldMeta: { since: derivedProof('result_winner'), termEnd: derivedProof('result_cycle') },
    }),
    featuredHolderSince: '2025-01-06',
    featuredHolderTermEnd: '2029-01-01',
    featuredHolderTermEndedOn: null,
    openSeat: 'not_running',
  }),
);

const TERM_LIMIT_LAW = proof(
  'https://example.test/fixture-code-12-4',
  'No person may serve more than two consecutive terms as county treasurer.',
);

// By our count the holder has served as many terms as the law allows.
export const officeTermLimited: OfficeViewModel = ready(
  depthData({
    ...withDepthHolder({
      termLimited: true,
      leaving: {
        reason: 'term_limited',
        meta: { ...derivedProof('term_count'), ruleCitation: 'Fixture Code § 12-4' },
      },
    }),
    openSeat: 'term_limited',
    termLimitTerms: 2,
    fieldMeta: { ...DEPTH_OFFICE.fieldMeta, termLimitTerms: TERM_LIMIT_LAW },
  }),
);

// A second source gives the pay as $48,000 a year.
export const officeDisputedPay: OfficeViewModel = ready(
  depthData({
    ...DEPTH_OFFICE,
    fieldMeta: {
      ...DEPTH_OFFICE.fieldMeta,
      payAmountCents: proofWith(proof(PAY_SOURCE, 'The treasurer is paid $52,900 a year.'), {
        conflict: [
          {
            value: '4800000',
            sourceUrl: 'https://example.test/fixture-salary-survey-2026',
            checkedAt: CHECKED_AT,
          },
        ],
      }),
    },
  }),
);

const RETENTION_ELECTION: ElectionView = {
  ...ELECTION,
  id: '01890000-0000-7000-8000-000000000181',
  electionDate: '2028-11-07',
  electionDateMeta: proof(FILING_SOURCE, 'The judge stands for retention on November 7, 2028.'),
  kind: 'retention',
  turnoutClass: 'presidential_general',
  filingOpens: null,
  filingDeadline: null,
  deadlineBasis: null,
  filingStatus: 'dates_not_known',
  tracks: [],
  candidatesCount: 0,
};

const JUDGE_ELENA = person(
  '01890000-0000-7000-8000-000000000182',
  'elena-vasquez-fixture',
  'Elena Vasquez Fixture',
  null,
);

/** A judge of the court of appeals, elected on a nonpartisan ballot and kept by retention votes. */
const RETENTION_OFFICE: OfficeDetail = {
  ...DEPTH_OFFICE,
  title: 'Judge of the Court of Appeals, District 2',
  officeTypeId: 'state-appellate-judge',
  officeTypeName: 'Appellate Judge',
  level: 'state',
  partisan: false,
  payAnnualCents: 15600000,
  payAmountCents: 15600000,
  payMaxCents: null,
  payMaxPeriod: null,
  payMaxAnnualCents: null,
  fullTime: true,
  hoursPerWeek: null,
  termYears: 6,
  nextElection: {
    id: RETENTION_ELECTION.id,
    electionDate: RETENTION_ELECTION.electionDate,
    kind: 'retention',
    party: null,
  },
  nextVote: null,
  filingOpens: null,
  filingDeadline: null,
  filingStatus: 'dates_not_known',
  nextElectionDetail: RETENTION_ELECTION,
  upcomingElections: [RETENTION_ELECTION],
  candidates: [],
  candidatesCount: 0,
  lastResult: null,
  results: [
    {
      id: '01890000-0000-7000-8000-000000000183',
      electionDate: '2020-11-03',
      kind: 'retention',
      party: null,
      seat: null,
      noVote: null,
      turnoutClass: 'presidential_general',
      totalVotes: 100000,
      turnoutPct: null,
      winnerVotes: null,
      marginVotes: null,
      contested: null,
      candidates: null,
      certified: true,
      sourceUrl: 'https://example.test/fixture-results-2020-retention',
      checkedAt: CHECKED_AT,
      retention: { yesVotes: 71000, noVotes: 29000, yesPct: 71, retained: true },
    },
  ],
  officeholders: [
    {
      ...holder(JUDGE_ELENA, '2014-01-06'),
      partyLabel: rosterLabel({ kind: 'nonpartisan' }),
      termEnd: '2029-01-01',
      termEndedOn: null,
      fieldMeta: {
        since: proof(ROSTER_SOURCE, 'Judge Vasquez Fixture took office January 6, 2014.'),
        termEnd: proof(ROSTER_SOURCE, 'The present term ends January 1, 2029.'),
      },
    },
  ],
  featuredOfficeholder: JUDGE_ELENA,
  featuredHolderSince: '2014-01-06',
  featuredHolderTermEnd: '2029-01-01',
  featuredHolderTermEndedOn: null,
  featuredHolderParty: rosterLabel({ kind: 'nonpartisan' }),
  fieldMeta: {
    ...without(DEPTH_OFFICE.fieldMeta, ['payMaxCents', 'payMaxPeriod', 'hoursPerWeek']),
    partisan: proof(FILING_SOURCE, 'Judges are elected on the nonpartisan ballot.'),
  },
};

export const officeRetention: OfficeViewModel = ready(depthData(RETENTION_OFFICE));

const JUDGE_MARCUS = person(
  '01890000-0000-7000-8000-000000000184',
  'marcus-oyelaran-fixture',
  'Marcus Oyelaran Fixture',
  'republican',
);

// A district judge chosen on a partisan ballot: the holder's party shows.
export const officeJudgePartisan: OfficeViewModel = ready(
  depthData({
    ...DEPTH_OFFICE,
    title: 'District Court Judge, Department 4',
    officeTypeId: 'trial-judge',
    officeTypeName: 'Trial Judge',
    partisan: true,
    payMaxCents: null,
    payMaxPeriod: null,
    payMaxAnnualCents: null,
    fullTime: true,
    hoursPerWeek: null,
    termYears: 6,
    candidates: [],
    candidatesCount: 0,
    officeholders: [
      {
        ...holder(JUDGE_MARCUS, '2021-01-04'),
        partyLabel: rosterLabel({ key: 'republican', name: 'Republican' }),
        termEnd: '2027-01-04',
        termEndedOn: null,
        fieldMeta: {
          since: proof(ROSTER_SOURCE, 'Judge Oyelaran Fixture took office January 4, 2021.'),
          termEnd: proof(ROSTER_SOURCE, 'The present term ends January 4, 2027.'),
        },
      },
    ],
    featuredOfficeholder: JUDGE_MARCUS,
    featuredHolderSince: '2021-01-04',
    featuredHolderTermEnd: '2027-01-04',
    featuredHolderTermEndedOn: null,
    featuredHolderParty: rosterLabel({ key: 'republican', name: 'Republican' }),
    fieldMeta: without(DEPTH_OFFICE.fieldMeta, ['payMaxCents', 'payMaxPeriod', 'hoursPerWeek']),
  }),
);

// No registration count is published: the turnout is of the adults who live in the county.
export const officeTurnoutAdults: OfficeViewModel = ready(
  depthData({
    ...DEPTH_OFFICE,
    lastResult: {
      ...LAST_RESULT_REGISTERED,
      turnoutRate: 22.4,
      turnoutBasis: 'adults',
      turnoutDenominator: 154040,
      turnoutAsOf: null,
      turnoutPopulationYear: 2023,
      turnoutSourceUrl: 'https://example.test/fixture-adults-2023',
    },
  }),
);

// Two official counts of the registered voters differ, so no exact turnout is said.
export const officeTurnoutConflict: OfficeViewModel = ready(
  depthData({
    ...DEPTH_OFFICE,
    lastResult: {
      ...LAST_RESULT_REGISTERED,
      turnoutRate: null,
      turnoutConflict: {
        registered: 118240,
        basis: 'eavs',
        asOf: '2024-10-18',
        sourceUrl: 'https://example.test/fixture-registration-second',
      },
    },
  }),
);

const FILE_WITH =
  'the county board of elections. Its office is on the first floor of the county building and is ' +
  'open on weekdays from 8 a.m. to 5 p.m.';

// The condition in its second sentence belongs to the first, so neither is said alone.
const PAY_CHANGES =
  'Effective Jan. 1, 2099, the pay rises to $60,000 a year. For a treasurer in a first term, the ' +
  'rise starts a year later.';

const NEAR_VOTE: ElectionView = {
  ...ELECTION,
  electionDate: '2027-03-02',
  electionDateMeta: proof(FILING_SOURCE, 'The general election is March 2, 2027.'),
};

// Where to file is a whole text, as a law words it, and of the past results one alone has a turnout.
export const officeFilingInWords: OfficeViewModel = ready(
  depthData({
    ...DEPTH_OFFICE,
    // Near enough that the page on where to vote is worth a look.
    nextElection: {
      id: ELECTION_ID,
      electionDate: NEAR_VOTE.electionDate,
      kind: 'general',
      party: null,
    },
    nextElectionDetail: NEAR_VOTE,
    upcomingElections: [NEAR_VOTE],
    whereToFile: FILE_WITH,
    payChangeNote: PAY_CHANGES,
    fieldMeta: {
      ...DEPTH_OFFICE.fieldMeta,
      payChangeNote: proof(PAY_SOURCE, PAY_CHANGES),
      // Read from a page that is checked every day, on time.
      whereToFile: { ...proof(FILING_SOURCE, FILE_WITH), cadence: 'daily' },
    },
  }),
);

const NATION_ELECTION: ElectionView = {
  ...ELECTION,
  id: '01890000-0000-7000-8000-000000000191',
  officeId: '01890000-0000-7000-8000-000000000192',
  electionDate: '2028-11-07',
  electionDateMeta: proof(FILING_SOURCE, 'The general election is November 7, 2028.'),
  turnoutClass: 'presidential_general',
  filingOpens: null,
  filingDeadline: null,
  deadlineBasis: null,
  filingStatus: 'dates_not_known',
  tracks: [],
  candidatesCount: 0,
};

const ELECTORAL_SOURCE = 'https://example.test/fixture-electoral-college';

/** The President's office: 270 of 538 electoral votes win it; paid $400,000 a year. */
const PRESIDENT_OFFICE: OfficeDetail = {
  ...OFFICE,
  id: '01890000-0000-7000-8000-000000000192',
  slug: 'fixture-president',
  title: 'President',
  officeTypeId: 'us-president',
  officeTypeName: 'President',
  level: 'federal',
  state: 'US',
  jurisdiction: {
    id: '01890000-0000-7000-8000-000000000193',
    name: 'Fixture Nation',
    kind: 'nation',
    state: 'US',
    website: null,
    timezone: null,
  },
  district: {
    id: '01890000-0000-7000-8000-000000000194',
    tileId: 194,
    name: 'Fixture Nation',
    level: 'federal',
    geometryQuality: 'exact',
  },
  outline: null,
  voterInfoUrl: null,
  partisan: true,
  payAnnualCents: 40000000,
  payAmountCents: 40000000,
  payPeriod: 'year',
  payKind: 'salary',
  paySort: { cents: 40000000, basis: 'annual' },
  termPayCents: 160000000,
  effectiveHourlyCents: null,
  hoursPerWeek: null,
  fitsDayJob: 'no',
  fullTime: true,
  benefits: null,
  meetingTimes: null,
  termYears: 4,
  termLimitTerms: 2,
  signaturesRequired: null,
  filingFeeCents: null,
  whereToFile: null,
  votesToWin: null,
  votesLow: null,
  votesHigh: null,
  votesEstimated: null,
  nextElection: {
    id: NATION_ELECTION.id,
    electionDate: NATION_ELECTION.electionDate,
    kind: 'general',
    party: null,
  },
  nextVote: null,
  filingOpens: null,
  filingDeadline: null,
  filingStatus: 'dates_not_known',
  nextElectionDetail: NATION_ELECTION,
  upcomingElections: [NATION_ELECTION],
  electoral: {
    electionDate: '2028-11-07',
    totalElectors: 538,
    electoralVotesToWin: 270,
    last: null,
  },
  budget: { cents: null, year: null, meta: null },
  results: [],
  lastResult: null,
  officeholders: [],
  featuredOfficeholder: null,
  featuredHolderSince: null,
  featuredHolderTermEnd: null,
  featuredHolderTermEndedOn: null,
  featuredHolderParty: null,
  candidates: [],
  candidatesCount: 0,
  fieldMeta: {
    payAnnualCents: proof(ELECTORAL_SOURCE, 'The President is paid $400,000 a year.'),
    payAmountCents: proof(ELECTORAL_SOURCE, 'The President is paid $400,000 a year.'),
    payPeriod: proof(ELECTORAL_SOURCE, 'The President is paid $400,000 a year.'),
    termYears: proof(ELECTORAL_SOURCE, 'The President holds office for four years.'),
    partisan: proof(ELECTORAL_SOURCE, 'Candidates are nominated by party.', 'medium'),
  },
};

/** The electoral votes of each state and of the District of Columbia, as the 2020 census set them. */
const STATE_ELECTORS: readonly (readonly [state: string, votes: number])[] = [
  ['AK', 3],
  ['AL', 9],
  ['AR', 6],
  ['AZ', 11],
  ['CA', 54],
  ['CO', 10],
  ['CT', 7],
  ['DC', 3],
  ['DE', 3],
  ['FL', 30],
  ['GA', 16],
  ['HI', 4],
  ['IA', 6],
  ['ID', 4],
  ['IL', 19],
  ['IN', 11],
  ['KS', 6],
  ['KY', 8],
  ['LA', 8],
  ['MA', 11],
  ['MD', 10],
  ['ME', 4],
  ['MI', 15],
  ['MN', 10],
  ['MO', 10],
  ['MS', 6],
  ['MT', 4],
  ['NC', 16],
  ['ND', 3],
  ['NE', 5],
  ['NH', 4],
  ['NJ', 14],
  ['NM', 5],
  ['NV', 6],
  ['NY', 28],
  ['OH', 17],
  ['OK', 7],
  ['OR', 8],
  ['PA', 19],
  ['RI', 4],
  ['SC', 9],
  ['SD', 3],
  ['TN', 11],
  ['TX', 40],
  ['UT', 6],
  ['VA', 13],
  ['VT', 3],
  ['WA', 12],
  ['WI', 10],
  ['WV', 4],
  ['WY', 3],
];

/** The states that choose one elector in each congressional district, and how many districts they have. */
const BY_DISTRICT: Readonly<Record<string, number>> = { ME: 2, NE: 3 };

type Contest = OfficeDetail['electorContests'][number];

const POPULAR_TOTAL = 2000000;

/**
 * One contest of a whole state with made-up candidates and figures; `index` alone decides them. The
 * votes of a state that splits its electors all stand here, as the record of the electors gives them.
 */
function electorContest(
  state: string,
  unit: string,
  electoralVotes: number,
  index: number,
  popular: boolean,
  districts = 0,
): Contest {
  const first = index % 2 === 0;
  const margin = popular ? 1200 + index * 7310 : null;
  const names = popular
    ? ['Avery Fixture-Lindqvist', 'Rowan Fixture-Ames']
    : ['Jordan Fixture-Vale', 'Casey Fixture-Moss'];
  return {
    id: `01890000-0000-7000-8000-${String(700000000000 + index)}`,
    electionDate: '2024-11-05',
    state,
    unit,
    allocation: Object.hasOwn(BY_DISTRICT, state) ? 'district' : 'statewide',
    electoralVotes,
    totalVotes: margin === null ? null : POPULAR_TOTAL,
    marginVotes: margin,
    marginPoints: margin === null ? null : Math.round(margin / 2000) / 10,
    candidates: names.map((name, at) => ({
      name,
      party: popular ? (at === 0 ? 'democratic' : 'republican') : null,
      votes:
        margin === null ? null : (POPULAR_TOTAL + (first === (at === 0) ? margin : -margin)) / 2,
      // One district goes to the other side.
      electoralVotes:
        first === (at === 0) ? electoralVotes + Math.max(0, districts - 1) : Math.min(1, districts),
      winner: first === (at === 0),
    })),
    certified: true,
    ballotAccess: null,
    sourceUrl: 'https://example.test/fixture-electoral-results',
    checkedAt: CHECKED_AT,
    fieldMeta: {},
  };
}

/**
 * Every contest of an election, as sent: by state code, then by unit, a district before the state. No
 * source on file names the winner of a district, so it is sent with no candidates.
 */
function electorContestsOf(popular: boolean): Contest[] {
  return STATE_ELECTORS.flatMap(([state, votes], index) => {
    const districts = BY_DISTRICT[state] ?? 0;
    return [
      ...Array.from({ length: districts }, (_, at) => ({
        ...electorContest(state, `cd:${String(at + 1)}`, 1, 100 + index + at, popular),
        totalVotes: null,
        marginVotes: null,
        marginPoints: null,
        candidates: null,
      })),
      electorContest(state, 'state', votes - districts, index, popular, districts),
    ];
  });
}

export const officePresident: OfficeViewModel = ready(
  depthData({ ...PRESIDENT_OFFICE, electorContests: electorContestsOf(true) }),
);

/** The same places before the vote: how many electors each chooses, and who printed it. */
const NEXT_CONTESTS: readonly Contest[] = electorContestsOf(true).map((contest, index) => ({
  ...contest,
  id: `01890000-0000-7000-8000-${String(710000000000 + index)}`,
  electionDate: '2028-11-07',
  totalVotes: null,
  marginVotes: null,
  marginPoints: null,
  candidates: null,
  certified: false,
  sourceUrl: null,
  checkedAt: null,
  fieldMeta: {
    electoralVotes: proof(ELECTORAL_SOURCE, 'Fixture: the electors of each state.'),
  },
}));

// Both elections are on file: the electors of the one to come, and how each state voted last time.
export const officePresidentNextVote: OfficeViewModel = ready(
  depthData({
    ...PRESIDENT_OFFICE,
    electorContests: [...NEXT_CONTESTS, ...electorContestsOf(true)],
  }),
);

// No state's result is on file.
export const officePresidentStatesNotKnown: OfficeViewModel = ready(depthData(PRESIDENT_OFFICE));

// The Vice President, elected on one ticket with the President; the pay is not known here.
export const officeVicePresident: OfficeViewModel = ready(
  depthData({
    ...PRESIDENT_OFFICE,
    ...PAY_UNKNOWN,
    id: '01890000-0000-7000-8000-000000000195',
    slug: 'fixture-vice-president',
    title: 'Vice President',
    officeTypeId: 'us-vice-president',
    officeTypeName: 'Vice President',
    paySort: { cents: null, basis: null },
    termLimitTerms: null,
    electorContests: electorContestsOf(false),
    fieldMeta: {
      termYears: proof(ELECTORAL_SOURCE, 'The Vice President holds office for four years.'),
      partisan: proof(ELECTORAL_SOURCE, 'Candidates are nominated by party.', 'medium'),
    },
  }),
);

const PRECINCT_PRIMARY: ElectionView = {
  ...ELECTION,
  id: '01890000-0000-7000-8000-000000000196',
  electionDate: '2027-03-16',
  electionDateMeta: proof(FILING_SOURCE, 'The primary election is March 16, 2027.'),
  kind: 'primary',
  party: 'democratic',
};

// Only the party's voters in the precinct elect this seat, on the party's primary ballot.
export const officePrecinctSeat: OfficeViewModel = ready(
  depthData({
    ...OFFICE,
    title: 'Precinct Committee Member, Precinct 4-12',
    officeTypeId: 'party-precinct-committee',
    officeTypeName: 'Precinct Committee Member',
    electorate: 'party',
    partySelection: 'primary_ballot',
    partisan: true,
    district: { ...OFFICE.district, name: 'Precinct 4-12' },
    ...PAY_UNKNOWN,
    payKind: 'none',
    payAnnualCents: 0,
    nextElection: {
      id: PRECINCT_PRIMARY.id,
      electionDate: PRECINCT_PRIMARY.electionDate,
      kind: 'primary',
      party: 'democratic',
    },
    nextVote: null,
    nextElectionDetail: PRECINCT_PRIMARY,
    upcomingElections: [PRECINCT_PRIMARY],
    officeholders: [],
    featuredOfficeholder: null,
    featuredHolderSince: null,
    featuredHolderTermEnd: null,
    featuredHolderTermEndedOn: null,
    featuredHolderParty: null,
    fieldMeta: {
      ...without(OFFICE.fieldMeta, ['payAmountCents', 'payPeriod']),
      payAnnualCents: proof(FILING_SOURCE, 'Precinct committee members serve without pay.'),
      payKind: proof(FILING_SOURCE, 'Precinct committee members serve without pay.'),
      partySelection: proof(
        FILING_SOURCE,
        'Each party elects its precinct committee members at its primary.',
      ),
    },
  }),
);

/** A proof last checked on March 2, longer ago than a value checked daily may be (D-945). */
function staleProof(base: FieldMeta): FieldMeta {
  return proofWith(base, {
    checkedAt: STALE_CHECKED_AT,
    asOf: STALE_CHECKED_AT.slice(0, 10),
    stale: true,
    // How often is said only of a source that is on time.
    cadence: undefined,
  });
}

const DEPTH_BUDGET_META = DEPTH_OFFICE.budget.meta ?? LOW_NO_LINK;

// The pay and the hours past their freshness target; the budget past it and disputed too.
export const officeStaleFacts: OfficeViewModel = ready(
  depthData({
    ...DEPTH_OFFICE,
    budget: {
      ...DEPTH_OFFICE.budget,
      meta: proofWith(staleProof(DEPTH_BUDGET_META), {
        conflict: [
          {
            value: '7900000000',
            sourceUrl: 'https://wrencounty.example/budget-2022-adopted',
            checkedAt: STALE_CHECKED_AT,
          },
        ],
      }),
    },
    fieldMeta: {
      ...DEPTH_OFFICE.fieldMeta,
      payAnnualCents: staleProof(proof(PAY_SOURCE, 'The treasurer is paid $52,900 a year.')),
      payAmountCents: staleProof(proof(PAY_SOURCE, 'The treasurer is paid $52,900 a year.')),
      hoursPerWeek: staleProof(proof(PAY_SOURCE, 'The treasurer works about 20 hours a week.')),
    },
  }),
);

// A long party word and a four-line title, for text at 130%.
export const officeDepthTextScale: OfficeViewModel = ready(
  depthData({
    ...withDepthHolder({
      partyLabel: rosterLabel({
        key: 'working_families_party_of_the_zz_state',
        // The invented party's name as the page words a key with no catalog name (L-party-label).
        name: 'working families party of the zz state',
      }),
      person: { ...CAROL_WYNN, party: 'working_families_party_of_the_zz_state' },
    }),
    title: LONG_TITLE,
  }),
);

// What it takes to win, the positions and campaign links of the listed people, and how to run
// (D-943, D-945, D-948): the office in depth above, with Carol Wynn holding the seat and Luis
// Marrero and Dana Okafor running for it. Every amount, vote, quote, report and page is invented.

const WIN_OFFICE: OfficeDetail = {
  ...DEPTH_OFFICE,
  winPath: fixtureWinPathAllKnown,
  winLine: {
    ...fixtureWinLineMoneyRecord,
    result: {
      kind: 'margin',
      year: 2024,
      marginVotes: 1903,
      marginPoints: 5.5,
      seats: 1,
      certified: true,
    },
  },
};

/** The ready office with the win part and the person row open as given. */
function opened(
  data: OfficeReadyData,
  open: { part?: OfficeOpenState['part']; person?: string },
): OfficeReadyData {
  return {
    ...data,
    win: { ...data.win, openPart: open.part ?? null },
    openPerson: { ...data.openPerson, id: open.person ?? null },
  };
}

export const officeWinAllKnown: OfficeViewModel = ready(depthData(WIN_OFFICE));

export const officeWinSomeUnknown: OfficeViewModel = ready(
  depthData({ ...WIN_OFFICE, winPath: fixtureWinPathSomeUnknown }),
);

export const officeWinSwitchedOff: OfficeViewModel = ready(
  depthData({
    ...WIN_OFFICE,
    winPath: fixtureWinPathSwitchedOff,
    winLine: { ...WIN_OFFICE.winLine, money: null, record: null },
  }),
);

// The filing deadline past its freshness target. A part's WinProof carries no age, so the mark
// comes from the office's own proof of the deadline.
export const officeWinStale: OfficeViewModel = ready(
  depthData({
    ...WIN_OFFICE,
    fieldMeta: {
      ...WIN_OFFICE.fieldMeta,
      filingDeadline: staleProof(proof(FILING_SOURCE, 'Filing closes at 5:00 pm on November 27.')),
    },
  }),
);

type PositionInput = { issueId: string; topicName: string; votes: number; quote: string | null };

const CAROL_ISSUES: readonly PositionInput[] = [
  { issueId: 'property-taxes', topicName: 'Property taxes', votes: 7, quote: null },
  {
    issueId: 'rent-housing',
    topicName: 'Housing costs',
    votes: 3,
    quote: 'Fixture words on keeping assessments fair for renters.',
  },
  { issueId: 'corporate-subsidies', topicName: 'Tax breaks', votes: 2, quote: null },
];
const LUIS_ISSUES: readonly PositionInput[] = [
  {
    issueId: 'property-taxes',
    topicName: 'Property taxes',
    votes: 0,
    quote: 'Fixture words on publishing every assessment online.',
  },
];
const DANA_ISSUES: readonly PositionInput[] = [
  {
    issueId: 'rent-housing',
    topicName: 'Housing costs',
    votes: 0,
    quote: 'Fixture words on tax relief for older homeowners.',
  },
];

/** Each issue's position, written by the model or by the fixed rule. */
function positionsFor(
  slug: string,
  inputs: readonly PositionInput[],
  method: 'model' | 'template',
): PersonPosition[] {
  return inputs.map((input) => {
    const basis = { votes: input.votes, bills: 0, statements: input.quote === null ? 0 : 1 };
    return method === 'model'
      ? fixturePositionModel({
          slug,
          issueId: input.issueId,
          topicName: input.topicName,
          sentence:
            input.votes > 0
              ? `Voted for each of the ${String(input.votes)} fixture resolutions on this issue.`
              : 'Has said the county should publish more of its fixture figures.',
          quote: input.quote,
          basis,
        })
      : fixturePositionTemplate({
          slug,
          issueId: input.issueId,
          topicName: input.topicName,
          quote: input.quote,
          basis,
        });
  });
}

/** The office in full with every listed person's positions written one way. */
function positionsOffice(method: 'model' | 'template'): OfficeDetail {
  return {
    ...WIN_OFFICE,
    officeholders: WIN_OFFICE.officeholders.map((each) => ({
      ...each,
      positions: positionsFor('carol-wynn', CAROL_ISSUES, method),
    })),
    candidates: [
      { ...LUIS_FILED, positions: positionsFor('luis-marrero', LUIS_ISSUES, method) },
      { ...DANA_COMMITTEE, positions: positionsFor('dana-okafor', DANA_ISSUES, method) },
    ],
  };
}

// The holder's row open on her positions.
export const officePositionsModel: OfficeViewModel = ready(
  opened(depthData(positionsOffice('model')), { person: CAROL_WYNN.id }),
);

export const officePositionsTemplate: OfficeViewModel = ready(
  opened(depthData(positionsOffice('template')), { person: CAROL_WYNN.id }),
);

// The run plan's page and two reports due after filing. The API sends no ballot-access steps on
// the office, so the steps stay unsent.
export const officeRunSteps: OfficeViewModel = ready(
  depthData({ ...WIN_OFFICE, financeReports: fixtureFinanceReports }),
);

// No report known after filing: drawn as nothing, never as "none due".
export const officeRunNoObligations: OfficeViewModel = ready(
  depthData({ ...WIN_OFFICE, financeReports: [] }),
);

// Dana Okafor's campaign publishes its site, donation and volunteer pages; Luis Marrero's its site.
export const officeSupportLinks: OfficeViewModel = ready(
  opened(
    depthData({
      ...WIN_OFFICE,
      candidates: [
        { ...LUIS_FILED, campaignLinks: fixtureCampaignLinks('luis-marrero', ['website']) },
        {
          ...DANA_COMMITTEE,
          campaignLinks: fixtureCampaignLinks('dana-okafor', ['website', 'donate', 'volunteer']),
        },
      ],
    }),
    { person: DANA_OKAFOR.id },
  ),
);

// A four-line title and long names in the money and record sentences, for text at 130%.
export const officeWinTextScale: OfficeViewModel = ready(
  opened(
    depthData({
      ...WIN_OFFICE,
      title: LONG_TITLE,
      winPath: {
        ...fixtureWinPathAllKnown,
        money: {
          ...fixtureWinPathAllKnown.money,
          holders: fixtureWinPathAllKnown.money.holders.map((each) => ({
            ...each,
            name: LONG_HOLDER.name,
          })),
        },
        record: { ...fixtureWinPathAllKnown.record, name: LONG_HOLDER.name },
      },
    }),
    { part: 'money' },
  ),
);

/** The phone of the county's elections office, under the deadline's caution. */
export const officeElectionOffice: OfficeViewModel = ready(
  depthData({
    ...DEPTH_OFFICE,
    electionOffice: COUNTY_ELECTIONS,
  }),
);

/** Where the fixtures read a role: the roster, in its own words. */
function role(
  written: string,
  input: Partial<HolderRoleView> & { quote?: string; sourceUrl?: string } = {},
): HolderRoleView {
  const { quote = written, sourceUrl = 'https://wrencounty.example/board/roster', ...rest } = input;
  return {
    role: 'other',
    roleAsWritten: written,
    chosenBy: null,
    since: null,
    until: null,
    pay: null,
    meta: proof(sourceUrl, quote),
    ...rest,
  };
}

const PAST_LISTS = 'https://wrencounty.example/board/history';

/** One past holder of the fixtures. */
function pastHolder(n: number, name: string, input: Partial<PastHolderView> = {}): PastHolderView {
  const from = input.firstListed ?? null;
  const to = input.lastListed ?? '2018';
  return {
    id: `01890000-0000-7000-8000-${String(700 + n).padStart(12, '0')}`,
    name,
    person: null,
    seatLabel: null,
    firstListed: null,
    lastListed: to,
    nextListed: null,
    basis: 'register',
    chosen: null,
    sourceUrl: PAST_LISTS,
    sourceWithheld: false,
    nextSourceUrl: null,
    quote: from === null ? `${name}, until ${to}` : `${name}, ${from} to ${to}`,
    checkedAt: CHECKED_AT,
    ...input,
  };
}

/** An answer with these past holders, of as many as are on file. */
function pastOf(items: PastHolderView[], count = items.length): OfficeDetail['pastHolders'] {
  return { items, count, nextCursor: null };
}

const PAST_TREASURERS = [
  pastHolder(1, 'Ines Moreau', {
    person: { id: '01890000-0000-7000-8000-000000000801', slug: 'ines-moreau' },
    basis: 'seat',
    firstListed: '2015-01-05',
    lastListed: '2018-12-31',
    quote: null,
  }),
  pastHolder(2, 'Marek Lindqvist', { firstListed: '2007', lastListed: '2015' }),
  pastHolder(3, 'Odile Tanaka', { lastListed: '2007', chosen: 'appointed' }),
];

// The roles of the three holders of a board: one, two and three of them, and who held a seat before.
const ROLES_BOARD: Officeholder[] = [
  {
    ...holder(CAROL_WYNN, '2019-01-01'),
    seatLabel: 'Seat 1',
    nameProof: READ_ON_THE_DAY,
    roles: [
      role('Board president', {
        role: 'presiding',
        chosenBy: 'the board',
        since: '2026-01',
        quote: 'Carol Wynn, Seat 1, Board president',
        pay: {
          annualCents: 2_400_000,
          meta: proof(PAY_SOURCE, 'Board president: $24,000 a year'),
        },
      }),
    ],
  },
  {
    ...holder(ADA_FERREIRA, '2021-01-01'),
    seatLabel: 'Seat 2',
    nameProof: READ_ON_THE_DAY,
    roles: [
      role('Vice president', { role: 'deputy', since: '2026', chosenBy: 'the board' }),
      role('Chair of the Budget Committee'),
    ],
  },
  {
    ...holder(BEN_HOLLOWAY, '2023-01-01'),
    seatLabel: 'Seat 3',
    nameProof: READ_ON_THE_DAY,
    roles: [
      role('Majority leader', { role: 'majority_leader' }),
      role('Chair of the Roads Committee'),
      role('Clerk of the Joint Committee on Water, Sewers and the Lower Alder Reservoir'),
    ],
  },
];

const PAST_FIRST = ['Yara', 'Piers', 'Tomas', 'Odile', 'Marek', 'Ines'];
const PAST_LAST = ['Osei', 'Abara', 'Moreau', 'Tanaka', 'Lindqvist', 'Brandt', 'Quist'];
/** Many past holders of a board with seats, the newest first. */
const PAST_BOARD = Array.from({ length: 34 }, (_none, place) => {
  const last = 2022 - place;
  const name = `${PAST_FIRST[place % PAST_FIRST.length] ?? ''} ${PAST_LAST[place % PAST_LAST.length] ?? ''}`;
  return pastHolder(20 + place, name, {
    seatLabel: `Seat ${String((place % 3) + 1)}`,
    firstListed: place % 5 === 3 ? null : String(last - 4),
    lastListed: String(last),
    ...(place % 4 === 0
      ? {
          person: {
            id: `01890000-0000-7000-8000-${String(850 + place).padStart(12, '0')}`,
            slug: `past-${String(place)}`,
          },
        }
      : {}),
  });
});

const entriesOf = (holders: readonly Officeholder[]): OfficeReadyData['officeholders'] =>
  holders.map((each) => ({
    holder: each,
    entry: { person: each.person, href: `/c/${each.person.slug}`, onToggleFollow: null },
  }));

const rolesBoardData: OfficeReadyData = {
  ...withOffice({
    seats: 3,
    bodySize: 3,
    officeholders: ROLES_BOARD,
    pastHolders: pastOf(PAST_BOARD.slice(0, 10), PAST_BOARD.length),
  }),
  officeholders: entriesOf(ROLES_BOARD),
};

/** Holders with one, two and three roles, and more past holders than the first answer brings. */
export const officeRoles: OfficeViewModel = ready({
  ...rolesBoardData,
  pastHolders: { ...firstPastHolders(rolesBoardData.office), onShowMore: noop },
});

/** The first of the roles was read years ago and nobody confirmed it since. */
export const officeRolesStale: OfficeViewModel = (() => {
  const board = ROLES_BOARD.map((each, place) =>
    place > 0
      ? each
      : {
          ...each,
          roles: [
            role('Board president', {
              role: 'presiding',
              meta: {
                ...proof('https://wrencounty.example/board/roster', 'Carol Wynn, Board president'),
                checkedAt: '2023-02-03T15:00:00.000Z',
                asOf: '2023-02-03',
                confidence: 'low' as const,
                stale: true,
              },
            }),
          ],
        },
  );
  return ready({
    ...rolesBoardData,
    office: { ...rolesBoardData.office, officeholders: board },
    officeholders: entriesOf(board),
  });
})();

/** Every past holder on show, after "Show all". */
export const officePastAll: OfficeViewModel = ready({
  ...rolesBoardData,
  office: { ...rolesBoardData.office, pastHolders: pastOf(PAST_BOARD) },
});

/** The rest of the list on its way, and one that did not come. */
export const officePastLoading: OfficeViewModel = ready({
  ...rolesBoardData,
  pastHolders: {
    ...firstPastHolders(rolesBoardData.office),
    onShowMore: noop,
    more: 'loading',
  },
});
export const officePastFailed: OfficeViewModel = ready({
  ...rolesBoardData,
  pastHolders: { ...firstPastHolders(rolesBoardData.office), onShowMore: noop, more: 'failed' },
});

/** One seat: a role no other line has a source beside, and three who held it before. */
export const officePast: OfficeViewModel = (() => {
  const carol: Officeholder = {
    ...CAROL_HOLDER,
    roles: [role('President of the state association of treasurers')],
  };
  return ready({
    ...withOffice({ officeholders: [carol], pastHolders: pastOf(PAST_TREASURERS) }),
    officeholders: entriesOf([carol]),
  });
})();

/** Days taken from the lists of several years, long names, an address kept back and no days at all. */
export const officePastListed: OfficeViewModel = ready(
  withOffice({
    pastHolders: pastOf([
      pastHolder(1, LONG_HOLDER.name, {
        basis: 'list_editions',
        seatLabel: 'At-large seat for the Lower Alder Vale and the Townships north of the River',
        firstListed: '2003',
        lastListed: '2011',
        nextListed: '2013',
        nextSourceUrl: 'https://archive.example.test/list-2013.pdf',
        sourceUrl: 'https://archive.example.test/list-2011.pdf',
      }),
      pastHolder(2, 'Kim Fixture', {
        basis: 'list_editions',
        firstListed: '2001',
        lastListed: '2001',
        nextListed: '2003',
        sourceUrl: null,
        sourceWithheld: true,
        quote: null,
      }),
      pastHolder(3, 'Odile Tanaka', { lastListed: '1999', checkedAt: null, sourceUrl: null }),
    ]),
  }),
);

/** Nobody can be named today, and who held it before is known. */
export const officePastAlone: OfficeViewModel = ready({
  ...withOffice({
    officeholders: [],
    holdersNotKnown: 0,
    incomingWinners: null,
    pastHolders: pastOf(PAST_TREASURERS),
  }),
  officeholders: [],
});
