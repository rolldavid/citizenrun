import { describe, expect, it } from 'vitest';
import { decidedIn, dominantParty, PRIMARY_DECIDES_MIN_POINTS } from './decided-in.ts';

describe('decidedIn and dominantParty', () => {
  // L-decided-in's table, with no primary that elects outright.
  it.each([
    [true, 17.0, 'primary', 'democratic'],
    [true, -12.75, 'general', null],
    [true, -15.0, 'primary', 'republican'],
    [true, 14.6, 'primary', 'democratic'],
    [true, 14.49, 'general', null],
    [false, 30.0, 'general', null],
    [null, 20.0, 'general', null],
    [true, null, 'general', null],
    [true, 0.4, 'general', null],
  ] as const)('partisan %s, lean %s', (partisan, lean, decided, dominant) => {
    expect(decidedIn(partisan, lean, false)).toBe(decided);
    expect(dominantParty(partisan, lean, false)).toBe(dominant);
  });

  // D-1016 A3: a primary that elects outright decides the office, on its primary with no party.
  it.each([
    [false, 30.0],
    [false, 0.4],
    [false, null],
    [null, 20.0],
    [null, null],
    [true, null],
    [true, 0.4],
    [true, 17.0],
    [true, -15.0],
  ] as const)('an electing primary with partisan %s and lean %s', (partisan, lean) => {
    expect(decidedIn(partisan, lean, true)).toBe('primary');
    expect(dominantParty(partisan, lean, true)).toBeNull();
  });

  it('a nonpartisan county seat with an electing primary reads primary, and without one general', () => {
    expect(decidedIn(false, -3.2, true)).toBe('primary');
    expect(decidedIn(false, -3.2, false)).toBe('general');
    expect(dominantParty(false, -3.2, false)).toBeNull();
  });

  it('15.0 decides on the primary', () => {
    expect(decidedIn(true, 15.0, false)).toBe('primary');
    expect(dominantParty(true, 15.0, false)).toBe('democratic');
  });

  it('14.49 decides on the general', () => {
    expect(decidedIn(true, 14.49, false)).toBe('general');
    expect(dominantParty(true, 14.49, false)).toBeNull();
  });

  it('-14.5 rounds away from zero to the primary', () => {
    expect(decidedIn(true, -14.5, false)).toBe('primary');
    expect(dominantParty(true, -14.5, false)).toBe('republican');
  });

  it('the threshold is 15 points', () => {
    expect(PRIMARY_DECIDES_MIN_POINTS).toBe(15);
  });
});
