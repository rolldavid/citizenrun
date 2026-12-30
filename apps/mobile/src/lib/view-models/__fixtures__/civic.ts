import type {
  CampaignLinkView,
  DeclarationDetail,
  FieldMeta,
  FinanceReportView,
  OfficeLastResult,
  OfficeSummary,
  OfficeWinLine,
  PersonPosition,
  PersonSummary,
  WinPath,
  WinRecordTopic,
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
    nobodyElseRan: false,
  },
  '01890000-0000-7000-8000-000000000321': {
    ...RESULT_2024,
    resultId: '01890000-0000-7000-8000-000000000325',
    totalVotes: 1890,
    winnerVotes: 1890,
    marginVotes: null,
    marginPoints: null,
    contested: false,
    nobodyElseRan: true,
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
    partySelection: null,
    seats: 1,
    seatsKnown: true,
    bodySize: null,
    seatsUpNext: null,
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
    nextVote: null,
    filingOpens: null,
    filingDeadline: { date: '2027-03-05', time: null, timezone: 'America/New_York' },
    filingStatus: 'open',
    headlineIssueId: 'property-taxes',
    issues: [{ issueId: 'property-taxes', relevance: 3 }],
    featuredOfficeholder: null,
    featuredHolderSince: null,
    featuredHolderTermEnd: null,
    featuredHolderTermEndedOn: null,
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
    endedOn: null,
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
      electionDate: null,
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
      governmentEndsOn: { value: null, meta: null },
      whereToFile: { value: null, meta: null },
      electionOffice: null,
      fee: { value: null, meta: null },
      signatures: {
        required: { value: null, meta: null },
        rowsPerSheet: null,
        sheetsToPrint: null,
      },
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
    payAnnualCents: fixtureProof(
      'https://example.test/fixture-federal/pay',
      'The President is paid $400,000 a year.',
    ),
  },
});

// The win line, positions and campaign links of invented people (D-943, D-948). Every page is on
// example.test; no real person, campaign, vote or donation page appears here.

const WIN_CHECKED_AT = '2026-11-09T12:00:00.000Z';
const DANA_ID = '01890000-0000-7000-8000-000000000351';

/** The civic clauses of a card line: unopposed in 2024, turnout, votes to win and the ballot. */
export const fixtureWinLineCivic: OfficeWinLine = {
  result: { kind: 'unopposed', year: 2024, nobodyElseRan: true, certified: true },
  turnout: { rateBp: 3100, baseKind: 'registered' },
  votes: { votesToWin: 2100, estimated: true },
  ballot: {
    deadline: { date: '2026-11-27', time: '17:00', timezone: 'America/New_York' },
    feeCents: 5000,
    signatures: 0,
  },
  // Switched off or held: absent, not unknown.
  money: null,
  record: null,
  notKnown: [],
};

const MONEY_CLAUSE: NonNullable<OfficeWinLine['money']> = {
  personId: DANA_ID,
  name: 'Dana Okafor',
  cycle: 2026,
  totalReceiptsCents: 15_200_000,
  largestKind: 'individuals',
  benchmarkCents: 9_800_000,
  proof: { sourceUrl: 'https://example.test/fixture-campaign-finance', checkedAt: WIN_CHECKED_AT },
};

const RECORD_CLAUSE: NonNullable<OfficeWinLine['record']> = {
  personId: DANA_ID,
  name: 'Dana Okafor',
  issueId: 'rent-housing',
  topicName: 'Housing costs',
  listedCount: 7,
  latest: {
    kind: 'vote',
    identifier: 'Fixture Ord. 2026-14',
    option: 'yes',
    date: '2026-01-08',
    itemUrl: 'https://example.test/fixture-roll-call-2026-14',
  },
  proof: { sourceUrl: 'https://example.test/fixture-roll-call-2026-14', checkedAt: WIN_CHECKED_AT },
};

/** The card line with the holder's money and record clauses as the API sends them (D-948). */
export const fixtureWinLineMoneyRecord: OfficeWinLine = {
  ...fixtureWinLineCivic,
  money: MONEY_CLAUSE,
  record: RECORD_CLAUSE,
};

