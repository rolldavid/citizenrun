import {
  NameProofSchema,
  NOT_KNOWN_TRACK_RECORD,
  OfficeDetailSchema,
  toFieldMeta,
  fieldFamily,
} from '@citizenrun/shared';
import type {
  CandidacyView,
  OfficeDetail,
  OfficeSummary,
  RaceCampaigns,
  PartyLabel,
  PersonPosition,
  PersonSummary,
  TrackRecord,
  UnnamedSeatReason,
  WinMoneyPart,
  WinRecordPart,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  buildOfficeDetail,
  holderNameProof,
  officeholderFieldMeta,
  partyLabelInOffice,
  seatsWithHolderNotKnown,
} from './office-detail.ts';
import type {
  OfficeDetailInput,
  OfficeDetailRow,
  OfficeholderInput,
  OfficeRankRow,
  SeatsNotKnownInput,
} from './office-detail.ts';
import { answeredSeats } from './unnamed-seats.ts';
import type { UnnamedSeats } from './unnamed-seats.ts';
import type { WinPathRow } from './win-path.ts';

type UnnamedSeat = NonNullable<UnnamedSeats>[number];

// Hand-built fixture rows: ids are fixed fixture uuids, every fact a test does not set is null.
const OFFICE_ID = '00000000-0000-7000-8000-000000000001';
const JURISDICTION_ID = '00000000-0000-7000-8000-000000000002';
const DISTRICT_ID = '00000000-0000-7000-8000-000000000003';
const PROOF = {
  source_url: 'https://example.test/fixture-proof',
  quote: 'Fixture quote.',
  confidence: 'medium',
  checked_at: '2027-02-01T08:00:00.000Z',
} as const;
// Four hours after the proof's check: inside every family's target.
const NOW = new Date('2027-02-01T12:00:00.000Z');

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

const DEMOCRATIC: PartyLabel = {
  kind: 'party',
  key: 'democratic',
  name: 'Fixture Democratic Party',
  lines: [],
  sourceUrl: 'https://example.test/fixture-roster',
  asOf: '2027-02-01',
  stale: false,
  conflict: false,
};

/** A fixture person with a party label. */
function person(partyLabel: PartyLabel = UNKNOWN_PARTY): PersonSummary {
  return {
    id: '00000000-0000-7000-8000-000000000004',
    slug: 'fixture-person-1',
    name: 'Fixture Person 1',
    party: partyLabel.key,
    partyLabel,
    photo: null,
    photoCredit: null,
    claimed: false,
    rosterOnly: false,
    retiredAt: null,
    viewer: { following: false },
  };
}

/** One current holder of the office with the given person and no dates. */
function holder(who: PersonSummary): OfficeholderInput {
  return {
    person: who,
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
    roles: [],
  };
}

function summary(overrides: Partial<OfficeSummary> = {}): OfficeSummary {
  return {
    id: OFFICE_ID,
    slug: 'fixture-office-1',
    title: 'Fixture Office 1',
    officeTypeId: 'city-council',
    level: 'local',
    electorate: 'public',
    state: 'ZZ',
    jurisdiction: {
      id: JURISDICTION_ID,
      name: 'Fixture City',
      kind: 'city',
      state: 'ZZ',
      website: null,
      timezone: null,
    },
    district: {
      id: DISTRICT_ID,
      tileId: 1,
      name: 'Fixture District 1',
      level: 'local',
      geometryQuality: 'exact',
    },
    outline: null,
    placeholder: false,
    completeness: null,
    partisan: null,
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
    winLine: {
      result: null,
      turnout: null,
      votes: null,
      ballot: null,
      money: null,
      record: null,
      notKnown: ['result', 'votes', 'ballot'],
    },
    fieldMeta: {},
    retiredAt: null,
    endedOn: null,
    viewer: { following: false, bookmarked: false, running: false, declarationId: null },
    ...overrides,
  };
}

// The summary row's win path columns of an office with no result and no next election, and no
// stored rank columns.
const WIN_ROW: WinPathRow & OfficeRankRow = {
  payFactor: null,
  confidenceFactor: null,
  relevanceBasis: null,
  retentionOnly: null,
  recordActivity: null,
  electionCandidates: [],
  lastResultElectionDate: null,
  lastResultTurnoutCheckedAt: null,
  lastResultConflict: false,
  retentionResultId: null,
  retentionElectionDate: null,
  retentionYesVotes: null,
  retentionNoVotes: null,
  retentionTotalVotes: null,
  retentionCertified: null,
  retentionRetained: null,
  retentionSourceUrl: null,
  retentionCheckedAt: null,
  retentionTurnoutBasis: null,
  retentionTurnoutDenominator: null,
  retentionTurnoutSourceUrl: null,
  retentionTurnoutConflict: null,
  retentionTurnoutCheckedAt: null,
};

const MONEY_NOT_SHOWN: WinMoneyPart = {
  status: 'not_shown',
  holders: [],
  benchmark: null,
  checkUrl: null,
};

const RECORD_NOT_SHOWN: WinRecordPart = {
  status: 'not_shown',
  personId: null,
  name: null,
  topics: [],
  recordHref: null,
  checkUrl: null,
};

function row(overrides: Partial<OfficeDetailRow> = {}): OfficeDetailRow {
  return {
    officeTypeName: 'City council',
    termYears: null,
    termLimitTerms: null,
    electorate: null,
    benefits: null,
    meetingTimes: null,
    payChangeNote: null,
    whereToFile: null,
    bodyPageUrl: null,
    contactUrl: null,
    noDate: null,
    eligibility: null,
    entrenched: null,
    decidedIn: null,
    effort: null,
    easeInputs: null,
    changedAt: '2027-01-01T00:00:00.000Z',
    fieldMeta: {},
    budgetCents: null,
    budgetYear: null,
    jurisdictionFieldMeta: {},
    successor: null,
    lean: null,
    leanBasis: null,
    ...overrides,
  };
}

// The Impact block of an office that is not scored (buildImpactBlock's own cases are in impact-office.test.ts).
const UNSCORED_IMPACT: OfficeDetailInput['impact'] = {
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
};

// The eight stored rows of offices.ease_inputs, in their order (L-ease-inputs).
const EASE_KEYS = [
  'votes_to_win',
  'uncontested',
  'open_seat',
  'margin_pct',
  'incumbent_cash',
  'ballot_cost',
  'deadline_pressure',
  'lean',
] as const;

function input(overrides: Partial<OfficeDetailInput> = {}): OfficeDetailInput {
  return {
    now: NOW,
    summary: summary(),
    row: row(),
    impact: UNSCORED_IMPACT,
    powers: [],
    issueRelevance: [],
    nextElectionDetail: null,
    upcomingElections: [],
    results: [],
    electorContests: [],
    officeholders: [],
    holderParties: [],
    leaving: new Map(),
    holdersNotKnown: 0,
    unnamedSeats: null,
    incomingWinners: null,
    lastBallot: null,
    payYears: [],
    pastHolders: { items: [], count: 0, nextCursor: null },
    candidates: [],
    candidatesCount: 0,
    recordPointers: new Map(),
    positions: new Map(),
    trackRecords: new Map(),
    raceMoney: { outside: NO_RACE, campaigns: NO_RACE_CAMPAIGNS },
    seatCampaigns: { measure: 'raised', races: [] },
    fundingPointer: null,
    declaredRunners: [],
    declaredRunnersCount: 0,
    financeReports: [],
    contactPoints: [],
    electionOffice: null,
    win: { row: WIN_ROW, money: MONEY_NOT_SHOWN, record: RECORD_NOT_SHOWN, today: '2027-02-01' },
    ...overrides,
  };
}

