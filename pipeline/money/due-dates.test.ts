import { describe, expect, it } from 'vitest';
import { firstDueDate } from './due-dates.ts';

describe('firstDueDate', () => {
  it("a monthly filer's first due date for 2028 is 2027-02-20", () => {
    expect(firstDueDate(2028, { type: 'Q', filingFrequency: 'M' })).toBe('2027-02-20');
    // Monthly wins over the committee type.
    expect(firstDueDate(2028, { type: 'H', filingFrequency: 'M' })).toBe('2027-02-20');
  });

  it("a House candidate committee's is 2027-04-15", () => {
    expect(firstDueDate(2028, { type: 'H', filingFrequency: 'Q' })).toBe('2027-04-15');
    expect(firstDueDate(2028, { type: 'S', filingFrequency: 'Q' })).toBe('2027-04-15');
  });

  it("a quarterly PAC's is 2027-07-31", () => {
    expect(firstDueDate(2028, { type: 'Q', filingFrequency: 'Q' })).toBe('2027-07-31');
    expect(firstDueDate(2028, { type: null, filingFrequency: null })).toBe('2027-07-31');
    expect(firstDueDate(2026, { type: 'N', filingFrequency: 'Q' })).toBe('2025-07-31');
  });

  it('refuses an odd cycle', () => {
    expect(() => firstDueDate(2027, { type: 'H', filingFrequency: 'Q' })).toThrow(RangeError);
  });
});