/** Every clause, long names included: wraps to three lines at 360 wide and leaves out the ballot clause last. */
export const fixtureWinLineLong: OfficeWinLine = {
  result: {
    kind: 'margin',
    year: 2024,
    marginVotes: 3402,
    marginPoints: 12.4,
    seats: 1,
    certified: true,
  },
  turnout: { rateBp: 3100, baseKind: 'registered' },
  votes: { votesToWin: 12_100, estimated: false },
  ballot: {
    deadline: { date: '2026-11-27', time: '17:00', timezone: 'America/New_York' },
    feeCents: 125_000,
    signatures: 1500,
  },
  money: {
    ...MONEY_CLAUSE,
    name: 'Carolina Wynn-Abernathy Featherstonehaugh',
    totalReceiptsCents: 115_200_000,
    benchmarkCents: 98_000_000,
  },
  record: {
    ...RECORD_CLAUSE,
    name: 'Carolina Wynn-Abernathy Featherstonehaugh',
    topicName: 'Property taxes and fair assessment',
  },
  notKnown: [],
};

/** The treasurer with the civic clauses of its card line only. */
export const officeSummaryWinLine: OfficeSummary = fixtureOfficeSummary({
  winLine: fixtureWinLineCivic,
});

/** The treasurer with the money and record clauses as well. */
export const officeSummaryWinLineMoneyRecord: OfficeSummary = fixtureOfficeSummary({
  winLine: fixtureWinLineMoneyRecord,
});

/** The treasurer with every clause at its longest. */
export const officeSummaryWinLineLong: OfficeSummary = fixtureOfficeSummary({
  winLine: fixtureWinLineLong,
});

const POSITION_GENERATED_AT = '2026-11-10T08:00:00.000Z';

/** The invented basis of a position: how many votes, bills and statements it rests on. */
export type FixtureBasis = PersonPosition['basis'];

/**
 * A model-written position of `slug`'s person on one issue: one sentence with its cite and the
 * quote it rests on, made by the lowest-cost tier (D-943, D-948).
 */
export function fixturePositionModel(input: {
  slug: string;
  issueId: string;
  topicName: string;
  sentence: string;
  quote: string | null;
  basis: FixtureBasis;
}): PersonPosition {
  const itemUrl = `/c/${input.slug}/record/${input.issueId}?vote=fixture-roll-call`;
  const quoteUrl = `https://example.test/fixture-words/${input.slug}`;
  return {
    issueId: input.issueId,
    topicName: input.topicName,
    method: 'model',
    summary: {
      sentences: [{ text: input.sentence, cites: [{ itemUrl, label: 'Fixture Ord. 2026-14' }] }],
      tier: 3,
      modelTier: 'haiku',
      generatedAt: POSITION_GENERATED_AT,
      quotes: input.quote === null ? [] : [{ quote: input.quote, sourceUrl: quoteUrl }],
    },
    facts: templateFacts(input.slug, input.issueId, input.quote, input.basis),
    basis: input.basis,
    recordHref: `/c/${input.slug}/record/${input.issueId}`,
  };
}

function templateFacts(
  slug: string,
  issueId: string,
  quote: string | null,
  basis: FixtureBasis,
): PersonPosition['facts'] {
  return {
    listedCount: basis.votes + basis.bills,
    latest:
      basis.votes === 0
        ? null
        : {
            kind: 'vote',
            identifier: 'Fixture Ord. 2026-14',
            title: 'A fixture ordinance',
            option: 'yes',
            date: '2026-01-08',
            itemUrl: `/c/${slug}/record/${issueId}?vote=fixture-roll-call`,
          },
    ownWords:
      quote === null
        ? null
        : {
            quote,
            sourceUrl: `https://example.test/fixture-words/${slug}`,
            sourceDomain: 'example.test',
            pageDate: '2026-10-01',
          },
  };
}

/** The same position written from the record by a fixed rule: the facts and no summary. */
export function fixturePositionTemplate(input: {
  slug: string;
  issueId: string;
  topicName: string;
  quote: string | null;
  basis: FixtureBasis;
}): PersonPosition {
  return {
    issueId: input.issueId,
    topicName: input.topicName,
    method: 'template',
    summary: null,
    facts: templateFacts(input.slug, input.issueId, input.quote, input.basis),
    basis: input.basis,
    recordHref: `/c/${input.slug}/record/${input.issueId}`,
  };
}

