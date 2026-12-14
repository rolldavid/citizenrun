// Hand-built attendance inputs (PIPE-records-attendance). Every person and roll call here is made
// up. Options are the ingest output's (12a member options): a Voteview paired or announced code
// and code 9 arrive as `not_voting` (PC12B-35); Open States options as mapped by its adapter.
import type { MemberVoteOption } from '@citizenrun/shared/record';
import {
  excusedPeriods,
  type AttendanceInput,
  type AttendancePeriodLabel,
  type AttendanceTerm,
} from '../../attendance.ts';

type RollCallSpec = {
  key: string;
  date: string;
  period: AttendancePeriodLabel;
  memberLevel?: boolean;
};

function assemble(spec: {
  bodyKey: string;
  sourceUrl: string;
  asOf: string;
  windowFrom: string;
  rollCalls: readonly RollCallSpec[];
  /** person key -> roll call key -> option */
  votes: Record<string, Record<string, MemberVoteOption>>;
  members: AttendanceInput['members'];
  terms: Record<string, AttendanceTerm>;
}): AttendanceInput {
  const votes = new Map<string, Map<string, MemberVoteOption>>();
  for (const [personKey, rows] of Object.entries(spec.votes)) {
    for (const [rollCallKey, option] of Object.entries(rows)) {
      const byPerson = votes.get(rollCallKey) ?? new Map<string, MemberVoteOption>();
      byPerson.set(personKey, option);
      votes.set(rollCallKey, byPerson);
    }
  }
  const rollCalls = spec.rollCalls.map((rollCall) => ({
    key: rollCall.key,
    date: rollCall.date,
    period: rollCall.period,
    memberLevel: rollCall.memberLevel ?? true,
  }));
  return {
    bodyKey: spec.bodyKey,
    sourceUrl: spec.sourceUrl,
    asOf: spec.asOf,
    windowFrom: spec.windowFrom,
    rollCalls,
    votes,
    members: spec.members,
    terms: new Map(Object.entries(spec.terms)),
    excusedRecorded: excusedPeriods(rollCalls, votes),
  };
}

// Congress ------------------------------------------------------------------------------------

export const CONGRESS_PEOPLE = {
  /** Serves throughout; a present vote in the 118th and a paired vote in the 119th. */
  full: 'bioguide:Z900101',
  /** Won a special election on 2024-01-15, mid-118th; no row on one 119th roll call. */
  special: 'bioguide:Z900102',
  /** Left on 2024-06-30; one absence (Voteview code 9). */
  former: 'bioguide:Z900103',
  /** Sworn in on 2025-03-01; since is later than term end minus term years. */
  late: 'bioguide:Z900104',
  /** A current member whose term end is not known. */
  noTermEnd: 'bioguide:Z900105',
} as const;

const C118 = { kind: 'congress', congress: 118 } as const;
const C119 = { kind: 'congress', congress: 119 } as const;

const CONGRESS_ROLL_CALLS: readonly RollCallSpec[] = [
  { key: 'house:118:1:101', date: '2023-02-01', period: C118 },
  { key: 'house:118:1:102', date: '2023-06-01', period: C118 },
  { key: 'house:118:1:103', date: '2023-11-01', period: C118 },
  { key: 'house:118:2:104', date: '2024-02-01', period: C118 },
  { key: 'house:118:2:105', date: '2024-06-01', period: C118 },
  { key: 'house:118:2:106', date: '2024-09-10', period: C118 },
  { key: 'house:119:1:1', date: '2025-01-09', period: C119 },
  { key: 'house:119:1:2', date: '2025-01-22', period: C119 },
  { key: 'house:119:1:3', date: '2025-02-05', period: C119 },
  { key: 'house:119:1:4', date: '2025-02-26', period: C119 },
  { key: 'house:119:1:5', date: '2025-03-12', period: C119 },
  { key: 'house:119:1:6', date: '2025-03-26', period: C119 },
];