const NO_RACE_CAMPAIGNS: RaceCampaigns = {
  status: 'not_known',
  measure: 'raised',
  campaigns: [],
  unread: 0,
};
const NO_RACE: OfficeDetail['raceOutside'] = {
  status: 'not_known',
  candidates: [],
  support: null,
  oppose: null,
  counted: null,
  sourceUrl: null,
};

describe('buildOfficeDetail', () => {
  it('carries the win path built from its own keys', () => {
    const detail = buildOfficeDetail(
      input({
        summary: summary({ votesToWin: 4523, votesEstimated: false }),
        row: row({ decidedIn: 'primary' }),
      }),
    );
    expect(OfficeDetailSchema.parse(detail).winPath.votes).toMatchObject({
      status: 'known',
      votesToWin: 4523,
      basis: 'results',
      decidedIn: 'primary',
    });
    expect(detail.winPath.result.status).toBe('not_known');
    expect(detail.winPath.ballot.status).toBe('not_known');
    expect(detail.winPath.money).toEqual(MONEY_NOT_SHOWN);
    expect(detail.winPath.record).toEqual(RECORD_NOT_SHOWN);
  });

  it('the result passes the response schema', () => {
    expect(OfficeDetailSchema.safeParse(buildOfficeDetail(input())).success).toBe(true);
  });

  it("the last result's turnout keys reach the page unchanged", () => {
    const lastResult: NonNullable<OfficeSummary['lastResult']> = {
      resultId: '00000000-0000-7000-8000-000000000009',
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
      turnoutRate: null,
      turnoutBasis: 'registered',
      turnoutDenominator: 31000,
      turnoutAsOf: '2024-10-15',
      turnoutPopulationYear: null,
      turnoutSourceUrl: 'https://example.test/fixture-registration',
      turnoutConflict: {
        registered: 32000,
        basis: 'eavs',
        asOf: '2024-10-12',
        sourceUrl: 'https://example.test/fixture-eavs',
      },
    };
    const detail = buildOfficeDetail(input({ summary: summary({ lastResult }) }));
    expect(detail.lastResult).toEqual(lastResult);
    expect(OfficeDetailSchema.parse(detail).lastResult).toEqual(lastResult);
    const adults = {
      ...lastResult,
      turnoutRate: 24.8,
      turnoutBasis: 'adults' as const,
      turnoutDenominator: 50000,
      turnoutAsOf: null,
      turnoutPopulationYear: 2023,
      turnoutSourceUrl: 'https://example.test/fixture-population',
      turnoutConflict: null,
    };
    expect(
      buildOfficeDetail(input({ summary: summary({ lastResult: adults }) })).lastResult,
    ).toEqual(adults);
  });

  it('board control orders the party split by count, then party, the unknown party last', () => {
    const detail = buildOfficeDetail(
      input({
        summary: summary({ seats: 3, bodySize: 7, seatsUpNext: 3, partisan: true }),
        holderParties: [
          'republican',
          null,
          'democratic',
          'green',
          'democratic',
          null,
          'democratic',
        ],
      }),
    );
    expect(detail.boardControl).toEqual({
      seats: 3,
      bodySize: 7,
      seatsUpNext: 3,
      majority: 4,
      partySplit: [
        { party: 'democratic', count: 3 },
        { party: null, count: 2 },
        { party: 'green', count: 1 },
        { party: 'republican', count: 1 },
      ],
    });
  });

  it('board control is null for a single-person office and has no split when nonpartisan', () => {
    expect(buildOfficeDetail(input()).boardControl).toBeNull();
    expect(buildOfficeDetail(input({ summary: summary({ bodySize: 1 }) })).boardControl).toBeNull();
    const nonpartisan = buildOfficeDetail(
      input({
        summary: summary({ seats: 2, bodySize: null, partisan: false }),
        holderParties: ['democratic'],
      }),
    );
    expect(nonpartisan.boardControl).toEqual({
      seats: 2,
      bodySize: null,
      seatsUpNext: null,
      majority: null,
      partySplit: null,
    });
  });

  it('board control states no number of seats that is not known, and still the size of the body', () => {
    const detail = (seatsKnown: boolean, bodySize: number | null) =>
      buildOfficeDetail(
        input({
          summary: summary({ seats: 1, seatsKnown, bodySize, partisan: true }),
          row: row({ fieldMeta: { seats: PROOF } }),
          holderParties: ['green'],
        }),
      );
    expect(detail(true, 5).boardControl).toMatchObject({ seats: 1, bodySize: 5 });
    expect(detail(false, 5).boardControl).toEqual({
      seats: null,
      bodySize: 5,
      seatsUpNext: null,
      majority: 3,
      partySplit: [{ party: 'green', count: 1 }],
    });
    // With no size there is nothing to say of the body.
    expect(detail(false, null).boardControl).toBeNull();
    expect(detail(false, 1).boardControl).toBeNull();
    // A number that says nothing has no proof.
    expect(detail(true, 5).fieldMeta.seats).toBeDefined();
    expect(detail(false, 5).fieldMeta.seats).toBeUndefined();
  });

  it('votesBasis follows votesEstimated, and is null with no votes to win', () => {
    const basis = (votesToWin: number | null, votesEstimated: boolean | null) =>
      buildOfficeDetail(input({ summary: summary({ votesToWin, votesEstimated }) })).votesBasis;
    expect(basis(null, true)).toBeNull();
    expect(basis(1200, null)).toBe('results');
    expect(basis(1200, true)).toBe('estimate');
    expect(basis(1200, false)).toBe('results');
  });

  it('lean is approximate for any basis but precinct, and not with no basis', () => {
    const lean = (leanBasis: OfficeDetailRow['leanBasis']) =>
      buildOfficeDetail(input({ row: row({ lean: 12.5, leanBasis }) })).lean;
    expect(lean('precinct')).toEqual({ points: 12.5, basis: 'precinct', approximate: false });
    expect(lean('county')).toEqual({ points: 12.5, basis: 'county', approximate: true });
    expect(lean(null)).toEqual({ points: 12.5, basis: null, approximate: false });
  });

  it('effort.costCents is the stored dollars value unchanged', () => {
    const assumptions = [
      { key: 'conversations_per_vote', value: 3, unit: 'conversations' },
      { key: 'filing_fee', value: null, unit: 'cents' },
    ] as const;
    const detail = buildOfficeDetail(
      input({ row: row({ effort: { hours: 120, dollars: 254_300, assumptions } }) }),
    );
    expect(detail.effort).toEqual({ hours: 120, costCents: 254_300, assumptions });
    expect(buildOfficeDetail(input()).effort).toBeNull();
  });

  it('term pay and hourly pay come from the annual pay', () => {
    const detail = buildOfficeDetail(
      input({
        summary: summary({ payAnnualCents: 5_294_100, hoursPerWeek: 20 }),
        row: row({ termYears: 4 }),
      }),
    );
    expect(detail.termPayCents).toBe(21_176_400);
    expect(detail.effectiveHourlyCents).toBe(5_090);
  });

  it('stored shapes are camel-cased and a null stays null', () => {
    const detail = buildOfficeDetail(
      input({
        row: row({
          eligibility: [
            {
              kind: 'min_age',
              value: '18',
              quote: 'Fixture quote.',
              source_url: 'https://example.test/fixture-age',
              confidence: 'high',
            },
          ],
          easeInputs: EASE_KEYS.map((key) =>
            key === 'lean'
              ? {
                  key,
                  value: 4,
                  known: true,
                  source_url: 'https://example.test/fixture-lean',
                  checked_at: '2027-01-04T00:00:00.000Z',
                  contribution: 0.2,
                  note: 'lean_approximate',
                }
              : {
                  key,
                  value: null,
                  known: false,
                  source_url: null,
                  checked_at: null,
                  contribution: 0,
                },
          ),
        }),
      }),
    );
    expect(detail.eligibility).toEqual([
      {
        kind: 'min_age',
        value: '18',
        quote: 'Fixture quote.',
        sourceUrl: 'https://example.test/fixture-age',
        confidence: 'high',
      },
    ]);
    expect(detail.easeInputs).toHaveLength(8);
    expect(detail.easeInputs?.at(-1)).toEqual({
      key: 'lean',
      value: 4,
      known: true,
      sourceUrl: 'https://example.test/fixture-lean',
      checkedAt: '2027-01-04T00:00:00.000Z',
      contribution: 0.2,
      note: 'lean_approximate',
    });
    expect(detail.easeInputs?.[0]).toEqual({
      key: 'votes_to_win',
      value: null,
      known: false,
      sourceUrl: null,
      checkedAt: null,
      contribution: 0,
      note: null,
    });
    const empty = buildOfficeDetail(input());
    expect(empty.eligibility).toBeNull();
    expect(empty.easeInputs).toBeNull();
  });

  it('a proof is sent only for a known value, and the budget proof only with a budget', () => {
    const invalid: string[] = [];
    const detail = buildOfficeDetail(
      input({
        summary: summary({ payAnnualCents: 100_000, filingFeeCents: null }),
        row: row({
          fieldMeta: { pay_annual_cents: PROOF, filing_fee_cents: PROOF, term_years: { bad: 1 } },
          termYears: 2,
          budgetCents: null,
          jurisdictionFieldMeta: { budget_cents: PROOF },
        }),
      }),
      (column) => invalid.push(column),
    );
    expect(Object.keys(detail.fieldMeta)).toEqual(['payAnnualCents']);
    expect(detail.budget).toEqual({ cents: null, year: null, meta: null });
    expect(invalid).toEqual(['term_years']);
    const budget = buildOfficeDetail(
      input({
        row: row({
          budgetCents: 9_000_000,
          budgetYear: 2026,
          jurisdictionFieldMeta: { budget_cents: PROOF },
        }),
      }),
    );
    expect(budget.budget.meta).toMatchObject({ confidence: 'medium' });
  });

  it("the pay maximum's proof is in fieldMeta", () => {
    const upTo = {
      payMaxCents: 10_000,
      payMaxPeriod: 'meeting',
      payMaxAnnualCents: 240_000,
    } as const;
    const detail = buildOfficeDetail(
      input({
        summary: summary(upTo),
        row: row({
          fieldMeta: {
            pay_max_cents: PROOF,
            pay_max_period: PROOF,
            pay_max_annual_cents: PROOF,
            pay_annual_cents: PROOF,
          },
        }),
      }),
    );
    expect(OfficeDetailSchema.safeParse(detail).success).toBe(true);
    expect(detail).toMatchObject({ ...upTo, payAnnualCents: null, termPayCents: null });
    const sent = toFieldMeta(PROOF, { family: fieldFamily('offices', 'pay_max_cents'), now: NOW });
    expect(sent).not.toBeNull();
    // A maximum is never pay: the pay proof stays out while pay is not known.
    expect(detail.fieldMeta).toEqual({
      payMaxCents: sent,
      payMaxPeriod: sent,
      payMaxAnnualCents: sent,
    });
    // No maximum, no proof, even when one is stored.
    const none = buildOfficeDetail(
      input({ row: row({ fieldMeta: { pay_max_cents: PROOF, pay_max_period: PROOF } }) }),
    );
    expect(none.fieldMeta).toEqual({});
  });

  it("the pay minimum's proof is in fieldMeta, and the minimum is never pay", () => {
    const atLeast = {
      payMinCents: 3_000_000,
      payMinPeriod: 'year',
      payMinAnnualCents: 3_000_000,
    } as const;
    const fieldMeta = { pay_min_cents: PROOF, pay_annual_cents: PROOF };
    const detail = buildOfficeDetail(
      input({
        summary: summary({ ...atLeast, hoursPerWeek: 20 }),
        row: row({ termYears: 4, fieldMeta }),
      }),
    );
    expect(OfficeDetailSchema.safeParse(detail).success).toBe(true);
    expect(detail).toMatchObject({
      ...atLeast,
      payAnnualCents: null,
      termPayCents: null,
      effectiveHourlyCents: null,
    });
    const sent = toFieldMeta(PROOF, { family: fieldFamily('offices', 'pay_min_cents'), now: NOW });
    expect(sent?.quote).toBe(PROOF.quote);
    expect(detail.fieldMeta).toEqual({ payMinCents: sent });
    expect(buildOfficeDetail(input({ row: row({ fieldMeta }) })).fieldMeta).toEqual({});
  });

  it("a conflict on the maximum's proof reaches fieldMeta", () => {
    // The stored form of the up-to-conflict fixture's proof: a second statute states 7,500 a meeting.
    const stored = {
      source_url: 'https://example.test/fixture-statute',
      quote: 'Fixture statute quote.',
      confidence: 'medium',
      checked_at: '2027-02-01T08:00:00.000Z',
      conflict: [
        {
          value: '7500',
          source_url: 'https://example.test/fixture-agency-table',
          quote: 'Fixture agency quote.',
          checked_at: '2027-01-31T10:00:00.000Z',
        },
      ],
    } as const;
    const detail = buildOfficeDetail(
      input({
        summary: summary({
          payMaxCents: 10_000,
          payMaxPeriod: 'meeting',
          payMaxAnnualCents: 240_000,
        }),
        row: row({ fieldMeta: { pay_max_cents: stored } }),
      }),
    );
    expect(OfficeDetailSchema.safeParse(detail).success).toBe(true);
    expect(detail.fieldMeta.payMaxCents).toMatchObject({
      sourceUrl: 'https://example.test/fixture-statute',
      confidence: 'medium',
      secondSourceUrl: null,
      conflict: [
        {
          value: '7500',
          sourceUrl: 'https://example.test/fixture-agency-table',
          checkedAt: '2027-01-31T10:00:00.000Z',
        },
      ],
    });
    expect(Object.keys(detail.fieldMeta)).toEqual(['payMaxCents']);
  });

  it('each proof carries its as-of date, and stale by its family at the read instant', () => {
    const read = (now: Date) =>
      buildOfficeDetail(
        input({
          now,
          summary: summary({ payAnnualCents: 100_000 }),
          row: row({
            fieldMeta: { pay_annual_cents: PROOF },
            budgetCents: 9_000_000,
            budgetYear: 2026,
            jurisdictionFieldMeta: { budget_cents: PROOF },
          }),
        }),
      );
    const fresh = read(NOW);
    expect(fresh.fieldMeta.payAnnualCents).toMatchObject({ asOf: '2027-02-01', stale: false });
    expect(fresh.budget.meta).toMatchObject({ asOf: '2027-02-01', stale: false });
    // Six days on: pay is an official page (24 hours, and 96 a stored check may lag), a budget is
    // reference (400 days).
    const later = read(new Date('2027-02-07T12:00:00.000Z'));
    expect(later.fieldMeta.payAnnualCents).toMatchObject({ stale: true });
    expect(later.budget.meta).toMatchObject({ stale: false });
  });

  it('a stored score that fails its schema is a server fault', () => {
    expect(() =>
      buildOfficeDetail(
        input({ row: row({ easeInputs: [{ key: 'lean', value: 4, known: true }] }) }),
      ),
    ).toThrow();
    expect(() =>
      buildOfficeDetail(
        input({ row: row({ effort: { hours: 1.5, dollars: 10, assumptions: [] } }) }),
      ),
    ).toThrow();
  });

  it('the Impact block is sent as built', () => {
    const impact: OfficeDetailInput['impact'] = {
      headlineIssue: {
        issueId: 'fixture-issue',
        a: 0.9,
        relevance: 3,
        impact: 72,
        impactLabel: 'high',
        powerId: null,
        powerName: null,
      },
      impactInputs: { ...UNSCORED_IMPACT.impactInputs, scale: 0.8, pivot: 1, termFactor: 1 },
    };
    const detail = buildOfficeDetail(input({ impact }));
    expect(detail.headlineIssue).toEqual(impact.headlineIssue);
    expect(detail.impactInputs).toEqual(impact.impactInputs);
  });

  describe('why the next election has no date', () => {
    const WINDOW = { reason: 'window', from: '01-01', to: '02-29' };
    const LAW = { ...PROOF, rule_citation: 'Fixture Code 1-1' };
    const said = (stored: unknown, over: Partial<OfficeDetailInput> = {}, meta: object = LAW) =>
      buildOfficeDetail(
        input({ row: row({ noDate: stored, fieldMeta: { no_date: meta } }), ...over }),
      );

    it('is sent with its proof', () => {
      const detail = said(WINDOW);
      expect(detail.noDate).toEqual({ ...WINDOW, dates: null, filingWindows: null });
      expect(detail.fieldMeta.noDate).toMatchObject({
        sourceUrl: PROOF.source_url,
        quote: PROOF.quote,
        ruleCitation: 'Fixture Code 1-1',
      });
      expect(() => OfficeDetailSchema.parse(detail)).not.toThrow();
    });

    it('is not sent without a proof, nor when it does not parse', () => {
      expect(buildOfficeDetail(input({ row: row({ noDate: WINDOW }) })).noDate).toBeNull();
      const heard: string[] = [];
      const wrong = input({
        row: row({
          noDate: { reason: 'cancelled', from: null, to: null },
          fieldMeta: { no_date: LAW },
        }),
      });
      const detail = buildOfficeDetail(wrong, (column) => heard.push(column));
      expect(detail.noDate).toBeNull();
      expect(detail.fieldMeta.noDate).toBeUndefined();
      expect(heard).toEqual(['no_date']);
    });

    it('never stands beside an election that is ahead, or for an office that looks for none', () => {
      const ahead = {
        id: '00000000-0000-7000-8000-0000000000e1',
        electionDate: '2027-11-02',
        kind: 'general',
        party: null,
        electionDateMeta: null,
      } as unknown as OfficeDetailInput['upcomingElections'][number];
      for (const over of [
        { upcomingElections: [ahead] },
        { nextElectionDetail: ahead as unknown as OfficeDetailInput['nextElectionDetail'] },
        { summary: summary({ placeholder: true }) },
        { summary: summary({ retiredAt: '2027-01-01T00:00:00.000Z' }) },
        { summary: summary({ endedOn: '2026-12-31' }) },
        { summary: summary({ partySelection: 'caucus' }) },
        { summary: summary({ partySelection: 'party_meeting' }) },
      ]) {
        const detail = said(WINDOW, over);
        expect(detail.noDate).toBeNull();
        expect(detail.fieldMeta.noDate).toBeUndefined();
      }
    });
  });

  it('officeholders carry their proof of since and termEnd as sent', () => {
    const proof = officeholderFieldMeta(
      {
        since: PROOF,
        term_end: { ...PROOF, second_source_url: 'https://example.test/fixture-rule' },
      },
      { since: '2023-01-02', termEnd: '2027-01-04', termEndedOn: null },
      { now: NOW },
    );
    expect(proof.invalid).toEqual([]);
    expect(proof.entries.since).toMatchObject({ asOf: '2027-02-01', secondSourceUrl: null });
    expect(proof.entries.termEnd).toMatchObject({
      secondSourceUrl: 'https://example.test/fixture-rule',
    });
    const officeholders = [
      {
        person: person(),
        seatLabel: null,
        since: '2023-01-02',
        until: null,
        termEnd: '2027-01-04',
        termEndedOn: null,
        fieldMeta: proof.entries,
        nameProof: null,
        seatUpNext: null,
        termLimited: null,
        notRunning: null,
        cashOnHandCents: null,
        cashAsOf: null,
        cashSourceUrl: null,
        roles: [],
      },
    ];
    const detail = buildOfficeDetail(input({ officeholders }));
    expect(OfficeDetailSchema.parse(detail).officeholders).toEqual(
      officeholders.map((item) => ({
        ...item,
        leaving: null,
        partyLabel: UNKNOWN_PARTY,
        recordPointer: null,
        fundingPointer: null,
        positions: null,
        trackRecord: NOT_KNOWN_TRACK_RECORD,
      })),
    );
  });

  it('an officeholder date that is null or unproven has no proof; one that does not parse is named', () => {
    expect(
      officeholderFieldMeta(
        { since: PROOF, term_end: { bad: 1 } },
        { since: null, termEnd: '2027-01-04', termEndedOn: null },
        { now: NOW },
      ),
    ).toEqual({ entries: {}, invalid: ['term_end'] });
    expect(
      officeholderFieldMeta(
        {},
        { since: '2023-01-02', termEnd: null, termEndedOn: null },
        { now: NOW },
      ),
    ).toEqual({ entries: {}, invalid: [] });
  });

  it("a holder's name has its page, day and confidence, and never the stored quote", () => {
    const stored = {
      ...PROOF,
      quote: 'Fixture Holder, 12 Fixture Lane, 555-0100',
      second_source_url: 'https://example.test/fixture-second',
      conflict: [
        {
          value: 'Fixture Rival',
          source_url: 'https://example.test/fixture-other',
          quote: 'Fixture Rival, 14 Fixture Lane',
          checked_at: PROOF.checked_at,
        },
      ],
    };
    const { proof, invalid } = holderNameProof({ person: stored }, { now: NOW });
    expect(invalid).toEqual([]);
    expect(proof).toEqual({
      sourceUrl: PROOF.source_url,
      confidence: PROOF.confidence,
      checkedAt: PROOF.checked_at,
      stale: expect.any(Boolean) as boolean,
      derivedRule: null,
      cadence: null,
      sourceWithheld: false,
      disputed: true,
      statedOn: null,
      statedBy: null,
    });
    const detail = buildOfficeDetail(
      input({ officeholders: [{ ...holder(person()), nameProof: proof }] }),
    );
    expect(detail.officeholders[0]?.nameProof).toEqual(proof);
    expect(JSON.stringify(detail)).not.toContain('Fixture Lane');
    expect(JSON.stringify(detail)).not.toContain('Fixture Rival');
    expect(Object.keys(NameProofSchema.shape)).toEqual([
      'sourceUrl',
      'confidence',
      'checkedAt',
      'stale',
      'derivedRule',
      'sourceWithheld',
      'disputed',
      'cadence',
      'statedOn',
      'statedBy',
    ]);
  });

  it('a name worked out from a result says so', () => {
    const person = {
      ...PROOF,
      confidence: 'low',
      derived: { rule: 'result_winner', inputs: ['fixture|2024'] },
    };
    expect(holderNameProof({ person }, { now: NOW }).proof).toMatchObject({
      derivedRule: 'result_winner',
      disputed: false,
    });
  });

  it("a person's own site is no proof that they hold the office", () => {
    const at = (source_url: string, ownSites: string[]) =>
      holderNameProof({ person: { ...PROOF, source_url } }, { now: NOW, ownSites }).proof;
    const own = ['https://www.fixture-holder.example/'];
    expect(at('https://fixture-holder.example/about', own)).toBeNull();
    expect(at('https://news.fixture-holder.example/2027', own)).toBeNull();
    expect(at('https://alder.example.test/council', own)).not.toBeNull();
    expect(at('https://notfixture-holder.example/about', own)).not.toBeNull();
    // A page below somebody else's host is that page and what is under it, not the host.
    const page = ['https://social.example/fixture-holder'];
    expect(at('https://social.example/fixture-holder/about', page)).toBeNull();
    expect(at('https://social.example/alder-council', page)).not.toBeNull();
    // The site a government gives whoever holds the office is no site of the person's own.
    expect(at('https://holder.alder.gov/', ['https://holder.alder.gov'])).not.toBeNull();
  });

  it("an official site outside .gov proves the name, whoever's website it is said to be", () => {
    const at = (source_url: string, website: string, governmentSites: string[] = []) =>
      holderNameProof(
        { person: { ...PROOF, source_url } },
        { now: NOW, ownSites: [website], governmentSites },
      ).proof;
    // The names of the .us tree a government alone can have, and one anybody can.
    for (const host of ['www.ci.alder.or.us', 'co.alder.or.us', 'leg.state.or.us', 'state.or.us']) {
      expect(at(`https://${host}/council`, `https://${host}/`), host).not.toBeNull();
    }
    for (const host of ['holder.alder.or.us', 'ci-holder.us', 'state.or.us.example']) {
      expect(at(`https://${host}/about`, `https://${host}/`), host).toBeNull();
    }
    // The site on file for the office's own government, or a page below it.
    const page = 'https://www.city-of-alder.example/council/holder';
    expect(at(page, page)).toBeNull();
    expect(at(page, page, ['https://city-of-alder.example/'])).not.toBeNull();
    expect(at(page, page, ['https://city-of-alder.example/council'])).not.toBeNull();
    // A government's page on a shared host makes nobody else's page there official.
    const shared = 'https://social.example/fixture-holder';
    expect(at(shared, shared, ['https://social.example/alder-council'])).toBeNull();
    // Nor does the front of a host that gives anybody a page, but its page on that host does.
    const google = 'https://sites.google.com/view/fixture-holder/about';
    for (const front of [
      'https://sites.google.com/',
      'https://www.google.com',
      'https://sites.google.com/view/',
    ]) {
      expect(at(google, google, [front]), front).toBeNull();
    }
    expect(at(google, google, ['https://sites.google.com/view/fixture-holder'])).not.toBeNull();
    const town = 'https://alder-town.wordpress.com/council';
    expect(at(town, town, ['https://wordpress.com/'])).toBeNull();
    expect(at(town, town, ['https://alder-town.wordpress.com/'])).not.toBeNull();
  });

  it('a name read longer ago than its target is stale, and one with no proof that parses has none', () => {
    const at = (now: string) =>
      holderNameProof(
        { person: { ...PROOF, checked_at: '2027-02-01T10:00:00.000Z' } },
        { now: new Date(now) },
      ).proof?.stale;
    // The target of a day, and the four days a stored check may lag.
    expect(at('2027-02-06T10:00:00.000Z')).toBe(false);
    expect(at('2027-02-06T10:00:01.000Z')).toBe(true);
    expect(holderNameProof({}, { now: NOW })).toEqual({ proof: null, invalid: [] });
    expect(holderNameProof(null, { now: NOW })).toEqual({ proof: null, invalid: [] });
    expect(holderNameProof({ person: { bad: 1 } }, { now: NOW })).toEqual({
      proof: null,
      invalid: ['person'],
    });
  });

  it('an official link is sent with its proof only, and never a contact link for a judge', () => {
    const linked = row({
      bodyPageUrl: 'https://city.example.test/council',
      contactUrl: 'https://city.example.test/contact',
      fieldMeta: { body_page_url: PROOF, contact_url: PROOF },
    });
    const sent = buildOfficeDetail(input({ row: linked }));
    expect(sent).toMatchObject({
      bodyPageUrl: 'https://city.example.test/council',
      contactUrl: 'https://city.example.test/contact',
      fieldMeta: {
        bodyPageUrl: { sourceUrl: PROOF.source_url },
        contactUrl: { sourceUrl: PROOF.source_url },
      },
    });

    // No proof, or one that does not parse: no link.
    for (const fieldMeta of [{}, { body_page_url: { bad: 1 }, contact_url: { bad: 1 } }]) {
      const unproven = buildOfficeDetail(input({ row: { ...linked, fieldMeta } }));
      expect(unproven).toMatchObject({ bodyPageUrl: null, contactUrl: null });
    }
    // An address that is not a safe link is not one.
    const unsafe = buildOfficeDetail(
      input({ row: { ...linked, contactUrl: 'https://clerk@city.example.test/contact' } }),
    );
    expect(unsafe.contactUrl).toBeNull();

    const judge = buildOfficeDetail(
      input({ row: linked, summary: summary({ officeTypeId: 'trial-judge' }) }),
    );
    expect(judge.bodyPageUrl).toBe('https://city.example.test/council');
    expect(judge.contactUrl).toBeNull();
    expect(judge.fieldMeta.contactUrl).toBeUndefined();
  });

  it('carries the contact points as they were read, and tells none from withheld', () => {
    const contactPoints: OfficeDetailInput['contactPoints'] = [
      {
        ownerKind: 'unit',
        kind: 'phone',
        value: '(336) 555-2368',
        desk: 'main_office',
        alsoElections: false,
        sourceUrl: 'https://city.example.test/contact',
        checkedOn: '2027-01-10',
      },
    ];
    expect(buildOfficeDetail(input({ contactPoints })).contactPoints).toEqual(contactPoints);
    expect(buildOfficeDetail(input({ contactPoints: [] })).contactPoints).toEqual([]);
    expect(buildOfficeDetail(input({ contactPoints: null })).contactPoints).toBeNull();
  });

  it("the state's own page on where to vote is sent, and none for the nation", () => {
    const pageOf = (state: string): string | null =>
      buildOfficeDetail(input({ summary: { ...summary(), state } })).voterInfoUrl;
    expect(pageOf('OH')).toBe('https://www.ohiosos.gov/elections');
    expect(pageOf('US')).toBeNull();
    // The page of Texas does not tell of a city's own vote.
    expect(pageOf('TX')).toBeNull();
  });

  it('later keys have their empty forms', () => {
    const detail = buildOfficeDetail(input());
    expect(detail.declaredRunners).toEqual([]);
    expect(detail.declaredRunnersCount).toBe(0);
    expect(detail.viewer.running).toBe(false);
    expect(detail.electorContests).toEqual([]);
    expect(detail.electoral).toBeNull();
  });

  it("a national office's electoral summary and elector contests are sent as loaded", () => {
    const electoral: OfficeSummary['electoral'] = {
      electionDate: '2028-11-07',
      totalElectors: 538,
      electoralVotesToWin: 270,
      last: null,
    };
    const contest: OfficeDetailInput['electorContests'][number] = {
      id: '00000000-0000-7000-8000-000000000010',
      electionDate: '2028-11-07',
      state: 'ZZ',
      unit: 'state',
      allocation: 'statewide',
      electoralVotes: 10,
      totalVotes: null,
      marginVotes: null,
      marginPoints: null,
      candidates: null,
      certified: false,
      ballotAccess: null,
      sourceUrl: null,
      checkedAt: null,
      fieldMeta: {},
    };
    const detail = buildOfficeDetail(
      input({
        summary: summary({ officeTypeId: 'us-president', level: 'federal', electoral }),
        electorContests: [contest],
      }),
    );
    expect(OfficeDetailSchema.safeParse(detail).success).toBe(true);
    expect(detail.electoral).toEqual(electoral);
    expect(detail.electorContests).toEqual([contest]);
  });
});

