// The reports fixture sets. A six-measure body for the composition, worked by hand: measures 1
// and 2 backed by most Republicans and opposed by most Democrats, measure 3 the reverse, measures
// 4 and 5 with majorities of both, measure 6 with no party tallies, and measures 7 and 8 decided
// only on procedural votes (7 with a primary sponsor of a fixture party, 8 with none). And a
// mirrored pair for the coalition check. Every person and measure here is made up.
import type {
  BMeasureLabel,
  BMeasureSponsor,
  BMemberVote,
  BPositionClaim,
  BRecordBody,
  BRollCall,
} from '@citizenrun/shared/kinds';
import {
  fixtureClaim,
  fixtureLabel,
  fixturePerson,
  fixtureRollCall,
} from '../audit/zz-synthetic-body.ts';

export const FAMILY_A = 'rent-housing.fixture-a';
export const FAMILY_B = 'transit.fixture-b';

export function fixtureBody(): BRecordBody {
  return {
    source_key: 'us-house',
    name: 'House',
    tier: 'congress',
    scope: 'US',
    state: null,
    office_type_ids: ['us-house'],
    jurisdiction_key: null,
    legistar_client: null,
    coverage: 'votes',
    coverage_reason: null,
    stage: 'off',
    audit_status: 'none',
    audited_on: null,
    listed_on: null,
    directed_on: null,
    window_from: '2025-01-03',
    as_of: '2026-11-30',
    composition: null,
    asymmetry: null,
    motion_rules: null,
    motion_rules_version: null,
    minutes_url: null,
    source_url: null,
    official_hosts: ['example.test'],
    sort: 10,
  };
}

type Tally = { party: string; yes: number; no: number; other: number };

const R_FOR_D_AGAINST: Tally[] = [
  { party: 'democratic', yes: 5, no: 200, other: 0 },
  { party: 'republican', yes: 210, no: 4, other: 0 },
];
const D_FOR_R_AGAINST: Tally[] = [
  { party: 'democratic', yes: 205, no: 3, other: 0 },
  { party: 'republican', yes: 8, no: 206, other: 0 },
];
const BOTH: Tally[] = [
  { party: 'democratic', yes: 150, no: 60, other: 0 },
  { party: 'republican', yes: 140, no: 70, other: 0 },
];

/** The tallies of measures 1 to 6 (measure 6 has none). */
const TALLIES: readonly (Tally[] | null)[] = [
  R_FOR_D_AGAINST,
  R_FOR_D_AGAINST,
  D_FOR_R_AGAINST,
  BOTH,
  BOTH,
  null,
];

export type SixMeasures = {
  body: BRecordBody;
  labels: BMeasureLabel[];
  rollCalls: BRollCall[];
  claims: BPositionClaim[];
  sponsors: BMeasureSponsor[];
  partyOf: (personKey: string) => string | null;
};

const MEASURE_BASE = 7000;

export function measureNumber(n: number): number {
  return MEASURE_BASE + n;
}

