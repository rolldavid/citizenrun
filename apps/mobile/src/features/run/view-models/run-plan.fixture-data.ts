import { localDateTimeIn } from '@citizenrun/shared';
import type {
  DeclarationDetail,
  ElectionView,
  FieldMeta,
  FilingTrack,
  FormView,
  OfficeDetail,
  OfficeSummary,
  RunPlan,
  RunPlanStep,
} from '@citizenrun/shared';

import { fixtureOfficeSummary, fixtureWinPathNotKnown } from '@/lib/view-models/__fixtures__/civic';

// The run plan's base data: the invented office Fixture County Treasurer of Wren County in the state ZZ,
// a declaration on it and three invented forms. Nothing here is a real place, office, form or person.

const ZONE = 'America/New_York';
const DAY_MS = 86_400_000;

/** The calendar date `dayOffset` days from today in America/New_York, read when this module loads. */
export function fixtureDate(dayOffset: number): string {
  const [year, month, day] = localDateTimeIn(ZONE, new Date()).date.split('-').map(Number);
  const midnight = Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1);
  return new Date(midnight + dayOffset * DAY_MS).toISOString().slice(0, 10);
}

/** An instant at 15:00 UTC on the fixture day `dayOffset`. */
export function fixtureInstant(dayOffset: number): string {
  return `${fixtureDate(dayOffset)}T15:00:00.000Z`;
}

export const FIXTURE_RUN_SOURCE = 'https://elections.example.gov/candidates';
export const FIXTURE_RUN_OFFICE_ID = '01890000-0000-7000-8000-000000000601';
export const FIXTURE_RUN_DECLARATION_ID = '01890000-0000-7000-8000-000000000606';
export const FIXTURE_RUN_ELECTION_ID = '01890000-0000-7000-8000-000000000604';

const JURISDICTION_ID = '01890000-0000-7000-8000-000000000602';
const DISTRICT_ID = '01890000-0000-7000-8000-000000000603';
const TRACK_ID = '01890000-0000-7000-8000-000000000605';

/** When the plan's figures were checked, and when the petition count was last changed. */
export const FIXTURE_RUN_CHECKED_AT = fixtureInstant(-2);

const OPENS_ON = fixtureDate(-10);
const CLOSES_ON = fixtureDate(12);
const PETITION_DUE = fixtureDate(12);
const ELECTION_DATE = fixtureDate(120);
const WHERE_TO_FILE = 'Wren County Board of Elections, 100 Fixture Street';

export function fixtureRunProof(
  quote: string | null,
  confidence: FieldMeta['confidence'] = 'high',
): FieldMeta {
  return {
    sourceUrl: FIXTURE_RUN_SOURCE,
    quote,
    confidence,
    checkedAt: FIXTURE_RUN_CHECKED_AT,
    ruleCitation: null,
    asOf: FIXTURE_RUN_CHECKED_AT.slice(0, 10),
    stale: false,
    secondSourceUrl: null,
    conflict: null,
  };
}

const CLOSES_PROOF = fixtureRunProof('Candidates file by noon on the last day of filing.');
const PETITION_PROOF = fixtureRunProof('Petitions are due on the last day of filing.');

// The invented names the screens draw as data.
const OFFICE_TITLE = 'Fixture County Treasurer';
const DECLARATION_FORM_TITLE = 'Fixture Declaration of Candidacy';
const PETITION_FORM_TITLE = 'Fixture Nominating Petition';
const FINANCE_FORM_TITLE = 'Fixture Campaign Finance Registration';