describe('party labels in the office context', () => {
  const CHARTER = {
    source_url: 'https://example.test/fixture-charter',
    quote: 'Fixture charter quote.',
    confidence: 'high',
    checked_at: '2027-01-31T20:00:00.000Z',
  } as const;
  const charterMeta = toFieldMeta(CHARTER, {
    family: fieldFamily('offices', 'partisan'),
    now: NOW,
  });

  it('a nonpartisan office makes every holder nonpartisan with the proof of partisan', () => {
    const detail = buildOfficeDetail(
      input({
        summary: summary({ partisan: false }),
        row: row({ fieldMeta: { partisan: CHARTER } }),
        officeholders: [holder(person(DEMOCRATIC))],
      }),
    );
    expect(OfficeDetailSchema.parse(detail).officeholders[0]?.partyLabel).toEqual({
      kind: 'nonpartisan',
      key: null,
      name: null,
      lines: [],
      sourceUrl: 'https://example.test/fixture-charter',
      asOf: '2027-01-31',
      stale: false,
      conflict: false,
    });
    // The person keeps their own party (R2).
    expect(detail.officeholders[0]?.person.partyLabel).toEqual(DEMOCRATIC);
  });

  it("a partisan office, or one whose partisan is not known, keeps the holder's own label", () => {
    for (const partisan of [true, null]) {
      const detail = buildOfficeDetail(
        input({ summary: summary({ partisan }), officeholders: [holder(person(DEMOCRATIC))] }),
      );
      expect(detail.officeholders[0]?.partyLabel).toEqual(DEMOCRATIC);
    }
  });

  it('featuredHolderParty follows the featured holder', () => {
    for (const [partisan, meta] of [
      [false, charterMeta],
      [true, null],
    ] as const) {
      const featured = person(DEMOCRATIC);
      const featuredHolderParty = partyLabelInOffice(
        featured.partyLabel,
        { partisan, partisanMeta: meta },
        NOW,
      );
      const detail = buildOfficeDetail(
        input({
          summary: summary({ partisan, featuredOfficeholder: featured, featuredHolderParty }),
          row: row({ fieldMeta: { partisan: CHARTER } }),
          officeholders: [holder(featured)],
        }),
      );
      expect(detail.featuredHolderParty).toEqual(detail.officeholders[0]?.partyLabel);
      expect(detail.featuredHolderParty?.kind).toBe(partisan ? 'party' : 'nonpartisan');
    }
  });

  it('a nonpartisan office with no proof of partisan has a label with no source', () => {
    expect(partyLabelInOffice(DEMOCRATIC, { partisan: false, partisanMeta: null }, NOW)).toEqual({
      ...UNKNOWN_PARTY,
      kind: 'nonpartisan',
    });
  });
});

