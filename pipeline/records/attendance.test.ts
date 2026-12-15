import { BMemberAttendanceSchema, type BMemberAttendance } from '@citizenrun/shared';
import type { MemberVoteOption } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import {
  CONGRESS_PEOPLE,
  STATE_PEOPLE,
  STATE_TALLY_ONLY,
  STATE_UNLINKED,
  congressInput,
  stateInput,
} from './__fixtures__/attendance/zz-inputs.ts';
import {
  computeAttendance,
  computeAttendanceReport,
  excusedPeriods,
  periodKeyOf,
  termWindow,
  type AttendanceInput,
} from './attendance.ts';

const S2023 = 's2023';
const S2025 = 's2025-2026-Regular-Session';

function find(
  rows: readonly BMemberAttendance[],
  personKey: string,
  periodKey: string,
): BMemberAttendance | undefined {
  return rows.find((row) => row.person_key === personKey && row.period_key === periodKey);
}

function counts(row: BMemberAttendance | undefined) {
  return row === undefined
    ? undefined
    : {
        held: row.roll_calls_held,
        recorded: row.recorded,
        present: row.present,
        missed: row.missed,
        excused: row.excused,
        complete: row.complete,
      };
}

/** One member and `held` roll calls of the 119th Congress on consecutive days, with a row on the first `recorded`. */
function oneMember(held: number, recorded: number): AttendanceInput {
  const person = 'bioguide:Z900201';
  const rollCalls = Array.from({ length: held }, (_, index) => ({
    key: `house:119:1:${String(index + 1)}`,
    date: new Date(Date.UTC(2025, 1, 1 + index)).toISOString().slice(0, 10),
    period: { kind: 'congress', congress: 119 } as const,
    memberLevel: true,
  }));
  const votes = new Map<string, Map<string, MemberVoteOption>>(
    rollCalls
      .slice(0, recorded)
      .map((rollCall) => [rollCall.key, new Map<string, MemberVoteOption>([[person, 'yes']])]),
  );
  return {
    bodyKey: 'us-house',
    sourceUrl: 'https://voteview.com/static/data/out/votes/H119_votes.csv',
    asOf: '2025-06-30',
    windowFrom: '2023-01-03',
    rollCalls,
    votes,
    members: [{ personKey: person, firstDay: '2025-01-03', lastDay: null }],
    terms: new Map(),
    excusedRecorded: () => false,
  };
}

