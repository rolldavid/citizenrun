import { describe, expect, it } from 'vitest';
import { isPastTermLimit, termsSince } from './term-count.ts';

const TODAY = '2026-12-26';

describe('termsSince', () => {
  it('is the time in the seat in whole terms, at least one', () => {
    expect(termsSince('2019-01-09', 2, TODAY)).toBe(4);
    expect(termsSince('2019-01-09', 4, TODAY)).toBe(2);
    expect(termsSince('2011-01-03', 2, TODAY)).toBe(8);
    expect(termsSince('2026-12-01', 4, TODAY)).toBe(1);
  });
});

describe('isPastTermLimit', () => {
  const past = (since: string | null, termYears: number | null, termLimitTerms: number | null) =>
    isPastTermLimit({ since }, { termYears, termLimitTerms }, TODAY);

  it('is so once the time in the seat is more terms than the law allows', () => {
    expect(past('2011-01-03', 2, 4)).toBe(true);
    expect(past('2017-01-10', 2, 4)).toBe(true);
    expect(past('2019-01-09', 2, 4)).toBe(false);
    expect(past('2024-12-03', 4, 2)).toBe(false);
  });

  it('is not known to be so where a part of the count is not known', () => {
    expect(past(null, 2, 4)).toBe(false);
    expect(past('2011-01-03', null, 4)).toBe(false);
    expect(past('2011-01-03', 0, 4)).toBe(false);
    expect(past('2011-01-03', 2, null)).toBe(false);
  });
});
