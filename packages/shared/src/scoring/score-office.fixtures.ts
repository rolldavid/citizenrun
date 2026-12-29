import type { ScoringHolder } from './holders.ts';
import type { RelevancePower } from './relevance-confidence.ts';
import type { OfficeScoringInput } from './score-office.ts';
import type { ScoringElection } from './target-election.ts';
import type { TurnoutClass } from './turnout-class.ts';
import type { MeasuredTurnout, ScoringResult } from './votes.ts';

// Fixture offices for the hand-worked Ease rows E1 to E11, the measured-turnout rows V16 to V21, the
// retention rows 9 and 10 and the combined-rank rows R1 to R8. Every source URL is on example.test.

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
  seatsKnown: true,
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
  state: 'ZZ',
  votesModels: null,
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
    hadOpponent: contested,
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

/** A measured turnout of `turnoutClass` from a fixture source. */
function measured(
  turnoutClass: TurnoutClass,
  rateBp: number,
  baseKind: 'registered' | 'adults',
): MeasuredTurnout {
  return {
    turnoutClass,
    rateBp,
    baseKind,
    electionDate: '2025-04-01',
    sourceUrl: 'https://example.test/fixture-turnout',
    checkedAt: CHECKED_AT,
  };
}

/** Fixture Office V16 (state ZZ): a measured standalone-local rate over 30,000 registered voters. */
export const fixtureOfficeV16: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-04-04', 'standalone_local', null, null)],
  registeredVoters: 30_000,
  measuredTurnout: measured('standalone_local', 1_840, 'registered'),
};

/** Fixture Office V17 (state ZZ): a registered rate with no registered count falls to the table share. */
export const fixtureOfficeV17: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-04-04', 'standalone_local', null, null)],
  population18: 40_000,
  registeredVoters: null,
  measuredTurnout: measured('standalone_local', 1_840, 'registered'),
};

/** Fixture Office V18 (state ZZ): a measured odd-year rate over 12,000 adults. */
export const fixtureOfficeV18: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2029-11-06', 'odd_year_general', null, null)],
  population18: 12_000,
  measuredTurnout: measured('odd_year_general', 2_600, 'adults'),
};

/** Fixture Office V19 (state ZZ): a measured rate of another class is not used. */
export const fixtureOfficeV19: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2029-11-06', 'odd_year_general', null, null)],
  population18: 12_000,
  measuredTurnout: measured('midterm_general', 4_100, 'adults'),
};

/** Fixture Office V20 (state ZZ): a past result wins over a measured rate. */
export const fixtureOfficeV20: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-11-07', 'presidential_general', null, null)],
  results: [result('2027-11-02', 'odd_year_general', true, 1_850, null, null)],
  registeredVoters: 30_000,
  population18: 40_000,
  measuredTurnout: measured('presidential_general', 6_100, 'registered'),
};

/** Fixture Office V21 (state ZZ): registered voters are an official count, whatever the geometry. */
export const fixtureOfficeV21: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-04-04', 'standalone_local', null, null)],
  geometryQuality: 'county_approx',
  population18: 40_000,
  registeredVoters: 8_000,
  measuredTurnout: measured('standalone_local', 2_000, 'registered'),
};

/** The instant of every V row: local 2027-11-15 in Chicago. */
export const fixtureNowV = NOW;

const RETENTION: ScoringElection = {
  id: 'r1',
  electionDate: '2026-11-03',
  kind: 'retention',
  party: null,
  filingOpens: null,
  filingDeadline: null,
  filingDeadlineTime: null,
  turnoutClass: 'midterm_general',
};

/** Fixture Office Retention 9 (state ZZ): a judge whose only coming election is a retention election. */
export const fixtureOfficeRetention9: OfficeScoringInput = {
  ...BASE,
  officeTypeId: 'trial-judge',
  elections: [RETENTION],
  population18: 30_000,
};

/** Fixture Office Retention 10 (state ZZ): a retention election and a later general. */
export const fixtureOfficeRetention10: OfficeScoringInput = {
  ...BASE,
  officeTypeId: 'trial-judge',
  elections: [
    RETENTION,
    {
      id: 'e13',
      electionDate: '2028-11-07',
      kind: 'general',
      party: null,
      filingOpens: null,
      filingDeadline: '2028-08-01',
      filingDeadlineTime: null,
      turnoutClass: 'presidential_general',
    },
  ],
  population18: 30_000,
};