describe('buildOfficeDetail funding pointer', () => {
  it('every officeholder carries the one pointer it is given', () => {
    const detail = buildOfficeDetail(
      input({
        officeholders: [holder(person(DEMOCRATIC)), holder(person())],
        fundingPointer: { cycle: 2026 },
      }),
    );
    expect(OfficeDetailSchema.safeParse(detail).success).toBe(true);
    expect(detail.officeholders.map((h) => h.fundingPointer)).toEqual([
      { cycle: 2026 },
      { cycle: 2026 },
    ]);
    expect(
      buildOfficeDetail(input({ officeholders: [holder(person())] })).officeholders[0]
        ?.fundingPointer,
    ).toBeNull();
  });
});

describe('buildOfficeDetail record pointer', () => {
  it('each officeholder carries its own pointer, and a person with none gets null', () => {
    const counted = person(DEMOCRATIC);
    const uncounted = { ...person(), id: '00000000-0000-7000-8000-000000000005' };
    const detail = buildOfficeDetail(
      input({
        officeholders: [holder(counted), holder(uncounted)],
        recordPointers: new Map([[counted.id, { countedVotes: 6, issuesCounted: null }]]),
      }),
    );
    expect(OfficeDetailSchema.safeParse(detail).success).toBe(true);
    expect(detail.officeholders.map((h) => h.recordPointer)).toEqual([
      { countedVotes: 6, issuesCounted: null },
      null,
    ]);
  });
});

