import { describe, expect, it } from 'vitest';
import type { TermStartRule } from './schema.ts';
import { evaluateTermStart, formatTermStartRule, termEndFor, termStartDate } from './term-start.ts';

const JANUARY_FIRST_NEXT_YEAR: TermStartRule = {
  month: 1,
  day: 1,
  nth_weekday: null,
  year_offset: 1,
};
const SECOND_MONDAY_OF_JANUARY_NEXT_YEAR: TermStartRule = {
  month: 1,
  day: null,
  nth_weekday: { n: 2, weekday: 'mon' },
  year_offset: 1,
};
const JANUARY_THIRD_NEXT_YEAR: TermStartRule = {
  month: 1,
  day: 3,
  nth_weekday: null,
  year_offset: 1,
};

describe('termStartDate', () => {
  it('January 1 after a 2026 election is 2027-01-01', () => {
    expect(termStartDate(JANUARY_FIRST_NEXT_YEAR, 2026)).toBe('2027-01-01');
  });

  it('the second Monday in January after a 2026 election is 2027-01-11', () => {
    expect(termStartDate(SECOND_MONDAY_OF_JANUARY_NEXT_YEAR, 2026)).toBe('2027-01-11');
  });

  it("Congress's January 3 after a 2026 election is 2027-01-03", () => {
    expect(termStartDate(JANUARY_THIRD_NEXT_YEAR, 2026)).toBe('2027-01-03');
  });

  it('a year offset of 0 begins the term in the year of the election', () => {
    const december: TermStartRule = { month: 12, day: 1, nth_weekday: null, year_offset: 0 };
    expect(termStartDate(december, 2026)).toBe('2026-12-01');
  });

  it('the first Tuesday after a Monday start counts from the first day of the month', () => {
    const firstTuesday: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'tue' },
      year_offset: 1,
    };
    expect(termStartDate(firstTuesday, 2028)).toBe('2029-01-02');
  });

  it('February 29 exists only in a leap year', () => {
    const leap: TermStartRule = { month: 2, day: 29, nth_weekday: null, year_offset: 0 };
    expect(termStartDate(leap, 2028)).toBe('2028-02-29');
    expect(() => termStartDate(leap, 2027)).toThrow(RangeError);
  });

  it('a fifth weekday the month lacks throws', () => {
    const fifthMonday: TermStartRule = {
      month: 2,
      day: null,
      nth_weekday: { n: 5, weekday: 'mon' },
      year_offset: 1,
    };
    expect(() => termStartDate(fifthMonday, 2026)).toThrow(RangeError);
  });

  it('a rule with both or neither of day and nth_weekday throws', () => {
    expect(() =>
      termStartDate({ ...JANUARY_FIRST_NEXT_YEAR, nth_weekday: { n: 1, weekday: 'mon' } }, 2026),
    ).toThrow(RangeError);
    expect(() => termStartDate({ ...JANUARY_FIRST_NEXT_YEAR, day: null }, 2026)).toThrow(
      RangeError,
    );
  });
});

describe('termEndFor', () => {
  it('a holder whose successor is elected in 2028 serves until the 2029 start', () => {
    expect(termEndFor(JANUARY_FIRST_NEXT_YEAR, 2028)).toBe('2029-01-01');
    expect(termEndFor(SECOND_MONDAY_OF_JANUARY_NEXT_YEAR, 2028)).toBe('2029-01-08');
    expect(termEndFor(JANUARY_THIRD_NEXT_YEAR, 2028)).toBe('2029-01-03');
  });
});

