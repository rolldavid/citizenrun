import { BRecordBodyMemberSchema, type BRecordBodyMember } from '@citizenrun/shared/kinds';
import type { MemberVoteOption } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { adjustMembers } from './bundle-assemble.ts';
import { loadSixMembers, memberRow, PERSON, world } from './claims.fixtures.ts';
import {
  buildBodyMembers,
  buildBodyMembersCounted,
  completeShare,
  latestMemberRoll,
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

  it('a vote worked out from the result is linked and never in votes_cast', () => {
    const derived = 'tally_derived' as const;
    const member = one(
      {
        body: BODY,
        // Roll calls 3 to 5 are worked out; the rest name every vote.
        chamberRollCalls: rollCalls(5).map((rollCall, index) =>
          index >= 2 ? { ...rollCall, voteBasis: derived } : rollCall,
        ),
        votes: [
          ...votes(A, [1]),
          // A worked-out vote on a roll call that carries no basis of its own.
          ...votes(A, [2]).map((vote) => ({ ...vote, voteBasis: derived })),
          ...votes(A, [3]).map((vote) => ({ ...vote, voteBasis: derived })),
          // A vote without a basis reads as its roll call's.
          ...votes(A, [4]),
          // The one member the minutes name on a worked-out roll call.
          ...votes(A, [5], 'no').map((vote) => ({ ...vote, voteBasis: 'named' as const })),
        ],
        service: [],
        current: new Map([[A, 'us-house-zz-01']]),
      },
      A,
    );
    expect(member).toEqual(
      expect.objectContaining({
        roll_calls_in_service: 5,
        roll_calls_linked: 5,
        complete: true,
        votes_cast: 2,
      }),
    );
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
    // B is a former member with no reviewed earlier-office link: no row (DATA-records-prior-office).
    expect(rows.map((row) => row.source_key)).toEqual([`us-house|${A}`]);
    const [a] = rows;
    expect(a?.is_current).toBe(true);
    expect(a?.last_day).toBeNull();
    expect(a?.office_key).toBe('us-house-zz-01');
    // With a link the former member's row is the earlier row, ending with the service.
    const linked = buildBodyMembers({
      body: BODY,
      chamberRollCalls: calls,
      votes: [...votes(A, range(1, 10)), ...votes(B, range(1, 4))],
      service: serviceFromVotes(calls, [...votes(A, range(1, 10)), ...votes(B, range(1, 4))]),
      current: new Map([[A, 'us-house-zz-01']]),
      priorOffice: new Map([[B, { from: '2025-01-03', to: '2026-12-31' }]]),
    });
    const b = linked.find((row) => row.person_key === B);
    expect(b?.is_current).toBe(false);
    expect(b?.last_day).toBe(calls[3]?.date);
    expect(b?.office_key).toBeNull();
    expect(b?.roll_calls_in_service).toBe(4);
    expect(b?.complete).toBe(true);
  });

  it('a former member without a reviewed link gets no row (DATA-records-prior-office)', () => {
    // Replaces the earlier rule that gave a former member a row ending at the last linked roll
    // call: from now on only a recorded earlier-office link writes a row with is_current false.
    const calls = rollCalls(10);
    const input: MembersInput = {
      body: BODY,
      chamberRollCalls: calls,
      votes: [...votes(A, range(1, 10)), ...votes(B, [2, 5])],
      service: [{ personKey: B, firstDay: '2025-01-03', lastDay: '2025-02-05' }],
      current: new Map([[A, 'us-house-zz-01']]),
    };
    expect(one(input, B)).toBeUndefined();
    expect(one({ ...input, priorOffice: new Map() }, B)).toBeUndefined();
    // A link for someone else gives B nothing either.
    expect(
      one({ ...input, priorOffice: new Map([[A, { from: '2025-01-03', to: '2025-12-31' }]]) }, B),
    ).toBeUndefined();
    // With no current member at all, a body of former members has no rows.
    expect(buildBodyMembers({ ...input, current: new Map() })).toEqual([]);
  });

  it('a reviewed link gives an earlier row', () => {
    const calls = rollCalls(10); // 2025-02-01 to 2025-02-10
    const member = one(
      {
        body: BODY,
        chamberRollCalls: calls,
        votes: [...votes(A, range(1, 10)), ...votes(B, range(1, 6))],
        service: [{ personKey: B, firstDay: '2025-01-03', lastDay: '2025-02-08' }],
        current: new Map([[A, 'us-house-zz-01']]),
        priorOffice: new Map([[B, { from: '2025-02-03', to: '2025-02-07' }]]),
      },
      B,
    );
    expect(member).toEqual({
      source_key: `us-house|${B}`,
      body_key: 'us-house',
      person_key: B,
      office_key: null,
      first_day: '2025-02-03',
      last_day: '2025-02-07',
      is_current: false,
      // Roll calls 3 to 7 are in the window; B has rows on 3 to 6: 4 of 5 is under 95%.
      roll_calls_in_service: 5,
      roll_calls_linked: 4,
      complete: false,
      votes_cast: 4,
    });
    // A link reaching before the body's window starts at the window; with no service end the
    // link's end is the last day.
    const early = one(
      {
        body: BODY,
        chamberRollCalls: calls,
        votes: votes(B, range(1, 10)),
        service: [{ personKey: B, firstDay: '2021-01-03', lastDay: null }],
        current: new Map(),
        priorOffice: new Map([[B, { from: '2021-01-03', to: '2025-02-05' }]]),
      },
      B,
    );
    expect(early?.first_day).toBe('2025-01-03');
    expect(early?.last_day).toBe('2025-02-05');
    expect(early?.roll_calls_in_service).toBe(5);
    expect(early?.complete).toBe(true);
    // A link wholly before the body's window gives no row.
    expect(
      one(
        {
          body: BODY,
          chamberRollCalls: calls,
          votes: votes(B, range(1, 10)),
          service: [],
          current: new Map(),
          priorOffice: new Map([[B, { from: '2021-01-03', to: '2022-12-31' }]]),
        },
        B,
      ),
    ).toBeUndefined();
  });

  it('a link to the current body counts as current', () => {
    const calls = rollCalls(10);
    const input: MembersInput = {
      body: BODY,
      chamberRollCalls: calls,
      votes: votes(A, range(1, 10)),
      service: [{ personKey: A, firstDay: '2025-01-03', lastDay: null }],
      current: new Map([[A, 'us-house-zz-01']]),
    };
    const withLink = buildBodyMembersCounted({
      ...input,
      priorOffice: new Map([[A, { from: '2023-01-03', to: '2025-02-04' }]]),
    });
    expect(withLink.counts.prior_office_current).toBe(1);
    expect(withLink.members).toEqual(buildBodyMembers(input));
    const [a] = withLink.members;
    expect(a?.is_current).toBe(true);
    expect(a?.last_day).toBeNull();
    expect(a?.office_key).toBe('us-house-zz-01');
    expect(a?.roll_calls_in_service).toBe(10);
    expect(buildBodyMembersCounted(input).counts.prior_office_current).toBe(0);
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

  it('partial-session special-election winner sworn in mid-year is measured from swear-in date, not session start', () => {
    const specialWinner = 'bioguide:Z000607';
    // 50 roll calls in 2025-2026 before 2026-06-10, plus 5 roll calls from 2026-06-10 onward.
    const earlyCalls = Array.from({ length: 50 }, (_, index) => ({
      key: `house:119:1:${String(index + 1)}`,
      date: new Date(Date.UTC(2025, 1, 1 + index)).toISOString().slice(0, 10),
      hasMemberVotes: true,
    }));
    const postSwearInCalls = [
      { key: 'house:119:2:201', date: '2026-06-10', hasMemberVotes: true },
      { key: 'house:119:2:202', date: '2026-06-11', hasMemberVotes: true },
      { key: 'house:119:2:203', date: '2026-06-12', hasMemberVotes: true },
      { key: 'house:119:2:204', date: '2026-06-15', hasMemberVotes: true },
      { key: 'house:119:2:205', date: '2026-06-18', hasMemberVotes: true },
    ];
    const allCalls = [...earlyCalls, ...postSwearInCalls];
    const postVotes = postSwearInCalls.map((rc) => ({
      rollCallKey: rc.key,
      personKey: specialWinner,
      option: 'yes' as const,
    }));
    // Even if a session-wide service start (`2025-01-03`) or a prior non-contiguous term vote
    // predates the special-election swear-in (`2026-06-10`), `currentSince` scopes completeness
    // strictly to roll calls on or after `2026-06-10`.
    const member = one(
      {
        body: BODY,
        chamberRollCalls: allCalls,
        votes: [
          { rollCallKey: 'house:119:1:1', personKey: specialWinner, option: 'yes' },
          ...postVotes,
        ],
        service: [{ personKey: specialWinner, firstDay: '2025-01-03', lastDay: null }],
        current: new Map([[specialWinner, 'us-house-zz-01']]),
        currentSince: new Map([[specialWinner, '2026-06-10']]),
      },
      specialWinner,
    );
    expect(member).toMatchObject({
      person_key: specialWinner,
      first_day: '2026-06-10',
      last_day: null,
      is_current: true,
      roll_calls_in_service: 5,
      roll_calls_linked: 5,
      complete: true,
      votes_cast: 5,
    });

    // A continuous multi-term member who never missed a session keeps full history even when
    // redistricting updated their `currentSince`.
    const continuous = one(
      {
        body: BODY,
        chamberRollCalls: allCalls,
        votes: allCalls.map((rc) => ({
          rollCallKey: rc.key,
          personKey: A,
          option: 'yes' as const,
        })),
        service: [{ personKey: A, firstDay: '2025-01-03', lastDay: null }],
        current: new Map([[A, 'us-house-zz-02']]),
        currentSince: new Map([[A, '2026-06-10']]),
      },
      A,
    );
    expect(continuous?.first_day).toBe('2025-01-03');
    expect(continuous?.roll_calls_in_service).toBe(55);
    expect(continuous?.complete).toBe(true);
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
      // The fixture's former members (is_current false) stand for reviewed earlier-office links:
      // only such a link writes their row (DATA-records-prior-office).
      const priorOffice = new Map(
        expected.flatMap((member) =>
          member.is_current
            ? []
            : [
                [
                  member.person_key,
                  { from: body.window_from ?? '2023-01-03', to: '2026-12-31' },
                ] as const,
              ],
        ),
      );
      const built = buildBodyMembers({
        body: { key: body.source_key, windowFrom: body.window_from ?? '2023-01-03' },
        chamberRollCalls: calls,
        votes: linked,
        service: serviceFromVotes(calls, linked),
        current,
        priorOffice,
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

  it('does not give a partial set of linked members a majority over the whole chamber', () => {
    const linked = Array.from({ length: 9 }, (_, i) => row(i + 1, true, i < 8));
    const serving = Array.from({ length: 40 }, (_, i) => row(i + 1, true, false).person_key);
    expect(completeShare(linked, [...serving, ...serving])).toEqual({
      complete: 8,
      of: 40,
      moreThanHalf: false,
    });
    expect(completeShare([row(41, false, true)], serving)).toEqual({
      complete: 0,
      of: 40,
      moreThanHalf: false,
    });
  });

  it('only a non-future member-level floor roll can establish service for the check', () => {
    const vote = { kind: 'passage', vote_date: '2025-05-01', tally_only: false };
    const excluded = [
      { ...vote, kind: 'committee' },
      { ...vote, tally_only: true },
      { ...vote, vote_date: '2025-05-02' },
    ];
    expect(latestMemberRoll(excluded, vote.vote_date)).toBeNull();
    expect(
      latestMemberRoll([...excluded, vote, { ...vote, vote_date: '2025-04-20' }], vote.vote_date),
    ).toBe(vote.vote_date);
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

describe('adjustMembers', () => {
  const touched = new Set(['us-house']);
  const adjusted = (basis: 'named' | 'tally_derived', change: 'withdraw' | 'no' | 'absent') => {
    // Two votes, and the member's `votes_cast` as the builder counts it.
    const { rows } = world([{}, {}], {
      ...memberRow(PERSON, { inService: 2, linked: 2 }),
      votes_cast: basis === 'named' ? 2 : 1,
    });
    const [first, second] = rows.memberVotes;
    if (first === undefined || second === undefined) {
      throw new Error('the world has two votes');
    }
    const before = [{ ...first, vote_basis: basis }, second];
    const after =
      change === 'withdraw' ? [second] : [{ ...first, vote_basis: basis, option: change }, second];
    const [member] = adjustMembers(rows.members, rows.rollCalls, before, after, touched);
    return { linked: member?.roll_calls_linked, cast: member?.votes_cast };
  };

  it('a withdrawn or corrected vote lowers votes_cast only when it was counted there', () => {
    expect(adjusted('named', 'withdraw')).toEqual({ linked: 1, cast: 1 });
    expect(adjusted('named', 'absent')).toEqual({ linked: 2, cast: 1 });
    expect(adjusted('named', 'no')).toEqual({ linked: 2, cast: 2 });
    expect(adjusted('tally_derived', 'withdraw')).toEqual({ linked: 1, cast: 1 });
    expect(adjusted('tally_derived', 'absent')).toEqual({ linked: 2, cast: 1 });
    expect(adjusted('tally_derived', 'no')).toEqual({ linked: 2, cast: 1 });
  });
});
