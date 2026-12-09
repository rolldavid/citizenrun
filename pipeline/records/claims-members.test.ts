import { BRecordBodyMemberSchema, type BRecordBodyMember } from '@citizenrun/shared/kinds';
import type { MemberVoteOption } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { loadSixMembers } from './claims.fixtures.ts';
import {
  buildBodyMembers,
  completeShare,
  serviceFromVotes,
  type MembersInput,
} from './claims-members.ts';

const A = 'bioguide:Z900021';
const B = 'bioguide:Z900022';
const BODY = { key: 'us-house', windowFrom: '2025-01-03' };

/** `count` roll calls on consecutive days from 2025-02-01 (keys house:119:1:1 and up). */
function rollCalls(count: number, tallyOnly: ReadonlySet<number> = new Set()) {
  return Array.from({ length: count }, (_, index) => {
    const day = new Date(Date.UTC(2025, 1, 1 + index)).toISOString().slice(0, 10);
    return {
      key: `house:119:1:${String(index + 1)}`,
      date: day,
      hasMemberVotes: !tallyOnly.has(index + 1),
    };
  });
}

function votes(person: string, numbers: readonly number[], option: MemberVoteOption = 'yes') {
  return numbers.map((n) => ({
    rollCallKey: `house:119:1:${String(n)}`,
    personKey: person,
    option,
  }));
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

function one(input: MembersInput, person: string): BRecordBodyMember | undefined {
  const rows = buildBodyMembers(input);
  for (const row of rows) {
    expect(BRecordBodyMemberSchema.safeParse(row).success).toBe(true);
  }
  return rows.find((row) => row.person_key === person);
}

describe('buildBodyMembers', () => {
  it('95% of service, not of the session', () => {
    const calls = rollCalls(100);
    const make = (linked: number) => {
      const input: MembersInput = {
        body: BODY,
        chamberRollCalls: calls,
        votes: votes(A, range(61, 60 + linked)),
        service: [{ personKey: A, firstDay: calls[60]?.date ?? '', lastDay: null }],
        current: new Map([[A, 'us-house-zz-01']]),
      };
      return one(input, A);
    };
    const enough = make(38);
    expect(enough?.roll_calls_in_service).toBe(40);
    expect(enough?.roll_calls_linked).toBe(38);
    expect(enough?.complete).toBe(true);
    const short = make(37);
    expect(short?.roll_calls_linked).toBe(37);
    expect(short?.complete).toBe(false);
  });

  it('tally-only roll calls are not in service', () => {
    const tally = new Set(range(1, 10));
    const input = (calls: MembersInput['chamberRollCalls']): MembersInput => ({
      body: BODY,
      chamberRollCalls: calls,
      votes: votes(A, range(11, 100)),
      service: [{ personKey: A, firstDay: '2025-01-03', lastDay: null }],
      current: new Map([[A, 'us-house-zz-01']]),
    });
    const withTally = one(input(rollCalls(100, tally)), A);
    expect(withTally?.roll_calls_in_service).toBe(90);
    expect(withTally?.roll_calls_linked).toBe(90);
    expect(withTally?.complete).toBe(true);
    const allVoted = one(input(rollCalls(100)), A);
    expect(allVoted?.roll_calls_in_service).toBe(100);
    expect(allVoted?.complete).toBe(false);
  });

  it('a roll call whose rows went unlinked still counts in service', () => {
    const calls = rollCalls(20);
    // Roll call 20 has member votes in its source but none linked to a known person.
    const member = one(
      {
        body: BODY,
        chamberRollCalls: calls,
        votes: votes(A, range(1, 19)),
        service: [{ personKey: A, firstDay: '2025-01-03', lastDay: null }],
        current: new Map([[A, 'us-house-zz-01']]),
      },
      A,
    );
    expect(member?.roll_calls_in_service).toBe(20);
    expect(member?.roll_calls_linked).toBe(19);
  });

  it('votes_cast counts yes, no, present and abstain only', () => {
    const member = one(
      {
        body: BODY,
        chamberRollCalls: rollCalls(7),
        votes: [
          ...votes(A, [1], 'yes'),
          ...votes(A, [2], 'no'),
          ...votes(A, [3], 'present'),
          ...votes(A, [4], 'abstain'),
          ...votes(A, [5], 'absent'),
          ...votes(A, [6], 'excused'),
          ...votes(A, [7], 'not_voting'),
        ],
        service: [],
        current: new Map([[A, 'us-house-zz-01']]),
      },
      A,
    );
    expect(member?.roll_calls_linked).toBe(7);
    expect(member?.votes_cast).toBe(4);
  });

  it('current members have no last day', () => {
    const calls = rollCalls(10);
    const rows = buildBodyMembers({
      body: BODY,
      chamberRollCalls: calls,
      votes: [...votes(A, range(1, 10)), ...votes(B, range(1, 4))],
      service: serviceFromVotes(calls, [...votes(A, range(1, 10)), ...votes(B, range(1, 4))]),
      current: new Map([[A, 'us-house-zz-01']]),
    });
    expect(rows.map((row) => row.source_key)).toEqual([`us-house|${A}`, `us-house|${B}`]);
    const [a, b] = rows;
    expect(a?.is_current).toBe(true);
    expect(a?.last_day).toBeNull();
    expect(a?.office_key).toBe('us-house-zz-01');
    expect(b?.is_current).toBe(false);
    expect(b?.last_day).toBe(calls[3]?.date);
    expect(b?.office_key).toBeNull();
    expect(b?.roll_calls_in_service).toBe(4);
    expect(b?.complete).toBe(true);
  });

  it('a former member with no service dates ends at the last linked roll call', () => {
    const calls = rollCalls(10);
    const member = one(
      {
        body: BODY,
        chamberRollCalls: calls,
        votes: votes(B, [2, 5]),
        service: [],
        current: new Map(),
      },
      B,
    );
    expect(member?.first_day).toBe(calls[1]?.date);
    expect(member?.last_day).toBe(calls[4]?.date);
    expect(member?.roll_calls_in_service).toBe(4);
    expect(member?.roll_calls_linked).toBe(2);
    expect(member?.complete).toBe(false);
  });

  it('first day never before the window', () => {
    const calls = [
      { key: 'house:118:2:1', date: '2024-06-01', hasMemberVotes: true },
      ...rollCalls(3),
    ];
    const member = one(
      {
        body: BODY,
        chamberRollCalls: calls,
        votes: [
          { rollCallKey: 'house:118:2:1', personKey: A, option: 'yes' },
          ...votes(A, range(1, 3)),
        ],
        service: [{ personKey: A, firstDay: '2021-01-03', lastDay: null }],
        current: new Map([[A, 'us-house-zz-01']]),
      },
      A,
    );
    expect(member?.first_day).toBe('2025-01-03');
    expect(member?.roll_calls_in_service).toBe(3);
    expect(member?.votes_cast).toBe(3);
  });

  it('a person with no linked row in the window has no row', () => {
    const rows = buildBodyMembers({
      body: BODY,
      chamberRollCalls: rollCalls(3),
      votes: votes(A, [1]),
      service: [{ personKey: B, firstDay: '2025-01-03', lastDay: null }],
      current: new Map([
        [A, 'us-house-zz-01'],
        [B, 'us-house-zz-02'],
      ]),
    });
    expect(rows.map((row) => row.person_key)).toEqual([A]);
  });

  it('rebuilds the six members fixture rows from their votes', () => {
    const { bodies, rows } = loadSixMembers();
    for (const body of bodies) {
      const calls = rows.rollCalls
        .filter((rollCall) => rollCall.body_key === body.source_key)
        .map((rollCall) => ({
          key: rollCall.source_key,
          date: rollCall.vote_date,
          hasMemberVotes: true,
        }));
      const keys = new Set(calls.map((call) => call.key));
      const linked = rows.memberVotes
        .filter((vote) => keys.has(vote.roll_call_key))
        .map((vote) => ({
          rollCallKey: vote.roll_call_key,
          personKey: vote.person_key,
          option: vote.option,
        }));
      const expected = rows.members.filter((member) => member.body_key === body.source_key);
      const current = new Map(
        expected.flatMap((member) =>
          member.is_current && member.office_key !== null
            ? [[member.person_key, member.office_key] as const]
            : [],
        ),
      );
      const built = buildBodyMembers({
        body: { key: body.source_key, windowFrom: body.window_from ?? '2023-01-03' },
        chamberRollCalls: calls,
        votes: linked,
        service: serviceFromVotes(calls, linked),
        current,
      });
      expect(built).toEqual(expected);
    }
  });
});

describe('serviceFromVotes', () => {
  it('gives the first and last linked roll call per person', () => {
    const calls = rollCalls(10);
    const windows = serviceFromVotes(calls, [
      ...votes(B, [3, 9, 5]),
      ...votes(A, [7]),
      { rollCallKey: 'house:119:1:99', personKey: A, option: 'yes' },
    ]);
    expect(windows).toEqual([
      { personKey: A, firstDay: calls[6]?.date, lastDay: calls[6]?.date },
      { personKey: B, firstDay: calls[2]?.date, lastDay: calls[8]?.date },
    ]);
  });
});

describe('completeShare', () => {
  function row(n: number, current: boolean, complete: boolean): BRecordBodyMember {
    return BRecordBodyMemberSchema.parse({
      source_key: `us-house|bioguide:Z9000${String(n).padStart(2, '0')}`,
      body_key: 'us-house',
      person_key: `bioguide:Z9000${String(n).padStart(2, '0')}`,
      office_key: current ? 'us-house-zz-01' : null,
      first_day: '2025-01-03',
      last_day: current ? null : '2025-06-01',
      is_current: current,
      roll_calls_in_service: 100,
      roll_calls_linked: complete ? 100 : 50,
      complete,
      votes_cast: complete ? 100 : 50,
    });
  }

  it('3 of 5 current complete is more than half; 2 of 4 is not', () => {
    const five = [
      row(1, true, true),
      row(2, true, true),
      row(3, true, true),
      row(4, true, false),
      row(5, true, false),
    ];
    expect(completeShare([...five, row(6, false, false), row(7, false, false)])).toEqual({
      complete: 3,
      of: 5,
      moreThanHalf: true,
    });
    const four = [row(1, true, true), row(2, true, true), row(3, true, false), row(4, true, false)];
    expect(completeShare([...four, row(5, false, true)])).toEqual({
      complete: 2,
      of: 4,
      moreThanHalf: false,
    });
  });

  it('with no current member the share is over all members', () => {
    expect(completeShare([row(1, false, true), row(2, false, true), row(3, false, false)])).toEqual(
      {
        complete: 2,
        of: 3,
        moreThanHalf: true,
      },
    );
    expect(completeShare([])).toEqual({ complete: 0, of: 0, moreThanHalf: false });
  });
});