/** One filed candidacy of the person for the office. */
function candidacy(who: PersonSummary): CandidacyView {
  return {
    id: `${who.id.slice(0, -1)}9`,
    person: who,
    office: {
      id: OFFICE_ID,
      slug: 'fixture-office-1',
      title: 'Fixture Office 1',
      state: 'ZZ',
      jurisdictionName: 'Fixture City',
      retiredAt: null,
    },
    electionId: '00000000-0000-7000-8000-000000000016',
    electionDate: '2027-11-02',
    electionKind: 'general',
    electionParty: null,
    party: null,
    partyLabel: who.partyLabel,
    status: 'filed',
    statusHistory: [],
    filedOn: '2027-02-01',
    sourceUrl: 'https://example.test/fixture-filings',
    campaignLinks: [],
  };
}

/** A template entry of the person on one fixture issue. */
function position(who: PersonSummary, issueId: string): PersonPosition {
  return {
    issueId,
    topicName: 'Fixture topic',
    method: 'template',
    summary: null,
    facts: { listedCount: 0, latest: null, ownWords: null },
    basis: { votes: 0, bills: 0, statements: 0 },
    recordHref: `/c/${who.slug}/record/${issueId}`,
  };
}

describe('buildOfficeDetail positions', () => {
  it('every holder and candidate carries positions from one read', () => {
    const holderPerson = person(DEMOCRATIC);
    const challenger = { ...person(), id: '00000000-0000-7000-8000-000000000006' };
    const hidden = { ...person(), id: '00000000-0000-7000-8000-000000000007' };
    const unread = { ...person(), id: '00000000-0000-7000-8000-000000000008' };
    const positions = new Map<string, PersonPosition[] | null>([
      [holderPerson.id, [position(holderPerson, 'rent-housing')]],
      [challenger.id, []],
      [hidden.id, null],
    ]);
    const detail = buildOfficeDetail(
      input({
        officeholders: [holder(holderPerson), holder(hidden)],
        candidates: [candidacy(challenger), candidacy(unread)],
        candidatesCount: 2,
        positions,
      }),
    );
    expect(OfficeDetailSchema.parse(detail)).toEqual(detail);
    expect(detail.officeholders.map((h) => h.positions)).toEqual([
      [position(holderPerson, 'rent-housing')],
      null,
    ]);
    // A person the read left out gets null, never an invented entry.
    expect(detail.candidates.map((c) => c.positions)).toEqual([[], null]);
  });
});

