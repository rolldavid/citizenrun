import { describe, expect, it } from 'vitest';
import { REPORT_HOLD_MAX_DAYS, holdSecondsLeft } from './report-hold.ts';

// The holds themselves are proved on the database in delete.int.test.ts.

const REQUESTED = new Date('2027-01-01T00:00:00Z');
const DAY_SECONDS = 86_400;

function after(seconds: number): Date {
  return new Date(REQUESTED.getTime() + seconds * 1000);
}

describe('holdSecondsLeft', () => {
  it('counts down to 30 days from the request and never below zero', () => {
    const all = REPORT_HOLD_MAX_DAYS * DAY_SECONDS;
    expect(holdSecondsLeft(REQUESTED, REQUESTED)).toBe(30 * DAY_SECONDS);
    expect(holdSecondsLeft(REQUESTED, after(all - 60))).toBe(60);
    expect(holdSecondsLeft(REQUESTED, after(all - 0.5))).toBe(1);
    expect(holdSecondsLeft(REQUESTED, after(all))).toBe(0);
    expect(holdSecondsLeft(REQUESTED, after(all + DAY_SECONDS))).toBe(0);
  });

  it('holds nothing without a request time', () => {
    expect(holdSecondsLeft(null, REQUESTED)).toBe(0);
  });
});
