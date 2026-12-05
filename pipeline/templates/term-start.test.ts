import { describe, expect, it } from 'vitest';
import type { TermStartRule } from './schema.ts';
import { termEndFor, termStartDate } from './term-start.ts';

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