describe('buildOfficeDetail track record', () => {
  it('every holder and candidate has one, and a person the read left out reads not known', () => {
    const former = person(DEMOCRATIC);
    const rival = { ...person(), id: '00000000-0000-7000-8000-000000000006' };
    const known: TrackRecord = {
      votes: {
        status: 'known',
        bodies: [
          {
            bodyKey: 'zz-senate',
            name: 'Fixture State Senate',
            relation: 'prior_office',
            years: { from: 2019, to: 2022 },
            votesCast: 812,
            incomplete: false,
          },
        ],
      },
      funding: { status: 'not_known', period: null },
    };
    const detail = buildOfficeDetail(
      input({
        officeholders: [holder(rival)],
        candidates: [candidacy(former), candidacy(rival)],
        candidatesCount: 2,
        trackRecords: new Map([[former.id, known]]),
      }),
    );
    expect(OfficeDetailSchema.parse(detail)).toEqual(detail);
    expect(detail.officeholders.map((h) => h.trackRecord)).toEqual([NOT_KNOWN_TRACK_RECORD]);
    expect(detail.candidates.map((c) => c.trackRecord)).toEqual([known, NOT_KNOWN_TRACK_RECORD]);
  });
});

describe('buildOfficeDetail rank inputs', () => {
  const TURNOUT_PROOF = 'https://example.test/fixture-turnout';
  /** The ten stored rows with the turnout row as given and every other row unknown. */
  function easeWithTurnout(turnout: Record<string, unknown>): unknown[] {
    return [
      'votes_to_win',
      'uncontested',
      'open_seat',
      'margin_pct',
      'incumbent_cash',
      'cash_advantage',
      'ballot_cost',
      'deadline_pressure',
      'lean',
      'turnout',
    ].map((key) =>
      key === 'turnout'
        ? { key, ...turnout }
        : { key, value: null, known: false, source_url: null, checked_at: null, contribution: 0 },
    );
  }
  const power = (
    powerId: string,
    issueIds: string[],
    quote: string | null,
    confidence: 'high' | 'medium' | 'low',
  ): OfficeDetailInput['powers'][number] => ({
    powerId,
    name: `Fixture power ${powerId}`,
    description: 'Fixture description.',
    relevance: 3,
    quote,
    sourceUrl: null,
    sourceWithheld: false,
    confidence,
    checkedAt: null,
    issueIds,
  });
  const issue = (issueId: string, relevance: 0 | 1 | 2 | 3) => ({
    issueId,
    starred: false,
    a: 0.7,
    relevance,
  });

  it('rankInputs carries the turnout used and the relevance basis', () => {
    const detail = buildOfficeDetail(
      input({
        summary: summary({ paySort: { cents: 240_000, basis: 'up_to' }, overall: 37 }),
        row: row({
          easeInputs: easeWithTurnout({
            value: 1840,
            known: true,
            source_url: TURNOUT_PROOF,
            checked_at: '2027-01-04T00:00:00.000Z',
            contribution: 0,
            note: 'turnout_registered',
          }),
        }),
        impact: {
          ...UNSCORED_IMPACT,
          impactInputs: {
            ...UNSCORED_IMPACT.impactInputs,
            issues: [
              issue('rent-housing', 3),
              issue('climate', 2),
              issue('transit', 1),
              issue('schools', 0),
            ],
          },
        },
        powers: [
          // A grounded statute quote on rent-housing; climate's power has a low-confidence quote.
          power('zoning', ['rent-housing'], 'Fixture statute quote.', 'high'),
          power('energy', ['climate'], 'Fixture statute quote.', 'low'),
          power('roads', ['transit'], null, 'medium'),
        ],
        win: {
          row: {
            ...WIN_ROW,
            payFactor: 0.8070641348872903,
            confidenceFactor: 1,
            relevanceBasis: 'quoted',
            retentionOnly: false,
            recordActivity: 6,
          },
          money: MONEY_NOT_SHOWN,
          record: RECORD_NOT_SHOWN,
          today: '2027-02-01',
        },
      }),
    );
    expect(OfficeDetailSchema.parse(detail)).toEqual(detail);
    expect(detail.overall).toBe(37);
    expect(detail.rankInputs).toEqual({
      payFactor: 0.8070641348872903,
      paySort: { cents: 240_000, basis: 'up_to' },
      relevanceBasis: 'quoted',
      confidenceFactor: 1,
      // A whole percent of what is stored: whether that share's sources differ is not known here.
      turnout: { rateBp: 1800, baseKind: 'registered', measured: true },
      retentionOnly: false,
    });
    expect(detail.easeInputs?.find(({ key }) => key === 'turnout')?.value).toBe(1800);
    // Per issue over that issue's powers: the body's record count counts only for an issue it has a power for.
    expect(detail.impactInputs.issues.map((item) => [item.issueId, item.relevanceBasis])).toEqual([
      ['rent-housing', 'quoted'],
      ['climate', 'record_activity'],
      ['transit', 'record_activity'],
      ['schools', 'default'],
    ]);
  });

  it('the turnout row says whether the rate was measured and on which base', () => {
    const turnoutOf = (note: string, value: number) =>
      buildOfficeDetail(
        input({
          row: row({
            easeInputs: easeWithTurnout({
              value,
              known: true,
              source_url: note === 'turnout_table' ? null : TURNOUT_PROOF,
              checked_at: null,
              contribution: 0,
              note,
            }),
          }),
        }),
      ).rankInputs.turnout;
    expect(turnoutOf('turnout_adults', 2600)).toEqual({
      rateBp: 2600,
      baseKind: 'adults',
      measured: true,
    });
    expect(turnoutOf('turnout_table', 1000)).toEqual({
      rateBp: 1000,
      baseKind: 'adults',
      measured: false,
    });
    const unknown = buildOfficeDetail(
      input({
        row: row({
          easeInputs: easeWithTurnout({
            value: null,
            known: false,
            source_url: null,
            checked_at: null,
            contribution: 0,
            note: 'retention_only',
          }),
        }),
        win: {
          row: { ...WIN_ROW, retentionOnly: true },
          money: MONEY_NOT_SHOWN,
          record: RECORD_NOT_SHOWN,
          today: '2027-02-01',
        },
      }),
    );
    expect(unknown.rankInputs.turnout).toBeNull();
    expect(unknown.rankInputs.retentionOnly).toBe(true);
  });

  it('an office not scored again has null rank inputs, never a guess', () => {
    const detail = buildOfficeDetail(input());
    expect(detail.rankInputs).toEqual({
      payFactor: null,
      paySort: { cents: null, basis: null },
      relevanceBasis: null,
      confidenceFactor: null,
      turnout: null,
      retentionOnly: null,
    });
    expect(OfficeDetailSchema.parse(detail)).toEqual(detail);
  });
});