/** Local 2026-06-01 in Chicago, the instant of rows 9 and 10. */
export const fixtureNowRetention = new Date('2026-06-01T17:00:00.000Z');

const QUOTED_POWER: RelevancePower = {
  relevance: 3,
  confidence: 'high',
  quote: 'Fixture statute quote: the council shall adopt the budget.',
  issueIds: ['public-money'],
};
const MAPPED_POWER: RelevancePower = {
  relevance: 2,
  confidence: 'low',
  quote: null,
  issueIds: ['public-money'],
};

/** Fixture Office R1 (state ZZ): E2's race at $174,000 a year with a quoted power. */
export const fixtureOfficeR1: OfficeScoringInput = {
  ...fixtureOfficeE2,
  payAnnualCents: 17_400_000,
  payKind: 'salary',
  hoursPerWeek: 40,
  powers: [QUOTED_POWER],
  recordActivity: null,
};

/** Fixture Office R2 (state ZZ): E3's race at $52,941 a year on the default map. */
export const fixtureOfficeR2: OfficeScoringInput = {
  ...fixtureOfficeE3,
  payAnnualCents: 5_294_100,
  payKind: 'salary',
  hoursPerWeek: 20,
  powers: [],
  recordActivity: null,
};

/** Fixture Office R3 (state ZZ): E1's race with pay not known, on the default map. */
export const fixtureOfficeR3: OfficeScoringInput = {
  ...fixtureOfficeE1,
  payAnnualCents: null,
  payKind: null,
  payMaxAnnualCents: null,
  powers: [MAPPED_POWER],
  recordActivity: 4,
};

/** Fixture Office R4 (state ZZ): E10's race at $13,951 a year with a quoted power. */
export const fixtureOfficeR4: OfficeScoringInput = {
  ...fixtureOfficeE10,
  payAnnualCents: 1_395_100,
  payKind: 'stipend',
  powers: [MAPPED_POWER, { ...QUOTED_POWER, confidence: 'medium' }],
  recordActivity: null,
};

/** Fixture Office R5 (state ZZ): an unpaid seat with a quoted power, in a race of Ease 50 (votes from a result, five days to file, full ballot cost). */
export const fixtureOfficeR5: OfficeScoringInput = {
  ...BASE,
  elections: [electionG('2028-03-07', 'standalone_local', '2027-11-01', '2027-11-20')],
  results: [result('2024-03-05', 'standalone_local', null, 1_121, null, null)],
  signaturesRequired: 1_000,
  filingFeeCents: 100_000,
  payAnnualCents: 0,
  payKind: 'none',
  powers: [QUOTED_POWER],
  recordActivity: null,
};

/** Fixture Office R6 (state ZZ): E6's race at $250,000 a year on the default map. */
export const fixtureOfficeR6: OfficeScoringInput = {
  ...fixtureOfficeE6,
  payAnnualCents: 25_000_000,
  payKind: 'salary',
  powers: [],
  recordActivity: null,
};

/** Fixture Office R7 (state ZZ): E7's race at $7,200 a year, its body voting on its issues. */
export const fixtureOfficeR7: OfficeScoringInput = {
  ...fixtureOfficeE7,
  payAnnualCents: 720_000,
  payKind: 'stipend',
  powers: [MAPPED_POWER],
  recordActivity: 5,
};

/** Fixture Office R8 (state ZZ): no election to score, so no Opportunity and no overall. */
export const fixtureOfficeR8: OfficeScoringInput = {
  ...BASE,
  elections: [],
  payAnnualCents: 5_294_100,
  payKind: 'salary',
  powers: [QUOTED_POWER],
  recordActivity: 12,
};

/** The instants of rows R1 to R8: those of the Ease rows they build on. */
export const fixtureNowR1 = fixtureNowE2;
export const fixtureNowR2 = fixtureNowE3;
export const fixtureNowR3 = fixtureNowE1;
export const fixtureNowR4 = fixtureNowE10;
export const fixtureNowR5 = NOW;
export const fixtureNowR6 = fixtureNowE6;
export const fixtureNowR7 = fixtureNowE7;
export const fixtureNowR8 = NOW;
