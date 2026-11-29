import type { ScoringHolder } from './holders.ts';
import type { OfficeScoringInput } from './score-office.ts';
import type { ScoringElection } from './target-election.ts';
import type { TurnoutClass } from './turnout-class.ts';
import type { ScoringResult } from './votes.ts';

// Fixture offices for the hand-worked Ease rows E1 to E11. Every source URL is on example.test.

const CHECKED_AT = '2027-01-04T00:00:00.000Z';

function proof(input: string): { sourceUrl: string; checkedAt: string } {
  return { sourceUrl: `https://example.test/fixture-${input}`, checkedAt: CHECKED_AT };
}

/** The fixture office every row starts from: a single-seat city council of 100,000 people. */
const BASE: OfficeScoringInput = {
  officeTypeId: 'city-council',
  partisan: false,
  placeholder: false,
  seats: 1,
  bodySize: 1,
  seatsUpNext: 1,
  termYears: 4,
  vacantSeatsUpNext: null,
  districtPopulation: 100_000,
  jurisdictionPopulation: null,
  population18: null,
  geometryQuality: 'exact',
  electorateKind: 'public',
  electorateCount: null,
  leanPoints: null,
  leanBasis: null,
  signaturesRequired: null,
  filingFeeCents: null,
  notarizationCents: null,
  requiredAdsCents: null,
  elections: [],
  results: [],
  holders: [],
  zone: 'America/Chicago',
  proofs: {
    signatures: proof('signatures'),
    fee: proof('fee'),
    vacancy: proof('vacancy'),
    lean: proof('lean'),
    population18: { checkedAt: CHECKED_AT },
    deadline: proof('deadline'),
  },
};

/** Local 2027-11-15 in Chicago, the instant of every row that names none. */
const NOW = new Date('2027-11-15T18:00:00.000Z');

function electionG(
  electionDate: string,
  turnoutClass: TurnoutClass,
  filingOpens: string | null,
  filingDeadline: string | null,
): ScoringElection {
  return {
    id: 'g',
    electionDate,
    kind: 'general',
    party: null,
    filingOpens,
    filingDeadline,
    filingDeadlineTime: null,
    turnoutClass,
  };
}

function result(
  electionDate: string,
  turnoutClass: TurnoutClass,
  contested: boolean | null,
  winnerVotes: number | null,
  totalVotes: number | null,
  marginVotes: number | null,
): ScoringResult {
  return {
    id: `fixture-result-${electionDate}`,
    electionDate,
    kind: 'general',
    party: null,
    turnoutClass,
    totalVotes,
    winnerVotes,
    marginVotes,
    contested,
    certified: true,
    sourceUrl: `https://example.test/fixture-result-${electionDate}`,
    checkedAt: CHECKED_AT,
  };
}

function holder(overrides: Partial<ScoringHolder>): ScoringHolder {
  return {
    personId: 'fixture-holder',
    since: null,
    until: null,
    seatUpNext: null,
    termLimited: null,
    notRunning: null,
    cashOnHandCents: null,
    cashAsOf: null,
    cashSourceUrl: null,
    ...overrides,
  };
}

/** Fixture Office E1 (state ZZ): nothing known. */
export const fixtureOfficeE1: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-11-07', 'presidential_general', null, null)],
};
export const fixtureNowE1 = NOW;

/** Fixture Office E2 (state ZZ): an estimate and two uncontested results. */
export const fixtureOfficeE2: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-04-04', 'standalone_local', null, null)],
  results: [
    result('2026-04-07', 'standalone_local', false, null, null, null),
    result('2024-04-02', 'standalone_local', false, null, null, null),
  ],
  population18: 38_200,
};
export const fixtureNowE2 = NOW;

/** Fixture Office E3 (state ZZ): every input known, 20 days to file. */
export const fixtureOfficeE3: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-11-07', 'presidential_general', '2027-11-01', '2027-12-05')],
  results: [
    result('2027-11-02', 'odd_year_general', true, 1_850, 3_700, 296),
    result('2023-11-07', 'odd_year_general', true, 1_700, 3_400, 0),
  ],
  holders: [
    holder({
      termLimited: false,
      notRunning: false,
      cashOnHandCents: 12_500_000,
      cashAsOf: '2027-09-30',
      cashSourceUrl: 'https://example.test/fixture-cash',
      since: '2020-01-06',
    }),
  ],
  vacantSeatsUpNext: 0,
  signaturesRequired: 500,
  filingFeeCents: 150_000,
};
export const fixtureNowE3 = NOW;