const RUN_OFFICE_SUMMARY: OfficeSummary = fixtureOfficeSummary({
  id: FIXTURE_RUN_OFFICE_ID,
  slug: 'fixture-county-treasurer',
  title: OFFICE_TITLE,
  jurisdiction: {
    id: JURISDICTION_ID,
    name: 'Wren County',
    kind: 'county',
    state: 'ZZ',
    website: 'https://example.test/wren-county',
    timezone: ZONE,
  },
  district: {
    id: DISTRICT_ID,
    tileId: 1,
    name: 'Wren County',
    level: 'county',
    geometryQuality: 'exact',
  },
  partisan: false,
  filingFeeCents: 2500,
  signaturesRequired: 85,
  votesToWin: 2100,
  votesLow: 1800,
  votesHigh: 2500,
  votesEstimated: false,
  nextElection: {
    id: FIXTURE_RUN_ELECTION_ID,
    electionDate: ELECTION_DATE,
    kind: 'general',
    party: null,
  },
  filingDeadline: { date: CLOSES_ON, time: '12:00', timezone: ZONE },
  filingStatus: 'open',
  fieldMeta: { filingFeeCents: fixtureRunProof(null), filingDeadline: CLOSES_PROOF },
  viewer: {
    following: false,
    bookmarked: false,
    running: true,
    declarationId: FIXTURE_RUN_DECLARATION_ID,
  },
});

export const fixtureRunTrack = {
  id: TRACK_ID,
  track: 'nonpartisan',
  opensOn: OPENS_ON,
  openingBasis: null,
  closesOn: CLOSES_ON,
  closesTime: '12:00',
  timezone: ZONE,
  petitionOpens: null,
  petitionDue: PETITION_DUE,
  feeCents: 2500,
  signatures: 85,
  whereToFile: WHERE_TO_FILE,
  basis: 'scraped',
  sourceUrl: FIXTURE_RUN_SOURCE,
  quote: 'Candidates file by noon on the last day of filing.',
  ruleCitation: null,
  confidence: 'high',
  checkedAt: FIXTURE_RUN_CHECKED_AT,
  fieldMeta: {
    opensOn: fixtureRunProof('Filing opens ten days before.'),
    closesOn: CLOSES_PROOF,
    closesTime: CLOSES_PROOF,
    petitionDue: PETITION_PROOF,
    feeCents: fixtureRunProof('The filing fee is $25.'),
    signatures: fixtureRunProof('A candidate needs 85 signatures.'),
    whereToFile: fixtureRunProof('File with the county board of elections.'),
  },
} satisfies FilingTrack;

export const fixtureRunElection = {
  id: FIXTURE_RUN_ELECTION_ID,
  officeId: FIXTURE_RUN_OFFICE_ID,
  electionDate: ELECTION_DATE,
  electionDateMeta: fixtureRunProof('The general election is held on this day.'),
  kind: 'general',
  party: null,
  turnoutClass: 'standalone_local',
  filingOpens: OPENS_ON,
  filingDeadline: { date: CLOSES_ON, time: '12:00', timezone: ZONE },
  petitionDue: PETITION_DUE,
  deadlineBasis: 'scraped',
  deadlineConflict: null,
  filingStatus: 'open',
  tracks: [fixtureRunTrack],
  candidatesCount: 0,
} satisfies ElectionView;

const ELIGIBILITY_CHECKS = [
  {
    kind: 'min_age',
    value: '18',
    quote: 'A candidate must be at least 18 years old.',
    sourceUrl: FIXTURE_RUN_SOURCE,
    confidence: 'high',
  },
  {
    kind: 'residency',
    value: 'resident of Wren County for one year before filing',
    quote: 'A candidate must have lived in the county for one year before filing.',
    sourceUrl: FIXTURE_RUN_SOURCE,
    confidence: 'medium',
  },
  {
    kind: 'registered_voter',
    value: 'registered in the district',
    quote: null,
    sourceUrl: null,
    confidence: 'low',
  },
] satisfies NonNullable<RunPlan['eligibility']['checks']>;

