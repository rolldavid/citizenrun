import type {
  DeclarationDetail,
  FieldMeta,
  OfficeLastResult,
  OfficeSummary,
  OfficeWinLine,
  PersonSummary,
  WinPath,
} from '@citizenrun/shared';

// An invented office for the screens that list offices: the County Treasurer of Fixture County in
// the state ZZ. Its figures are the reference card's; nothing here is a real place or office.

const CHECKED_AT = '2026-11-09T12:00:00.000Z';

/** The win line of an office with no facts: every part null and not known (D-943). */
export const fixtureWinLineNotKnown: OfficeWinLine = {
  result: null,
  turnout: null,
  votes: null,
  ballot: null,
  money: null,
  record: null,
  notKnown: ['result', 'votes', 'ballot', 'money', 'record'],
};

/** The win path of an office with nothing known: every part not_known with no page to check (D-943). */
export const fixtureWinPathNotKnown: WinPath = {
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

function fixtureProof(sourceUrl: string, quote: string): FieldMeta {
  return {
    sourceUrl,
    quote,
    confidence: 'medium',
    checkedAt: CHECKED_AT,
    ruleCitation: null,
    asOf: CHECKED_AT.slice(0, 10),
    stale: false,
    secondSourceUrl: null,
    conflict: null,
  };
}

const TREASURER_ID = '01890000-0000-7000-8000-000000000301';

/** The 2024 general of the offices below that have one on record: certified, with its source. */
const RESULT_2024 = {
  electionDate: '2024-11-05',
  certified: true,
  sourceUrl: 'https://example.test/fixture-county/results-2024',
  checkedAt: CHECKED_AT,
  turnoutRate: null,
  turnoutBasis: null,
  turnoutDenominator: null,
  turnoutAsOf: null,
  turnoutPopulationYear: null,
  turnoutSourceUrl: null,
  turnoutConflict: null,
} as const;

// The last general of each fixture office, by the office's id, so a list of three shows the three
// cases: the city council seat was won by 530 of 4,150 votes, the school board seat had one
// candidate, and the treasurer, like every other office, has no result on record.
const LAST_RESULTS: Readonly<Record<string, OfficeLastResult>> = {
  '01890000-0000-7000-8000-000000000311': {
    ...RESULT_2024,
    resultId: '01890000-0000-7000-8000-000000000315',
    totalVotes: 4150,
    winnerVotes: 2340,
    marginVotes: 530,
    marginPoints: 12.8,
    contested: true,
  },
  '01890000-0000-7000-8000-000000000321': {
    ...RESULT_2024,
    resultId: '01890000-0000-7000-8000-000000000325',
    totalVotes: 1890,
    winnerVotes: 1890,
    marginVotes: null,
    marginPoints: null,
    contested: false,
  },
};

/**
 * One OfficeSummary with every key of the shape filled; `overrides` replaces whole keys. The last
 * result is the one on record for the office's id, unless `overrides` gives one.
 */
export function fixtureOfficeSummary(overrides: Partial<OfficeSummary> = {}): OfficeSummary {
  return {
    id: TREASURER_ID,
    slug: 'zz-fixture-county-county-treasurer',
    title: 'County Treasurer',
    officeTypeId: 'county-treasurer',
    level: 'county',
    electorate: 'public',
    state: 'ZZ',
    jurisdiction: {
      id: '01890000-0000-7000-8000-000000000302',
      name: 'Fixture County',
      kind: 'county',
      state: 'ZZ',
      website: 'https://example.test/fixture-county',
      timezone: 'America/New_York',
    },
    district: {
      id: '01890000-0000-7000-8000-000000000303',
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
    payAnnualCents: 5290000,
    payKind: 'salary',
    payAmountCents: 5290000,
    payPeriod: 'year',
    payMaxCents: null,
    payMaxPeriod: null,
    payMaxAnnualCents: null,
    paySort: { cents: null, basis: null },
    hoursPerWeek: 20,
    fitsDayJob: null,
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
    votesToWin: null,
    votesLow: null,
    votesHigh: null,
    votesEstimated: null,
    nextElection: {
      id: '01890000-0000-7000-8000-000000000304',
      electionDate: '2027-04-06',
      kind: 'general',
      party: null,
    },
    filingDeadline: { date: '2027-03-05', time: null, timezone: 'America/New_York' },
    filingStatus: 'open',
    headlineIssueId: 'property-taxes',
    issues: [{ issueId: 'property-taxes', relevance: 3 }],
    featuredOfficeholder: null,
    featuredHolderSince: null,
    featuredHolderTermEnd: null,
    featuredHolderParty: null,
    openSeat: null,
    lastResult: LAST_RESULTS[overrides.id ?? TREASURER_ID] ?? null,
    electoral: null,
    winLine: fixtureWinLineNotKnown,
    fieldMeta: {
      payAnnualCents: fixtureProof(
        'https://example.test/fixture-county/budget',
        'The treasurer is paid $52,900 a year.',
      ),
      filingDeadline: fixtureProof(
        'https://example.test/fixture-county/elections',
        'Filing closes on March 5.',
      ),
    },
    retiredAt: null,
    viewer: { following: false, bookmarked: false, running: false, declarationId: null },
    ...overrides,
  };
}

/**
 * E-RUN-01's answer for a new declaration on this office: not public, no ballot line chosen, and a
 * plan with nothing known yet. `declarationId` names the declaration.
 */
export function fixtureDeclarationDetail(
  office: OfficeSummary,
  declarationId = '01890000-0000-7000-8000-000000000391',
): DeclarationDetail {
  const createdAt = '2026-11-15T17:00:00.000Z';
  return {
    declaration: {
      id: declarationId,
      office: { ...office, viewer: { ...office.viewer, running: true, declarationId } },
      electionId: null,
      ballotLine: null,
      isPublic: false,
      nameInAlerts: false,
      announcedAt: null,
      hiddenAt: null,
      endedAt: null,
      candidacyId: null,
      createdAt,
      stepsDone: 0,
      petition: null,
      filed: false,
      publicListed: false,
    },
    plan: {
      declarationId,
      generatedAt: createdAt,
      state: office.state,
      ballotLine: null,
      ballotLineOptions: [],
      election: null,
      track: null,
      incumbentTrack: null,
      phase: office.filingStatus,
      eligibility: { checks: null, hatchActNotice: false },
      steps: [],
      whereToFile: { value: null, meta: null },
      fee: { value: null, meta: null },
      signatures: { required: { value: null, meta: null }, rowsPerSheet: null, sheetsToPrint: null },
      petition: { required: null, collected: null, updatedAt: null, due: null },
      costToRun: {
        filingFeeCents: null,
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
      lowestConfidence: null,
      noticeKey: 'common:confirmBeforeFiling',
      filed: false,
      financeReports: [],
    },
  };
}

// The party cases of a person row (D-944): invented people of the state ZZ, each read from an
// example.test roster.

const ROSTER_SOURCE = 'https://example.test/fixture-county/roster';

type PartyLabelFixture = PersonSummary['partyLabel'];

/** A party label as a roster gives it, with its source and date. */
function partyLabelFixture(overrides: Partial<PartyLabelFixture>): PartyLabelFixture {
  return {
    kind: 'party',
    key: null,
    name: null,
    lines: [],
    sourceUrl: ROSTER_SOURCE,
    asOf: CHECKED_AT.slice(0, 10),
    stale: false,
    conflict: false,
    ...overrides,
  };
}

function personSummaryFixture(
  n: number,
  name: string,
  party: string | null,
  partyLabel: PartyLabelFixture,
): PersonSummary {
  return {
    id: `01890000-0000-7000-8000-${String(360 + n).padStart(12, '0')}`,
    slug: name.toLowerCase().replaceAll(' ', '-'),
    name,
    party,
    partyLabel,
    photo: null,
    photoCredit: null,
    claimed: false,
    rosterOnly: false,
    retiredAt: null,
    viewer: { following: false },
  };
}

/** A holder whose party a roster gives. */
export const personSummaryParty: PersonSummary = personSummaryFixture(
  1,
  'Carol Wynn',
  'democratic',
  partyLabelFixture({ key: 'democratic', name: 'Democratic' }),
);

/** A holder of a seat on a nonpartisan ballot: the label says so whatever the person's party. */
export const personSummaryNonpartisan: PersonSummary = personSummaryFixture(
  2,
  'Ada Ferreira',
  'republican',
  partyLabelFixture({ kind: 'nonpartisan' }),
);

/** A holder of a partisan seat whose party no source gives. */
export const personSummaryPartyUnknown: PersonSummary = personSummaryFixture(
  3,
  'Dana Okafor',
  null,
  partyLabelFixture({ kind: 'unknown', sourceUrl: null, asOf: null }),
);

/** A holder whose party two sources give differently. */
export const personSummaryPartyConflict: PersonSummary = personSummaryFixture(
  4,
  'Ben Holloway',
  'democratic',
  partyLabelFixture({ key: 'democratic', name: 'Democratic', conflict: true }),
);

/** A candidate on two party lines, main line first. */
export const personSummaryFusion: PersonSummary = personSummaryFixture(
  5,
  'Luis Marrero',
  'democratic',
  partyLabelFixture({
    key: 'democratic',
    name: 'Democratic',
    lines: [
      { key: 'democratic', name: 'Democratic' },
      { key: 'working_families', name: 'Working Families' },
    ],
  }),
);

/** A council seat whose pay is known only as the most the law allows: up to $12,000 a year. */
export const officeSummaryPayUpTo: OfficeSummary = fixtureOfficeSummary({
  id: '01890000-0000-7000-8000-000000000331',
  slug: 'zz-fixture-county-county-council-district-2',
  title: 'County Council, District 2',
  officeTypeId: 'county-council',
  partisan: false,
  payAnnualCents: null,
  payKind: null,
  payAmountCents: null,
  payPeriod: null,
  payMaxCents: 1_200_000,
  payMaxPeriod: 'year',
  payMaxAnnualCents: 1_200_000,
  paySort: { cents: 1_200_000, basis: 'up_to' },
  fieldMeta: {
    payMaxCents: fixtureProof(
      'https://example.test/fixture-county/code-council-pay',
      'A council member may be paid up to $12,000 a year.',
    ),
  },
});

/** The President: won by 270 of 538 electoral votes, paid $400,000 a year. */
export const officeSummaryPresident: OfficeSummary = fixtureOfficeSummary({
  id: '01890000-0000-7000-8000-000000000341',
  slug: 'fixture-president',
  title: 'President',
  officeTypeId: 'us-president',
  level: 'federal',
  state: 'US',
  jurisdiction: {
    id: '01890000-0000-7000-8000-000000000343',
    name: 'Fixture Nation',
    kind: 'nation',
    state: 'US',
    website: null,
    timezone: null,
  },
  district: {
    id: '01890000-0000-7000-8000-000000000344',
    tileId: 2,
    name: 'Fixture Nation',
    level: 'federal',
    geometryQuality: 'exact',
  },
  partisan: true,
  payAnnualCents: 40_000_000,
  payKind: 'salary',
  payAmountCents: 40_000_000,
  payPeriod: 'year',
  hoursPerWeek: null,
  fullTime: true,
  filingFeeCents: null,
  votesToWin: null,
  nextElection: {
    id: '01890000-0000-7000-8000-000000000342',
    electionDate: '2028-11-07',
    kind: 'general',
    party: null,
  },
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
    payAnnualCents: fixtureProof(
      'https://example.test/fixture-federal/pay',
      'The President is paid $400,000 a year.',
    ),
  },
});