describe('computeAttendance', () => {
  it('a paired vote is missed', () => {
    const rows = computeAttendance(congressInput());
    expect(counts(find(rows, CONGRESS_PEOPLE.full, 'c119'))).toEqual({
      held: 6,
      recorded: 6,
      present: 5,
      missed: 1,
      excused: null,
      complete: true,
    });
  });

  it('present and abstain count as present', () => {
    const congress = computeAttendance(congressInput());
    expect(counts(find(congress, CONGRESS_PEOPLE.full, 'c118'))).toEqual({
      held: 6,
      recorded: 6,
      present: 6,
      missed: 0,
      excused: null,
      complete: true,
    });
    const state = computeAttendance(stateInput());
    expect(counts(find(state, STATE_PEOPLE.fourYear, S2025))).toEqual({
      held: 4,
      recorded: 4,
      present: 4,
      missed: 0,
      excused: 0,
      complete: true,
    });
  });

  it('excused is null for a period without the option and counted separately where used', () => {
    const report = computeAttendanceReport(stateInput());
    expect(counts(find(report.rows, STATE_PEOPLE.excusedOnce, S2023))).toEqual({
      held: 4,
      recorded: 4,
      present: 3,
      missed: 1,
      excused: null,
      complete: true,
    });
    expect(counts(find(report.rows, STATE_PEOPLE.excusedOnce, S2025))).toMatchObject({
      present: 2,
      missed: 0,
      excused: 1,
    });
    expect(report.strayExcused).toBe(0);
    expect(computeAttendance(congressInput()).every((row) => row.excused === null)).toBe(true);

    // A source that does not record the option: a stray `excused` is missed and counted.
    const stray = computeAttendanceReport({ ...stateInput(), excusedRecorded: () => false });
    expect(counts(find(stray.rows, STATE_PEOPLE.excusedOnce, S2025))).toMatchObject({
      present: 2,
      missed: 1,
      excused: null,
    });
    expect(stray.strayExcused).toBe(1);
  });

  it('a tally-only roll call is not held', () => {
    const input = stateInput();
    const rows = computeAttendance(input);
    expect(find(rows, STATE_PEOPLE.fourYear, S2025)?.roll_calls_held).toBe(4);
    // Even a stray member row on a tally-only roll call does not make it held.
    const votes = new Map(input.votes);
    votes.set(STATE_TALLY_ONLY, new Map<string, MemberVoteOption>([[STATE_PEOPLE.fourYear, 'no']]));
    expect(computeAttendance({ ...input, votes })).toEqual(rows);
  });

  it('a roll call with no row for the member lowers recorded, not present or missed', () => {
    const input = stateInput();
    expect(input.votes.get(STATE_UNLINKED)?.has(STATE_PEOPLE.excusedOnce)).toBe(false);
    const rows = computeAttendance(input);
    expect(counts(find(rows, STATE_PEOPLE.excusedOnce, S2025))).toEqual({
      held: 4,
      recorded: 3,
      present: 2,
      missed: 0,
      excused: 1,
      complete: false,
    });
    expect(
      counts(find(computeAttendance(congressInput()), CONGRESS_PEOPLE.special, 'c119')),
    ).toEqual({
      held: 6,
      recorded: 5,
      present: 5,
      missed: 0,
      excused: null,
      complete: false,
    });
  });

  it('a special-election winner is held only from the first day', () => {
    const rows = computeAttendance(congressInput());
    const row = find(rows, CONGRESS_PEOPLE.special, 'c118');
    expect(row).toMatchObject({ period_from: '2024-01-15', period_to: '2024-09-10' });
    expect(counts(row)).toMatchObject({ held: 3, recorded: 3, present: 3, missed: 0 });
    const former = find(rows, CONGRESS_PEOPLE.former, 'c118');
    expect(former).toMatchObject({ period_from: '2023-02-01', period_to: '2024-06-30' });
    expect(counts(former)).toMatchObject({ held: 5, recorded: 5, present: 4, missed: 1 });
    expect(find(rows, CONGRESS_PEOPLE.former, 'c119')).toBeUndefined();
    expect(find(rows, CONGRESS_PEOPLE.late, 'c118')).toBeUndefined();
    expect(find(rows, CONGRESS_PEOPLE.late, 'c119')?.roll_calls_held).toBe(2);
  });

  it('complete flips at 95 percent', () => {
    const [nineteen] = computeAttendance(oneMember(20, 19));
    expect(nineteen).toMatchObject({ roll_calls_held: 20, recorded: 19, complete: true });
    const [eighteen] = computeAttendance(oneMember(20, 18));
    expect(eighteen).toMatchObject({ roll_calls_held: 20, recorded: 18, complete: false });
  });

  it('the term row runs from the later of since and term end minus term years', () => {
    const congress = computeAttendance(congressInput());
    // term end minus term years is later than since
    expect(find(congress, CONGRESS_PEOPLE.full, 'term')).toMatchObject({
      period_kind: 'term',
      period_from: '2025-01-03',
      period_to: '2025-03-31',
      roll_calls_held: 6,
      present: 5,
      missed: 1,
    });
    expect(find(congress, CONGRESS_PEOPLE.special, 'term')).toMatchObject({
      period_from: '2025-01-03',
      roll_calls_held: 6,
      recorded: 5,
    });
    // since is later than term end minus term years
    expect(find(congress, CONGRESS_PEOPLE.late, 'term')).toMatchObject({
      period_from: '2025-03-01',
      period_to: '2025-03-31',
      roll_calls_held: 2,
    });
    // a four-year state term spans both sessions and is not built from their rows
    const state = computeAttendance(stateInput());
    expect(counts(find(state, STATE_PEOPLE.fourYear, 'term'))).toEqual({
      held: 8,
      recorded: 8,
      present: 7,
      missed: 1,
      excused: 0,
      complete: true,
    });
    expect(find(state, STATE_PEOPLE.fourYear, 'term')?.period_from).toBe('2023-01-11');

    const term = { since: '2019-05-01', termEnd: '2027-01-03', termYears: 6 };
    expect(termWindow(term, '2019-01-03', '2019-05-01', '2025-06-30', '2025-06-30')).toEqual({
      from: '2021-01-03',
      to: '2025-06-30',
    });
    expect(
      termWindow(
        { ...term, since: '2022-03-15' },
        '2019-01-03',
        '2019-05-01',
        '2025-06-30',
        '2025-06-30',
      ),
    ).toEqual({ from: '2022-03-15', to: '2025-06-30' });
    expect(
      termWindow(
        { since: null, termEnd: '2028-02-29', termYears: 2 },
        '2023-01-01',
        '2023-01-01',
        '2026-12-31',
        '2026-12-31',
      ),
    ).toEqual({ from: '2026-02-28', to: '2026-12-31' });
    expect(
      termWindow(
        { ...term, since: '2027-02-01' },
        '2019-01-03',
        '2019-05-01',
        '2025-06-30',
        '2025-06-30',
      ),
    ).toBeNull();
  });

  it('no term row without a term end', () => {
    const rows = computeAttendance(congressInput());
    expect(find(rows, CONGRESS_PEOPLE.noTermEnd, 'term')).toBeUndefined();
    expect(find(rows, CONGRESS_PEOPLE.noTermEnd, 'c119')?.roll_calls_held).toBe(6);
    expect(find(rows, CONGRESS_PEOPLE.former, 'term')).toBeUndefined();
    const window = ['2023-01-01', '2023-01-01', '2025-06-30', '2025-06-30'] as const;
    expect(termWindow({ since: '2023-01-01', termEnd: null, termYears: 2 }, ...window)).toBeNull();
    expect(
      termWindow({ since: '2023-01-01', termEnd: '2027-01-01', termYears: null }, ...window),
    ).toBeNull();
  });

  it('two runs give the same rows', () => {
    const first = computeAttendance(congressInput());
    expect(computeAttendance(congressInput())).toEqual(first);
    const shuffled = congressInput();
    expect(
      computeAttendance({
        ...shuffled,
        rollCalls: [...shuffled.rollCalls].reverse(),
        members: [...shuffled.members].reverse(),
      }),
    ).toEqual(first);
    expect(computeAttendance(stateInput())).toEqual(computeAttendance(stateInput()));
  });

  it('sorts rows by person, then the term row, then periods newest first, each a valid row', () => {
    const rows = computeAttendance(congressInput());
    expect(rows.map((row) => `${row.person_key} ${row.period_key}`)).toEqual([
      `${CONGRESS_PEOPLE.full} term`,
      `${CONGRESS_PEOPLE.full} c119`,
      `${CONGRESS_PEOPLE.full} c118`,
      `${CONGRESS_PEOPLE.special} term`,
      `${CONGRESS_PEOPLE.special} c119`,
      `${CONGRESS_PEOPLE.special} c118`,
      `${CONGRESS_PEOPLE.former} c118`,
      `${CONGRESS_PEOPLE.late} term`,
      `${CONGRESS_PEOPLE.late} c119`,
      `${CONGRESS_PEOPLE.noTermEnd} c119`,
    ]);
    for (const row of [...rows, ...computeAttendance(stateInput())]) {
      expect(BMemberAttendanceSchema.safeParse(row).success).toBe(true);
      expect(row.source_key).toBe(`${row.body_key}|${row.person_key}|${row.period_key}`);
    }
    expect(find(rows, CONGRESS_PEOPLE.full, 'c119')).toMatchObject({
      source_url: 'https://voteview.com/static/data/out/votes/H119_votes.csv',
      as_of: '2025-03-31',
    });
  });

  it('writes no row for a period with nothing held', () => {
    const input = oneMember(3, 3);
    expect(
      computeAttendance({
        ...input,
        rollCalls: input.rollCalls.map((rollCall) => ({ ...rollCall, memberLevel: false })),
      }),
    ).toEqual([]);
  });
});

describe('periods', () => {
  it('names a session period by its normalised identifier', () => {
    expect(periodKeyOf({ kind: 'session', session: '2025-2026 Regular Session' })).toBe(S2025);
    expect(periodKeyOf({ kind: 'congress', congress: 119 })).toBe('c119');
  });

  it('finds the periods in which the source used the option excused', () => {
    const input = stateInput();
    const used = excusedPeriods(input.rollCalls, input.votes);
    expect(used(S2025)).toBe(true);
    expect(used(S2023)).toBe(false);
    const congress = congressInput();
    expect(excusedPeriods(congress.rollCalls, congress.votes)('c119')).toBe(false);
  });
});