/** A campaign's own links as a state finance filing lists them, on example.test. */
export function fixtureCampaignLinks(
  slug: string,
  kinds: readonly CampaignLinkView['kind'][],
): CampaignLinkView[] {
  const site = `https://example.test/fixture-campaign/${slug}`;
  const urlOf: Readonly<Record<CampaignLinkView['kind'], string>> = {
    website: site,
    donate: `${site}/donate`,
    volunteer: `${site}/volunteer`,
  };
  return kinds.map((kind) => ({
    kind,
    url: urlOf[kind],
    sourceKind: 'state_finance',
    sourceUrl: `https://example.test/fixture-state-finance/${slug}`,
    reachable: true,
    checkedAt: WIN_CHECKED_AT,
  }));
}

// "What it takes to win" for the County Treasurer of Fixture Wren County, ZZ (D-943, D-948): its
// holder Carol Wynn, every amount, vote and page invented.

const CAROL_ID = '01890000-0000-7000-8000-000000000111';

/** The 2024 general: 34,505 votes of 111,300 registered voters, won by 1,903 votes (5.5 points). */
const WIN_RESULT_2024: OfficeLastResult = {
  resultId: '01890000-0000-7000-8000-000000000131',
  electionDate: '2024-11-05',
  totalVotes: 34505,
  winnerVotes: 18204,
  marginVotes: 1903,
  marginPoints: 5.5,
  contested: true,
  nobodyElseRan: false,
  certified: true,
  sourceUrl: 'https://example.test/fixture-results-2024',
  checkedAt: WIN_CHECKED_AT,
  turnoutRate: 31,
  turnoutBasis: 'registered',
  turnoutDenominator: 111300,
  turnoutAsOf: '2024-10-15',
  turnoutPopulationYear: null,
  turnoutSourceUrl: 'https://example.test/fixture-registration-2024',
  turnoutConflict: null,
};

const MONEY_SOURCE = 'https://example.test/fixture-state-finance/carol-wynn';
const ROLL_CALLS = 'https://wrencounty.example/board/roll-calls';
const MINUTES_SOURCE = 'https://wrencounty.example/board/minutes';
const FINANCE_CALENDAR = 'https://wrencounty.example/elections/finance-calendar';

function winProof(sourceUrl: string): { sourceUrl: string; checkedAt: string } {
  return { sourceUrl, checkedAt: WIN_CHECKED_AT };
}

/** The holder's record on one issue: its newest board vote with the roll call's page. */
function recordTopic(
  issueId: string,
  topicName: string,
  identifier: string,
  listedCount: number,
): WinRecordTopic {
  const url = `${ROLL_CALLS}/${identifier.toLowerCase().replaceAll(' ', '-')}`;
  return {
    issueId,
    topicName,
    stage: 'listed',
    counts: [],
    latest: [
      {
        kind: 'local_vote',
        date: '2026-09-15',
        identifier,
        title: 'A fixture board resolution',
        option: 'yes',
        links: [{ kind: 'roll_call', url, host: 'wrencounty.example' }],
        itemUrl: url,
      },
    ],
    listedCount,
    ownWords: null,
    votesHref: `/c/carol-wynn/record/${issueId}`,
    positionSummary: null,
  };
}