/** The office as E-OFF-01 answers it, with the proof of its votes to win. */
export const fixtureRunOffice = {
  ...RUN_OFFICE_SUMMARY,
  officeTypeName: 'County Treasurer',
  termYears: 4,
  termLimitTerms: null,
  electorateCount: null,
  seatsKnown: true,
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
  whereToFile: WHERE_TO_FILE,
  partySelection: null,
  eligibility: ELIGIBILITY_CHECKS,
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
  easeInputs: [
    {
      key: 'votes_to_win',
      value: 2100,
      known: true,
      sourceUrl: FIXTURE_RUN_SOURCE,
      checkedAt: FIXTURE_RUN_CHECKED_AT,
      contribution: 0.2,
      note: null,
    },
  ],
  rankInputs: {
    payFactor: null,
    paySort: { cents: null, basis: null },
    relevanceBasis: null,
    confidenceFactor: null,
    turnout: null,
    retentionOnly: null,
  },
  entrenched: null,
  decidedIn: 'general',
  lean: { points: null, basis: null, approximate: false },
  votesBasis: 'results',
  effort: { hours: 120, costCents: 150000, assumptions: [] },
  nextElectionDetail: fixtureRunElection,
  upcomingElections: [fixtureRunElection],
  results: [],
  electorContests: [],
  officeholders: [],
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
  changedAt: FIXTURE_RUN_CHECKED_AT,
  payYears: [],
  pastHolders: { items: [], count: 0, nextCursor: null },
} satisfies OfficeDetail;

function closesDeadline(time: string | null): RunPlanStep['deadline'] {
  return { date: CLOSES_ON, time, timezone: ZONE };
}

function step(
  id: string,
  order: number,
  rest: Partial<Omit<RunPlanStep, 'id' | 'order'>> = {},
): RunPlanStep {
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
    ...rest,
  };
}

/** The generic steps of a nonpartisan office with signatures and a fee. */
export const fixtureRunSteps: readonly RunPlanStep[] = [
  step('check_eligibility', 1, { done: true, doneAt: FIXTURE_RUN_CHECKED_AT }),
  step('collect_signatures', 2, {
    deadline: { date: PETITION_DUE, time: null, timezone: ZONE },
    deadlineSource: { field: 'petition_due', meta: PETITION_PROOF },
    formKinds: ['petition'],
  }),
  step('prepare_declaration', 3, {
    deadline: closesDeadline(null),
    deadlineSource: { field: 'closes_on', meta: CLOSES_PROOF },
    formKinds: ['declaration'],
  }),
  step('pay_filing_fee', 4, {
    deadline: closesDeadline(null),
    deadlineSource: { field: 'closes_on', meta: CLOSES_PROOF },
  }),
  step('file_paperwork', 5, {
    deadline: closesDeadline('12:00'),
    deadlineSource: { field: 'closes_on', meta: CLOSES_PROOF },
  }),
  step('confirm_on_ballot', 6),
];