/** Fixture Office E4 (state ZZ): a term-limited holder, 9 days to file. */
export const fixtureOfficeE4: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2027-11-02', 'odd_year_general', '2027-06-15', '2027-07-10')],
  results: [
    result('2023-11-07', 'odd_year_general', false, null, null, null),
    result('2019-11-05', 'odd_year_general', true, 192, 500, 200),
  ],
  holders: [
    holder({
      termLimited: true,
      notRunning: false,
      cashOnHandCents: 0,
      cashSourceUrl: 'https://example.test/fixture-cash',
    }),
  ],
  vacantSeatsUpNext: 0,
  signaturesRequired: 0,
  filingFeeCents: 2_500,
};
export const fixtureNowE4 = new Date('2027-07-01T17:00:00.000Z');

/** Fixture Office E5 (state ZZ): filing closed, scored on its coming election. */
export const fixtureOfficeE5: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2027-11-02', 'odd_year_general', '2027-08-02', '2027-08-16')],
  results: [
    result('2023-11-07', 'odd_year_general', false, null, null, null),
    result('2019-11-05', 'odd_year_general', false, null, null, null),
  ],
  holders: [holder({ termLimited: false, notRunning: false })],
  vacantSeatsUpNext: 0,
  filingFeeCents: 5_000,
  population18: 12_000,
};
export const fixtureNowE5 = new Date('2027-10-20T17:00:00.000Z');

/** Fixture Office E6 (state ZZ): a large contested race, 60 days to file. */
export const fixtureOfficeE6: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-11-07', 'presidential_general', '2027-09-01', '2027-11-07')],
  results: [
    result('2024-11-05', 'presidential_general', true, 1_078_000, 4_000_000, 100_000),
    result('2020-11-03', 'presidential_general', true, 1_000_000, 3_800_000, 50_000),
  ],
  holders: [
    holder({
      termLimited: false,
      notRunning: false,
      cashOnHandCents: 800_000_000,
      cashSourceUrl: 'https://example.test/fixture-cash',
    }),
  ],
  vacantSeatsUpNext: 0,
  signaturesRequired: 15_000,
  filingFeeCents: 1_044_000,
};
export const fixtureNowE6 = new Date('2027-09-08T17:00:00.000Z');

const E7_RESULTS = [result('2024-03-05', 'standalone_local', null, 909, null, null)];

/** Fixture Office E7 (state ZZ): 1,000 votes from results, 14 days to file. */
export const fixtureOfficeE7: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-03-07', 'standalone_local', '2027-11-01', '2027-11-29')],
  results: E7_RESULTS,
};
export const fixtureNowE7 = NOW;

/** Fixture Office E8 (state ZZ): as E7 with 29 days to file. */
export const fixtureOfficeE8: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-03-07', 'standalone_local', '2027-11-01', '2027-12-14')],
  results: E7_RESULTS,
};
export const fixtureNowE8 = NOW;

/** Fixture Office E9 (state ZZ): as E7 with 30 days to file. */
export const fixtureOfficeE9: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-03-07', 'standalone_local', '2027-11-01', '2027-12-15')],
  results: E7_RESULTS,
};
export const fixtureNowE9 = NOW;

/** Fixture Office E10 (state ZZ): an estimate with signatures known and the fee not. */
export const fixtureOfficeE10: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-04-04', 'standalone_local', null, null)],
  population18: 75_000,
  signaturesRequired: 250,
};
export const fixtureNowE10 = NOW;

/** Fixture Office E11 (state ZZ): a vacant seat, filing closes today with no closing time. */
export const fixtureOfficeE11: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-04-04', 'standalone_local', '2027-11-01', '2027-11-15')],
  results: [
    result('2024-04-02', 'standalone_local', false, 600, null, null),
    result('2020-04-07', 'standalone_local', false, 580, null, null),
  ],
  vacantSeatsUpNext: 1,
};
export const fixtureNowE11 = NOW;