describe('extended statutory term_start shapes', () => {
  it('on_or_after computes first weekday on or after a month/day across calendar edge cases', () => {
    // First Tuesday after the first Monday in January (on or after Jan 2).
    const firstTueAfterFirstMon: TermStartRule = {
      kind: 'on_or_after',
      month: 1,
      from_day: 2,
      weekday: 'tue',
      year_offset: 1,
    };
    expect(termStartDate(firstTueAfterFirstMon, 2028)).toBe('2029-01-02');
    expect(termStartDate(firstTueAfterFirstMon, 2040)).toBe('2041-01-08');
    // First Monday after the second Tuesday in January (on or after Jan 14).
    const firstMonAfterSecondTue: TermStartRule = {
      kind: 'on_or_after',
      month: 1,
      from_day: 14,
      weekday: 'mon',
      year_offset: 1,
    };
    expect(termStartDate(firstMonAfterSecondTue, 2026)).toBe('2027-01-18');
    expect(termStartDate(firstMonAfterSecondTue, 2040)).toBe('2041-01-14');
    expect(formatTermStartRule(firstTueAfterFirstMon)).toContain('First Tuesday on or after');
  });

  it('roll skips weekends and holidays according to skip mode', () => {
    const bizDay: TermStartRule = {
      kind: 'roll',
      month: 1,
      day: 1,
      skip: 'weekend_or_holiday',
      year_offset: 1,
    };
    // 2027-01-01 is Friday (New Year's Day) -> Sat Jan 2 -> Sun Jan 3 -> Mon 2027-01-04.
    expect(termStartDate(bizDay, 2026)).toBe('2027-01-04');
    // 2029-01-01 is Monday (New Year's Day) -> Tue 2029-01-02.
    expect(termStartDate(bizDay, 2028)).toBe('2029-01-02');
    // Skip sunday only: 2028-01-01 is Saturday (not Sunday) -> stays 2028-01-01; 2023-01-01 is Sunday -> 2023-01-02.
    const skipSun: TermStartRule = {
      kind: 'roll',
      month: 1,
      day: 1,
      skip: 'sunday',
      year_offset: 1,
    };
    expect(termStartDate(skipSun, 2027)).toBe('2028-01-01');
    expect(termStartDate(skipSun, 2022)).toBe('2023-01-02');
    // Skip weekend only: 2028-01-01 (Sat) -> Mon 2028-01-03.
    const skipWeekend: TermStartRule = {
      kind: 'roll',
      month: 1,
      day: 1,
      skip: 'weekend',
      year_offset: 1,
    };
    expect(termStartDate(skipWeekend, 2027)).toBe('2028-01-03');
    // Skip sunday_or_holiday: 2027-01-01 (Fri holiday) -> Sat 2027-01-02 (not Sunday or holiday).
    const skipSunOrHol: TermStartRule = {
      kind: 'roll',
      month: 1,
      day: 1,
      skip: 'sunday_or_holiday',
      year_offset: 1,
    };
    expect(termStartDate(skipSunOrHol, 2026)).toBe('2027-01-02');
    expect(formatTermStartRule(bizDay)).toContain('weekend or holiday');
  });

  it('days_after_election supports fixed day offsets and nth weekday after election day', () => {
    const plusDays: TermStartRule = {
      kind: 'days_after_election',
      days: 10,
      nth_weekday: null,
    };
    expect(termStartDate(plusDays, 2026, { electionDate: '2026-11-03' })).toBe('2026-11-13');
    const secondTue: TermStartRule = {
      kind: 'days_after_election',
      days: null,
      nth_weekday: { n: 2, weekday: 'tue' },
    };
    expect(termStartDate(secondTue, 2026, { electionDate: '2026-11-03' })).toBe('2026-11-17');
    expect(() => termStartDate(secondTue, 2026)).toThrow(RangeError);
    expect(formatTermStartRule(plusDays)).toBe('10 days after election');
    expect(formatTermStartRule(secondTue)).toContain('Tuesday after election');
  });

  it('window evaluates earliest and latest lawful dates and resolves latest for termStartDate', () => {
    const win: TermStartRule = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'days_after_election', days: 40 },
    };
    expect(evaluateTermStart(win, 2027, { electionDate: '2027-04-06' })).toEqual({
      kind: 'window',
      earliest: '2027-04-06',
      latest: '2027-05-16',
    });
    expect(termStartDate(win, 2027, { electionDate: '2027-04-06' })).toBe('2027-05-16');
    const fixedWin: TermStartRule = {
      kind: 'window',
      not_before: { kind: 'fixed', month: 1, day: 1, year_offset: 1 },
      not_after: { kind: 'fixed', month: 1, day: 15, year_offset: 1 },
    };
    expect(evaluateTermStart(fixedWin, 2026)).toEqual({
      kind: 'window',
      earliest: '2027-01-01',
      latest: '2027-01-15',
    });
    expect(formatTermStartRule(win)).toContain('Between');
  });

  it('per_seat evaluates matching seat label or returns the window across all seats', () => {
    const perSeat: TermStartRule = {
      kind: 'per_seat',
      seats: [
        { seat_label: 'Seat 1', start: { month: 1, day: 1, nth_weekday: null, year_offset: 1 } },
        { seat_label: 'Seat 2', start: { month: 1, day: 2, nth_weekday: null, year_offset: 1 } },
        { seat_label: 'Seat 3', start: { month: 1, day: 3, nth_weekday: null, year_offset: 1 } },
      ],
    };
    expect(evaluateTermStart(perSeat, 2026, { seatLabel: 'Seat 2' })).toEqual({
      kind: 'exact',
      date: '2027-01-02',
    });
    expect(evaluateTermStart(perSeat, 2026)).toMatchObject({
      kind: 'per_seat',
      earliest: '2027-01-01',
      latest: '2027-01-03',
    });
    expect(termStartDate(perSeat, 2026)).toBe('2027-01-03');
    expect(termStartDate(perSeat, 2026, { seatLabel: 'Seat 1' })).toBe('2027-01-01');
    expect(formatTermStartRule(perSeat)).toBe('Per seat (3 seats)');
  });

  it('dates evaluates explicit election-year start dates, uses optional fallback, and throws when missing without fallback', () => {
    const coRule: TermStartRule = {
      kind: 'dates',
      dates: {
        '2020': '2021-01-13',
        '2022': '2023-01-09',
        '2024': '2025-01-08',
        '2026': '2027-01-11',
      },
      fallback: null,
    };
    expect(evaluateTermStart(coRule, 2026)).toEqual({ kind: 'exact', date: '2027-01-11' });
    expect(termStartDate(coRule, 2024)).toBe('2025-01-08');
    expect(() => termStartDate(coRule, 2028)).toThrow(RangeError);
    expect(formatTermStartRule(coRule)).toBe('Scheduled session start dates');

    const withFallback: TermStartRule = {
      kind: 'dates',
      dates: { '2026': '2027-01-04' },
      fallback: { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
    };
    expect(termStartDate(withFallback, 2026)).toBe('2027-01-04');
    expect(termStartDate(withFallback, 2028)).toBe('2029-01-01');
    expect(formatTermStartRule(withFallback)).toContain('1st Monday in January');
  });
});