/** The base declaration and its plan: filing open, closing in 12 days. */
export const fixtureRunDetail = {
  declaration: {
    id: FIXTURE_RUN_DECLARATION_ID,
    office: RUN_OFFICE_SUMMARY,
    electionId: FIXTURE_RUN_ELECTION_ID,
    electionDate: ELECTION_DATE,
    ballotLine: null,
    isPublic: false,
    nameInAlerts: false,
    announcedAt: null,
    hiddenAt: null,
    endedAt: null,
    candidacyId: null,
    createdAt: fixtureInstant(-5),
    stepsDone: 1,
    petition: { collected: 61, updatedAt: FIXTURE_RUN_CHECKED_AT },
    filed: false,
    publicListed: false,
  },
  plan: {
    declarationId: FIXTURE_RUN_DECLARATION_ID,
    generatedAt: FIXTURE_RUN_CHECKED_AT,
    state: 'ZZ',
    ballotLine: null,
    ballotLineOptions: [{ line: null, electionId: FIXTURE_RUN_ELECTION_ID, available: true }],
    election: fixtureRunElection,
    track: fixtureRunTrack,
    incumbentTrack: null,
    phase: 'open',
    eligibility: { checks: ELIGIBILITY_CHECKS, hatchActNotice: false },
    steps: [...fixtureRunSteps],
    governmentEndsOn: { value: null, meta: null },
    whereToFile: {
      value: WHERE_TO_FILE,
      meta: fixtureRunProof('File with the county board of elections.'),
    },
    electionOffice: null,
    fee: { value: 2500, meta: fixtureRunProof('The filing fee is $25.') },
    signatures: {
      required: { value: 85, meta: fixtureRunProof('A candidate needs 85 signatures.') },
      rowsPerSheet: 10,
      sheetsToPrint: 11,
    },
    petition: {
      required: 85,
      collected: 61,
      updatedAt: FIXTURE_RUN_CHECKED_AT,
      due: { date: PETITION_DUE, time: null, timezone: ZONE },
    },
    costToRun: {
      filingFeeCents: 2500,
      effort: { hours: 120, costCents: 150000, assumptions: [] },
      notarizationCents: null,
      requiredAdsCents: null,
      campaignFundsChildcare: null,
    },
    winNumber: {
      votesToWin: 2100,
      votesLow: 1800,
      votesHigh: 2500,
      votesEstimated: false,
      decidedIn: 'general',
    },
    trainingLinks: [],
    deadlineConflict: null,
    lowestConfidence: 'low',
    noticeKey: 'common:confirmBeforeFiling',
    filed: false,
    financeReports: [],
  },
} satisfies DeclarationDetail;

type FormField = NonNullable<FormView['fieldMap']>['fields'][number];

function field(source: FormField['source'], maxLength: number | null = null): FormField {
  const names: Record<FormField['source'], string> = {
    name: 'FixtureName',
    address: 'FixtureAddress',
    office: 'FixtureOffice',
    district: 'FixtureDistrict',
    election_date: 'FixtureElectionDate',
    party: 'FixtureParty',
  };
  return { pdfName: names[source], type: 'text', source, optionValue: null, maxLength, note: null };
}

function form(
  n: number,
  sha: string,
  rest: Pick<FormView, 'kind' | 'title' | 'status' | 'fieldMap' | 'sheetsToPrint'>,
): FormView {
  const url = `https://example.test/forms/${String(n)}.pdf`;
  const sha256 = sha.repeat(64);
  return {
    id: `01890000-0000-7000-8000-00000000061${String(n)}`,
    checkByHand: false,
    sourceUrl: url,
    checkedAt: FIXTURE_RUN_CHECKED_AT,
    preparedOn: fixtureDate(-2),
    sha256,
    file: { key: `civic/forms/${sha256}.pdf`, url },
    ballotLine: null,
    jurisdictionId: JURISDICTION_ID,
    officeTypeId: 'county-treasurer',
    ...rest,
  };
}

/** The declaration (fillable), the petition (fillable, 11 sheets) and the finance registration (link only). */
export const fixtureRunForms: readonly FormView[] = [
  form(1, 'a', {
    kind: 'declaration',
    title: DECLARATION_FORM_TITLE,
    status: 'fillable',
    fieldMap: {
      fields: [
        field('name', 40),
        field('address'),
        field('office'),
        field('district'),
        field('election_date'),
      ],
      neverFill: ['FixtureSignature'],
      flatten: true,
      rowsPerSheet: null,
    },
    sheetsToPrint: null,
  }),
  form(2, 'b', {
    kind: 'petition',
    title: PETITION_FORM_TITLE,
    status: 'fillable',
    fieldMap: {
      fields: [field('name', 40), field('office'), field('district'), field('election_date')],
      neverFill: [],
      flatten: true,
      rowsPerSheet: 10,
    },
    sheetsToPrint: 11,
  }),
  form(3, 'c', {
    kind: 'finance_registration',
    title: FINANCE_FORM_TITLE,
    status: 'link_only',
    fieldMap: null,
    sheetsToPrint: null,
  }),
];
