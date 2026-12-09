// The six members of the worked appendix, as fixtures: unnamed (`Fixture Member 1` to `6`), each
// with the counted votes of one family in one body. The measure, roll-call and vote keys are in the
// real key forms; the votes on them are fixture data, not a record of any person.
import type { ClaimCounts } from '../claim-rule.ts';
import {
  claimKey,
  congressMeasureKey,
  memberVoteKey,
  rollCallKey,
  type CongressMeasureType,
} from '../keys.ts';
import type { EvidenceVote } from '../recompute.ts';
import type { YesMeans } from '../vocab.ts';

export type AppendixMember = {
  /** `Fixture Member <n>`. */
  name: string;
  personKey: string;
  bodyKey: 'us-house' | 'us-senate';
  bodyName: string;
  issueId: string;
  familyId: string;
  topicName: string;
  phrases: { effect: string; reverse: string; outcome: string };
  claimKey: string;
  evidence: EvidenceVote[];
  notVoting: number;
  /** Rows listed under the family. */
  relatedRows: number;
  /** Larger or mixed bills touching the topic, listed and not counted. */
  largerBills: number;
  /** The counts the counting rule gives for `evidence`, worked by hand. */
  expected: ClaimCounts;
};

type VoteSpec = { vote: 'yes' | 'no'; fastTrack: boolean; bodyPassed: boolean; date: string };

const ISRAEL_FAMILY = 'defund-israel.military-aid-israel';
const IRAN_FAMILY = 'foreign-wars.remove-forces-iran';
const EMISSIONS_FAMILY = 'climate.emission-limits';

const ISRAEL = {
  effect: 'provide weapons or military aid to Israel',
  reverse: 'block or cut weapons or military aid to Israel',
  outcome: 'weapons or military aid to Israel',
};
const IRAN = {
  effect: 'direct the President to remove US forces from hostilities with Iran',
  reverse: 'fixture reverse phrase',
  outcome: `fixture outcome ${IRAN_FAMILY}`,
};
const EMISSIONS = {
  effect: 'fixture effect phrase',
  reverse: 'remove a limit on greenhouse-gas emissions',
  outcome: `fixture outcome ${EMISSIONS_FAMILY}`,
};

/** The Congress and session of a vote date in 2024 to 2026. */
function sessionOf(date: string): { congress: number; session: number } {
  const year = Number(date.slice(0, 4));
  return year === 2024 ? { congress: 118, session: 2 } : { congress: 119, session: year - 2024 };
}

function evidence(
  personKey: string,
  chamber: 'house' | 'senate',
  measureType: CongressMeasureType,
  yesMeans: YesMeans,
  specs: readonly VoteSpec[],
): EvidenceVote[] {
  return specs.map((spec, index) => {
    const { congress, session } = sessionOf(spec.date);
    const roll = rollCallKey({ chamber, congress, session, number: index + 1 });
    return {
      rollCallKey: roll,
      measureKey: congressMeasureKey(congress, measureType, index + 1),
      date: spec.date,
      vote: spec.vote,
      yesMeans,
      fastTrack: spec.fastTrack,
      bodyPassed: spec.bodyPassed,
      memberVoteKey: memberVoteKey({ rollCallKey: roll, personKey }),
    };
  });
}

function specs(
  count: number,
  dates: readonly string[],
  each: (index: number) => Omit<VoteSpec, 'date'>,
): VoteSpec[] {
  return Array.from({ length: count }, (_, index) => ({
    ...each(index),
    date: dates[index % dates.length] ?? '',
  }));
}

function member(
  n: number,
  body: { key: 'us-house' | 'us-senate'; name: string },
  family: { issueId: string; familyId: string; topicName: string; phrases: AppendixMember['phrases'] },
  votes: (personKey: string) => EvidenceVote[],
  rest: { largerBills: number; expected: ClaimCounts },
): AppendixMember {
  const personKey = `bioguide:X00000${String(n)}`;
  const counted = votes(personKey);
  return {
    name: `Fixture Member ${String(n)}`,
    personKey,
    bodyKey: body.key,
    bodyName: body.name,
    ...family,
    claimKey: claimKey({ personKey, bodyKey: body.key, familyId: family.familyId, kind: 'votes' }),
    evidence: counted,
    notVoting: 0,
    relatedRows: counted.length,
    ...rest,
  };
}

const SENATE = { key: 'us-senate', name: 'Senate' } as const;
const HOUSE = { key: 'us-house', name: 'House' } as const;
const ISRAEL_TOPIC = {
  issueId: 'defund-israel',
  familyId: ISRAEL_FAMILY,
  topicName: 'Israel: military aid',
  phrases: ISRAEL,
};
const IRAN_TOPIC = {
  issueId: 'foreign-wars',
  familyId: IRAN_FAMILY,
  topicName: 'Forces abroad: Iran',
  phrases: IRAN,
};
const EMISSIONS_TOPIC = {
  issueId: 'climate',
  familyId: EMISSIONS_FAMILY,
  topicName: 'Climate: emission limits',
  phrases: EMISSIONS,
};