describe('seatsWithHolderNotKnown', () => {
  const BOARD: SeatsNotKnownInput = {
    office: {
      officeTypeId: 'school-board',
      state: 'ZZ',
      seats: 7,
      seatsKnown: true,
      bodySize: 7,
      endedOn: null,
    },
    sharesBody: false,
    vacancies: null,
    holders: 4,
    termLongOver: 0,
  };
  const count = (
    office: Partial<SeatsNotKnownInput['office']>,
    over: Partial<SeatsNotKnownInput> = {},
  ) => seatsWithHolderNotKnown({ ...BOARD, ...over, office: { ...BOARD.office, ...office } });

  it('a seat with an answer is not counted, and one vacancy is counted once', () => {
    const known = (change: Partial<SeatsNotKnownInput>) =>
      seatsWithHolderNotKnown({ ...BOARD, holders: 2, vacancies: 1, ...change });
    expect(known({})).toBe(4);
    expect(known({ answered: { vacant: 1, other: 0 } })).toBe(4);
    expect(known({ answered: { vacant: 2, other: 1 } })).toBe(2);
    expect(known({ answered: { vacant: 0, other: 9 } })).toBe(0);
  });

  it('a counted vacancy and a seat somebody left may be one seat', () => {
    const five = { office: { ...BOARD.office, seats: 5, bodySize: 5 }, holders: 3, vacancies: 1 };
    const known = (change: Partial<SeatsNotKnownInput>) =>
      seatsWithHolderNotKnown({ ...BOARD, ...five, ...change });
    const of = (...reasons: UnnamedSeatReason[]) =>
      answeredSeats(reasons.map((reason) => ({ reason, seats: 1 }) as UnnamedSeat));
    expect(known({ answered: of('moved_to_other_office') })).toBe(1);
    expect(known({ answered: of('vacant', 'moved_to_other_office') })).toBe(0);
    expect(known({ answered: of('held_by_other_office') })).toBe(0);
  });

  it('never says more seats than there are beside the holders and the answers', () => {
    const part = (over: Partial<SeatsNotKnownInput>) =>
      seatsWithHolderNotKnown({ ...BOARD, sharesBody: true, termLongOver: 4, holders: 5, ...over });
    expect(part({})).toBe(2);
    expect(part({ answered: { vacant: 1, other: 0 } })).toBe(1);
    expect(part({ office: { ...BOARD.office, seatsKnown: false } })).toBe(4);
  });

  it('a whole body of known size: seats less holders less known vacancies', () => {
    expect(count({})).toBe(3);
    expect(count({}, { vacancies: 1 })).toBe(2);
    expect(count({}, { vacancies: 0 })).toBe(3);
    expect(count({}, { holders: 7 })).toBe(0);
    expect(count({}, { holders: 0 })).toBe(7);
    // The office states its seats, and no source the size of a body beside them.
    expect(count({ bodySize: null })).toBe(3);
  });

  it('is never below zero', () => {
    expect(count({}, { holders: 9 })).toBe(0);
    expect(count({}, { holders: 6, vacancies: 3 })).toBe(0);
  });

  it('a holder no longer named is counted once, as a seat with nobody listed', () => {
    expect(count({}, { termLongOver: 2 })).toBe(3);
    // One seat with a last holder long gone and a successor who sits.
    expect(count({ seats: 1, bodySize: 1 }, { holders: 1, termLongOver: 1 })).toBe(0);
  });

  it('a size nobody knows counts only the holders no longer named', () => {
    expect(count({ seatsKnown: false, seats: 1, bodySize: null }, { holders: 0 })).toBe(0);
    expect(count({ seatsKnown: false, seats: 1, bodySize: 7 }, { termLongOver: 2 })).toBe(2);
  });

  it('several seats of a body split over several offices are not counted', () => {
    expect(count({ seats: 2, bodySize: 7 }, { holders: 0, termLongOver: 1 })).toBe(1);
    expect(count({ seats: 2, bodySize: 2 }, { holders: 0, sharesBody: true })).toBe(0);
  });

  it('one seat of a divided board is counted by itself, less its holder or a stated vacancy', () => {
    for (const bodySize of [7, null]) {
      const seat = { seats: 1, bodySize };
      const none = { holders: 0, sharesBody: true };
      expect(count(seat, none)).toBe(1);
      expect(count(seat, { ...none, vacancies: 0 })).toBe(1);
      expect(count(seat, { ...none, vacancies: 1 })).toBe(0);
      expect(count(seat, { ...none, holders: 1 })).toBe(0);
      // It is one seat, however many of its last holders are no longer named.
      expect(count(seat, { ...none, termLongOver: 2 })).toBe(1);
      expect(count(seat, { ...none, holders: 1, termLongOver: 1 })).toBe(0);
      expect(count({ ...seat, seatsKnown: false }, none)).toBe(0);
      expect(count({ ...seat, endedOn: '2026-12-31' }, none)).toBe(0);
    }
  });

  it('an office of one person is counted by itself beside others of its type', () => {
    expect(count({ seats: 1, bodySize: 1 }, { holders: 0, sharesBody: true })).toBe(1);
    expect(count({ seats: 1, bodySize: null }, { holders: 0 })).toBe(1);
    expect(count({ seats: 1, bodySize: 1 }, { holders: 0, vacancies: 1 })).toBe(0);
  });

  it('a kind whose size is held, everywhere or in one state, counts only the holders no longer named', () => {
    const board = { ...BOARD, termLongOver: 1 };
    expect(seatsWithHolderNotKnown(board, new Set(['school-board']))).toBe(1);
    expect(seatsWithHolderNotKnown(board, new Set(['school-board:ZZ']))).toBe(1);
    expect(seatsWithHolderNotKnown(board, new Set(['school-board:TX', 'mayor']))).toBe(3);
  });

  it('nothing is looked for once the government has ended', () => {
    expect(count({ endedOn: '2026-12-31' }, { holders: 0, termLongOver: 2 })).toBe(0);
  });
});
