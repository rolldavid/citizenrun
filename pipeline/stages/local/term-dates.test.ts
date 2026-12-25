import { describe, expect, it } from 'vitest';
import {
  formatTermEndDisplay,
  isTermActiveOn,
  parseTermDate,
  preserveTermDate,
} from './term-dates.ts';

describe('precision-preserving local term dates', () => {
  it('preserves day, month, and year precision without fabricating calendar days', () => {
    expect(parseTermDate('2028-12-31')).toEqual({
      value: '2028-12-31',
      precision: 'day',
      year: 2028,
    });
    expect(parseTermDate('2028-12')).toEqual({
      value: '2028-12',
      precision: 'month',
      year: 2028,
    });
    expect(parseTermDate('2028')).toEqual({
      value: '2028',
      precision: 'year',
      year: 2028,
    });
    expect(parseTermDate(' 2027 ')).toEqual({
      value: '2027',
      precision: 'year',
      year: 2027,
    });
  });

  it('rejects malformed, out-of-range, and impossible calendar dates', () => {
    for (const invalid of [
      null,
      undefined,
      '',
      '   ',
      '2028-13',
      '2028-00',
      '2026-02-30',
      '12/31/2028',
      '1600',
      '2500',
      '2028-12-31T00:00:00Z',
    ]) {
      expect(parseTermDate(invalid)).toBeNull();
    }
  });

  it('keeps fullDate null for year/month inputs so start-date record keys never fork', () => {
    expect(preserveTermDate('2028')).toEqual({
      fullDate: null,
      written: '2028',
      precision: 'year',
      year: 2028,
    });
    expect(preserveTermDate('2027-06')).toEqual({
      fullDate: null,
      written: '2027-06',
      precision: 'month',
      year: 2027,
    });
    expect(preserveTermDate('2025-01-06')).toEqual({
      fullDate: '2025-01-06',
      written: '2025-01-06',
      precision: 'day',
      year: 2025,
    });
    expect(preserveTermDate(null)).toEqual({
      fullDate: null,
      written: null,
      precision: null,
      year: null,
    });
  });

  it('checks activity at each bound’s written precision', () => {
    expect(isTermActiveOn({ termStart: '2025', termEnd: '2028' }, '2026-12-28')).toBe(true);
    expect(isTermActiveOn({ termEnd: '2026' }, '2026-12-28')).toBe(true);
    expect(isTermActiveOn({ termEnd: '2025' }, '2026-12-28')).toBe(false);
    expect(isTermActiveOn({ termStart: '2027', termEnd: '2030' }, '2026-12-28')).toBe(false);
    expect(isTermActiveOn({ termEnd: '2026-11' }, '2026-12-28')).toBe(false);
    expect(isTermActiveOn({ termEnd: '2026-12' }, '2026-12-28')).toBe(true);
    expect(isTermActiveOn({ termEnd: '2026-12-27' }, '2026-12-28')).toBe(false);
    expect(isTermActiveOn({ termEnd: '2026-12-28' }, '2026-12-28')).toBe(true);
  });

  it('formats display strings cleanly at exact precision', () => {
    expect(formatTermEndDisplay('2028')).toBe('through 2028');
    expect(formatTermEndDisplay('2028-12')).toBe('through December 2028');
    expect(formatTermEndDisplay('2028-12-31')).toBe('through December 31, 2028');
    expect(formatTermEndDisplay('bad')).toBeNull();
  });
});
