import { describe, expect, it } from 'vitest';
import {
  flipLastFirst,
  isBlockedJudgeText,
  isoDatePrefix,
  normalizeCasing,
  parseJudgeName,
} from './judicial-helpers-batch2.ts';

describe('judicial-helpers-batch2', () => {
  it('normalizes all-caps names while preserving suffixes, initials, and particles', () => {
    expect(normalizeCasing('ALICE B. CARTER')).toBe('Alice B. Carter');
    expect(normalizeCasing("DANIEL O'CONNOR JR.")).toBe("Daniel O'Connor Jr.");
    expect(normalizeCasing('MARIA DE LA CRUZ III')).toBe('Maria de la Cruz III');
    expect(normalizeCasing('CLAIRE MCMILLAN')).toBe('Claire McMillan');
    expect(normalizeCasing('Elena Vasquez')).toBe('Elena Vasquez');
  });

  it('flips LAST, First names cleanly without flipping suffix commas', () => {
    expect(flipLastFirst('HARPER, Jordan')).toBe('Jordan Harper');
    expect(flipLastFirst('MONTGOMERY, Morgan Q.')).toBe('Morgan Q. Montgomery');
    expect(flipLastFirst('PATEL, Jr.')).toBe('Patel, Jr.');
  });

  it('strips honorifics and rejects vacant, senior, commissioner, and temporary roles', () => {
    const parsed = parseJudgeName('Honorable Chief Justice Avery L. Bennett');
    expect(parsed?.full).toBe('Avery L. Bennett');
    expect(parsed?.first).toBe('Avery');
    expect(parsed?.last).toBe('Bennett');

    expect(parseJudgeName('Justice (Vacant)')).toBeNull();
    expect(parseJudgeName('Senior Judge Robin Ellis')).toBeNull();
    expect(parseJudgeName('Temporary Judge Quinn Hayes')).toBeNull();
    expect(isBlockedJudgeText('Court Commissioner')).toBe(true);
    expect(isBlockedJudgeText('Superior Court Judge')).toBe(false);
  });

  it('extracts ISO date prefixes from timestamps', () => {
    expect(isoDatePrefix('2031-01-06T08:00:00Z')).toBe('2031-01-06');
    expect(isoDatePrefix('2029-01-01')).toBe('2029-01-01');
    expect(isoDatePrefix(null)).toBeNull();
    expect(isoDatePrefix('invalid')).toBeNull();
  });
});