export function congressInput(): AttendanceInput {
  const p = CONGRESS_PEOPLE;
  return assemble({
    bodyKey: 'us-house',
    sourceUrl: 'https://voteview.com/static/data/out/votes/H119_votes.csv',
    asOf: '2025-03-31',
    windowFrom: '2023-01-03',
    rollCalls: CONGRESS_ROLL_CALLS,
    votes: {
      [p.full]: {
        'house:118:1:101': 'yes',
        'house:118:1:102': 'no',
        'house:118:1:103': 'present',
        'house:118:2:104': 'yes',
        'house:118:2:105': 'yes',
        'house:118:2:106': 'no',
        'house:119:1:1': 'yes',
        'house:119:1:2': 'not_voting', // paired yea (Voteview code 2)
        'house:119:1:3': 'yes',
        'house:119:1:4': 'no',
        'house:119:1:5': 'yes',
        'house:119:1:6': 'yes',
      },
      [p.special]: {
        'house:118:2:104': 'yes',
        'house:118:2:105': 'no',
        'house:118:2:106': 'yes',
        'house:119:1:1': 'yes',
        'house:119:1:2': 'yes',
        'house:119:1:3': 'no',
        'house:119:1:5': 'yes',
        'house:119:1:6': 'yes',
      },
      [p.former]: {
        'house:118:1:101': 'yes',
        'house:118:1:102': 'yes',
        'house:118:1:103': 'no',
        'house:118:2:104': 'yes',
        'house:118:2:105': 'not_voting', // absent (Voteview code 9)
      },
      [p.late]: {
        'house:119:1:5': 'no',
        'house:119:1:6': 'yes',
      },
      [p.noTermEnd]: {
        'house:119:1:1': 'yes',
        'house:119:1:2': 'yes',
        'house:119:1:3': 'yes',
        'house:119:1:4': 'yes',
        'house:119:1:5': 'yes',
        'house:119:1:6': 'yes',
      },
    },
    members: [
      { personKey: p.full, firstDay: '2023-01-03', lastDay: null },
      { personKey: p.special, firstDay: '2024-01-15', lastDay: null },
      { personKey: p.former, firstDay: '2023-01-03', lastDay: '2024-06-30' },
      { personKey: p.late, firstDay: '2025-03-01', lastDay: null },
      { personKey: p.noTermEnd, firstDay: '2025-01-03', lastDay: null },
    ],
    terms: {
      [p.full]: { since: '2023-01-03', termEnd: '2027-01-03', termYears: 2 },
      [p.special]: { since: '2024-01-15', termEnd: '2027-01-03', termYears: 2 },
      [p.late]: { since: '2025-03-01', termEnd: '2027-01-03', termYears: 2 },
      [p.noTermEnd]: { since: '2025-01-03', termEnd: null, termYears: 2 },
    },
  });
}

// A state chamber -----------------------------------------------------------------------------

export const STATE_PEOPLE = {
  /** Excused once in the 2025 session; no linked row on its last roll call. */
  excusedOnce: 'openstates:ocd-person/00000000-0000-4000-8000-0000000000f1',
  /** A four-year term spanning both sessions; an abstention and an absence. */
  fourYear: 'openstates:ocd-person/00000000-0000-4000-8000-0000000000a2',
} as const;

const S2023 = { kind: 'session', session: '2023' } as const;
const S2025 = { kind: 'session', session: '2025-2026 Regular Session' } as const;

export const STATE_TALLY_ONLY = 'nc-senate:2025:4003';
export const STATE_UNLINKED = 'nc-senate:2025:4005';

const STATE_ROLL_CALLS: readonly RollCallSpec[] = [
  { key: 'nc-senate:2023:3001', date: '2023-03-01', period: S2023 },
  { key: 'nc-senate:2023:3002', date: '2023-04-05', period: S2023 },
  { key: 'nc-senate:2023:3003', date: '2023-05-10', period: S2023 },
  { key: 'nc-senate:2023:3004', date: '2023-06-14', period: S2023 },
  { key: 'nc-senate:2025:4001', date: '2025-02-04', period: S2025 },
  { key: 'nc-senate:2025:4002', date: '2025-03-04', period: S2025 },
  { key: STATE_TALLY_ONLY, date: '2025-04-01', period: S2025, memberLevel: false },
  { key: 'nc-senate:2025:4004', date: '2025-05-06', period: S2025 },
  { key: STATE_UNLINKED, date: '2025-06-03', period: S2025 },
];

export function stateInput(): AttendanceInput {
  const p = STATE_PEOPLE;
  return assemble({
    bodyKey: 'nc-senate',
    sourceUrl: 'https://data.openstates.org/postgres/monthly/2025-06-public.pgdump',
    asOf: '2025-06-30',
    windowFrom: '2023-01-01',
    rollCalls: STATE_ROLL_CALLS,
    votes: {
      [p.excusedOnce]: {
        'nc-senate:2023:3001': 'yes',
        'nc-senate:2023:3002': 'no',
        'nc-senate:2023:3003': 'yes',
        'nc-senate:2023:3004': 'not_voting',
        'nc-senate:2025:4001': 'yes',
        'nc-senate:2025:4002': 'excused',
        'nc-senate:2025:4004': 'present',
        // the member's row on STATE_UNLINKED named no person id, so it is not linked
      },
      [p.fourYear]: {
        'nc-senate:2023:3001': 'yes',
        'nc-senate:2023:3002': 'absent',
        'nc-senate:2023:3003': 'yes',
        'nc-senate:2023:3004': 'no',
        'nc-senate:2025:4001': 'no',
        'nc-senate:2025:4002': 'yes',
        'nc-senate:2025:4004': 'abstain',
        [STATE_UNLINKED]: 'yes',
      },
    },
    members: [
      { personKey: p.excusedOnce, firstDay: '2023-01-11', lastDay: null },
      { personKey: p.fourYear, firstDay: '2023-01-11', lastDay: null },
    ],
    terms: {
      [p.excusedOnce]: { since: '2023-01-01', termEnd: '2027-01-01', termYears: 2 },
      [p.fourYear]: { since: '2021-01-01', termEnd: '2027-01-01', termYears: 4 },
    },
  });
}
