import { describe, expect, it } from 'vitest';
import { termHasRun } from './term.ts';

describe('termHasRun', () => {
  const END = '2026-12-31';

  it('a term runs through its last day and is over the day after', () => {
    const zone = 'America/New_York';
    expect(termHasRun(END, zone, new Date('2026-12-30T17:00:00Z'))).toBe(false);
    expect(termHasRun(END, zone, new Date('2026-12-31T17:00:00Z'))).toBe(false);
    expect(termHasRun(END, zone, new Date('2027-01-01T17:00:00Z'))).toBe(true);
  });

  it("the day is the office's own, not the reader's or UTC's", () => {
    // 02:00 UTC on January 1: still the last day in New York and in Honolulu.
    const newYear = new Date('2027-01-01T02:00:00Z');
    expect(termHasRun(END, 'America/New_York', newYear)).toBe(false);
    // 06:00 UTC: January 1 in New York, still December 31 in Honolulu.
    const later = new Date('2027-01-01T06:00:00Z');
    expect(termHasRun(END, 'America/New_York', later)).toBe(true);
    expect(termHasRun(END, 'Pacific/Honolulu', later)).toBe(false);
    // An office with no zone reads the fallback, New York.
    expect(termHasRun(END, null, newYear)).toBe(false);
    expect(termHasRun(END, null, later)).toBe(true);
  });
});
