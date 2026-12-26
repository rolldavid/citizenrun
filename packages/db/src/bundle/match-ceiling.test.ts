import { describe, expect, it } from 'vitest';
import { NEW_CANDIDACY_FLOOR, newCandidacyCeiling } from './match.ts';

describe('newCandidacyCeiling', () => {
  it('enforces a 25-candidate floor in quiet states with zero recent filings and zero open windows', () => {
    expect(NEW_CANDIDACY_FLOOR).toBe(25);
    expect(newCandidacyCeiling({ recent: 0, openWindows: 0 })).toBe(25);
    expect(newCandidacyCeiling({ recent: 7, openWindows: 1 })).toBe(25);
    expect(newCandidacyCeiling({ recent: 50, openWindows: 20 })).toBe(25);
  });

  it('uses openWindows when open windows exceed the 25-candidate floor', () => {
    expect(newCandidacyCeiling({ recent: 0, openWindows: 40 })).toBe(40);
  });

  it('uses three times the 7-day daily average when that exceeds the floor and open windows', () => {
    expect(newCandidacyCeiling({ recent: 70, openWindows: 5 })).toBe(30);
    expect(newCandidacyCeiling({ recent: 140, openWindows: 45 })).toBe(60);
  });
});