const SENATE_DATES = ['2024-04-23', '2024-11-20', '2025-04-03', '2025-07-30'];
const NONE = { advances: 0, reverses: 0 };

/** Fixture Member 1 to 6, in the appendix's order. */
export const APPENDIX_MEMBERS: readonly AppendixMember[] = [
  member(
    1,
    SENATE,
    ISRAEL_TOPIC,
    (key) =>
      evidence(
        key,
        'senate',
        'sjres',
        'reverses',
        specs(9, SENATE_DATES, () => ({ vote: 'yes', fastTrack: true, bodyPassed: false })),
      ),
    {
      largerBills: 0,
      expected: {
        advances: { for: 0, of: 0 },
        reverses: { for: 9, of: 9 },
        kSide: 0,
        mCounted: 9,
        fastTrack: { advances: 0, reverses: 9 },
        bodyPassed: NONE,
        years: { from: 2024, to: 2025 },
        category: 'mostly_against',
      },
    },
  ),
  member(
    2,
    SENATE,
    ISRAEL_TOPIC,
    (key) =>
      evidence(
        key,
        'senate',
        'sjres',
        'reverses',
        specs(9, SENATE_DATES, () => ({ vote: 'no', fastTrack: true, bodyPassed: false })),
      ),
    {
      largerBills: 0,
      expected: {
        advances: { for: 0, of: 0 },
        reverses: { for: 0, of: 9 },
        kSide: 9,
        mCounted: 9,
        fastTrack: { advances: 0, reverses: 9 },
        bodyPassed: NONE,
        years: { from: 2024, to: 2025 },
        category: 'mostly_for',
      },
    },
  ),
  member(
    3,
    HOUSE,
    IRAN_TOPIC,
    (key) =>
      evidence(
        key,
        'house',
        'hconres',
        'advances',
        specs(6, ['2026-03-04', '2026-06-17'], () => ({
          vote: 'yes',
          fastTrack: false,
          bodyPassed: false,
        })),
      ),
    {
      largerBills: 0,
      expected: {
        advances: { for: 6, of: 6 },
        reverses: { for: 0, of: 0 },
        kSide: 6,
        mCounted: 6,
        fastTrack: NONE,
        bodyPassed: NONE,
        years: { from: 2026, to: 2026 },
        category: 'mostly_for',
      },
    },
  ),
  member(
    4,
    HOUSE,
    IRAN_TOPIC,
    (key) =>
      evidence(
        key,
        'house',
        'hconres',
        'advances',
        specs(6, ['2026-03-04', '2026-06-17'], (index) => ({
          vote: index < 4 ? 'yes' : 'no',
          fastTrack: false,
          bodyPassed: false,
        })),
      ),
    {
      largerBills: 0,
      expected: {
        advances: { for: 4, of: 6 },
        reverses: { for: 0, of: 0 },
        kSide: 4,
        mCounted: 6,
        fastTrack: NONE,
        bodyPassed: NONE,
        years: { from: 2026, to: 2026 },
        category: null,
      },
    },
  ),
  member(
    5,
    HOUSE,
    EMISSIONS_TOPIC,
    (key) =>
      evidence(
        key,
        'house',
        'hjres',
        'reverses',
        specs(4, ['2025-02-26', '2025-05-01'], () => ({
          vote: 'yes',
          fastTrack: false,
          bodyPassed: true,
        })),
      ),
    {
      largerBills: 0,
      expected: {
        advances: { for: 0, of: 0 },
        reverses: { for: 4, of: 4 },
        kSide: 0,
        mCounted: 4,
        fastTrack: NONE,
        bodyPassed: { advances: 0, reverses: 4 },
        years: { from: 2025, to: 2025 },
        category: null,
      },
    },
  ),
  member(
    6,
    HOUSE,
    ISRAEL_TOPIC,
    (key) =>
      evidence(
        key,
        'house',
        'hr',
        'advances',
        specs(3, ['2024-04-20'], (index) => ({
          vote: index === 0 ? 'yes' : 'no',
          fastTrack: false,
          bodyPassed: index < 2,
        })),
      ),
    {
      largerBills: 1,
      expected: {
        advances: { for: 1, of: 3 },
        reverses: { for: 0, of: 0 },
        kSide: 1,
        mCounted: 3,
        fastTrack: NONE,
        bodyPassed: { advances: 2, reverses: 0 },
        years: { from: 2024, to: 2024 },
        category: null,
      },
    },
  ),
];

/** One fixture member by number, 1 to 6. */
export function appendixMember(n: number): AppendixMember {
  const found = APPENDIX_MEMBERS[n - 1];
  if (found === undefined) {
    throw new RangeError('the appendix has members 1 to 6');
  }
  return found;
}
