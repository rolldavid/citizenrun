import { describe, expect, it } from 'vitest';
import {
  flipLastFirstName,
  isNonSittingJudicial,
  parseJudicialDate,
  parseJudicialHolder,
  titleCaseJudicialName,
} from './judicial-helpers.ts';

describe('judicial-helpers', () => {
  it('normalizes honorifics, suffixes, and ALL-CAPS judicial names', () => {
    expect(parseJudicialHolder('Hon. Alex M. Rivera')?.full).toBe('Alex M. Rivera');
    expect(parseJudicialHolder('Chief Justice Jordan K. Mercer')?.full).toBe('Jordan K. Mercer');
    expect(parseJudicialHolder('PRESIDING JUDGE MORGAN PATEL')?.full).toBe('Morgan Patel');
    expect(parseJudicialHolder('RIVERA, JR., ALEX M.', { flipComma: true })?.full).toBe(
      'Alex M. Rivera, Jr.',
    );
    expect(parseJudicialHolder('MCKNIGHT, CASEY L.', { flipComma: true })?.full).toBe(
      'Casey L. McKnight',
    );
    expect(parseJudicialHolder('O’BRIEN, TAYLOR A.', { flipComma: true })?.full).toBe(
      'Taylor A. O’Brien',
    );
  });

  it('rejects vacant, senior, retired, magistrate, and contact-bearing strings', () => {
    expect(parseJudicialHolder('Vacant')).toBeNull();
    expect(parseJudicialHolder('Senior Judge Riley Bennett')).toBeNull();
    expect(parseJudicialHolder('Retired Justice Avery Collins')).toBeNull();
    expect(parseJudicialHolder('Magistrate Judge Quinn Alvarez')).toBeNull();
    expect(parseJudicialHolder('Alex Rivera 555-010-2000')).toBeNull();
    expect(parseJudicialHolder('alex.rivera@example.gov')).toBeNull();
    expect(isNonSittingJudicial('Standing Master Devon Campbell')).toBe(true);
    expect(isNonSittingJudicial('Presiding Circuit Judge')).toBe(false);
  });

  it('handles title casing, name flipping, and term dates', () => {
    expect(titleCaseJudicialName('PATEL, III')).toBe('Patel, III');
    expect(flipLastFirstName('Mercer, Jordan K.')).toBe('Jordan K. Mercer');
    expect(flipLastFirstName('Brooks, Jr., Casey')).toBe('Casey Brooks, Jr.');
    expect(parseJudicialDate('January 2029')).toBe('2029-01');
    expect(parseJudicialDate('December 31, 2028')).toBe('2028-12-31');
    expect(parseJudicialDate('Not a date')).toBeNull();
  });
});