/** Every part known: the 2024 result and turnout, votes to win, her money, her votes, the ballot. */
export const fixtureWinPathAllKnown: WinPath = {
  result: {
    status: 'known',
    general: WIN_RESULT_2024,
    retention: null,
    turnout: {
      ballots: 34505,
      base: 111300,
      baseKind: 'registered',
      rateBp: 3100,
      baseProof: winProof('https://example.test/fixture-registration-2024'),
    },
    conflict: false,
    checkUrl: null,
  },
  votes: {
    status: 'known',
    votesToWin: 2100,
    votesLow: 1050,
    votesHigh: 3150,
    estimated: true,
    basis: 'estimate',
    ease: 64,
    easeConfidence: 'medium',
    decidedIn: 'general',
    openSeat: null,
    electionDate: '2027-04-06',
    electionKind: 'general',
    proof: winProof('https://example.test/fixture-results-2024'),
    checkUrl: null,
  },
  money: {
    status: 'known',
    holders: [
      {
        personId: CAROL_ID,
        name: 'Carol Wynn',
        scope: 'ZZ',
        cycle: 2026,
        through: '2026-09-30',
        coverage: 'covered',
        kinds: {
          totalReceiptsCents: 15_200_000,
          smallDonorsCents: 2_100_000,
          itemisedIndividualsCents: 9_800_000,
          committees: [{ fecKind: 'Q', cents: 1_500_000 }],
          partyCents: 500_000,
          candidateContributionsCents: 0,
          candidateLoansCents: 1_300_000,
          outside: [],
          industries: {
            top: [
              {
                code: 'zz-fixture-real-estate',
                kind: 'industry',
                name: 'Real estate',
                shareBp: 1800,
              },
              {
                code: 'zz-fixture-public-employees',
                kind: 'interest_group',
                name: 'Public employees',
                shareBp: 900,
              },
            ],
            classifiedShareBp: 6200,
            proof: winProof(MONEY_SOURCE),
          },
        },
        cashOnHandCents: 1_250_000,
        cashAsOf: '2026-10-01',
        fundingHref: '/c/carol-wynn/funding',
        proof: winProof(MONEY_SOURCE),
      },
    ],
    benchmark: {
      medianReceiptsCents: 9_800_000,
      medianSpentCents: null,
      spentSample: null,
      sample: 23,
      cycles: [2022, 2018],
      groupLevel: 'state',
      checkedAt: WIN_CHECKED_AT,
    },
    checkUrl: null,
  },
  record: {
    status: 'known',
    personId: CAROL_ID,
    name: 'Carol Wynn',
    topics: [
      recordTopic('property-taxes', 'Property taxes', 'Res. 2026-31', 7),
      recordTopic('rent-housing', 'Housing costs', 'Res. 2026-18', 3),
      recordTopic('corporate-subsidies', 'Tax breaks', 'Res. 2026-07', 2),
    ],
    recordHref: '/c/carol-wynn/record',
    checkUrl: null,
  },
  ballot: {
    status: 'known',
    electionDate: '2027-04-06',
    electionKind: 'general',
    deadline: { date: '2026-11-27', time: '17:00', timezone: 'America/New_York' },
    filingStatus: 'open',
    feeCents: 5000,
    signatures: 25,
    whereToFile: 'File in person at the county clerk.',
    conflict: false,
    proof: winProof('https://wrencounty.example/elections/filing'),
    runPlanHref: '/office/county-treasurer-wren/run',
    obligations: [],
    support: [],
    checkUrl: null,
  },
};

/** Money and record not known, each with the page we look at. */
export const fixtureWinPathSomeUnknown: WinPath = {
  ...fixtureWinPathAllKnown,
  money: {
    status: 'not_known',
    holders: [],
    benchmark: null,
    checkUrl: 'https://example.test/fixture-state-finance/search',
  },
  record: {
    status: 'not_known',
    personId: CAROL_ID,
    name: 'Carol Wynn',
    topics: [],
    recordHref: null,
    checkUrl: MINUTES_SOURCE,
  },
};

/** Money and record switched off or held (D-577): the API sends them not shown. */
export const fixtureWinPathSwitchedOff: WinPath = {
  ...fixtureWinPathAllKnown,
  money: { status: 'not_shown', holders: [], benchmark: null, checkUrl: null },
  record: {
    status: 'not_shown',
    personId: null,
    name: null,
    topics: [],
    recordHref: null,
    checkUrl: null,
  },
};

/** Two reports due after filing, in due order; the first agrees with the agency's calendar. */
export const fixtureFinanceReports: FinanceReportView[] = [
  {
    name: 'Campaign finance report',
    dueOn: '2027-01-31',
    periodStart: '2026-07-01',
    periodEnd: '2026-12-31',
    filedWith: 'local_filing_officer',
    agencyName: 'Fixture Wren County Clerk',
    citation: 'Fixture Code 10-40',
    sourceUrl: FINANCE_CALENDAR,
    quote: 'A semiannual report is due January 31.',
    calendarSourceUrl: `${FINANCE_CALENDAR}-2027`,
    calendarAgrees: true,
    checkedAt: WIN_CHECKED_AT,
    confidence: 'high',
  },
  {
    name: 'Pre-election campaign finance report',
    dueOn: '2027-03-29',
    periodStart: '2027-01-01',
    periodEnd: '2027-03-22',
    filedWith: 'local_filing_officer',
    agencyName: 'Fixture Wren County Clerk',
    citation: 'Fixture Code 10-41',
    sourceUrl: FINANCE_CALENDAR,
    quote: 'A pre-election report is due eight days before the election.',
    calendarSourceUrl: null,
    calendarAgrees: null,
    checkedAt: WIN_CHECKED_AT,
    confidence: 'high',
  },
];
