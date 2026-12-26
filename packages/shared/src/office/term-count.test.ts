import { describe, expect, it } from 'vitest';
import { termsAtLimit, termsSince } from './term-count.ts';

const TODAY = '2026-12-26';

describe('termsSince', () => {
  it('is the time in the seat in whole terms, at least one', () => {
    expect(termsSince('2019-01-09', 2, TODAY)).toBe(4);
    expect(termsSince('2019-01-09', 4, TODAY)).toBe(2);
    expect(termsSince('2011-01-03', 2, TODAY)).toBe(8);
    expect(termsSince('2026-12-01', 4, TODAY)).toBe(1);
  });
});

describe('termsAtLimit', () => {
  const at = (since: string | null, termYears: number | null, termLimitTerms: number | null) =>
    termsAtLimit({ since, termYears, termLimitTerms }, TODAY);

  it('is the number of terms where the count is the limit itself', () => {
    expect(at('2019-01-09', 2, 4)).toBe(4);
    expect(at('2019-01-09', 4, 2)).toBe(2);
  });

  it('is nothing past the limit: voters returned them, so the count is wrong', () => {
    expect(at('2011-01-03', 2, 4)).toBeNull();
    expect(at('2017-01-10', 2, 4)).toBeNull();
  });

  it('is nothing under the limit, or where a part of the count is not known', () => {
    expect(at('2024-12-03', 4, 2)).toBeNull();
    expect(at(null, 2, 4)).toBeNull();
    expect(at('2019-01-09', null, 4)).toBeNull();
    expect(at('2019-01-09', 2, null)).toBeNull();
  });
});
