import type {
  DeclarationView,
  ElectionView,
  ElectorContestView,
  FilingTrack,
  FormView,
  OfficeDetail,
  OfficeSummary,
  PersonSummary,
  PublicDeclarationView,
  ResultView,
  RunPlan,
  RunPlanStep,
} from './civic.ts';
import type { FieldMeta } from './common.ts';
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
const ELECTORAL_OFFICE_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f70';
const ELECTOR_CONTEST_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f71';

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
  seats: 1,
  bodySize: null,
  seatsUpNext: null,
  payAnnualCents: null,
  payKind: null,
  payAmountCents: null,
  payPeriod: null,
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
  votesToWin: null,
  votesLow: null,
  votesHigh: null,
  votesEstimated: null,
  nextElection: null,
  filingDeadline: null,
  filingStatus: 'no_election',
  headlineIssueId: null,
  issues: [],
  featuredOfficeholder: null,
  featuredHolderSince: null,
  featuredHolderTermEnd: null,
  openSeat: null,
  lastResult: null,
  electoral: null,
  fieldMeta: {},
  retiredAt: null,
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
    certified: true,
    sourceUrl: 'https://example.test/fixture-results',
    checkedAt: '2027-01-15T10:00:00.000Z',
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
    certified: true,
    sourceUrl: 'https://example.test/fixture-results',
    checkedAt: '2027-01-15T10:00:00.000Z',
  },
};

export const filingTrackFixture: FilingTrack = {
  id: TRACK_ID,
  track: 'party_primary',
  opensOn: '2027-02-01',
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

export const personSummaryFixture: PersonSummary = {
  id: PERSON_ID,
  slug: 'fixture-person',
  name: 'Fixture Person',
  party: null,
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

/** A single-seat office whose holder took office on 2023-01-02 and whose term ends on 2027-01-04. */
export const officeDetailWithTermEnd: OfficeDetail = {
  ...officeSummaryFixture,
  id: TERM_END_OFFICE_ID,
  slug: 'fixture-county-clerk',
  title: 'Clerk',
  featuredOfficeholder: personSummaryFixture,
  featuredHolderSince: '2023-01-02',
  featuredHolderTermEnd: '2027-01-04',
  officeTypeName: 'County clerk',
  termYears: 4,
  termLimitTerms: null,
  electorateCount: null,
  benefits: null,
  meetingTimes: null,
  payChangeNote: null,
  termPayCents: null,
  effectiveHourlyCents: null,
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
      seatLabel: null,
      since: '2023-01-02',
      termEnd: '2027-01-04',
      fieldMeta: { since: HOLDER_PROOF, termEnd: TERM_END_PROOF },
      seatUpNext: null,
      termLimited: null,
      notRunning: null,
      cashOnHandCents: null,
      cashAsOf: null,
      cashSourceUrl: null,
    },
  ],
  boardControl: null,
  candidates: [],
  candidatesCount: 0,
  declaredRunners: [],
  declaredRunnersCount: 0,
  changedAt: '2027-01-15T10:00:00.000Z',
  fieldMeta: { termYears: SOURCE },
};

/** A judge's retention vote: 61,000 yes and 39,000 no, retained. */
export const resultRetention: ResultView = {
  id: RETENTION_RESULT_ID,
  electionDate: '2026-11-03',
  kind: 'retention',
  party: null,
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

/** A plan with seven steps, an incumbent track, no election scheduled and no training links. */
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
  whereToFile: { value: 'Fixture County Clerk', meta: SOURCE },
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
