import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TERM_HOLD_DAYS,
  evaluateTermHold,
  hasUniformStaggeredTermYear,
  resolvePrintedTermEndYear,
} from './term-hold.ts';

describe('evaluateTermHold', () => {
  it('stays active before termEnd', () => {
    expect(
      evaluateTermHold({
        termEnd: '2027-01-01',
        checkedAt: '2026-12-20T00:00:00.000Z',
        today: '2026-12-31',
      }),
    ).toEqual({ status: 'active', termEnd: '2027-01-01', termEndedOn: null });
  });

  it('blanks termEnd and starts the 60-day hold when termEnd passes without a winner', () => {
    expect(DEFAULT_TERM_HOLD_DAYS).toBe(60);
    expect(
      evaluateTermHold({
        termEnd: '2027-01-01',
        checkedAt: '2026-12-20T00:00:00.000Z',
        today: '2027-01-05',
      }),
    ).toEqual({
      status: 'hold',
      termEnd: null,
      termEndedOn: '2027-01-01',
      holdUntil: '2027-03-02',
    });
  });

  it('expires after the hold window when no newer read or certified winner exists', () => {
    expect(
      evaluateTermHold({
        termEnd: '2027-01-01',
        checkedAt: '2026-12-20T00:00:00.000Z',
        today: '2027-03-03',
      }),
    ).toEqual({
      status: 'expired',
      termEnd: null,
      termEndedOn: '2027-01-01',
    });
  });

  it('expires immediately once a certified successor winner exists', () => {
    expect(
      evaluateTermHold({
        termEnd: '2027-01-01',
        checkedAt: '2026-12-20T00:00:00.000Z',
        today: '2027-01-01',
        hasCertifiedWinner: true,
      }),
    ).toEqual({
      status: 'expired',
      termEnd: null,
      termEndedOn: '2027-01-01',
    });
  });
});

describe('resolvePrintedTermEndYear', () => {
  it('maps a printed year to the unique calendar end in that year or the following January', () => {
    expect(
      resolvePrintedTermEndYear({
        printedYear: 2027,
        calendarEnds: ['2028-01-03', '2032-01-05'],
        isSingleEndOffice: true,
      }),
    ).toEqual({ kind: 'exact', date: '2028-01-03' });

    expect(
      resolvePrintedTermEndYear({
        printedYear: 2028,
        calendarEnds: ['2028-01-03', '2032-01-05'],
        isSingleEndOffice: true,
      }),
    ).toEqual({ kind: 'exact', date: '2028-01-03' });
  });

  it('rejects a printed year that misses a single-end office calendar', () => {
    expect(
      resolvePrintedTermEndYear({
        printedYear: 2029,
        calendarEnds: ['2028-01-03', '2032-01-05'],
        isSingleEndOffice: true,
      }),
    ).toEqual({ kind: 'reject', reason: 'misses_single_end_calendar' });
  });

  it('keeps year_only when multiple calendar ends match the same year window', () => {
    expect(
      resolvePrintedTermEndYear({
        printedYear: 2027,
        calendarEnds: ['2027-01-04', '2028-01-03'],
        isSingleEndOffice: false,
      }),
    ).toEqual({ kind: 'year_only', year: 2027 });
  });
});

describe('hasUniformStaggeredTermYear', () => {
  it('flags staggered multi-seat councils where every member prints the same end year', () => {
    expect(
      hasUniformStaggeredTermYear({
        seats: 7,
        isStaggered: true,
        printedYears: [2028, 2028, 2028, 2028],
      }),
    ).toBe(true);
    expect(
      hasUniformStaggeredTermYear({
        seats: 7,
        isStaggered: true,
        printedYears: [2028, 2028, 2030, 2030],
      }),
    ).toBe(false);
    expect(
      hasUniformStaggeredTermYear({
        seats: 7,
        isStaggered: false,
        printedYears: [2028, 2028, 2028],
      }),
    ).toBe(false);
  });
});
