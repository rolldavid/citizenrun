// Made-up office and person bodies for the public pages' unit tests: the jurisdiction is a fixture
// in the state ZZ and the users' handles start with `test_`. None of it is real data.
import type {
  FieldMeta,
  OfficeDetail,
  OfficeRef,
  PartyLabel,
  PersonDetail,
  PersonSummary,
  UserSummary,
  WinPath,
} from '@citizenrun/shared';

const OFFICE_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6f60';
const JURISDICTION_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6f61';
const DISTRICT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6f62';
const ELECTION_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6f63';
const PERSON_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6f64';
const USER_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6f65';
const DECLARATION_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6f66';
const CANDIDACY_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6f67';

/** A proof of a fixture value at the given confidence. */
export function fixtureProof(confidence: 'high' | 'medium' | 'low'): FieldMeta {
  return {
    sourceUrl: 'https://www.Example.TEST/fixture-calendar',
    quote: 'Fixture quote.',
    confidence,
    checkedAt: '2027-01-15T10:00:00.000Z',
    ruleCitation: null,
    asOf: '2027-01-15',
    stale: false,
    secondSourceUrl: null,
    conflict: null,
  };
}

const UNKNOWN_PARTY: PartyLabel = {
  kind: 'unknown',
  key: null,
  name: null,
  lines: [],
  sourceUrl: null,
  asOf: null,
  stale: false,
  conflict: false,
};

/** The win path of an office with nothing known. */
const WIN_PATH_NOT_KNOWN: WinPath = {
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

/** The fixture office as a reference. */
export const officeRefFixture: OfficeRef = {
  id: OFFICE_ID,
  slug: 'fixture-county-clerk',
  title: 'County Clerk',
  state: 'ZZ',
  jurisdictionName: 'Fixture County',
  retiredAt: null,
};

/** A person from public records with no party, photo or claim. */
export const personSummaryFixture: PersonSummary = {
  id: PERSON_ID,
  slug: 'fixture-person',
  name: 'Fixture Person',
  party: null,
  partyLabel: UNKNOWN_PARTY,
  photo: null,
  photoCredit: null,
  claimed: false,
  rosterOnly: false,
  retiredAt: null,
  viewer: { following: false },
};

/** A fixture user who declared a run. */
export const userSummaryFixture: UserSummary = {
  id: USER_ID,
  handle: 'test_marker_handle',
  name: 'Marker Name',
  avatar: null,
  claimedPerson: null,
  viewer: { following: false },
};

/**
 * A logged-out office body with nothing known, every user-content key set: one public declaration
 * by `test_marker_handle`.
 */
export const officeDetailFixture: OfficeDetail = {
  id: OFFICE_ID,
  slug: 'fixture-county-clerk',
  title: 'County Clerk',
  officeTypeId: 'county-clerk',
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
  partisan: null,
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
  filingDeadline: null,
  filingStatus: 'dates_not_known',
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
  winLine: {
    result: null,
    turnout: null,
    votes: null,
    ballot: null,
    money: null,
    record: null,
    notKnown: ['result', 'votes', 'ballot', 'money', 'record'],
  },
  retiredAt: null,
  endedOn: null,
  viewer: { following: false, bookmarked: false, running: false, declarationId: null },
  officeTypeName: 'County clerk',
  termYears: null,
  termLimitTerms: null,
  electorateCount: null,
  benefits: null,
  meetingTimes: null,
  payChangeNote: null,
  termPayCents: null,
  effectiveHourlyCents: null,
  bodyPageUrl: null,
  contactUrl: null,
  contactPoints: null,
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
  officeholders: [],
  holdersNotKnown: 0,
  incomingWinners: null,
  raceOutside: {
    status: 'not_known',
    candidates: [],
    support: null,
    oppose: null,
    counted: null, sourceUrl: null,
  },
  boardControl: null,
  candidates: [],
  candidatesCount: 0,
  declaredRunners: [
    {
      id: DECLARATION_ID,
      user: userSummaryFixture,
      office: officeRefFixture,
      declaredAt: '2027-01-20T10:00:00.000Z',
    },
  ],
  declaredRunnersCount: 1,
  financeReports: [],
  ended: null,
  winPath: WIN_PATH_NOT_KNOWN,
  changedAt: '2027-01-15T10:00:00.000Z',
  fieldMeta: {},
};

/** A holder row of the fixture office for the given person. */
export function holderFixture(person: PersonSummary): OfficeDetail['officeholders'][number] {
  return {
    person,
    partyLabel: UNKNOWN_PARTY,
    seatLabel: null,
    since: null,
    until: null,
    termEnd: null,
    termEndedOn: null,
    fieldMeta: {},
    nameProof: null,
    seatUpNext: null,
    termLimited: null,
    notRunning: null,
    cashOnHandCents: null,
    cashAsOf: null,
    cashSourceUrl: null,
    recordPointer: null,
    fundingPointer: null,
    positions: null,
    trackRecord: {
      votes: { status: 'not_known', bodies: [] },
      funding: { status: 'not_known', period: null },
    },
  };
}

/** A candidacy of the given person for the fixture office at the given status. */
export function candidateFixture(
  person: PersonSummary,
  status: OfficeDetail['candidates'][number]['status'],
): OfficeDetail['candidates'][number] {
  return {
    id: CANDIDACY_ID,
    person,
    office: officeRefFixture,
    electionId: ELECTION_ID,
    electionDate: '2027-11-02',
    electionKind: 'general',
    electionParty: null,
    party: null,
    partyLabel: UNKNOWN_PARTY,
    status,
    statusHistory: [{ status, on: '2027-01-12', dayKnown: false, sourceUrl: null }],
    filedOn: null,
    sourceUrl: null,
    campaignLinks: [],
    recordPointer: null,
    fundingPointer: null,
    positions: null,
    trackRecord: {
      votes: { status: 'not_known', bodies: [] },
      funding: { status: 'not_known', period: null },
    },
  };
}

/** A logged-out person body with a claiming user set. */
export const personDetailFixture: PersonDetail = {
  ...personSummaryFixture,
  claimed: true,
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
  fieldMeta: {},
  seats: [],
  candidacies: [],
  campaignLinks: [],
  record: null,
  funding: null,
  positions: null,
  trackRecord: {
    votes: { status: 'not_known', bodies: [] },
    funding: { status: 'not_known', period: null },
  },
  claimedBy: userSummaryFixture,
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
