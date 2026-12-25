import { describe, expect, it } from 'vitest';
import {
  isPageFurnitureName,
  repeatedFileWinners,
  suspiciousWinnerReason,
} from './winner-guard.ts';

describe('winner-guard', () => {
  it('refuses candidate names with digits, hash signs, precinct labels, or page furniture', () => {
    expect(suspiciousWinnerReason('Precinct 12')).toBe('precinct');
    expect(suspiciousWinnerReason('NORTH PRECINCT')).toBe('precinct');
    expect(suspiciousWinnerReason('Charleston #3')).toBe('hash');
    expect(suspiciousWinnerReason('Ward 4')).toBe('digit');
    expect(suspiciousWinnerReason('0101')).toBe('digit');
    expect(suspiciousWinnerReason('Contest Totals')).toBe('page_furniture');
    expect(suspiciousWinnerReason('Summary Results Report')).toBe('page_furniture');

    expect(isPageFurnitureName('Contest Totals')).toBe(true);
    expect(isPageFurnitureName('Page 4 of 12')).toBe(true);
    expect(isPageFurnitureName('Alice Mercer')).toBe(false);

    expect(suspiciousWinnerReason('Alice Mercer')).toBeNull();
    expect(suspiciousWinnerReason('John Smith III')).toBeNull();
    expect(suspiciousWinnerReason('Maria O’Connor-Diaz')).toBeNull();
  });

  it('flags any winner winning three or more distinct contests in one file', () => {
    const flagged = repeatedFileWinners([
      { contestKey: 'governor', winners: ['Ashmore'] },
      { contestKey: 'county-clerk', winners: ['Ashmore'] },
      { contestKey: 'school-board', winners: ['Ashmore'] },
      { contestKey: 'mayor', winners: ['Jane Doe'] },
      { contestKey: 'treasurer', winners: ['Jane Doe'] },
    ]);
    expect(flagged.has('ashmore')).toBe(true);
    expect(flagged.has('jane doe')).toBe(false);
  });

  it('does not count duplicate contest keys as separate unrelated contests', () => {
    const flagged = repeatedFileWinners([
      { contestKey: 'county-clerk', winners: ['Jane Doe'] },
      { contestKey: 'COUNTY-CLERK', winners: ['Jane Doe'] },
      { contestKey: 'county-clerk', winners: ['Jane Doe'] },
    ]);
    expect(flagged.size).toBe(0);
  });
});