export function sixMeasures(): SixMeasures {
  const labels: BMeasureLabel[] = [];
  const rollCalls: BRollCall[] = [];
  for (let n = 1; n <= 6; n += 1) {
    const tallies = TALLIES[n - 1] ?? null;
    labels.push(
      fixtureLabel({
        measure: measureNumber(n),
        familyId: n <= 3 ? FAMILY_A : FAMILY_B,
        yesMeans: n % 2 === 0 ? 'reverses' : 'advances',
      }),
    );
    rollCalls.push({
      ...fixtureRollCall({ bodyKey: 'us-house', measure: measureNumber(n), date: '2025-03-01' }),
      party_tallies: tallies,
    });
  }
  // Measures 7 and 8: labelled, and voted on only by procedural motions in the body.
  for (const n of [7, 8]) {
    labels.push(fixtureLabel({ measure: measureNumber(n), familyId: FAMILY_B, yesMeans: 'advances' }));
    rollCalls.push({
      ...fixtureRollCall({ bodyKey: 'us-house', measure: measureNumber(n), date: '2025-04-01' }),
      kind: 'procedure',
      yes_relation: 'none',
      motion_text: 'On Ordering the Previous Question',
      version_key: null,
      not_counted_reason: 'motion_kind',
      party_tallies: R_FOR_D_AGAINST,
    });
  }
  const vote = (n: number, v: 'yes' | 'no') => {
    const label = labels[n - 1];
    const rollCall = rollCalls[n - 1];
    if (label === undefined || rollCall === undefined) throw new RangeError('fixture measure');
    return { label, rollCall, vote: v };
  };
  const claims = [
    fixtureClaim({ person: fixturePerson(11), bodyKey: 'us-house', familyId: FAMILY_A, votes: [vote(1, 'yes'), vote(2, 'no'), vote(3, 'yes')] }),
    fixtureClaim({ person: fixturePerson(12), bodyKey: 'us-house', familyId: FAMILY_A, votes: [vote(1, 'no'), vote(3, 'no')] }),
    fixtureClaim({ person: fixturePerson(11), bodyKey: 'us-house', familyId: FAMILY_B, votes: [vote(4, 'yes'), vote(5, 'yes'), vote(6, 'no')] }),
  ];
  const sponsors: BMeasureSponsor[] = [
    {
      source_key: `congress:119:hr:${String(measureNumber(7))}|${fixturePerson(21)}`,
      measure_key: `congress:119:hr:${String(measureNumber(7))}`,
      person_key: fixturePerson(21),
      role: 'primary',
    },
    // A cosponsor is not the primary sponsor: measure 8 stays `unknown`.
    {
      source_key: `congress:119:hr:${String(measureNumber(8))}|${fixturePerson(22)}`,
      measure_key: `congress:119:hr:${String(measureNumber(8))}`,
      person_key: fixturePerson(22),
      role: 'co',
    },
  ];
  const parties = new Map([
    [fixturePerson(21), 'republican'],
    [fixturePerson(22), 'democratic'],
  ]);
  return {
    body: fixtureBody(),
    labels,
    rollCalls,
    claims,
    sponsors,
    partyOf: (personKey) => parties.get(personKey) ?? null,
  };
}

export type MirroredPair = {
  labels: BMeasureLabel[];
  rollCalls: BRollCall[];
  memberVotes: BMemberVote[];
};

function memberVotes(rollCall: BRollCall, yes: readonly number[], no: readonly number[]): BMemberVote[] {
  const rows: BMemberVote[] = [];
  for (const [option, people] of [['yes', yes], ['no', no]] as const) {
    for (const n of people) {
      const person = fixturePerson(n);
      rows.push({
        source_key: `${rollCall.source_key}|${person}`,
        roll_call_key: rollCall.source_key,
        person_key: person,
        option,
      });
    }
  }
  return rows;
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, k) => from + k);
}

/**
 * Three `advances` labels of one family: A's yes voters are B's no voters and the other way round
 * (a mirrored pair); C splits both sides evenly. A fourth label, D, has the same voters as A but
 * is in another family, so it pairs with nothing.
 */
export function mirroredPair(): MirroredPair {
  const labels = [
    fixtureLabel({ measure: 8001, familyId: FAMILY_A, yesMeans: 'advances' }),
    fixtureLabel({ measure: 8002, familyId: FAMILY_A, yesMeans: 'advances' }),
    fixtureLabel({ measure: 8003, familyId: FAMILY_A, yesMeans: 'advances' }),
    fixtureLabel({ measure: 8004, familyId: FAMILY_B, yesMeans: 'advances' }),
  ];
  const rollCalls = [8001, 8002, 8003, 8004].map((measure) =>
    fixtureRollCall({ bodyKey: 'us-house', measure, date: '2025-06-01' }),
  );
  const [a, b, c, d] = rollCalls;
  if (a === undefined || b === undefined || c === undefined || d === undefined) {
    throw new RangeError('fixture roll calls');
  }
  return {
    labels,
    rollCalls,
    memberVotes: [
      ...memberVotes(a, range(1, 10), range(11, 20)),
      ...memberVotes(b, range(11, 20), range(1, 10)),
      ...memberVotes(c, [...range(1, 5), ...range(11, 15)], [...range(6, 10), ...range(16, 20)]),
      ...memberVotes(d, range(1, 10), range(11, 20)),
    ],
  };
}
